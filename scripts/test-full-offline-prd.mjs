import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  countPendingOfflineMutations,
  describeOfflineFreshness,
  enqueueOfflineMutation,
  flushOfflineMutations,
  listOfflineMutations,
  readOfflineCache,
  writeOfflineCache,
} from '../src/offlineCacheAndQueue.mjs'
import { calculateBbmTotals, snapshotPriceOnFinalize } from '../src/bbmModel.mjs'
import { formatOfflineVerifiedAge } from '../src/witTime.mjs'

function createMemoryStorage() {
  const map = new Map()
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null
    },
    setItem(k, v) {
      map.set(k, String(v))
    },
    removeItem(k) {
      map.delete(k)
    },
  }
}

test('Offline cache & freshness state accurately distinguish online, cached, and unloaded (belum tersegarkan)', () => {
  const storage = createMemoryStorage()
  const nowMs = Date.parse('2026-08-10T14:50:00Z') // 23:50 WIT

  const unloaded = describeOfflineFreshness({ online: false, hasData: false })
  assert.equal(unloaded.state, 'unloaded')
  assert.match(unloaded.label, /belum tersegarkan/i)

  const entry = writeOfflineCache('bbm_prices', [{ id_harga: 'h1', harga_per_liter: 14500, status: 'aktif' }], {
    storage,
    nowMs,
  })
  assert.equal(entry.savedDateWit, '2026-08-10')
  const readBack = readOfflineCache('bbm_prices', { storage })
  assert.equal(readBack.data[0].harga_per_liter, 14500)

  const cachedInfo = describeOfflineFreshness({
    online: false,
    hasData: true,
    savedAtWit: readBack.savedAtWit,
  })
  assert.equal(cachedInfo.state, 'cached')
  assert.match(cachedInfo.label, /WIT/)
})

test('BBM offline finalization locks last known cached price, locks record for creator, and flushes exact-once', async () => {
  const storage = createMemoryStorage()
  const ownerUid = 'uid-petugas-offline'

  // 1. Device previously cached active price while online
  writeOfflineCache('bbm_prices', [{ id_harga: 'h1', harga_per_liter: 14200, status: 'aktif' }], { storage })
  const cachedPrice = readOfflineCache('bbm_prices', { storage }).data.find(p => p.status === 'aktif').harga_per_liter
  assert.equal(cachedPrice, 14200)

  // 2. Device goes offline; officer finalizes BBM request using last known cached price
  const finalized = snapshotPriceOnFinalize(
    {
      id_permintaan: 'bbm_offline_001',
      tanggal: '2026-08-10',
      kode_paddock: 'A101',
      lokasi_lain: '',
      pengisian_luar: false,
      username: 'operator_lapangan',
      ownerUid,
      status: 'draft',
      catatan: 'Pengisian lapangan tanpa sinyal',
      items: [
        { id_item: 'i1', kode_unit: 'TR-07', jam: '10:00', liter_diminta: 45, liter_aktual: 42, keterangan: '' },
      ],
    },
    cachedPrice,
  )
  assert.equal(finalized.harga_saat_itu, 14200)
  assert.equal(finalized.items[0].harga_saat_itu, 14200)
  assert.equal(finalized.total_biaya, 42 * 14200)

  enqueueOfflineMutation(
    {
      kind: 'bbm_request',
      ownerUid,
      recordId: finalized.id_permintaan,
      revision: 'final',
      status: 'final',
      lockedForCreator: true,
      label: 'BBM 2026-08-10 · A101',
      dateWit: '2026-08-10',
      payload: { record: finalized, offlineFinalized: true },
    },
    { storage },
  )
  assert.equal(countPendingOfflineMutations(ownerUid, { storage }), 1)

  // 3. Creator cannot overwrite their own finalized record in the offline queue
  assert.throws(
    () =>
      enqueueOfflineMutation(
        {
          kind: 'bbm_request',
          ownerUid,
          recordId: finalized.id_permintaan,
          revision: 'final',
          status: 'final',
          lockedForCreator: true,
          payload: { record: { ...finalized, catatan: 'ubah ilegal' }, offlineFinalized: true },
        },
        { storage },
      ),
    /terkunci/i,
  )

  // 4. Signal returns; even if server price has risen to 16000, flushed record preserves locked 14200
  const delivered = []
  const flush1 = await flushOfflineMutations(
    ownerUid,
    async entry => {
      delivered.push(entry.payload.record)
    },
    { storage, kind: 'bbm_request' },
  )
  const flush2 = await flushOfflineMutations(
    ownerUid,
    async entry => {
      delivered.push(entry.payload.record)
    },
    { storage, kind: 'bbm_request' },
  )

  assert.equal(flush1.sent, 1)
  assert.equal(flush1.left, 0)
  assert.equal(flush2.sent, 0)
  assert.equal(delivered.length, 1)
  assert.equal(delivered[0].harga_saat_itu, 14200)
  assert.equal(calculateBbmTotals(delivered[0].items, 16000).totalBiaya, 42 * 14200)
})

test('Offline outbox retains failed deliveries with attempt count and retries cleanly on next flush', async () => {
  const storage = createMemoryStorage()
  const ownerUid = 'uid-cult-offline'

  enqueueOfflineMutation(
    {
      kind: 'cultivator_record',
      ownerUid,
      recordId: 'QC-CULT-OFF-1',
      revision: 'final',
      status: 'uploaded',
      lockedForCreator: true,
      payload: { id: 'QC-CULT-OFF-1' },
    },
    { storage },
  )

  // First flush fails transiently -> stays in queue with attempts = 1
  const failRes = await flushOfflineMutations(
    ownerUid,
    async () => {
      throw new Error('TEMPORARY_NETWORK_DROP')
    },
    { storage },
  )
  assert.equal(failRes.sent, 0)
  assert.equal(failRes.left, 1)
  const queued = listOfflineMutations(ownerUid, { storage })
  assert.equal(queued[0].attempts, 1)
  assert.match(queued[0].lastError, /TEMPORARY_NETWORK_DROP/)

  // Second flush succeeds -> delivered once & cleared
  const okRes = await flushOfflineMutations(ownerUid, async () => {}, { storage })
  assert.equal(okRes.sent, 1)
  assert.equal(okRes.left, 0)
})

test('OfflinePortal opens all work menus offline and restricts only Users & Access to online', () => {
  const offlinePortalSrc = readFileSync(new URL('../src/OfflinePortal.tsx', import.meta.url), 'utf8')
  assert.doesNotMatch(offlinePortalSrc, /Data menu ini memerlukan koneksi/)
  for (const key of [
    "case 'qc':",
    "case 'cultivator':",
    "case 'monthly':",
    "case 'daily':",
    "case 'actual':",
    "case 'bkm':",
    "case 'unclear':",
    "case 'summary':",
    "case 'units':",
    "case 'bbm':",
    "case 'nozzle':",
    "case 'paddock':",
    "case 'activity':",
    "case 'employees':",
    "case 'company':",
  ]) {
    assert.ok(offlinePortalSrc.includes(key), `OfflinePortal must render ${key} workspace offline`)
  }
  assert.doesNotMatch(offlinePortalSrc, /NativeUsersAccess/)
  assert.doesNotMatch(offlinePortalSrc, /Berlaku sampai|12 jam/i)

  const sessionSrc = readFileSync(new URL('../src/NativePortalSession.tsx', import.meta.url), 'utf8')
  assert.doesNotMatch(sessionSrc, /leaseTimer|masa akses lokal telah berakhir/i)

  // Verify informational last-verified age works smoothly past 12h, 48h, and days without expiry wording
  const baseMs = Date.parse('2026-08-10T01:00:00Z')
  assert.match(formatOfflineVerifiedAge(baseMs, baseMs + 15 * 60 * 1000), /15 mnt lalu/)
  assert.match(formatOfflineVerifiedAge(baseMs, baseMs + 16 * 60 * 60 * 1000), /16 jam lalu/)
  assert.match(formatOfflineVerifiedAge(baseMs, baseMs + 3 * 24 * 60 * 60 * 1000), /3 hari lalu/)
  assert.doesNotMatch(formatOfflineVerifiedAge(baseMs, baseMs + 3 * 24 * 60 * 60 * 1000), /berakhir|kedaluwarsa/i)
})

test('Daily Plan, Actual Plan, and Rekap BKM support offline outbox exact-once sync & final-record governance', async () => {
  const storage = createMemoryStorage()
  const ownerUid = 'uid-plan-bkm'

  enqueueOfflineMutation(
    { kind: 'plan_daily', ownerUid, recordId: 'dp_batch_1', revision: 'final', status: 'final', lockedForCreator: true, payload: { rows: [{ docId: 'DP-20260810-0001' }] } },
    { storage },
  )
  enqueueOfflineMutation(
    { kind: 'plan_actual', ownerUid, recordId: 'ap_batch_1', revision: 'final', status: 'final', lockedForCreator: true, payload: { rows: [{ docId: 'AR-20260810-0001' }] } },
    { storage },
  )
  enqueueOfflineMutation(
    { kind: 'bkm_recap', ownerUid, recordId: 'bkm_20260810', revision: '1', status: 'final', lockedForCreator: false, payload: { report: { date: '2026-08-10' } } },
    { storage },
  )
  assert.equal(countPendingOfflineMutations(ownerUid, { storage }), 3)

  const sentKinds = []
  const r1 = await flushOfflineMutations(ownerUid, async e => { sentKinds.push(e.kind) }, { storage })
  const r2 = await flushOfflineMutations(ownerUid, async e => { sentKinds.push(e.kind) }, { storage })
  assert.equal(r1.sent, 3)
  assert.equal(r1.left, 0)
  assert.equal(r2.sent, 0)
  assert.deepEqual(sentKinds, ['plan_daily', 'plan_actual', 'bkm_recap'])

  // Verify final-record lock, append-only audit, and soft-delete are enforced on daily_plans & daily_reports
  const rulesSrc = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8')
  assert.match(rulesSrc, /match \/daily_plans\/\{dailyPlanId\}[\s\S]*ubah_rekaman_final/)
  assert.match(rulesSrc, /match \/daily_reports\/\{reportId\}[\s\S]*ubah_rekaman_final/)

  const dailyPanelSrc = readFileSync(new URL('../src/DailyPlanWebEntryPanel.tsx', import.meta.url), 'utf8')
  assert.match(dailyPanelSrc, /canModifyFinalRecord/)
  assert.match(dailyPanelSrc, /logFinalRecordChanges/)
  assert.match(dailyPanelSrc, /recordSoftDelete/)
  assert.match(dailyPanelSrc, /queueDailyPlanBatchOffline/)

  const actualPanelSrc = readFileSync(new URL('../src/ActualPlanWebEntryPanel.tsx', import.meta.url), 'utf8')
  assert.match(actualPanelSrc, /canModifyFinalRecord/)
  assert.match(actualPanelSrc, /logFinalRecordChanges/)
  assert.match(actualPanelSrc, /queueActualPlanBatchOffline/)

  const bkmSrc = readFileSync(new URL('../src/BkmWorkspace.tsx', import.meta.url), 'utf8')
  assert.match(bkmSrc, /queueBkmRecapOffline/)
  assert.match(bkmSrc, /flushBkmOfflineQueue/)
})
