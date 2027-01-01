import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  buildNextSheetRow,
  calculateKekuranganRequest,
  calculateReturnQty,
  calculateWithdrawalSummary,
  computeWithdrawalRow,
  expandWithdrawalBatchInput,
  fillDownSheetColumn,
  formatWithdrawalWhatsappText,
  reconcileWithdrawalWithBkm,
  resolveWithdrawalLocation,
  TEMPLATE_EXPORT_HEADERS,
  toTemplateExportValues,
} from '../src/materialWithdrawalModel.mjs'
import {
  ALL_EXCEL_SCHEMAS,
  assertSchemaRoundTrip,
  SCHEMA_MATERIAL_WITHDRAWAL,
} from '../src/excelExchangeCore.mjs'
import {
  getDefaultWithdrawalPeriod,
  resolveMonthlyPlanKeysForWithdrawal,
  resolveWithdrawalPeriodRange,
} from '../src/materialWithdrawalPeriod.mjs'

const readRepo = rel => readFileSync(new URL('../' + rel, import.meta.url), 'utf8')

test('Kekurangan Request & signed Return formulas match Product Owner specification', () => {
  assert.equal(calculateKekuranganRequest(40, 35), 5)
  assert.equal(calculateKekuranganRequest(40, 40), 0)
  assert.equal(calculateKekuranganRequest(40, 45), 0)

  // Signed Return = Qty Diambil - Pemakaian Material (displays negative numbers)
  assert.equal(calculateReturnQty(35, 32), 3)
  assert.equal(calculateReturnQty(35, 35), 0)
  assert.equal(calculateReturnQty(35, 38.5), -3.5)
})

test('resolveWithdrawalLocation recognizes Master Paddock and allows manual Luar Paddock', () => {
  const paddocks = ['A01', 'B12', 'C05']
  assert.deepEqual(resolveWithdrawalLocation('a01', paddocks), {
    lokasi: 'A01',
    kodePaddock: 'A01',
    luarPaddock: false,
  })
  assert.deepEqual(resolveWithdrawalLocation('Gudang Pembibitan', paddocks), {
    lokasi: 'Gudang Pembibitan',
    kodePaddock: '',
    luarPaddock: true,
  })
})

test('100% BKM reconciliation aggregates sourceOrigin BKM across dates/shifts and ignores non-BKM & deleted rows', () => {
  const bkmActualRecords = [
    {
      id: 'dr-bkm-1',
      sourceOrigin: 'BKM',
      bkmDocId: 'bkm-doc-1',
      bkmNumber: 'BKM-2026-001',
      date: '2026-12-15',
      shift: '1',
      woNumber: 'WO-2026-1201',
      pid: 'A01',
      activity: 'SPRAYING',
      actualAreaHa: 6.5,
      foreman: 'Mandor Budi',
      updatedBy: 'admin_a',
      status: 'final',
      deleted: false,
      materials: [
        { material: 'Roundup 486 SL', totalMaterial: 13, unit: 'L' },
        { material: 'Agristick', totalMaterial: 1.5, unit: 'L' },
      ],
    },
    {
      id: 'dr-bkm-2',
      sourceOrigin: 'BKM',
      bkmDocId: 'bkm-doc-2',
      bkmNumber: 'BKM-2026-002',
      date: '2026-12-16',
      shift: '2',
      woNumber: 'WO-2026-1201',
      pid: 'A01',
      activity: 'SPRAYING',
      actualAreaHa: 5.5,
      foreman: '', // Empty foreman -> falls back to updatedBy
      updatedBy: 'admin_b',
      status: 'final',
      deleted: false,
      materials: [
        { material: 'roundup 486 sl', totalMaterial: 14.5, unit: 'L' }, // Case-insensitive
      ],
    },
    {
      id: 'dr-bkm-deleted',
      sourceOrigin: 'BKM',
      date: '2026-12-16',
      woNumber: 'WO-2026-1201',
      pid: 'A01',
      actualAreaHa: 10,
      foreman: 'Mandor Hapus',
      deleted: true,
      materials: [{ material: 'Roundup 486 SL', totalMaterial: 99, unit: 'L' }],
    },
    {
      id: 'dr-bkm-archived',
      sourceOrigin: 'BKM',
      date: '2026-12-16',
      woNumber: 'WO-2026-1201',
      pid: 'A01',
      actualAreaHa: 5,
      foreman: 'Mandor Arsip',
      archived: true,
      materials: [{ material: 'Roundup 486 SL', totalMaterial: 50, unit: 'L' }],
    },
    {
      id: 'dr-bkm-status-deleted',
      sourceOrigin: 'BKM',
      date: '2026-12-16',
      woNumber: 'WO-2026-1201',
      pid: 'A01',
      actualAreaHa: 4,
      foreman: 'Mandor Status',
      status: 'deleted',
      materials: [{ material: 'Roundup 486 SL', totalMaterial: 40, unit: 'L' }],
    },
    {
      id: 'dr-non-bkm-qc',
      sourceOrigin: 'QC',
      date: '2026-12-15',
      woNumber: 'WO-2026-1201',
      pid: 'A01',
      actualAreaHa: 20,
      foreman: 'Should Ignore QC',
      materials: [{ material: 'Roundup 486 SL', totalMaterial: 200, unit: 'L' }],
    },
    {
      id: 'dr-non-bkm-web',
      sourceOrigin: 'WEB',
      date: '2026-12-15',
      woNumber: 'WO-2026-1201',
      pid: 'A01',
      actualAreaHa: 12,
      foreman: 'Should Ignore Web',
      materials: [{ material: 'Roundup 486 SL', totalMaterial: 120, unit: 'L' }],
    },
    {
      id: 'dr-no-origin',
      date: '2026-12-15',
      woNumber: 'WO-2026-1201',
      pid: 'A01',
      actualAreaHa: 8,
      foreman: 'Should Ignore Missing Origin',
      materials: [{ material: 'Roundup 486 SL', totalMaterial: 80, unit: 'L' }],
    },
  ]

  const roundup = computeWithdrawalRow(
    {
      id: 'mw-1',
      tanggal: '2026-12-15',
      namaMaterial: 'Roundup 486 SL',
      kemasan: 'Jerigen 20L',
      uom: 'L',
      qtyRequest: 30,
      qtyDiambil: 25,
      luasPlan: 12,
      aktivitas: 'SPRAYING',
      lokasi: 'A01',
      kodePaddock: 'A01',
      luarPaddock: false,
      nomorWo: 'WO-2026-1201',
      noYonyouReqF1: 'F1-001',
      status: 'Belum',
      keterangan: '',
    },
    bkmActualRecords,
  )

  assert.equal(roundup.kekuranganRequest, 5)
  assert.equal(roundup.pemakaianMaterial, 27.5)
  assert.equal(roundup.returnQty, -2.5) // Signed negative Return preserved!
  assert.equal(roundup.luasHasil, 12)
  assert.equal(roundup.pic, 'Mandor Budi, admin_b')
  assert.equal(roundup.bkmLink.matchedBkmCount, 2)
  assert.equal(roundup.bkmLink.matchBasis, 'wo_pid')
  assert.equal(roundup.bkmLink.matchedBkmDetails[0].bkmNumber, 'BKM-2026-001')
  assert.equal(roundup.bkmLink.matchedBkmDetails[1].shift, '2')

  const adjuvant = reconcileWithdrawalWithBkm(
    { tanggal: '2026-12-15', namaMaterial: 'Agristick', nomorWo: 'WO-2026-1201' },
    bkmActualRecords,
  )
  assert.equal(adjuvant.matchBasis, 'wo')
  assert.equal(adjuvant.pemakaianMaterial, 1.5)
  assert.equal(adjuvant.luasHasil, 6.5)
  assert.equal(adjuvant.pic, 'Mandor Budi')
})

test('BKM PIC resolution prioritizes foreman, falls back to updatedBy/createdBy/inputtedBy, and deduplicates', () => {
  const records = [
    {
      id: 'pic-1',
      sourceOrigin: 'BKM',
      date: '2026-12-15',
      woNumber: 'WO-PIC',
      pid: 'A01',
      actualAreaHa: 2,
      foreman: 'Mandor Budi',
      updatedBy: 'admin_a',
      materials: [{ material: 'Urea', totalMaterial: 100 }],
    },
    {
      id: 'pic-2',
      sourceOrigin: 'BKM',
      date: '2026-12-16',
      woNumber: 'WO-PIC',
      pid: 'A01',
      actualAreaHa: 2,
      foreman: '   ',
      updatedBy: 'admin_b',
      createdBy: 'creator_b',
      materials: [{ material: 'Urea', totalMaterial: 100 }],
    },
    {
      id: 'pic-3',
      sourceOrigin: 'BKM',
      date: '2026-12-17',
      woNumber: 'WO-PIC',
      pid: 'A01',
      actualAreaHa: 1,
      foreman: '',
      updatedBy: '',
      createdBy: 'creator_c',
      inputtedBy: 'inputter_c',
      materials: [{ material: 'Urea', totalMaterial: 50 }],
    },
    {
      id: 'pic-4',
      sourceOrigin: 'BKM',
      date: '2026-12-18',
      woNumber: 'WO-PIC',
      pid: 'A01',
      actualAreaHa: 1,
      foreman: 'mandor budi', // Duplicate ignoring case
      materials: [{ material: 'Urea', totalMaterial: 50 }],
    },
    {
      id: 'pic-5',
      sourceOrigin: 'BKM',
      date: '2026-12-19',
      woNumber: 'WO-PIC',
      pid: 'A01',
      actualAreaHa: 1,
      foreman: '',
      updatedBy: '',
      createdBy: '',
      inputtedBy: 'inputter_d',
      materials: [{ material: 'Urea', totalMaterial: 25 }],
    },
  ]

  const res = reconcileWithdrawalWithBkm(
    { nomorWo: 'WO-PIC', lokasi: 'A01', kodePaddock: 'A01', namaMaterial: 'Urea' },
    records,
  )
  assert.equal(res.pic, 'Mandor Budi, admin_b, creator_c, inputter_d')
  assert.equal(res.pemakaianMaterial, 325)
  assert.equal(res.luasHasil, 7)
})

test('1 Nomor WO covering multiple PIDs reconciles per WO + PID without double-counting, with fallback & single-area per doc', () => {
  const bkmActualRecords = [
    {
      id: 'bkm-a01-d1',
      sourceOrigin: 'BKM',
      date: '2026-12-15',
      woNumber: 'WO-SHARED-01',
      pid: 'A01',
      actualAreaHa: 5,
      foreman: 'Mandor 1',
      // 2 entries of the same material in ONE doc -> sum totalMaterial (4 + 6 = 10), count actualAreaHa ONCE (5)
      materials: [
        { material: 'Roundup 486 SL', totalMaterial: 4 },
        { material: 'ROUNDUP 486 SL', totalMaterial: 6 },
      ],
    },
    {
      id: 'bkm-a01-d2',
      sourceOrigin: 'BKM',
      date: '2026-12-16',
      woNumber: 'WO-SHARED-01',
      pid: 'A01',
      actualAreaHa: 3,
      foreman: 'Mandor 2',
      materials: [{ material: 'Roundup 486 SL', totalMaterial: 6 }],
    },
    {
      id: 'bkm-a02-d1',
      sourceOrigin: 'BKM',
      date: '2026-12-15',
      woNumber: 'WO-SHARED-01',
      pid: 'A02',
      actualAreaHa: 7,
      foreman: 'Mandor 3',
      materials: [{ material: 'Roundup 486 SL', totalMaterial: 14 }],
    },
    {
      id: 'bkm-no-wo',
      sourceOrigin: 'BKM',
      date: '2026-12-18',
      woNumber: '',
      pid: 'D04',
      actualAreaHa: 3.2,
      foreman: 'Mandor D04',
      materials: [{ material: 'Ally 20 WDG', totalMaterial: 0.4 }],
    },
  ]

  // A01 gets only A01 across both dates (10 + 6 = 16 L, 5 + 3 = 8 Ha — area NOT doubled for 2 material rows)
  const rA01 = reconcileWithdrawalWithBkm(
    { tanggal: '2026-12-15', nomorWo: 'WO-SHARED-01', lokasi: 'A01', kodePaddock: 'A01', namaMaterial: 'Roundup 486 SL' },
    bkmActualRecords,
  )
  assert.equal(rA01.matchBasis, 'wo_pid')
  assert.equal(rA01.pemakaianMaterial, 16)
  assert.equal(rA01.luasHasil, 8)
  assert.equal(rA01.pic, 'Mandor 1, Mandor 2')

  // A02 gets only A02 (14 L, 7 Ha)
  const rA02 = reconcileWithdrawalWithBkm(
    { tanggal: '2026-12-15', nomorWo: 'WO-SHARED-01', lokasi: 'A02', kodePaddock: 'A02', namaMaterial: 'Roundup 486 SL' },
    bkmActualRecords,
  )
  assert.equal(rA02.matchBasis, 'wo_pid')
  assert.equal(rA02.pemakaianMaterial, 14)
  assert.equal(rA02.luasHasil, 7)
  assert.equal(rA02.pic, 'Mandor 3')

  // A03 (specific paddock with no BKM yet) stays 0 and NEVER steals A01/A02 usage
  const rA03 = reconcileWithdrawalWithBkm(
    { tanggal: '2026-12-15', nomorWo: 'WO-SHARED-01', lokasi: 'A03', kodePaddock: 'A03', luarPaddock: false, namaMaterial: 'Roundup 486 SL' },
    bkmActualRecords,
  )
  assert.equal(rA03.matchBasis, 'wo_pid')
  assert.equal(rA03.pemakaianMaterial, 0)
  assert.equal(rA03.luasHasil, 0)

  // Manual "Luar Paddock" label falls back to WO total when no BKM PID matches the manual label
  const rManual = reconcileWithdrawalWithBkm(
    { tanggal: '2026-12-15', nomorWo: 'WO-SHARED-01', lokasi: 'Blok Gabungan', kodePaddock: '', luarPaddock: true, namaMaterial: 'Roundup 486 SL' },
    bkmActualRecords,
  )
  assert.equal(rManual.matchBasis, 'wo')
  assert.equal(rManual.pemakaianMaterial, 30)
  assert.equal(rManual.luasHasil, 15)

  // Signed negative Return check (qtyDiambil 20 - pemakaian 35 = -15)
  const rNeg = computeWithdrawalRow(
    {
      id: 'mw-neg',
      tanggal: '2026-12-15',
      namaMaterial: 'Roundup 486 SL',
      kemasan: 'Jerigen 20L',
      uom: 'L',
      qtyRequest: 20,
      qtyDiambil: 20,
      luasPlan: 10,
      aktivitas: 'SPRAYING',
      lokasi: '',
      kodePaddock: '',
      luarPaddock: false,
      nomorWo: 'WO-NEG',
      noYonyouReqF1: 'F1-NEG',
      status: 'Belum',
      keterangan: '',
    },
    [{
      id: 'bkm-neg',
      sourceOrigin: 'BKM',
      date: '2026-12-15',
      woNumber: 'WO-NEG',
      pid: 'Z01',
      actualAreaHa: 10,
      foreman: 'Mandor Z',
      materials: [{ material: 'Roundup 486 SL', totalMaterial: 35 }],
    }],
  )
  assert.equal(rNeg.returnQty, -15)

  // Fallback when WO is empty: matches Tanggal + Lokasi + Material
  const fallback = reconcileWithdrawalWithBkm(
    { tanggal: '2026-12-18', namaMaterial: 'Ally 20 WDG', nomorWo: '', lokasi: 'D04', kodePaddock: 'D04' },
    bkmActualRecords,
  )
  assert.equal(fallback.matchBasis, 'date_location')
  assert.equal(fallback.pemakaianMaterial, 0.4)
  assert.equal(fallback.luasHasil, 3.2)
  assert.equal(fallback.pic, 'Mandor D04')
})

test('1 Tanggal + 1 No. Yonyou Req F1 supports multiple WOs, multiple PIDs (incl. Luar Paddock), and multiple Materials', () => {
  const expanded = expandWithdrawalBatchInput(
    {
      tanggal: '2026-12-15',
      noYonyouReqF1: 'F1-2026-088',
      status: 'Belum',
      keterangan: 'Slip pagi gabungan',
    },
    [
      // WO-1 on PID A01 (Material 1)
      { nomorWo: 'WO-2026-1201', lokasi: 'A01', aktivitas: 'SPRAYING HERBISIDA', luasPlan: 8, namaMaterial: 'Roundup 486 SL', kemasan: 'Jerigen 20L', uom: 'L', qtyRequest: 20, qtyDiambil: 20 },
      // Same WO-1 on PID A02 (1 WO -> banyak PID)
      { nomorWo: 'WO-2026-1201', lokasi: 'A02', aktivitas: 'SPRAYING HERBISIDA', luasPlan: 7.5, namaMaterial: 'Roundup 486 SL', kemasan: 'Jerigen 20L', uom: 'L', qtyRequest: 18, qtyDiambil: 15 },
      // Different WO-2 on manual Luar Paddock with different Material & Status
      { nomorWo: 'WO-2026-1299', lokasi: 'Nursery Timur', aktivitas: 'FERTILIZING', luasPlan: 4, namaMaterial: 'Urea', kemasan: 'Zak 50kg', uom: 'kg', qtyRequest: 200, qtyDiambil: 200, status: 'Selesai', keterangan: 'Khusus pembibitan' },
    ],
    ['A01', 'A02', 'B02'],
    { uid: 'uid-1', username: 'asisten_1' },
  )

  assert.equal(expanded.ok, true)
  assert.equal(expanded.docs.length, 3)
  assert.equal(new Set(expanded.docs.map(d => d.batchGroupId)).size, 1)
  assert.equal(new Set(expanded.docs.map(d => d.noYonyouReqF1)).size, 1)
  assert.equal(expanded.docs[0].nomorWo, 'WO-2026-1201')
  assert.equal(expanded.docs[0].lokasi, 'A01')
  assert.equal(expanded.docs[0].luarPaddock, false)
  assert.equal(expanded.docs[1].nomorWo, 'WO-2026-1201')
  assert.equal(expanded.docs[1].lokasi, 'A02')
  assert.equal(expanded.docs[1].kekuranganRequest, 3)
  assert.equal(expanded.docs[2].nomorWo, 'WO-2026-1299')
  assert.equal(expanded.docs[2].lokasi, 'Nursery Timur')
  assert.equal(expanded.docs[2].luarPaddock, true)
  assert.equal(expanded.docs[2].status, 'Selesai')
  assert.equal(expanded.docs[2].keterangan, 'Khusus pembibitan')
})

test('19-column template headers, schema round-trip, summary, and WhatsApp formatter are valid', () => {
  assert.equal(TEMPLATE_EXPORT_HEADERS.length, 19)
  assert.deepEqual([...TEMPLATE_EXPORT_HEADERS], [
    'TANGGAL', 'NAMA MATERIAL', 'KEMASAN', 'UOM', 'QTY REQUEST', 'QTY DIAMBIL',
    'KEKURANGAN REQUEST', 'Return', 'UOM', 'Luas Plan', 'AKTIVITAS', 'LOKASI',
    'NOMOR WO', 'NO. YONYOU REQ F1', 'STATUS', 'PIC', 'KETERANGAN',
    'PEMAKAIAN MATERIAL', 'Luas Hasil',
  ])

  assert.ok(ALL_EXCEL_SCHEMAS.some(s => s.pageKey === 'pengambilan_material'))
  const roundTrip = assertSchemaRoundTrip(SCHEMA_MATERIAL_WITHDRAWAL)
  assert.equal(roundTrip.ok, true)

  const sample = computeWithdrawalRow({
    id: 'mw-x',
    tanggal: '2026-12-15',
    namaMaterial: 'Roundup 486 SL',
    kemasan: 'Jerigen 20L',
    uom: 'L',
    qtyRequest: 20,
    qtyDiambil: 15,
    luasPlan: 10,
    aktivitas: 'SPRAYING',
    lokasi: 'A01',
    kodePaddock: 'A01',
    luarPaddock: false,
    nomorWo: 'WO-1',
    noYonyouReqF1: 'F1-1',
    status: 'Belum',
    keterangan: 'Catatan',
  }, [])
  const exported = toTemplateExportValues(sample)
  assert.equal(exported.length, 19)
  assert.equal(exported[3], 'L')
  assert.equal(exported[8], 'L')

  const sum = calculateWithdrawalSummary([sample])
  assert.equal(sum.totalRows, 1)
  assert.equal(sum.totalKekurangan, 5)
  assert.equal(sum.totalReturn, 15)

  const wa = formatWithdrawalWhatsappText([sample])
  assert.match(wa, /REKAP PENGAMBILAN MATERIAL/)
  assert.match(wa, /Roundup 486 SL/)
  assert.match(wa, /Pakai BKM:/)
  assert.match(wa, /PIC BKM:/)
})

test('Permission catalog, Firestore rules, navigation, and portal wiring are complete', () => {
  const accessSrc = readRepo('src/accessControl.ts')
  const rulesSrc = readRepo('firestore.rules')
  const navSrc = readRepo('src/navigationMap.ts')
  const portalSrc = readRepo('src/NativeSidebarPortal.tsx')
  const offlineSrc = readRepo('src/OfflinePortal.tsx')

  assert.match(accessSrc, /'data_material_withdrawal'/)
  assert.match(rulesSrc, /'data_material_withdrawal'/)
  assert.match(rulesSrc, /match \/material_withdrawals\/\{docId\}/)
  assert.match(rulesSrc, /match \/material_withdrawals\/\{docId\}[\s\S]*allow delete: if false;/)
  assert.match(navSrc, /id: 'material-withdrawal'/)
  assert.match(portalSrc, /MaterialWithdrawalWorkspace/)
  assert.match(offlineSrc, /MaterialWithdrawalWorkspace/)

  const cssSrc = readRepo('src/material-withdrawal-modern.css')
  assert.match(cssSrc, /\.material-withdrawal-workspace\s*\{[\s\S]*grid-template-columns:\s*minmax\(0,\s*1fr\)/)
  assert.match(cssSrc, /\.mw-panel-stack\s*\{[\s\S]*grid-template-columns:\s*minmax\(0,\s*1fr\)/)
  assert.match(cssSrc, /\.mw-table-panel\s*\{[\s\S]*min-width:\s*0/)
  assert.match(cssSrc, /\.mw-table-wrap\s*\{[\s\S]*overflow-x:\s*auto/)
  assert.match(cssSrc, /\.mw-sheet-wrap\s*\{[\s\S]*overflow-x:\s*auto/)
})

test('MaterialWithdrawalWorkspace reads daily_reports filtered by sourceOrigin BKM and date bounds, and never reads qc_records', () => {
  const wsSrc = readRepo('src/MaterialWithdrawalWorkspace.tsx')
  assert.match(wsSrc, /where\('sourceOrigin',\s*'==',\s*'BKM'\)/)
  assert.match(wsSrc, /where\('date',\s*'>=',\s*targetRange\.bkmFromDate\)/)
  assert.match(wsSrc, /where\('date',\s*'<=',\s*targetRange\.bkmToDate\)/)
  assert.match(wsSrc, /query\(collection\(db,\s*'daily_reports'\),\s*\.\.\.bkmConstraints\)/)
  assert.doesNotMatch(wsSrc, /'qc_records'/)
  assert.doesNotMatch(wsSrc, /reconcileWithdrawalWithQc/)
})

test('Excel fillDownSheetColumn and buildNextSheetRow simplify same Tanggal, No. Yonyou, No. WO, and Material entry', () => {
  const rows = [
    { tanggal: '2026-12-15', noYonyouReqF1: 'F1-01', nomorWo: 'WO-1', namaMaterial: 'Roundup 486 SL', uom: 'L', materialId: 'm1' },
    { tanggal: '', noYonyouReqF1: '', nomorWo: '', namaMaterial: '', uom: '', materialId: '' },
    { tanggal: '', noYonyouReqF1: '', nomorWo: 'WO-2', namaMaterial: '', uom: '', materialId: '' },
  ]

  // Fill down from row above into empty cells
  const filledWo = fillDownSheetColumn(rows, 'nomorWo')
  assert.deepEqual(filledWo.map(r => r.nomorWo), ['WO-1', 'WO-1', 'WO-2'])

  // Fill down material also carries uom & materialId
  const filledMat = fillDownSheetColumn(rows, 'namaMaterial')
  assert.deepEqual(filledMat.map(r => r.namaMaterial), ['Roundup 486 SL', 'Roundup 486 SL', 'Roundup 486 SL'])
  assert.deepEqual(filledMat.map(r => r.uom), ['L', 'L', 'L'])
  assert.deepEqual(filledMat.map(r => r.materialId), ['m1', 'm1', 'm1'])

  // Explicit quick-fill applies to all rows
  const appliedYonyou = fillDownSheetColumn(rows, 'noYonyouReqF1', { value: 'F1-99' })
  assert.deepEqual(appliedYonyou.map(r => r.noYonyouReqF1), ['F1-99', 'F1-99', 'F1-99'])

  // Sticky auto-copy carries only checked fields when adding next row
  const nextRow = buildNextSheetRow(
    { tanggal: '2026-12-15', noYonyouReqF1: 'F1-01', nomorWo: 'WO-1', aktivitas: 'SPRAYING', namaMaterial: 'Roundup 486 SL', uom: 'L', kemasan: 'Jerigen 20L', status: 'Belum' },
    { tanggal: true, noYonyouReqF1: true, nomorWo: true, namaMaterial: false },
  )
  assert.equal(nextRow.tanggal, '2026-12-15')
  assert.equal(nextRow.noYonyouReqF1, 'F1-01')
  assert.equal(nextRow.nomorWo, 'WO-1')
  assert.equal(nextRow.aktivitas, 'SPRAYING')
  assert.equal(nextRow.namaMaterial, '')
})

test('Pengambilan Material keeps headers sticky on list table, Excel input grid, mobile, and portal root', () => {
  const mwCss = readRepo('src/material-withdrawal-modern.css')
  const mobileCss = readRepo('src/ui-mobile.css')
  const sidebarCss = readRepo('src/native-sidebar.css')

  assert.match(mwCss, /\.mw-table-wrap\s*\{[\s\S]*overflow-x:\s*auto[\s\S]*overflow-y:\s*auto[\s\S]*max-height:/)
  assert.match(mwCss, /\.mw-sheet-wrap\s*\{[\s\S]*overflow-x:\s*auto[\s\S]*overflow-y:\s*auto[\s\S]*max-height:/)
  assert.match(mwCss, /\.mw-table\s*\{[\s\S]*border-collapse:\s*separate/)
  assert.match(mwCss, /\.mw-sheet-table\s*\{[\s\S]*border-collapse:\s*separate/)
  assert.match(mwCss, /\.mw-table thead th\s*\{[\s\S]*position:\s*sticky[\s\S]*top:\s*0/)
  assert.match(mwCss, /\.mw-sheet-table thead th\s*\{[\s\S]*position:\s*sticky[\s\S]*top:\s*0/)
  assert.match(mwCss, /\.mw-sheet-table thead th\.mw-col-idx\s*\{[\s\S]*position:\s*sticky[\s\S]*top:\s*0[\s\S]*left:\s*0/)
  assert.match(mobileCss, /@media \(max-width:\s*799px\)[\s\S]*\.material-withdrawal-workspace \.mw-table-wrap\s*\{[\s\S]*max-height:/)
  assert.match(mobileCss, /@media \(max-width:\s*799px\)[\s\S]*\.material-withdrawal-workspace \.mw-sheet-wrap\s*\{[\s\S]*max-height:/)
  assert.match(sidebarCss, /html,\s*body,\s*#root\s*\{[\s\S]*overflow-x:\s*clip/)
})

test('materialWithdrawalPeriod resolves WIT default month/year, leap Feb, full year, ALL, and cross-year monthly_plans keys', () => {
  assert.deepEqual(getDefaultWithdrawalPeriod('2027-01-01'), { year: '2027', month: '01' })

  const jan = resolveWithdrawalPeriodRange({ year: '2027', month: '01' })
  assert.equal(jan.fromDate, '2027-01-01')
  assert.equal(jan.toDate, '2027-01-31')
  assert.equal(jan.bkmFromDate, '2027-01-01')
  assert.equal(jan.bkmToDate, '2027-02-14')
  assert.equal(jan.monthKey, '2027-01')
  assert.equal(jan.prevMonthKey, '2026-12')
  assert.equal(jan.cacheKeySuffix, '2027-01')
  assert.equal(jan.label, 'Januari 2027')

  const febLeap = resolveWithdrawalPeriodRange({ year: '2024', month: '02' })
  assert.equal(febLeap.fromDate, '2024-02-01')
  assert.equal(febLeap.toDate, '2024-02-29')
  assert.equal(febLeap.bkmToDate, '2024-03-14')

  const fullYear = resolveWithdrawalPeriodRange({ year: '2026', month: 'ALL' })
  assert.equal(fullYear.fromDate, '2026-01-01')
  assert.equal(fullYear.toDate, '2026-12-31')
  assert.equal(fullYear.bkmToDate, '2027-01-14')
  assert.equal(fullYear.cacheKeySuffix, '2026-ALL')

  const all = resolveWithdrawalPeriodRange({ year: 'ALL', month: 'ALL' })
  assert.equal(all.fromDate, null)
  assert.equal(all.toDate, null)
  assert.equal(all.bkmFromDate, null)
  assert.equal(all.bkmToDate, null)
  assert.equal(all.cacheKeySuffix, 'ALL')
  assert.equal(all.label, 'Semua Periode')

  assert.deepEqual(
    resolveMonthlyPlanKeysForWithdrawal({ year: '2027', month: '01' }, '2027-01-01'),
    ['2027-01', '2026-12'],
  )
  assert.deepEqual(
    resolveMonthlyPlanKeysForWithdrawal({ year: 'ALL', month: 'ALL' }, '2027-01-15', ['2026-12', '2026-11']),
    ['2027-01', '2026-12', '2026-11'],
  )
})

test('Pengambilan Material scopes material_withdrawals by tanggal and lazy-loads month-scoped monthly_plans only on form tab', () => {
  const fsSrc = readRepo('src/materialWithdrawalFirestore.ts')
  assert.match(fsSrc, /where\('tanggal',\s*'>=',\s*options\.fromDate\)/)
  assert.match(fsSrc, /where\('tanggal',\s*'<=',\s*options\.toDate\)/)

  const wsSrc = readRepo('src/MaterialWithdrawalWorkspace.tsx')
  assert.doesNotMatch(wsSrc, /query\(collection\(db,\s*'monthly_plans'\)\)/)
  assert.match(wsSrc, /if \(tab !== 'form' \|\| !firestoreDb \|\| !formPlanMonthsKey\) return/)
  assert.match(wsSrc, /query\(collection\(db,\s*'monthly_plans'\),\s*where\('monthKey',\s*'in',\s*monthKeys\)\)/)
  assert.match(wsSrc, /type="month"/)
  assert.match(wsSrc, /aria-label="Filter Periode Bulan dan Tahun"/)
  assert.match(wsSrc, /Bulan Ini/)
  assert.match(wsSrc, /Semua Periode/)
  assert.match(wsSrc, /mw-filter-row-primary/)
  assert.match(wsSrc, /mw-filter-row-secondary/)
  assert.match(wsSrc, /mw-reset-icon-btn/)
  assert.match(wsSrc, /aria-label="Reset Filter"/)

  const cssSrc = readRepo('src/material-withdrawal-modern.css')
  assert.match(cssSrc, /\.mw-kpi-grid\s*\{[\s\S]*grid-template-columns:\s*repeat\(6,\s*minmax\(0,\s*1fr\)\)/)
  assert.match(cssSrc, /\.mw-filter-row-primary\s*\{/)
  assert.match(cssSrc, /\.mw-reset-icon-btn\s*\{/)

  const mobileCss = readRepo('src/ui-mobile.css')
  assert.match(mobileCss, /\.material-withdrawal-workspace \.mw-kpi-grid\s*\{[\s\S]*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/)
  assert.match(mobileCss, /\.material-withdrawal-workspace \.mw-filter-row-primary\s*\{/)

  assert.doesNotMatch(wsSrc, /mw-sheet-subrow/)
  assert.doesNotMatch(wsSrc, /mw-wo-pids-inline/)
  assert.match(wsSrc, /<datalist id="mw-wo-list">/)
  assert.match(wsSrc, /mw-wo-pids-/)
  assert.match(wsSrc, /handleRowLocationChange/)
})
