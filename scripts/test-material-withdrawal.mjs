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

test('BKM reconciliation aggregates raw foreman_work_recaps across dates by WO + PID + Material (with code & WO inheritance)', () => {
  const bkmRecords = [
    {
      id: 'bkm-doc-1',
      sourceKind: 'bkm_recap',
      date: '2026-12-15',
      number: 'BKM-001',
      company: 'UNM',
      division: 'Divisi 1',
      ownerUid: 'uid-asisten-1',
      rows: [
        {
          bkm: 'BKM-001',
          operationFields: { wo: 'WO-2026-1201', pid: 'A01', description: 'SPRAYING HERBISIDA' },
          candidate: { wo: 'WO-2026-1201', pid: 'A01', hi: 6.5, description: 'SPRAYING HERBISIDA', foreman: 'budi_mandor' },
        },
      ],
      materialEntries: [
        {
          pid: 'A01',
          code: 'MAT-RUP',
          name: 'Roundup 486 SL',
          unit: 'L',
          hi: 13,
          wo: 'WO-2026-1201',
          bkm: 'BKM-001',
        },
        {
          pid: 'A01',
          code: 'MAT-AGR',
          name: 'Agristick',
          unit: 'L',
          hi: 1.5,
          wo: '', // Omitted WO: must inherit WO-2026-1201 from matching operation row on PID A01
          bkm: 'BKM-001',
        },
      ],
    },
    {
      id: 'bkm-doc-2',
      sourceKind: 'bkm_recap',
      date: '2026-12-16', // Different date, same WO & PID
      number: 'BKM-002',
      company: 'UNM',
      division: 'Divisi 1',
      rows: [
        {
          bkm: 'BKM-002',
          hiOverride: 5.5,
          operationFields: { wo: 'WO-2026-1201', pid: 'A01', description: 'SPRAYING HERBISIDA' },
          candidate: { wo: 'WO-2026-1201', pid: 'A01', hi: 2.0, description: 'SPRAYING HERBISIDA', foreman: 'andi_mandor' },
        },
      ],
      materialEntries: [
        {
          pid: 'A01',
          code: 'MAT-RUP',
          name: 'roundup 486 sl', // Case-insensitive
          unit: 'L',
          hi: 14.5,
          wo: 'WO-2026-1201',
          bkm: 'BKM-002',
        },
      ],
    },
    {
      id: 'bkm-deleted',
      sourceKind: 'bkm_recap',
      date: '2026-12-16',
      number: 'BKM-DEL',
      deleted: true,
      rows: [{ bkm: 'BKM-DEL', wo: 'WO-2026-1201', pid: 'A01', hi: 10, foreman: 'ghost' }],
      materialEntries: [{ pid: 'A01', name: 'Roundup 486 SL', hi: 99, wo: 'WO-2026-1201' }],
    },
  ]

  const roundup = computeWithdrawalRow(
    {
      id: 'mw-1',
      tanggal: '2026-12-15',
      namaMaterial: 'Roundup 486 SL',
      materialCode: 'MAT-RUP',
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
    bkmRecords,
  )

  assert.equal(roundup.kekuranganRequest, 5)
  assert.equal(roundup.pemakaianMaterial, 27.5)
  assert.equal(roundup.returnQty, -2.5) // Negative return preserved
  assert.equal(roundup.luasHasil, 12)
  assert.equal(roundup.pic, 'budi_mandor, andi_mandor')
  assert.equal(roundup.bkmLink.matchedBkmCount, 2)
  assert.equal(roundup.bkmLink.matchBasis, 'wo_pid')

  // Inherited WO + blank lokasi matches on 'wo'
  const adjuvant = reconcileWithdrawalWithBkm(
    { tanggal: '2026-12-15', namaMaterial: 'Agristick', nomorWo: 'WO-2026-1201' },
    bkmRecords,
  )
  assert.equal(adjuvant.matchBasis, 'wo')
  assert.equal(adjuvant.pemakaianMaterial, 1.5)
  assert.equal(adjuvant.luasHasil, 6.5)
  assert.equal(adjuvant.pic, 'budi_mandor')

  // Match by materialCode even if display name differs slightly
  const byCode = reconcileWithdrawalWithBkm(
    { tanggal: '2026-12-15', namaMaterial: 'Herbisida Glifosat', materialCode: 'MAT-RUP', nomorWo: 'WO-2026-1201', lokasi: 'A01', kodePaddock: 'A01' },
    bkmRecords,
  )
  assert.equal(byCode.pemakaianMaterial, 27.5)
})

test('1 Nomor WO covering multiple PIDs reconciles per WO + PID without cross-PID double-counting', () => {
  const bkmRecords = [
    {
      id: 'bkm-shared-1',
      sourceKind: 'bkm_recap',
      date: '2026-12-15',
      number: 'BKM-S1',
      rows: [
        { bkm: 'BKM-S1', wo: 'WO-SHARED-01', pid: 'A01', hi: 5, foreman: 'mandor_1' },
        { bkm: 'BKM-S1', wo: 'WO-SHARED-01', pid: 'A02', hi: 7, foreman: 'mandor_3' },
      ],
      materialEntries: [
        { pid: 'A01', name: 'Roundup 486 SL', hi: 10, wo: 'WO-SHARED-01', bkm: 'BKM-S1' },
        { pid: 'A02', name: 'Roundup 486 SL', hi: 14, wo: 'WO-SHARED-01', bkm: 'BKM-S1' },
      ],
    },
    {
      id: 'bkm-shared-2',
      sourceKind: 'bkm_recap',
      date: '2026-12-16',
      number: 'BKM-S2',
      rows: [
        { bkm: 'BKM-S2', wo: 'WO-SHARED-01', pid: 'A01', hi: 3, foreman: 'mandor_2' },
      ],
      materialEntries: [
        { pid: 'A01', name: 'Roundup 486 SL', hi: 6, wo: 'WO-SHARED-01', bkm: 'BKM-S2' },
      ],
    },
  ]

  // A01 gets only A01 across both dates (10 + 6 = 16 L, 5 + 3 = 8 Ha)
  const rA01 = reconcileWithdrawalWithBkm(
    { tanggal: '2026-12-15', nomorWo: 'WO-SHARED-01', lokasi: 'A01', kodePaddock: 'A01', namaMaterial: 'Roundup 486 SL' },
    bkmRecords,
  )
  assert.equal(rA01.matchBasis, 'wo_pid')
  assert.equal(rA01.pemakaianMaterial, 16)
  assert.equal(rA01.luasHasil, 8)
  assert.equal(rA01.pic, 'mandor_1, mandor_2')

  // A02 gets only A02 (14 L, 7 Ha)
  const rA02 = reconcileWithdrawalWithBkm(
    { tanggal: '2026-12-15', nomorWo: 'WO-SHARED-01', lokasi: 'A02', kodePaddock: 'A02', namaMaterial: 'Roundup 486 SL' },
    bkmRecords,
  )
  assert.equal(rA02.matchBasis, 'wo_pid')
  assert.equal(rA02.pemakaianMaterial, 14)
  assert.equal(rA02.luasHasil, 7)
  assert.equal(rA02.pic, 'mandor_3')

  // A03 (specific paddock with no BKM yet) stays 0 and NEVER steals A01/A02 usage
  const rA03 = reconcileWithdrawalWithBkm(
    { tanggal: '2026-12-15', nomorWo: 'WO-SHARED-01', lokasi: 'A03', kodePaddock: 'A03', luarPaddock: false, namaMaterial: 'Roundup 486 SL' },
    bkmRecords,
  )
  assert.equal(rA03.matchBasis, 'wo_pid')
  assert.equal(rA03.pemakaianMaterial, 0)
  assert.equal(rA03.luasHasil, 0)

  // Manual "Luar Paddock" label falls back to WO total when no BKM PID matches the manual label
  const rManual = reconcileWithdrawalWithBkm(
    { tanggal: '2026-12-15', nomorWo: 'WO-SHARED-01', lokasi: 'Blok Gabungan', kodePaddock: '', luarPaddock: true, namaMaterial: 'Roundup 486 SL' },
    bkmRecords,
  )
  assert.equal(rManual.matchBasis, 'wo')
  assert.equal(rManual.pemakaianMaterial, 30)
  assert.equal(rManual.luasHasil, 15)
})

test('BKM reconciliation deduplicates raw + synced BKM docs by bkmDocId, supports legacy candidate.material, ignores non-BKM docs, and supports date_location fallback', () => {
  const bkmRecords = [
    // Raw foreman_work_recaps doc (same ID as synced mirror below)
    {
      id: 'bkm-synced-1',
      sourceKind: 'bkm_recap',
      date: '2026-12-15',
      number: 'BKM-101',
      actualSync: { syncedBy: 'asisten_1' },
      rows: [
        { bkm: 'BKM-101', wo: 'WO-FERT-09', pid: 'B02', hi: 4.5, foreman: 'mandor_pupuk', description: 'FERTILIZING' },
      ],
      materialEntries: [
        { pid: 'B02', name: 'Urea', hi: 500, wo: 'WO-FERT-09', bkm: 'BKM-101' },
        { pid: 'B02', name: 'Urea', hi: 400, wo: 'WO-FERT-09', bkm: 'BKM-101' },
      ],
    },
    // Synced mirror in daily_reports with SAME bkmDocId: MUST NOT be double-counted!
    {
      id: 'dr-mirror-1',
      sourceOrigin: 'BKM',
      bkmDocId: 'bkm-synced-1',
      bkmNumber: 'BKM-101',
      date: '2026-12-15',
      woNumber: 'WO-FERT-09',
      pid: 'B02',
      actualAreaHa: 4.5,
      foreman: 'mandor_pupuk',
      materials: [{ material: 'Urea', totalMaterial: 900, unit: 'kg' }],
    },
    // Synced daily_reports from ANOTHER user's BKM doc (no raw doc loaded): MUST be included!
    {
      id: 'dr-other-bkm',
      sourceOrigin: 'BKM',
      bkmDocId: 'bkm-other-user-2',
      bkmNumber: 'BKM-202',
      date: '2026-12-16',
      woNumber: 'WO-FERT-09',
      pid: 'B02',
      actualAreaHa: 2.5,
      foreman: 'mandor_shift2',
      activity: 'FERTILIZING',
      materials: [{ material: 'Urea', totalMaterial: 350, unit: 'kg' }],
    },
    // Non-BKM daily_reports (WEB / QC): MUST be ignored!
    {
      id: 'dr-web-ignore',
      sourceOrigin: 'WEB',
      date: '2026-12-16',
      woNumber: 'WO-FERT-09',
      pid: 'B02',
      actualAreaHa: 99,
      foreman: 'should_ignore',
      materials: [{ material: 'Urea', totalMaterial: 9999, unit: 'kg' }],
    },
    // Legacy BKM snapshot without materialEntries (uses candidate.material)
    {
      id: 'bkm-legacy-1',
      sourceKind: 'bkm_recap',
      date: '2026-12-17',
      number: 'BKM-LEG',
      rows: [
        {
          bkm: 'BKM-LEG',
          wo: 'WO-LEG-1',
          pid: 'C01',
          hi: 4,
          foreman: 'mandor_legacy',
          candidate: {
            material: [{ code: 'G-01', name: 'Gramoxone', hi: 8, unit: 'L' }],
          },
        },
      ],
    },
    // BKM doc with no WO for date_location fallback
    {
      id: 'bkm-no-wo',
      sourceKind: 'bkm_recap',
      date: '2026-12-18',
      number: 'BKM-NOWO',
      rows: [{ bkm: 'BKM-NOWO', wo: '', pid: 'D04', hi: 3.2, foreman: 'mandor_d04' }],
      materialEntries: [{ pid: 'D04', name: 'Ally 20 WDG', hi: 0.4, wo: '', bkm: 'BKM-NOWO' }],
    },
  ]

  // Raw (500 + 400 = 900, area 4.5 counted once!) + Other synced BKM (350, area 2.5) = 1250 kg, 7 Ha
  const urea = reconcileWithdrawalWithBkm(
    { tanggal: '2026-12-15', namaMaterial: 'Urea', nomorWo: 'WO-FERT-09', lokasi: 'B02', kodePaddock: 'B02' },
    bkmRecords,
  )
  assert.equal(urea.pemakaianMaterial, 1250)
  assert.equal(urea.luasHasil, 7)
  assert.equal(urea.pic, 'mandor_pupuk, mandor_shift2')
  assert.equal(urea.matchedBkmCount, 3)

  // Legacy candidate.material fallback
  const legacy = reconcileWithdrawalWithBkm(
    { tanggal: '2026-12-17', namaMaterial: 'Gramoxone', nomorWo: 'WO-LEG-1' },
    bkmRecords,
  )
  assert.equal(legacy.pemakaianMaterial, 8)
  assert.equal(legacy.luasHasil, 4)
  assert.equal(legacy.pic, 'mandor_legacy')

  // Fallback when WO is empty: matches Tanggal + Lokasi + Material
  const fallback = reconcileWithdrawalWithBkm(
    { tanggal: '2026-12-18', namaMaterial: 'Ally 20 WDG', nomorWo: '', lokasi: 'D04', kodePaddock: 'D04' },
    bkmRecords,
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
  }, [
    {
      id: 'bkm-wa-1',
      sourceKind: 'bkm_recap',
      date: '2026-12-15',
      number: 'BKM-WA',
      rows: [{ bkm: 'BKM-WA', wo: 'WO-1', pid: 'A01', hi: 5, foreman: 'mandor_wa' }],
      materialEntries: [{ pid: 'A01', name: 'Roundup 486 SL', hi: 10, wo: 'WO-1', bkm: 'BKM-WA' }],
    },
  ])
  const exported = toTemplateExportValues(sample)
  assert.equal(exported.length, 19)
  assert.equal(exported[3], 'L')
  assert.equal(exported[8], 'L')

  const sum = calculateWithdrawalSummary([sample])
  assert.equal(sum.totalRows, 1)
  assert.equal(sum.totalKekurangan, 5)
  assert.equal(sum.totalReturn, 5)

  const wa = formatWithdrawalWhatsappText([sample])
  assert.match(wa, /REKAP PENGAMBILAN MATERIAL/)
  assert.match(wa, /Roundup 486 SL/)
  assert.match(wa, /Pakai BKM:/)
  assert.match(wa, /PIC BKM:/)
})

test('Permission catalog, Firestore rules, navigation, portal wiring, and BKM-only workspace wiring are complete', () => {
  const accessSrc = readRepo('src/accessControl.ts')
  const rulesSrc = readRepo('firestore.rules')
  const navSrc = readRepo('src/navigationMap.ts')
  const portalSrc = readRepo('src/NativeSidebarPortal.tsx')
  const offlineSrc = readRepo('src/OfflinePortal.tsx')
  const workspaceSrc = readRepo('src/MaterialWithdrawalWorkspace.tsx')
  const firestoreSrc = readRepo('src/materialWithdrawalFirestore.ts')

  assert.match(accessSrc, /'data_material_withdrawal'/)
  assert.match(rulesSrc, /'data_material_withdrawal'/)
  assert.match(rulesSrc, /match \/material_withdrawals\/\{docId\}/)
  assert.match(rulesSrc, /match \/material_withdrawals\/\{docId\}[\s\S]*allow delete: if false;/)
  assert.match(navSrc, /id: 'material-withdrawal'/)
  assert.match(portalSrc, /MaterialWithdrawalWorkspace/)
  assert.match(offlineSrc, /MaterialWithdrawalWorkspace/)

  // Ensure MaterialWithdrawalWorkspace pulls exclusively from Rekapan BKM, never qc_records
  assert.match(workspaceSrc, /loadBkmRecapsForWithdrawal/)
  assert.match(workspaceSrc, /reconcileWithdrawalWithBkm/)
  assert.doesNotMatch(workspaceSrc, /qc_records/)
  assert.doesNotMatch(workspaceSrc, /reconcileWithdrawalWithQc/)
  assert.match(firestoreSrc, /foreman_work_recaps/)
  assert.match(firestoreSrc, /sourceOrigin/)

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
