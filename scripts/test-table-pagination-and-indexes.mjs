import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  DEFAULT_SEARCH_DEBOUNCE_MS,
  DEFAULT_TABLE_PAGE_SIZE,
  createDebounceScheduler,
  mergePaginatedPage,
  paginateWithCursor,
  stableSortRows,
  validateFirestoreIndexesConfig,
} from '../src/hooks/tablePaginationCore.mjs'

function readRepoFile(relativePath) {
  return readFileSync(new URL(`../${relativePath}`, import.meta.url), 'utf8')
}

test('1. Default constants: 50 rows per page and 300-400 ms search debounce', () => {
  assert.equal(DEFAULT_TABLE_PAGE_SIZE, 50)
  assert.ok(
    DEFAULT_SEARCH_DEBOUNCE_MS >= 300 && DEFAULT_SEARCH_DEBOUNCE_MS <= 400,
    `Expected debounce between 300 and 400 ms, got ${DEFAULT_SEARCH_DEBOUNCE_MS}`,
  )
})

test('2. Multi-page 50-row cursor pagination proves 0 duplicate rows and 0 skipped rows with duplicate sort keys', () => {
  // Construct 137 rows where many share the exact same date & createdAt timestamp
  // to stress-test boundary tie-breaking across pages 1 (50), 2 (50), and 3 (37).
  const dataset = Array.from({ length: 137 }, (_, i) => ({
    id: `doc-${String(i + 1).padStart(4, '0')}`,
    date: `2026-04-${String((i % 5) + 1).padStart(2, '0')}`,
    createdAt: 1775000000000 + Math.floor(i / 12) * 1000,
    status: i % 3 === 0 ? 'final' : 'draft',
    paddock: `A-${String((i % 25) + 1).padStart(3, '0')}`,
  }))

  // Shuffle deterministically to simulate arbitrary unordered Firestore arrival
  const shuffled = [...dataset].sort((a, b) => ((a.id.charCodeAt(7) * 31) % 17) - ((b.id.charCodeAt(7) * 31) % 17))

  const sortComparator = (a, b) => b.createdAt - a.createdAt || b.date.localeCompare(a.date)
  const expectedOrder = stableSortRows(shuffled, sortComparator, (r) => r.id, 'desc')

  let cursorId = null
  let hasMore = true
  let collected = []
  const pageLengths = []

  while (hasMore) {
    const page = paginateWithCursor(shuffled, {
      cursorId,
      pageSize: DEFAULT_TABLE_PAGE_SIZE,
      sortComparator,
      sortDirection: 'desc',
      getId: (r) => r.id,
    })
    pageLengths.push(page.items.length)
    collected = mergePaginatedPage(collected, page.items, (r) => r.id)
    hasMore = page.hasMore
    cursorId = page.nextCursorId
  }

  assert.deepEqual(pageLengths, [50, 50, 37])
  assert.equal(collected.length, dataset.length, 'Total collected rows must equal full dataset (0 skipped)')

  const uniqueIds = new Set(collected.map((r) => r.id))
  assert.equal(uniqueIds.size, dataset.length, 'No duplicate IDs allowed across cursor pages')

  assert.deepEqual(
    collected.map((r) => r.id),
    expectedOrder.map((r) => r.id),
    'Cursor-paginated sequence must exactly match deterministic full sort order',
  )
})

test('3. Filter and sort alignment resets cleanly and yields 0 duplicates and 0 skipped rows', () => {
  const dataset = Array.from({ length: 120 }, (_, i) => ({
    id: `rec-${String(i + 1).padStart(3, '0')}`,
    company: i % 2 === 0 ? 'JAGF' : 'UNM',
    areaHa: (i % 7) * 2.5,
    status: i % 4 === 0 ? 'selesai' : 'rencana',
  }))

  const filterPredicate = (row) => row.company === 'JAGF' && row.status === 'rencana'
  const sortAsc = (a, b) => a.areaHa - b.areaHa
  const sortDesc = (a, b) => b.areaHa - a.areaHa

  for (const [label, comparator, direction] of [
    ['asc', sortAsc, 'asc'],
    ['desc', sortDesc, 'desc'],
  ]) {
    const expected = stableSortRows(dataset.filter(filterPredicate), comparator, (r) => r.id, direction)
    let cursorId = null
    let hasMore = true
    let merged = []
    let safetyCounter = 0

    while (hasMore) {
      safetyCounter++
      assert.ok(safetyCounter <= 10, `Pagination loop runaway on ${label}`)
      const page = paginateWithCursor(dataset, {
        cursorId,
        pageSize: 15,
        sortComparator: comparator,
        sortDirection: direction,
        filterPredicate,
        getId: (r) => r.id,
      })
      merged = mergePaginatedPage(merged, page.items, (r) => r.id)
      hasMore = page.hasMore
      cursorId = page.nextCursorId
    }

    assert.equal(merged.length, expected.length, `${label}: 0 rows skipped`)
    assert.equal(new Set(merged.map((r) => r.id)).size, expected.length, `${label}: 0 duplicate rows`)
    assert.deepEqual(
      merged.map((r) => r.id),
      expected.map((r) => r.id),
      `${label}: exact order match`,
    )
  }
})

test('4. mergePaginatedPage deduplicates overlapping IDs in-place without shifting order', () => {
  const page1 = [
    { id: 'a', value: 1 },
    { id: 'b', value: 2 },
    { id: 'c', value: 3 },
  ]
  const overlappingPage2 = [
    { id: 'b', value: 20 },
    { id: 'c', value: 30 },
    { id: 'd', value: 4 },
    { id: 'e', value: 5 },
  ]
  const merged = mergePaginatedPage(page1, overlappingPage2, (r) => r.id)
  assert.deepEqual(
    merged.map((r) => `${r.id}:${r.value}`),
    ['a:1', 'b:20', 'c:30', 'd:4', 'e:5'],
  )
})

test('5. Search debounce scheduler waits 350 ms, coalesces rapid input, clears immediately on empty string, and supports cancel', () => {
  let now = 0
  let nextHandle = 1
  const pending = new Map()
  const fakeTimers = {
    setTimeout(fn, ms) {
      const id = nextHandle++
      pending.set(id, { fn, runAt: now + ms })
      return id
    },
    clearTimeout(id) {
      pending.delete(id)
    },
  }
  const advance = (ms) => {
    now += ms
    for (const [id, task] of [...pending.entries()]) {
      if (task.runAt <= now) {
        pending.delete(id)
        task.fn()
      }
    }
  }

  const emitted = []
  const scheduler = createDebounceScheduler((value) => emitted.push({ value, at: now }), DEFAULT_SEARCH_DEBOUNCE_MS, fakeTimers)

  scheduler.schedule('A')
  advance(100)
  scheduler.schedule('A-0')
  advance(100)
  scheduler.schedule('A-007')
  assert.equal(emitted.length, 0, 'Must not emit before debounce delay completes')

  advance(349)
  assert.equal(emitted.length, 0, 'Must still hold 1 ms before delay')
  advance(1)
  assert.deepEqual(emitted, [{ value: 'A-007', at: 550 }])

  // Clearing search input should emit immediately without waiting 350 ms
  scheduler.schedule('')
  assert.deepEqual(emitted, [
    { value: 'A-007', at: 550 },
    { value: '', at: 550 },
  ])

  // Cancel prevents pending emission
  scheduler.schedule('B-001')
  scheduler.cancel()
  advance(500)
  assert.equal(emitted.length, 2)
})

test('6. Shared hooks, skeleton rows, end-of-data footer, and adoption across all major table pages', () => {
  const firestoreHook = readRepoFile('src/hooks/useFirestorePaginatedList.ts')
  assert.match(firestoreHook, /startAfter\(/)
  assert.match(firestoreHook, /documentId\(\)/)
  assert.match(firestoreHook, /limit\(pageSize \+ 1\)/)
  assert.match(firestoreHook, /getDocsFromCache/)
  assert.match(firestoreHook, /mergePaginatedPage/)

  const progressiveHook = readRepoFile('src/hooks/useProgressiveRows.ts')
  assert.match(progressiveHook, /DEFAULT_TABLE_PAGE_SIZE/)
  assert.match(progressiveHook, /stableSortRows/)

  const debounceHook = readRepoFile('src/hooks/useDebouncedValue.ts')
  assert.match(debounceHook, /DEFAULT_SEARCH_DEBOUNCE_MS/)
  assert.match(debounceHook, /createDebounceScheduler/)

  const skeleton = readRepoFile('src/components/TableSkeletonRows.tsx')
  assert.match(skeleton, /prd-skeleton-row/)
  assert.match(skeleton, /prd-skeleton-bar/)

  const footer = readRepoFile('src/components/TablePaginationFooter.tsx')
  assert.match(footer, /Muat/)
  assert.match(footer, /Akhir data/)
  assert.match(footer, /prd-end-of-data-badge/)

  const requiredTablePages = [
    'src/App.tsx',
    'src/AdminPages.tsx',
    'src/NativeUsersAccess.tsx',
    'src/NativeQcArchive.tsx',
    'src/BbmRequestWorkspace.tsx',
    'src/PlanReconciliationPanel.tsx',
    'src/UnclearWorkWorkspace.tsx',
    'src/MonthlyPlanListPanel.tsx',
    'src/ActualPlanListPanel.tsx',
    'src/MasterPaddockListPanel.tsx',
    'src/MasterActivityListPanel.tsx',
    'src/MasterActivityManagePanel.tsx',
    'src/MasterActivityCatalogPanel.tsx',
    'src/MasterEmployeeWorkspace.tsx',
    'src/CompanyMasterPanel.tsx',
    'src/MasterOperationalResourcePanel.tsx',
    'src/UnitMasterGrid.tsx',
    'src/UnitDispatchWorkspace.tsx',
    'src/PlanSummaryDashboard.tsx',
    'src/BkmWorkspace.tsx',
  ]

  for (const file of requiredTablePages) {
    const content = readRepoFile(file)
    assert.match(content, /TableSkeletonRows/, `${file} must render TableSkeletonRows`)
    assert.match(content, /TablePaginationFooter/, `${file} must render TablePaginationFooter`)
    assert.ok(
      /useProgressiveRows|useFirestorePaginatedList/.test(content),
      `${file} must use shared progressive or Firestore cursor pagination hook`,
    )
  }

  const debouncedPages = [
    'src/App.tsx',
    'src/AdminPages.tsx',
    'src/NativeUsersAccess.tsx',
    'src/BbmRequestWorkspace.tsx',
    'src/PlanReconciliationPanel.tsx',
    'src/UnclearWorkWorkspace.tsx',
    'src/MonthlyPlanListPanel.tsx',
    'src/ActualPlanListPanel.tsx',
    'src/MasterPaddockListPanel.tsx',
    'src/MasterActivityListPanel.tsx',
    'src/MasterActivityManagePanel.tsx',
    'src/MasterActivityCatalogPanel.tsx',
    'src/MasterEmployeeWorkspace.tsx',
    'src/MasterOperationalResourcePanel.tsx',
    'src/UnitMasterGrid.tsx',
    'src/UnitDispatchWorkspace.tsx',
    'src/PlanSummaryDashboard.tsx',
  ]
  for (const file of debouncedPages) {
    const content = readRepoFile(file)
    assert.match(content, /useDebouncedValue/, `${file} must debounce search input via useDebouncedValue`)
  }
})

test('7. Firestore composite indexes stored in repo, valid for firebase deploy, and wired in production release workflow', () => {
  const indexesConfig = JSON.parse(readRepoFile('firestore.indexes.json'))
  const validation = validateFirestoreIndexesConfig(indexesConfig)
  assert.equal(validation.valid, true, `firestore.indexes.json errors: ${validation.errors.join('; ')}`)
  assert.ok(indexesConfig.indexes.length >= 15, `Expected at least 15 composite indexes, got ${indexesConfig.indexes.length}`)

  // Every declared index must have >= 2 distinct non-__name__ fields so Firebase CLI
  // does not reject it with HTTP 400 "this index is not necessary".
  for (const idx of indexesConfig.indexes) {
    const nonNameFields = idx.fields.filter((f) => f.fieldPath !== '__name__')
    assert.ok(
      nonNameFields.length >= 2,
      `Composite index on ${idx.collectionGroup} must have >= 2 non-__name__ fields`,
    )
  }

  const firebaseJson = JSON.parse(readRepoFile('firebase.json'))
  assert.equal(firebaseJson.firestore?.indexes, 'firestore.indexes.json')

  const deployWorkflow = readRepoFile('.github/workflows/qc-production-hosting.yml')
  assert.match(
    deployWorkflow,
    /firebase-tools@14 deploy --only firestore:rules,firestore:indexes/,
    'Production release workflow must deploy firestore:indexes alongside firestore:rules',
  )
})
