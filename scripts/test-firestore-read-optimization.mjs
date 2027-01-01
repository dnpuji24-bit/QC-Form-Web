import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  DEFAULT_MASTER_TTL_MS,
  MAX_VERSION_MATCH_TTL_MS,
  VERSION_CHECK_INTERVAL_MS,
  decideMasterCacheAction,
  parseMasterVersionMap,
  sanitizeDocForIdb,
  shouldRevalidateVersionDoc,
} from '../src/masterDataCacheCore.mjs'
import {
  CROSS_MONTH_CATALOG_TTL_MS,
  MAX_HYDRATION_IDS_PER_PASS,
  MIN_CROSS_MONTH_SEARCH_CHARS,
  canRunCrossMonthSearch,
  isCatalogFresh,
  selectHydrationPlanIds,
} from '../src/monthlySearchCore.mjs'
import {
  DEFAULT_QC_WINDOW_DAYS,
  formatQcScopeLabel,
  isDateOutsideQcRange,
  qcScopeKey,
  resolveQcDateRange,
  shiftIsoDate,
} from '../src/qcWindowCore.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8')

test('parseMasterVersionMap extracts valid non-negative integer versions and skips metadata', () => {
  const parsed = parseMasterVersionMap({
    master_paddocks: 5,
    master_materials: 2.9,
    master_activities: 0,
    bad_neg: -1,
    bad_nan: 'abc',
    updatedAt: { seconds: 123 },
    updatedBy: 'owner',
  })
  assert.deepEqual(parsed, {
    master_paddocks: 5,
    master_materials: 2,
    master_activities: 0,
  })
  assert.deepEqual(parseMasterVersionMap(null), {})
})

test('shouldRevalidateVersionDoc respects offline, force, initial load, and interval throttle', () => {
  const now = 1_000_000
  assert.equal(shouldRevalidateVersionDoc({ lastCheckedAtMs: 0, nowMs: now, online: false }), false)
  assert.equal(shouldRevalidateVersionDoc({ lastCheckedAtMs: now - 1000, nowMs: now, force: true, online: true }), true)
  assert.equal(shouldRevalidateVersionDoc({ lastCheckedAtMs: 0, nowMs: now, online: true }), true)
  assert.equal(shouldRevalidateVersionDoc({ lastCheckedAtMs: now - (VERSION_CHECK_INTERVAL_MS - 1), nowMs: now, online: true }), false)
  assert.equal(shouldRevalidateVersionDoc({ lastCheckedAtMs: now - VERSION_CHECK_INTERVAL_MS, nowMs: now, online: true }), true)
})

test('decideMasterCacheAction handles miss, version match/mismatch, fallback TTL, 24h cap, force, and offline', () => {
  const now = 100_000_000
  const baseEntry = { version: 3, loadedAtMs: now - 60_000, docs: [{ id: '1', data: {} }] }

  assert.equal(decideMasterCacheAction({ cachedEntry: null, serverVersion: 3, nowMs: now }), 'fetch')
  assert.equal(decideMasterCacheAction({ cachedEntry: baseEntry, serverVersion: 3, nowMs: now, forceRefresh: true }), 'fetch')
  assert.equal(decideMasterCacheAction({ cachedEntry: { ...baseEntry, loadedAtMs: now - MAX_VERSION_MATCH_TTL_MS - 1000 }, serverVersion: 3, nowMs: now, online: false }), 'use_cache')
  assert.equal(decideMasterCacheAction({ cachedEntry: baseEntry, serverVersion: 3, nowMs: now, online: true }), 'use_cache')
  assert.equal(decideMasterCacheAction({ cachedEntry: baseEntry, serverVersion: 4, nowMs: now, online: true }), 'fetch')
  assert.equal(decideMasterCacheAction({ cachedEntry: { ...baseEntry, loadedAtMs: now - MAX_VERSION_MATCH_TTL_MS + 1000 }, serverVersion: 3, nowMs: now, online: true }), 'use_cache')
  assert.equal(decideMasterCacheAction({ cachedEntry: { ...baseEntry, loadedAtMs: now - MAX_VERSION_MATCH_TTL_MS }, serverVersion: 3, nowMs: now, online: true }), 'fetch')

  // Fallback TTL without serverVersion
  assert.equal(decideMasterCacheAction({ cachedEntry: { ...baseEntry, version: null, loadedAtMs: now - DEFAULT_MASTER_TTL_MS + 1000 }, serverVersion: null, nowMs: now, online: true }), 'use_cache')
  assert.equal(decideMasterCacheAction({ cachedEntry: { ...baseEntry, version: null, loadedAtMs: now - DEFAULT_MASTER_TTL_MS }, serverVersion: null, nowMs: now, online: true }), 'fetch')
})

test('sanitizeDocForIdb converts Firestore Timestamp-like objects, Dates, nested arrays/objects, and strips functions', () => {
  const iso = '2026-12-30T01:02:03.000Z'
  const out = sanitizeDocForIdb({
    name: 'Paddock A',
    area: 12.5,
    badNum: Number.NaN,
    fn: () => 'drop',
    createdAt: { toDate: () => new Date(iso) },
    rawTs: { seconds: 1700000000, nanoseconds: 0 },
    dateObj: new Date(iso),
    nested: [{ updatedAt: { toDate: () => new Date(iso) }, keep: true }, () => 'ignored'],
  })

  assert.equal(out.name, 'Paddock A')
  assert.equal(out.area, 12.5)
  assert.equal(out.badNum, null)
  assert.equal('fn' in out, false)
  assert.equal(out.createdAt, iso)
  assert.equal(out.rawTs, new Date(1700000000 * 1000).toISOString())
  assert.equal(out.dateObj, iso)
  assert.deepEqual(out.nested, [{ updatedAt: iso, keep: true }])
})

test('monthlySearchCore enforces min chars, catalog TTL, and bounded hydration batching', () => {
  assert.equal(MIN_CROSS_MONTH_SEARCH_CHARS, 3)
  assert.equal(canRunCrossMonthSearch(''), false)
  assert.equal(canRunCrossMonthSearch('ab'), false)
  assert.equal(canRunCrossMonthSearch('  ab  '), false)
  assert.equal(canRunCrossMonthSearch('abc'), true)
  assert.equal(canRunCrossMonthSearch('wo123'), true)

  const now = 5_000_000
  assert.equal(isCatalogFresh(0, now), false)
  assert.equal(isCatalogFresh(now - CROSS_MONTH_CATALOG_TTL_MS + 1, now), true)
  assert.equal(isCatalogFresh(now - CROSS_MONTH_CATALOG_TTL_MS, now), false)

  const rows = Array.from({ length: 85 }, (_, i) => ({ planLineId: `PL-${i % 75}` }))
  const hydrated = new Set(['PL-0', 'PL-1', 'PL-2'])
  const selected = selectHydrationPlanIds(rows, hydrated)
  assert.equal(selected.length, MAX_HYDRATION_IDS_PER_PASS)
  assert.equal(selected.includes('PL-0'), false)
  assert.equal(selected.includes('PL-3'), true)
  assert.equal(new Set(selected).size, selected.length)
})

test('firestore.rules and localDb expose versioned master cache infrastructure safely', () => {
  const rules = read('firestore.rules')
  assert.match(rules, /match \/master_meta\/\{docId\}/)
  assert.match(rules, /match \/master_meta\/\{docId\}[\s\S]*?allow read:\s*if activeUser\(\)/)
  assert.match(rules, /match \/master_meta\/\{docId\}[\s\S]*?allow delete:\s*if false/)

  const localDb = read('src/localDb.ts')
  assert.match(localDb, /LOCAL_DB_VERSION\s*=\s*5/)
  assert.match(localDb, /MASTER_CACHE_STORE\s*=\s*'master_cache'/)
})

test('MonthlyPlanListPanel uses explicit opt-in cross-month search and bounded hydration', () => {
  const src = read('src/MonthlyPlanListPanel.tsx')
  assert.match(src, /triggerCrossMonthSearch/)
  assert.match(src, /selectHydrationPlanIds/)
  assert.match(src, /Cari lintas bulan/)
  assert.match(src, /Kembali ke bulan ini/)
  assert.match(src, /getCachedMasterCollection/)
  assert.match(src, /invalidateCrossMonthCatalogCache/)
  // Ensure full-collection monthly_plans read only occurs inside triggerCrossMonthSearch, not inside a useEffect
  const effectMatches = [...src.matchAll(/useEffect\([\s\S]*?\},\s*\[[^\]]*\]\)/g)].map((m) => m[0])
  for (const block of effectMatches) {
    assert.doesNotMatch(block, /getDocs\(\s*collection\([^,]+,\s*'monthly_plans'\s*\)\s*\)/)
  }
})

test('heavy Master Data readers route through getCachedMasterCollection', () => {
  const readers = [
    'src/bkmFirestore.ts',
    'src/qcMasterDataFirestore.ts',
    'src/masterOperationalResources.ts',
    'src/PlanSummaryDashboard.tsx',
    'src/DailyPlanWebEntryPanel.tsx',
    'src/MonthlyPlanWebEntryPanel.tsx',
    'src/BbmRequestWorkspace.tsx',
    'src/UnitDispatchWorkspace.tsx',
    'src/MaterialWithdrawalWorkspace.tsx',
  ]
  for (const file of readers) {
    const src = read(file)
    assert.match(src, /getCachedMasterCollection/, `${file} must use getCachedMasterCollection`)
  }
})

test('Master Data writers bump master_meta/versions after mutations', () => {
  const writers = [
    'src/MasterPaddockListPanel.tsx',
    'src/MasterPaddockImportPanelV2.tsx',
    'src/MasterActivityListPanel.tsx',
    'src/MasterActivityManagePanel.tsx',
    'src/MasterActivityImportPanel.tsx',
    'src/MasterMaterialImportExportPanel.tsx',
    'src/MasterActivityCatalogPanel.tsx',
    'src/CompanyMasterPanel.tsx',
    'src/MasterEmployeeWorkspace.tsx',
    'src/MasterOperationalResourcePanel.tsx',
    'src/UnitMasterGrid.tsx',
  ]
  for (const file of writers) {
    const src = read(file)
    assert.match(src, /bumpMasterCollectionVersion/, `${file} must call bumpMasterCollectionVersion`)
  }
})

test('monthly-plan-modern.css remains free of @media (max-width:) queries', () => {
  const css = read('src/monthly-plan-modern.css')
  assert.doesNotMatch(css, /@media\s*\(\s*max-width\s*:/i)
})

test('qcWindowCore resolves 30-day rolling window, month bounds (incl. leap year), and all-history scope', () => {
  assert.equal(DEFAULT_QC_WINDOW_DAYS, 30)
  assert.equal(shiftIsoDate('2027-01-05', -29), '2026-12-07')

  const rolling = resolveQcDateRange({ mode: '30d' }, '2027-01-05')
  assert.deepEqual(rolling, { fromDate: '2026-12-07', toDate: null, mode: '30d' })

  const febLeap = resolveQcDateRange({ mode: 'month', monthKey: '2024-02' }, '2026-12-31')
  assert.deepEqual(febLeap, { fromDate: '2024-02-01', toDate: '2024-02-29', mode: 'month', monthKey: '2024-02' })

  const febRegular = resolveQcDateRange({ mode: 'month', monthKey: '2026-02' }, '2026-12-31')
  assert.deepEqual(febRegular, { fromDate: '2026-02-01', toDate: '2026-02-28', mode: 'month', monthKey: '2026-02' })

  const dec = resolveQcDateRange({ mode: 'month', monthKey: '2026-12' }, '2026-12-31')
  assert.deepEqual(dec, { fromDate: '2026-12-01', toDate: '2026-12-31', mode: 'month', monthKey: '2026-12' })

  const all = resolveQcDateRange({ mode: 'all' }, '2026-12-31')
  assert.deepEqual(all, { fromDate: null, toDate: null, mode: 'all' })

  assert.equal(isDateOutsideQcRange('2026-12-06', rolling), true)
  assert.equal(isDateOutsideQcRange('2026-12-07', rolling), false)
  assert.equal(isDateOutsideQcRange('2027-02-01', rolling), false)
  assert.equal(isDateOutsideQcRange('2026-11-30', dec), true)
  assert.equal(isDateOutsideQcRange('2027-01-01', dec), true)
  assert.equal(isDateOutsideQcRange('2026-12-15', dec), false)
  assert.equal(isDateOutsideQcRange('2020-01-01', all), false)

  assert.equal(qcScopeKey({ mode: '30d' }), '30d')
  assert.equal(qcScopeKey({ mode: 'month', monthKey: '2026-12' }), 'month:2026-12')
  assert.equal(qcScopeKey({ mode: 'all' }), 'all')

  assert.match(formatQcScopeLabel({ mode: '30d' }, rolling), /30 hari terakhir.*2026-12-07/)
  assert.match(formatQcScopeLabel({ mode: 'month', monthKey: '2026-12' }, dec), /Bulan 2026-12.*2026-12-01.*2026-12-31/)
  assert.equal(formatQcScopeLabel({ mode: 'all' }, all), 'Semua riwayat')
})

test('Form QC readers apply the 1-month default window and App.tsx exposes scope switching UI', () => {
  for (const file of ['src/firestoreRealtime.ts', 'src/api.ts', 'src/cultivatorFirestore.ts']) {
    const src = read(file)
    assert.match(src, /resolveQcDateRange/, `${file} must call resolveQcDateRange`)
    assert.match(src, /where\('date',\s*'>=',/, `${file} must constrain Firestore query with where('date', '>=', ...)`)
  }

  const appSrc = read('src/App.tsx')
  assert.match(appSrc, /useState<QcRecordsScope>\(\{mode:'30d'\}\)/)
  assert.match(appSrc, /30 Hari/)
  assert.match(appSrc, /Semua Riwayat/)

  const qcCss = read('src/qc-form-modern.css')
  assert.doesNotMatch(qcCss, /@media\s*\(\s*max-width\s*:/i)
})
