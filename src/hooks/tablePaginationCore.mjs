/**
 * Pure shared table pagination, cursor merge, deterministic tie-breaker sort,
 * debounce scheduler, and Firestore index validation helpers.
 *
 * Shared between React hooks (`useFirestorePaginatedList`, `useProgressiveRows`,
 * `useDebouncedValue`) and Node.js automated tests.
 */

export const DEFAULT_TABLE_PAGE_SIZE = 50
export const DEFAULT_SEARCH_DEBOUNCE_MS = 350

/**
 * Sorts rows deterministically using `comparator` and a unique `getId` tie-breaker
 * so rows with identical primary sort values never reorder, duplicate, or get skipped
 * across 50-row cursor page boundaries.
 */
export function stableSortRows(rows, comparator, getId, direction = 'asc') {
  const dir = direction === 'desc' ? -1 : 1
  return [...(rows || [])].sort((a, b) => {
    const primary = typeof comparator === 'function' ? Number(comparator(a, b) || 0) : 0
    if (primary !== 0) return primary
    const idA = String(getId ? getId(a) : (a?.id ?? ''))
    const idB = String(getId ? getId(b) : (b?.id ?? ''))
    return idA.localeCompare(idB) * dir
  })
}

/**
 * Merges a newly fetched cursor page into existing rows without ever creating duplicate IDs.
 * If an overlapping ID arrives (e.g., due to a live update shifting rows across a cursor),
 * the existing slot is updated in-place and new IDs are appended in order.
 */
export function mergePaginatedPage(existingRows, incomingRows, getId) {
  const resolveId = typeof getId === 'function' ? getId : (row) => String(row?.id ?? '')
  const result = []
  const indexById = new Map()

  for (const row of existingRows || []) {
    const id = String(resolveId(row))
    if (indexById.has(id)) {
      result[indexById.get(id)] = row
    } else {
      indexById.set(id, result.length)
      result.push(row)
    }
  }

  for (const row of incomingRows || []) {
    const id = String(resolveId(row))
    if (indexById.has(id)) {
      result[indexById.get(id)] = row
    } else {
      indexById.set(id, result.length)
      result.push(row)
    }
  }

  return result
}

/**
 * Deterministic cursor-based pagination (mirrors Firestore `orderBy + documentId() + startAfter + limit(pageSize + 1)`).
 */
export function paginateWithCursor(
  allRows,
  {
    cursorId = null,
    pageSize = DEFAULT_TABLE_PAGE_SIZE,
    sortComparator = null,
    sortDirection = 'asc',
    filterPredicate = null,
    getId = (row) => String(row?.id ?? ''),
  } = {},
) {
  const size = Math.max(1, Math.floor(Number(pageSize) || DEFAULT_TABLE_PAGE_SIZE))
  const filtered = typeof filterPredicate === 'function' ? (allRows || []).filter(filterPredicate) : [...(allRows || [])]
  const ordered = stableSortRows(filtered, sortComparator, getId, sortDirection)

  let startIndex = 0
  if (cursorId !== null && cursorId !== undefined && String(cursorId) !== '') {
    const needle = String(cursorId)
    const foundIndex = ordered.findIndex((row) => String(getId(row)) === needle)
    if (foundIndex >= 0) {
      startIndex = foundIndex + 1
    } else {
      startIndex = ordered.length
    }
  }

  // Fetch pageSize + 1 to know accurately whether another page exists.
  const windowSlice = ordered.slice(startIndex, startIndex + size + 1)
  const hasMore = windowSlice.length > size
  const items = hasMore ? windowSlice.slice(0, size) : windowSlice
  const nextCursorId = items.length > 0 ? String(getId(items[items.length - 1])) : null

  return {
    items,
    hasMore,
    nextCursorId,
    totalMatched: ordered.length,
  }
}

/**
 * Pure debounce scheduler for search input (350 ms default; immediate clear on empty string).
 */
export function createDebounceScheduler(onEmit, delayMs = DEFAULT_SEARCH_DEBOUNCE_MS, timerApi = globalThis) {
  let handle = null
  const safeDelay = Math.max(0, Math.floor(Number(delayMs) || 0))

  function schedule(value) {
    if (handle !== null) {
      timerApi.clearTimeout(handle)
      handle = null
    }
    if (value === '' || safeDelay === 0) {
      onEmit(value)
      return
    }
    handle = timerApi.setTimeout(() => {
      handle = null
      onEmit(value)
    }, safeDelay)
  }

  function cancel() {
    if (handle !== null) {
      timerApi.clearTimeout(handle)
      handle = null
    }
  }

  return { schedule, cancel }
}

/**
 * Validates `firestore.indexes.json` schema and ensures composite indexes are well-formed.
 */
export function validateFirestoreIndexesConfig(config) {
  const errors = []
  if (!config || typeof config !== 'object') {
    return { valid: false, errors: ['Config harus berupa objek JSON.'] }
  }
  if (!Array.isArray(config.indexes) || config.indexes.length === 0) {
    errors.push('Daftar `indexes` tidak boleh kosong.')
  } else {
    const seenKeys = new Set()
    config.indexes.forEach((idx, i) => {
      if (!idx || typeof idx !== 'object') {
        errors.push(`Index #${i} bukan objek.`)
        return
      }
      if (!idx.collectionGroup || typeof idx.collectionGroup !== 'string') {
        errors.push(`Index #${i} tidak memiliki collectionGroup.`)
      }
      if (idx.queryScope !== 'COLLECTION' && idx.queryScope !== 'COLLECTION_GROUP') {
        errors.push(`Index #${i} (${idx.collectionGroup}) memiliki queryScope tidak valid.`)
      }
      if (!Array.isArray(idx.fields) || idx.fields.length < 2) {
        errors.push(`Index #${i} (${idx.collectionGroup}) harus memiliki minimal 2 fields.`)
        return
      }
      const sig = `${idx.collectionGroup}|${idx.queryScope}|${idx.fields.map((f) => `${f.fieldPath}:${f.order || f.arrayConfig || ''}`).join(',')}`
      if (seenKeys.has(sig)) {
        errors.push(`Index duplikat terdeteksi: ${sig}`)
      }
      seenKeys.add(sig)
      for (const field of idx.fields) {
        if (!field.fieldPath || typeof field.fieldPath !== 'string') {
          errors.push(`Index #${i} (${idx.collectionGroup}) memiliki fieldPath kosong.`)
        }
        const validOrder = field.order === 'ASCENDING' || field.order === 'DESCENDING'
        const validArray = field.arrayConfig === 'CONTAINS'
        if (!validOrder && !validArray) {
          errors.push(`Index #${i} (${idx.collectionGroup}.${field.fieldPath}) wajib memiliki order atau arrayConfig valid.`)
        }
      }
    })
  }
  if (!Array.isArray(config.fieldOverrides)) {
    errors.push('Properti `fieldOverrides` harus berupa array.')
  }
  return { valid: errors.length === 0, errors }
}
