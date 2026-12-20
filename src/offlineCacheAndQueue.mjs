/**
 * Shared Offline Read Cache & Idempotent Mutation Outbox Queue (PRD_(1) Full Offline).
 *
 * Pure JS (.mjs) so it runs identically in both the Vite browser bundle and Node (`node --test`).
 * Storage backend is injectable (defaults to `globalThis.localStorage`) with safe quota/error handling.
 */
import { formatWitTimestamp, witToday } from './witTime.mjs'

const CACHE_PREFIX = 'qc_offline_cache_v1:'
const OUTBOX_PREFIX = 'qc_offline_outbox_v1:'

function resolveStore(storage) {
  if (storage) return storage
  try {
    return typeof globalThis !== 'undefined' ? globalThis.localStorage : null
  } catch {
    return null
  }
}

export function writeOfflineCache(cacheKey, data, options = {}) {
  const store = resolveStore(options.storage)
  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now()
  const entry = {
    data,
    savedAtMs: nowMs,
    savedAtWit: formatWitTimestamp(nowMs),
    savedDateWit: witToday(new Date(nowMs)),
  }
  if (!store) return entry
  try {
    store.setItem(`${CACHE_PREFIX}${cacheKey}`, JSON.stringify(entry))
  } catch {
    // Ignore storage quota errors so active form editing is never interrupted.
  }
  return entry
}

export function readOfflineCache(cacheKey, options = {}) {
  const store = resolveStore(options.storage)
  if (!store) return null
  try {
    const raw = store.getItem(`${CACHE_PREFIX}${cacheKey}`)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || !('data' in parsed)) return null
    return parsed
  } catch {
    return null
  }
}

/**
 * Classifies read freshness for consistent UI messaging (never hides missing data, never shows raw error):
 * - 'online'   : freshly fetched from server
 * - 'cached'   : served from device cache while offline
 * - 'unloaded' : offline and never loaded on this device yet
 */
export function describeOfflineFreshness({ online, hasData, savedAtWit }) {
  if (online) {
    return {
      state: 'online',
      label: '',
      savedAtWit: savedAtWit || '',
    }
  }
  if (hasData) {
    return {
      state: 'cached',
      label: savedAtWit
        ? `Mode offline · Menampilkan data tersimpan di perangkat (terakhir disegarkan ${savedAtWit}).`
        : 'Mode offline · Menampilkan data tersimpan di perangkat (belum tersegarkan).',
      savedAtWit: savedAtWit || '',
    }
  }
  return {
    state: 'unloaded',
    label: 'Data belum tersegarkan — menu ini belum pernah dimuat saat online di perangkat ini. Anda tetap dapat mengisi formulir baru; data bersama akan tampil begitu tersambung.',
    savedAtWit: '',
  }
}

/**
 * Deterministic idempotency key for offline mutations across restarts & double-submits.
 */
export function offlineMutationKey(kind, ownerUid, recordId, revision = 'v1') {
  const clean = s => String(s || '').trim()
  const k = clean(kind)
  const u = clean(ownerUid)
  const r = clean(recordId)
  const v = clean(revision) || 'v1'
  if (!k || !u || !r) throw new Error('Invalid offline mutation identity')
  return `${k}:${u}:${r}:${v}`
}

function outboxStorageKey(ownerUid) {
  return `${OUTBOX_PREFIX}${String(ownerUid || '').trim()}`
}

export function listOfflineMutations(ownerUid, options = {}) {
  const store = resolveStore(options.storage)
  if (!store || !ownerUid) return []
  try {
    const raw = store.getItem(outboxStorageKey(ownerUid))
    const parsed = raw ? JSON.parse(raw) : []
    const items = Array.isArray(parsed) ? parsed : []
    const kind = options.kind
    return (kind ? items.filter(item => item.kind === kind) : items).sort(
      (a, b) => Number(a.createdAtMs || 0) - Number(b.createdAtMs || 0),
    )
  } catch {
    return []
  }
}

function persistMutations(ownerUid, items, options = {}) {
  const store = resolveStore(options.storage)
  if (!store || !ownerUid) return
  try {
    store.setItem(outboxStorageKey(ownerUid), JSON.stringify(items))
  } catch {
    // Preserve in-memory return value even if quota is full.
  }
}

/**
 * Enqueues an offline mutation idempotently.
 * - If the exact same `(kind, ownerUid, recordId, revision)` already exists, updates its payload in place
 *   without creating a duplicate entry.
 * - If a record is finalized (`lockedForCreator: true`), a subsequent non-privileged edit is rejected.
 */
export function enqueueOfflineMutation(input, options = {}) {
  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now()
  const key = offlineMutationKey(input.kind, input.ownerUid, input.recordId, input.revision || 'v1')
  const existing = listOfflineMutations(input.ownerUid, options)
  const idx = existing.findIndex(item => item.key === key)
  if (idx >= 0 && existing[idx].lockedForCreator && !input.allowOverwriteFinal) {
    throw new Error('Rekaman final di antrean offline terkunci bagi pembuatnya.')
  }
  const nextEntry = {
    key,
    kind: input.kind,
    ownerUid: input.ownerUid,
    recordId: input.recordId,
    revision: input.revision || 'v1',
    status: input.status || 'draft',
    lockedForCreator: Boolean(input.lockedForCreator),
    label: input.label || input.recordId,
    dateWit: input.dateWit || witToday(new Date(nowMs)),
    payload: input.payload,
    createdAtMs: idx >= 0 ? existing[idx].createdAtMs : nowMs,
    createdAtWit: idx >= 0 ? existing[idx].createdAtWit : formatWitTimestamp(nowMs),
    updatedAtMs: nowMs,
    attempts: idx >= 0 ? Number(existing[idx].attempts || 0) : 0,
    lastError: '',
  }
  const updated = idx >= 0 ? existing.map((item, i) => (i === idx ? nextEntry : item)) : [...existing, nextEntry]
  persistMutations(input.ownerUid, updated, options)
  return nextEntry
}

export function removeOfflineMutation(ownerUid, key, options = {}) {
  const existing = listOfflineMutations(ownerUid, options)
  const next = existing.filter(item => item.key !== key)
  persistMutations(ownerUid, next, options)
  return next.length
}

/**
 * Flushes queued offline mutations sequentially, guaranteeing exact-once delivery per key.
 * Removes each item ONLY after `deliver(entry)` resolves without error.
 */
export async function flushOfflineMutations(ownerUid, deliver, options = {}) {
  const all = listOfflineMutations(ownerUid, options)
  const targets = options.kind ? all.filter(item => item.kind === options.kind) : all
  let sent = 0
  const failures = []

  for (const item of targets) {
    try {
      await deliver(item)
      removeOfflineMutation(ownerUid, item.key, options)
      sent++
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause || 'Sinkronisasi gagal')
      failures.push({ key: item.key, recordId: item.recordId, error: message })
      const current = listOfflineMutations(ownerUid, options).map(entry =>
        entry.key === item.key
          ? {
              ...entry,
              attempts: Number(entry.attempts || 0) + 1,
              lastError: message.slice(0, 240),
              updatedAtMs: Date.now(),
            }
          : entry,
      )
      persistMutations(ownerUid, current, options)
    }
  }

  const remaining = listOfflineMutations(ownerUid, options)
  return {
    sent,
    left: options.kind ? remaining.filter(i => i.kind === options.kind).length : remaining.length,
    failures,
  }
}

export function countPendingOfflineMutations(ownerUid, options = {}) {
  return listOfflineMutations(ownerUid, options).length
}
