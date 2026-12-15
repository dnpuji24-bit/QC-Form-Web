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
  reconcileWithdrawalWithQc,
  resolveWithdrawalLocation,
  TEMPLATE_EXPORT_HEADERS,
  toTemplateExportValues,
} from '../src/materialWithdrawalModel.mjs'
import {
  ALL_EXCEL_SCHEMAS,
  assertSchemaRoundTrip,
  SCHEMA_MATERIAL_WITHDRAWAL,
} from '../src/excelExchangeCore.mjs'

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

test('Option A QC reconciliation aggregates Spray (pesticide + adjuvant) across dates by WO + Material', () => {
  const qcRecords = [
    {
      id: 'qc-1',
      formType: 'spray',
      date: '2026-12-15',
      woNumber: 'WO-2026-1201',
      paddock: 'A01',
      unit: 'Boom',
      noUnit: 'BS-01',
      actualAreaHa: 6.5,
      pesticide1: 'Roundup 486 SL',
      actUsagePesticide1: 13,
      adjuvant: 'Agristick',
      actUsageAdjuvant: 1.5,
      inputtedBy: 'budi_mandor',
      saveType: 'uploaded',
    },
    {
      id: 'qc-2',
      formType: 'spray',
      date: '2026-12-16', // Different date, same WO!
      woNumber: 'WO-2026-1201',
      paddock: 'A01',
      unit: 'Boom',
      noUnit: 'BS-02',
      actualAreaHa: 5.5,
      pesticide2: 'roundup 486 sl', // Case-insensitive
      actUsagePesticide2: 14.5,
      inputtedBy: 'andi_mandor',
      saveType: 'ready',
    },
    {
      id: 'qc-deleted',
      formType: 'spray',
      date: '2026-12-16',
      woNumber: 'WO-2026-1201',
      paddock: 'A01',
      actualAreaHa: 10,
      pesticide1: 'Roundup 486 SL',
      actUsagePesticide1: 99,
      deleted: true,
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
    qcRecords,
  )

  assert.equal(roundup.kekuranganRequest, 5)
  assert.equal(roundup.pemakaianMaterial, 27.5)
  assert.equal(roundup.returnQty, -2.5) // Negative return preserved!
  assert.equal(roundup.luasHasil, 12)
  assert.equal(roundup.pic, 'budi_mandor, andi_mandor')
  assert.equal(roundup.qcLink.matchedQcCount, 2)
  assert.equal(roundup.qcLink.matchBasis, 'wo_pid')

  const adjuvant = reconcileWithdrawalWithQc(
    { tanggal: '2026-12-15', namaMaterial: 'Agristick', nomorWo: 'WO-2026-1201' },
    qcRecords,
  )
  assert.equal(adjuvant.matchBasis, 'wo')
  assert.equal(adjuvant.pemakaianMaterial, 1.5)
  assert.equal(adjuvant.luasHasil, 6.5)
  assert.equal(adjuvant.pic, 'budi_mandor')
})

test('1 Nomor WO covering multiple PIDs reconciles per WO + PID without double-counting across PIDs', () => {
  const qcRecords = [
    {
      id: 'qc-a01-d1',
      formType: 'spray',
      date: '2026-12-15',
      woNumber: 'WO-SHARED-01',
      paddock: 'A01',
      actualAreaHa: 5,
      pesticide1: 'Roundup 486 SL',
      actUsagePesticide1: 10,
      inputtedBy: 'mandor_1',
    },
    {
      id: 'qc-a01-d2',
      formType: 'spray',
      date: '2026-12-16',
      woNumber: 'WO-SHARED-01',
      paddock: 'A01',
      actualAreaHa: 3,
      pesticide1: 'Roundup 486 SL',
      actUsagePesticide1: 6,
      inputtedBy: 'mandor_2',
    },
    {
      id: 'qc-a02-d1',
      formType: 'spray',
      date: '2026-12-15',
      woNumber: 'WO-SHARED-01',
      paddock: 'A02',
      actualAreaHa: 7,
      pesticide1: 'Roundup 486 SL',
      actUsagePesticide1: 14,
      inputtedBy: 'mandor_3',
    },
  ]

  // A01 gets only A01 across both dates (10 + 6 = 16 L, 5 + 3 = 8 Ha)
  const rA01 = reconcileWithdrawalWithQc(
    { tanggal: '2026-12-15', nomorWo: 'WO-SHARED-01', lokasi: 'A01', kodePaddock: 'A01', namaMaterial: 'Roundup 486 SL' },
    qcRecords,
  )
  assert.equal(rA01.matchBasis, 'wo_pid')
  assert.equal(rA01.pemakaianMaterial, 16)
  assert.equal(rA01.luasHasil, 8)
  assert.equal(rA01.pic, 'mandor_1, mandor_2')

  // A02 gets only A02 (14 L, 7 Ha)
  const rA02 = reconcileWithdrawalWithQc(
    { tanggal: '2026-12-15', nomorWo: 'WO-SHARED-01', lokasi: 'A02', kodePaddock: 'A02', namaMaterial: 'Roundup 486 SL' },
    qcRecords,
  )
  assert.equal(rA02.matchBasis, 'wo_pid')
  assert.equal(rA02.pemakaianMaterial, 14)
  assert.equal(rA02.luasHasil, 7)
  assert.equal(rA02.pic, 'mandor_3')

  // A03 (specific paddock with no QC yet) stays 0 and NEVER steals A01/A02 usage!
  const rA03 = reconcileWithdrawalWithQc(
    { tanggal: '2026-12-15', nomorWo: 'WO-SHARED-01', lokasi: 'A03', kodePaddock: 'A03', luarPaddock: false, namaMaterial: 'Roundup 486 SL' },
    qcRecords,
  )
  assert.equal(rA03.matchBasis, 'wo_pid')
  assert.equal(rA03.pemakaianMaterial, 0)
  assert.equal(rA03.luasHasil, 0)

  // Manual "Luar Paddock" label falls back to WO total when no QC PID matches the manual label
  const rManual = reconcileWithdrawalWithQc(
    { tanggal: '2026-12-15', nomorWo: 'WO-SHARED-01', lokasi: 'Blok Gabungan', kodePaddock: '', luarPaddock: true, namaMaterial: 'Roundup 486 SL' },
    qcRecords,
  )
  assert.equal(rManual.matchBasis, 'wo')
  assert.equal(rManual.pemakaianMaterial, 30)
  assert.equal(rManual.luasHasil, 15)
})

test('Option A QC reconciliation supports Fertilizer fillings & Multi-Paddock allocations + Date/Location fallback', () => {
  const qcRecords = [
    {
      id: 'qc-fert-1',
      formType: 'fertilizer',
      date: '2026-12-15',
      woNumber: 'WO-FERT-09',
      paddock: 'B02',
      inputtedBy: 'mandor_pupuk',
      pengisianList: [
        { jenisPupuk: 'Urea', jumlah: 500, hasilKerja: 2.5 },
        { jenisPupuk: 'NPK Phonska', jumlah: 300, hasilKerja: 1.5 },
        { jenisPupuk: 'Urea', jumlah: 400, hasilKerja: 2.0 },
      ],
    },
    {
      id: 'qc-multi-1',
      formType: 'spray',
      date: '2026-12-17',
      multiPaddockMode: true,
      inputtedBy: 'mandor_multi',
      multiMaterialSources: [
        { id: 'src-1', material: 'Gramoxone', unit: 'L', quantity: 20 },
      ],
      paddockWorks: [
        { workId: 'w1', woNumber: 'WO-MULTI-A', pid: 'C01', areaHa: 4, materialAllocations: { 'src-1': 8 } },
        { workId: 'w2', woNumber: 'WO-MULTI-B', pid: 'C02', areaHa: 6, materialAllocations: { 'src-1': 12 } },
      ],
    },
    {
      id: 'qc-no-wo',
      formType: 'spray',
      date: '2026-12-18',
      woNumber: '',
      paddock: 'D04',
      actualAreaHa: 3.2,
      pesticide1: 'Ally 20 WDG',
      actUsagePesticide1: 0.4,
      inputtedBy: 'mandor_d04',
    },
  ]

  const urea = reconcileWithdrawalWithQc(
    { tanggal: '2026-12-15', namaMaterial: 'Urea', nomorWo: 'WO-FERT-09' },
    qcRecords,
  )
  assert.equal(urea.pemakaianMaterial, 900)
  assert.equal(urea.luasHasil, 4.5)
  assert.equal(urea.pic, 'mandor_pupuk')

  const multiA = reconcileWithdrawalWithQc(
    { tanggal: '2026-12-17', namaMaterial: 'Gramoxone', nomorWo: 'WO-MULTI-A' },
    qcRecords,
  )
  assert.equal(multiA.pemakaianMaterial, 8)
  assert.equal(multiA.luasHasil, 4)
  assert.equal(multiA.pic, 'mandor_multi')

  // Fallback when WO is empty: matches Tanggal + Lokasi + Material
  const fallback = reconcileWithdrawalWithQc(
    { tanggal: '2026-12-18', namaMaterial: 'Ally 20 WDG', nomorWo: '', lokasi: 'D04', kodePaddock: 'D04' },
    qcRecords,
  )
  assert.equal(fallback.matchBasis, 'date_location')
  assert.equal(fallback.pemakaianMaterial, 0.4)
  assert.equal(fallback.luasHasil, 3.2)
  assert.equal(fallback.pic, 'mandor_d04')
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
