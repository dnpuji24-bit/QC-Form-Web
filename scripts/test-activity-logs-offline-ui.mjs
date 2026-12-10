import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  clearActivityLogsOfflineCopies,
  describeActivityLogsOfflineState,
  readActivityLogsOfflineCopy,
  writeActivityLogsOfflineCopy,
} from '../src/activityLogsOfflineCache.mjs'

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial))
  return {
    get length() {
      return map.size
    },
    key(index) {
      return Array.from(map.keys())[index] ?? null
    },
    getItem(k) {
      return map.has(k) ? map.get(k) : null
    },
    setItem(k, v) {
      map.set(String(k), String(v))
    },
    removeItem(k) {
      map.delete(String(k))
    },
    dump() {
      return Object.fromEntries(map.entries())
    },
  }
}

const readRepo = rel => readFileSync(new URL('../' + rel, import.meta.url), 'utf8')

test('offline copy stores ONLY summary fields (no before/after details) and updates syncedAtWit on re-read', () => {
  const storage = createMemoryStorage()
  const rawLogs = [
    {
      AuditId: 'admin:1',
      Timestamp: '2026-12-10T01:00:00.000Z',
      Username: '@owner',
      FullName: 'Owner Kebun',
      Role: 'owner',
      ActionType: 'Ubah Role',
      Description: '@budi · pengunjung → asisten',
      BeforeValue: 'pengunjung',
      AfterValue: 'asisten',
      IP_Device: 'Web',
      Source: 'Firestore Admin',
    },
  ]

  const firstWit = writeActivityLogsOfflineCopy('uid-owner-1', rawLogs, {
    storage,
    nowMs: Date.parse('2026-12-10T01:15:00.000Z'),
  })
  assert.ok(firstWit.includes('WIT'))

  // Raw persisted value must NEVER contain before/after or description details
  const persistedDump = JSON.stringify(storage.dump())
  assert.doesNotMatch(persistedDump, /pengunjung|asisten|@budi|BeforeValue|AfterValue|Description/)

  const firstRead = readActivityLogsOfflineCopy('uid-owner-1', { storage })
  assert.equal(firstRead.status, 'cached')
  assert.equal(firstRead.syncedAtWit, firstWit)
  assert.equal(firstRead.logs.length, 1)
  assert.deepEqual(Object.keys(firstRead.logs[0]).sort(), [
    'ActionType',
    'AuditId',
    'OfflineSummaryOnly',
    'Source',
    'Timestamp',
    'Username',
  ])
  assert.equal(firstRead.logs[0].OfflineSummaryOnly, true)

  // Updating stored copy and re-reading offline refreshes syncedAtWit
  const secondWit = writeActivityLogsOfflineCopy('uid-owner-1', [...rawLogs, {
    AuditId: 'qc:2',
    Timestamp: '2026-12-10T02:00:00.000Z',
    Username: '@mandor',
    ActionType: 'QC final',
    Description: 'spray · rec-2',
    Source: 'Firestore QC',
  }], {
    storage,
    nowMs: Date.parse('2026-12-10T02:30:00.000Z'),
  })
  assert.notEqual(secondWit, firstWit)

  const secondRead = readActivityLogsOfflineCopy('uid-owner-1', { storage })
  assert.equal(secondRead.status, 'cached')
  assert.equal(secondRead.syncedAtWit, secondWit)
  assert.equal(secondRead.logs.length, 2)

  clearActivityLogsOfflineCopies({ storage })
  const afterClear = readActivityLogsOfflineCopy('uid-owner-1', { storage })
  assert.equal(afterClear.status, 'never_synced')
  assert.deepEqual(afterClear.logs, [])
  assert.equal(afterClear.syncedAtWit, '')
})

test('offline copy accurately distinguishes never_synced, read_error (corrupt JSON / throwing storage), and legacy copy', () => {
  const emptyStorage = createMemoryStorage()
  const neverSynced = readActivityLogsOfflineCopy('uid-first-time', { storage: emptyStorage })
  assert.equal(neverSynced.status, 'never_synced')
  assert.deepEqual(neverSynced.logs, [])
  assert.equal(neverSynced.syncedAtWit, '')

  const corruptStorage = createMemoryStorage({
    'qc_offline_cache_v1:activity_logs:uid-corrupt': '{broken-json',
  })
  const corruptRead = readActivityLogsOfflineCopy('uid-corrupt', { storage: corruptStorage })
  assert.equal(corruptRead.status, 'read_error')
  assert.deepEqual(corruptRead.logs, [])
  assert.match(corruptRead.errorMessage, /rusak|gagal dibaca/i)

  const throwingStorage = {
    getItem() {
      throw new Error('SecurityError: storage blocked')
    },
  }
  const blockedRead = readActivityLogsOfflineCopy('uid-blocked', { storage: throwingStorage })
  assert.equal(blockedRead.status, 'read_error')
  assert.deepEqual(blockedRead.logs, [])
  assert.match(blockedRead.errorMessage, /gagal dibaca/i)

  // Backward-compatible read from legacy key still strips sensitive fields
  const legacyStorage = createMemoryStorage({
    'qc_activity_logs_last_sync_v1:uid-legacy': JSON.stringify({
      syncedAtWit: '10/12/2026 09:00 WIT',
      logs: [
        {
          AuditId: 'emporg:9',
          Timestamp: '2026-12-10T00:00:00.000Z',
          Username: '@owner',
          ActionType: 'UBAH_STRUKTUR_KARYAWAN',
          Description: 'RAHASIA LAMA → BARU',
          Source: 'employee_org_audit',
        },
      ],
    }),
  })
  const legacyRead = readActivityLogsOfflineCopy('uid-legacy', { storage: legacyStorage })
  assert.equal(legacyRead.status, 'cached')
  assert.equal(legacyRead.syncedAtWit, '10/12/2026 09:00 WIT')
  assert.equal(legacyRead.logs.length, 1)
  assert.equal('Description' in legacyRead.logs[0], false)
})

test('describeActivityLogsOfflineState drives offline-cache vs server reload mode and honest empty/error copy', () => {
  const offlineCached = describeActivityLogsOfflineState({
    isOffline: true,
    fromCache: true,
    cacheStatus: 'cached',
    syncedAtWit: '10/12/2026 10:15 WIT',
    rowCount: 4,
  })
  assert.equal(offlineCached.reloadMode, 'offline-cache')
  assert.equal(offlineCached.reloadLabel, 'Muat Ulang Salinan')
  assert.equal(offlineCached.showBanner, true)
  assert.equal(offlineCached.bannerTone, 'cached')
  assert.match(offlineCached.bannerText, /10\/12\/2026 10:15 WIT/)
  assert.match(offlineCached.bannerText, /sebelum → sesudah baru tersedia setelah kembali online/i)

  const offlineNever = describeActivityLogsOfflineState({
    isOffline: true,
    fromCache: true,
    cacheStatus: 'never_synced',
    syncedAtWit: '',
    rowCount: 0,
  })
  assert.equal(offlineNever.reloadMode, 'offline-cache')
  assert.equal(offlineNever.bannerTone, 'never-synced')
  assert.match(offlineNever.bannerText, /belum pernah tersalin ke perangkat/i)
  assert.match(offlineNever.emptyStateText, /belum pernah tersalin ke perangkat/i)
  assert.notEqual(offlineNever.emptyStateText, 'Tidak ada log yang cocok.')

  const offlineErr = describeActivityLogsOfflineState({
    isOffline: true,
    fromCache: true,
    cacheStatus: 'read_error',
    errorMessage: 'Salinan rusak.',
    rowCount: 0,
  })
  assert.equal(offlineErr.reloadMode, 'offline-cache')
  assert.equal(offlineErr.bannerTone, 'read-error')
  assert.equal(offlineErr.bannerRole, 'alert')
  assert.match(offlineErr.bannerText, /Gagal membaca salinan/i)
  assert.match(offlineErr.emptyStateText, /gagal dibaca/i)

  const backOnlineFromCache = describeActivityLogsOfflineState({
    isOffline: false,
    fromCache: true,
    cacheStatus: 'cached',
    syncedAtWit: '10/12/2026 10:15 WIT',
    rowCount: 4,
  })
  assert.equal(backOnlineFromCache.reloadMode, 'server')
  assert.equal(backOnlineFromCache.reloadLabel, 'Muat Ulang dari Server')
  assert.equal(backOnlineFromCache.bannerTone, 'reconnect-ready')
  assert.match(backOnlineFromCache.bannerText, /Koneksi kembali tersedia/i)

  const onlineLive = describeActivityLogsOfflineState({
    isOffline: false,
    fromCache: false,
    cacheStatus: 'online',
    syncedAtWit: '10/12/2026 10:20 WIT',
    rowCount: 4,
  })
  assert.equal(onlineLive.reloadMode, 'server')
  assert.equal(onlineLive.reloadLabel, 'Muat Ulang')
  assert.equal(onlineLive.showBanner, false)
})

test('ActivityLogs UI, api.ts, and 360px CSS wire offline-only reload, clear detail notice, and accessible touch targets', () => {
  const admin = readRepo('src/AdminPages.tsx')
  const api = readRepo('src/api.ts')
  const css = readRepo('src/activity-logs.css')

  // Reuses existing offline runtime & offline read helpers
  assert.match(admin, /NativeOfflineContext/)
  assert.match(admin, /canSyncVerifiedNativeUid/)
  assert.match(admin, /addEventListener\('online'/)
  assert.match(admin, /addEventListener\('offline'/)
  assert.match(admin, /qcApi\.logs\(\{\s*uid:\s*user\?\.firebaseUid,\s*offlineOnly\s*\}\)/)
  assert.match(admin, /describeActivityLogsOfflineState\(/)
  assert.match(admin, /data-reload-mode=\{offlineUi\.reloadMode\}/)
  assert.match(admin, /data-cache-state=\{offlineUi\.status\}/)

  // Detail column always shows explicit notice on cached/summary rows — never blank or guessed
  assert.match(admin, /const isOfflineSummaryRow = Boolean\(fromCache \|\| log\.OfflineSummaryOnly\)/)
  assert.match(admin, /activity-log-offline-detail/)
  assert.match(admin, /Rincian sebelum → sesudah hanya dimuat saat online — nilai baru tersedia setelah kembali online\./)

  // Existing search & filters remain intact
  for (const token of ['Filter pelaku', 'Filter jenis aksi', 'Filter sumber catatan', 'Dari tanggal WIT', 'Sampai tanggal WIT', 'filterAuditLogs(']) {
    assert.ok(admin.includes(token), 'missing existing filter token: ' + token)
  }

  // api.ts reuses isOfflineError and never calls server on offlineOnly
  assert.match(api, /from '\.\/firestoreOfflineRead'/)
  assert.match(api, /isOfflineError\(error\)/)
  assert.match(api, /if\(offline\)\{\s*return buildOfflineLogsResponse\(currentUid\)/)

  // 360px layout, >=44px touch targets, and high-contrast support
  assert.match(css, /\.activity-logs-page\s*\{[^}]*overflow-x:\s*clip/)
  assert.match(css, /\.activity-logs-refresh-btn\.yin-refresh-button\s*\{[^}]*min-height:\s*44px/)
  assert.match(css, /@media\s*\(max-width:\s*480px\)/)
  assert.match(css, /min-height:\s*44px;\s*font-size:\s*16px/)
  assert.match(css, /html\[data-contrast="high"\]/)
})
