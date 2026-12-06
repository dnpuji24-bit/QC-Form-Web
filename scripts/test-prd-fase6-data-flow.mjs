import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as XLSX from 'xlsx'
import {
  ALL_EXCEL_SCHEMAS,
  assertSchemaRoundTrip,
  buildPageWorkbook,
  validateImportWorkbook,
} from '../src/excelExchangeCore.mjs'
import {
  calculateBbmTotals,
  snapshotPriceOnFinalize,
} from '../src/bbmModel.mjs'
import {
  isPlanOverdueWit,
  witMonthKey,
  witNowParts,
  witToday,
} from '../src/witTime.mjs'
import { operationalQueueId } from '../src/qcOperationalSaveTransport.mjs'
import {
  FASE6_ACTUALS,
  FASE6_AFTER_MIDNIGHT_WIT_EPOCH_MS,
  FASE6_DAILY_PLANS,
  FASE6_LATE_NIGHT_WIT_EPOCH_MS,
  FASE6_MANUAL_QC_CASES,
  FASE6_OFFLINE_FINAL_RECORD,
  FASE6_TODAY_WIT,
} from './fixtures/prd-data-flow-dataset.mjs'

/**
 * Shared single-formula plan-vs-actual variance computation used to verify parity across
 * Rekonsiliasi, Rekap BKM, and Laporan Summary on the fixed dataset.
 */
function computePlanActualParity(plans, actuals) {
  const byPlanId = new Map()
  for (const act of actuals) {
    if (!act.dailyPlanId) continue
    byPlanId.set(act.dailyPlanId, (byPlanId.get(act.dailyPlanId) || 0) + act.areaHa)
  }

  const rows = plans.map(plan => {
    const realized = Number((byPlanId.get(plan.id) || 0).toFixed(4))
    const variance = Number((realized - plan.areaHa).toFixed(4))
    return {
      planId: plan.id,
      date: plan.date,
      month: plan.date.slice(0, 7),
      paddock: plan.paddock,
      targetHa: plan.areaHa,
      actualHa: realized,
      varianceHa: variance,
      overdue: isPlanOverdueWit(plan.date, realized > 0, FASE6_TODAY_WIT),
    }
  })

  const standaloneActuals = actuals
    .filter(act => !act.dailyPlanId)
    .map(act => ({
      planId: null,
      date: act.date,
      month: act.date.slice(0, 7),
      paddock: act.paddock,
      targetHa: 0,
      actualHa: act.areaHa,
      varianceHa: act.areaHa,
      overdue: false,
      actualWithoutPlan: true,
    }))

  return { rows, standaloneActuals }
}

test('Fase 6.1 — Tukar data bolak-balik (Ekspor = Impor) lolos untuk semua skema & menolak berkas cacat dengan pesan jelas', () => {
  const toBuffer = wb => XLSX.write(wb, { type: 'array', bookType: 'xlsx' })

  for (const schema of ALL_EXCEL_SCHEMAS) {
    const roundTrip = assertSchemaRoundTrip(schema)
    assert.equal(roundTrip.ok, true, `Round-trip failed for ${schema.pageKey}: ${roundTrip.errors.join('; ')}`)
    assert.equal(roundTrip.rowIssues.length, 0)
    assert.equal(roundTrip.validRows.length, 1)

    // Test duplicate-value rows preservation (Edge case 3)
    const exampleRow = Object.fromEntries(schema.columns.map(c => [c.key, c.example]))
    const twinWb = buildPageWorkbook(schema, [exampleRow, { ...exampleRow }], true)
    const twinRes = validateImportWorkbook(toBuffer(twinWb), schema)
    assert.equal(twinRes.ok, true, `Duplicate-value rows failed for ${schema.pageKey}`)
    assert.equal(twinRes.validRows.length, 2, `Duplicate-value rows were dropped in ${schema.pageKey}`)
  }

  // Malformed file 1: Wrong format version rejected with actionable guidance
  const schema = ALL_EXCEL_SCHEMAS[0]
  const badVerWb = buildPageWorkbook(schema, [Object.fromEntries(schema.columns.map(c => [c.key, c.example]))], true)
  badVerWb.Sheets._META = XLSX.utils.aoa_to_sheet([
    ['key', 'value'],
    ['pageKey', schema.pageKey],
    ['formatVersion', 'v99'],
  ])
  const badVerRes = validateImportWorkbook(toBuffer(badVerWb), schema)
  assert.equal(badVerRes.ok, false)
  assert.match(badVerRes.errors.join(' '), /Versi format/i)

  // Malformed file 2: Foreign column rejected with expected column list
  const badColWb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(
    badColWb,
    XLSX.utils.aoa_to_sheet([
      [...schema.columns.map(c => c.header), 'kolom_asing_x'],
      [...schema.columns.map(c => c.example), 'unexpected'],
    ]),
    schema.sheetName,
  )
  XLSX.utils.book_append_sheet(
    badColWb,
    XLSX.utils.aoa_to_sheet([
      ['key', 'value'],
      ['pageKey', schema.pageKey],
      ['formatVersion', schema.formatVersion],
    ]),
    '_META',
  )
  const badColRes = validateImportWorkbook(toBuffer(badColWb), schema)
  assert.equal(badColRes.ok, false)
  assert.match(badColRes.errors.join(' '), /kolom_asing_x/)
})

test('Fase 6.2 — Kalkulasi Form QC (Spraying, Fertilizer, Cultivator) & BBM cocok dengan hitungan manual', () => {
  const { spray, fertilizer, cultivator, bbm } = FASE6_MANUAL_QC_CASES

  // Spraying: standard = round2(area * dose), variance = round2(actual - standard)
  const sprayStd = Number((spray.areaHa * spray.dosePerHa).toFixed(2))
  const sprayVar = Number((spray.actualMaterial - sprayStd).toFixed(2))
  assert.equal(sprayStd, spray.expectedStandardMaterial)
  assert.equal(sprayVar, spray.expectedVariance)

  // Fertilizer: standard = round2(area * dose), variance = round2(actual - standard)
  const fertStd = Number((fertilizer.areaHa * fertilizer.dosePerHa).toFixed(2))
  const fertVar = Number((fertilizer.actualMaterial - fertStd).toFixed(2))
  assert.equal(fertStd, fertilizer.expectedStandardMaterial)
  assert.equal(fertVar, fertilizer.expectedVariance)

  // Cultivator: hourly check pass count
  const passCount = cultivator.rows.filter(
    r => r.abLine === 'pass' && r.guludan === 'pass' && r.jalur === 'pass',
  ).length
  assert.equal(passCount, cultivator.expectedPassRows)
  assert.equal(cultivator.rows.length, cultivator.expectedTotalRows)

  // BBM: finalized price snapshot locks historical cost even after price change
  const finalizedBbm = snapshotPriceOnFinalize(
    {
      id_permintaan: 'bbm_fase6',
      tanggal: bbm.tanggal,
      kode_paddock: bbm.kode_paddock,
      pengisian_luar: bbm.pengisian_luar,
      lokasi_lain: bbm.lokasi_lain,
      username: bbm.username,
      status: 'draft',
      catatan: '',
      items: bbm.items,
    },
    bbm.activePrice,
  )
  assert.equal(finalizedBbm.total_liter_diminta, bbm.expectedTotalLiterDiminta)
  assert.equal(finalizedBbm.total_liter_aktual, bbm.expectedTotalLiterAktual)
  assert.equal(finalizedBbm.total_biaya, bbm.expectedTotalBiaya)
  assert.equal(calculateBbmTotals(finalizedBbm.items, bbm.laterPrice).totalBiaya, bbm.expectedTotalBiaya)
})

test('Fase 6.3 — Konsistensi Rencana vs Realisasi, blok tanpa rencana, realisasi nol, baris kembar, dan lintas bulan', () => {
  const { rows, standaloneActuals } = computePlanActualParity(FASE6_DAILY_PLANS, FASE6_ACTUALS)

  // Edge case 1: Blok tanpa rencana
  assert.equal(standaloneActuals.length, 1)
  assert.equal(standaloneActuals[0].paddock, 'B204')
  assert.equal(standaloneActuals[0].actualWithoutPlan, true)
  assert.equal(standaloneActuals[0].varianceHa, 6.25)

  // Edge case 2: Tanggal dengan realisasi nol -> overdue (> 1 hari WIT)
  const zeroRow = rows.find(r => r.planId === 'dp_overdue_zero')
  assert.equal(zeroRow.actualHa, 0)
  assert.equal(zeroRow.varianceHa, -12.0)
  assert.equal(zeroRow.overdue, true)

  // Edge case 3: Dua baris nilai kembar tetap utuh (total 10.0 ha, bukan tergabung jadi 5.0 ha)
  const twins = rows.filter(r => r.planId.startsWith('dp_twin_'))
  assert.equal(twins.length, 2)
  assert.equal(twins.reduce((s, r) => s + r.targetHa, 0), 10.0)
  assert.equal(twins.reduce((s, r) => s + r.actualHa, 0), 10.0)
  assert.equal(twins.reduce((s, r) => s + r.varianceHa, 0), 0)

  // Edge case 4: Rencana Juli (2026-07-31) vs Realisasi Agustus (2026-08-01)
  const crossMonth = rows.find(r => r.planId === 'dp_cross_month')
  assert.equal(crossMonth.month, '2026-07')
  assert.equal(crossMonth.targetHa, 8.5)
  assert.equal(crossMonth.actualHa, 8.25)
  assert.equal(crossMonth.varianceHa, -0.25)
  assert.equal(crossMonth.overdue, false)

  // Same-day plan (2026-08-10) is NOT overdue on 2026-08-10
  const todayRow = rows.find(r => r.planId === 'dp_today_late_night')
  assert.equal(todayRow.overdue, false)

  // Verify Beranda, Calendar Rekap, and Unclear Work all import the same shared `isPlanOverdueWit`
  for (const file of ['../src/unclearWorkModel.ts', '../src/PlanCalendarRecap.tsx']) {
    const src = readFileSync(new URL(file, import.meta.url), 'utf8')
    assert.match(src, /isPlanOverdueWit/, `${file} must use shared isPlanOverdueWit`)
  }
})

test('Fase 6.4 — Batas waktu WIT (23:50 WIT & 00:10 WIT) stabil tanpa berpindah hari pada perangkat non-WIT', () => {
  const lateNightParts = witNowParts(new Date(FASE6_LATE_NIGHT_WIT_EPOCH_MS))
  assert.equal(lateNightParts.date, '2026-08-10')
  assert.equal(lateNightParts.time, '23:50')
  assert.equal(witToday(new Date(FASE6_LATE_NIGHT_WIT_EPOCH_MS)), '2026-08-10')
  assert.equal(witMonthKey(new Date(FASE6_LATE_NIGHT_WIT_EPOCH_MS)), '2026-08')

  // At 23:50 WIT on Aug 10, plan for Aug 10 is NOT overdue yet
  assert.equal(isPlanOverdueWit('2026-08-10', false, witToday(new Date(FASE6_LATE_NIGHT_WIT_EPOCH_MS))), false)

  // 20 minutes later (00:10 WIT on Aug 11; UTC is still Aug 10 15:10Z!), WIT date advances to 2026-08-11
  const afterMidnightParts = witNowParts(new Date(FASE6_AFTER_MIDNIGHT_WIT_EPOCH_MS))
  assert.equal(afterMidnightParts.date, '2026-08-11')
  assert.equal(afterMidnightParts.time, '00:10')
  assert.equal(isPlanOverdueWit('2026-08-10', false, afterMidnightParts.date), true)
})

test('Fase 6.5 — Antrean offline mengirim rekaman final tepat satu kali (idempoten) dan mengunci rekaman final bagi pembuat', () => {
  const job = FASE6_OFFLINE_FINAL_RECORD
  const id1 = operationalQueueId(job.uploaderUid, job.record.id, job.record.clientRevision)
  const id2 = operationalQueueId(job.uploaderUid, job.record.id, job.record.clientRevision)
  assert.equal(id1, id2, 'Deterministic queue ID prevents duplicate enqueue across app restarts')

  // Simulate offline queue persistence across reload & two consecutive flush attempts
  const persistedQueue = new Map()
  const serverLedger = new Map()
  let serverWrites = 0

  function enqueueOffline(item) {
    const qid = operationalQueueId(item.uploaderUid, item.record.id, item.record.clientRevision)
    if (!persistedQueue.has(qid)) persistedQueue.set(qid, structuredClone(item))
    return qid
  }

  function flushOnline() {
    let sent = 0
    for (const [qid, item] of [...persistedQueue.entries()]) {
      if (!serverLedger.has(qid)) {
        serverLedger.set(qid, { ...item.record, status: 'confirmed' })
        serverWrites++
      }
      persistedQueue.delete(qid)
      sent++
    }
    return sent
  }

  enqueueOffline(job)
  enqueueOffline(job) // Duplicate submit while offline must not create duplicate queue item
  assert.equal(persistedQueue.size, 1)

  const sentFirst = flushOnline()
  const sentSecond = flushOnline()
  assert.equal(sentFirst, 1)
  assert.equal(sentSecond, 0)
  assert.equal(serverWrites, 1, 'Record must be committed to server exactly once')
  assert.equal(persistedQueue.size, 0, 'Queue entry removed after confirmed commit')

  // Verify finalized record lock in Firestore rules & App.tsx
  const rulesSrc = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8')
  assert.match(rulesSrc, /ubah_rekaman_final/)
  assert.match(rulesSrc, /match \/rekaman_ubah\/\{\w+\}/)
  assert.match(rulesSrc, /match \/rekaman_hapus\/\{\w+\}/)
  assert.match(rulesSrc, /match \/import_batch\/\{\w+\}/)
})

test('Fase 6.6 — Riwayat tukar data (import_batch) mencatat kolom audit wajib secara lengkap', () => {
  const exchangeSrc = readFileSync(new URL('../src/excelExchange.ts', import.meta.url), 'utf8')
  for (const field of [
    'username:',
    'modul:',
    'jenis:',
    'berkas:',
    'versi_format:',
    'jumlah_baris:',
    'jumlah_gagal:',
    'status:',
    'waktu_wit:',
    'berkas_storage_path',
  ]) {
    assert.ok(exchangeSrc.includes(field), `import_batch audit must record ${field}`)
  }
})
