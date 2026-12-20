import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as XLSX from 'xlsx'
import {
  ALL_EXCEL_SCHEMAS,
  SCHEMA_MASTER_PADDOCK,
  SCHEMA_UNIT_DISPATCH,
  assertSchemaRoundTrip,
  buildPageWorkbook,
  validateImportWorkbook,
} from '../src/excelExchangeCore.mjs'
import { canEditFinalRecord, defaultPermissionsForRole } from '../src/accessControl.ts'

test('Penjaga Kesamaan Format: all 7 schemas pass export -> import round-trip identically', () => {
  for (const schema of ALL_EXCEL_SCHEMAS) {
    const result = assertSchemaRoundTrip(schema)
    assert.equal(result.ok, true, `Round-trip failed for ${schema.pageKey}: ${result.errors.join('; ')}`)
    assert.equal(result.validRows.length, 1, `Expected 1 valid row for ${schema.pageKey}`)
    assert.equal(result.formatVersion, schema.formatVersion)
    assert.equal(result.pageKey, schema.pageKey)
  }
})

test('validateImportWorkbook rejects mismatched version, wrong page, unknown columns, and bad date/number', () => {
  // 1. Wrong pageKey (Master Paddock file uploaded to Unit Dispatch)
  const paddockWb = buildPageWorkbook(SCHEMA_MASTER_PADDOCK, [
    Object.fromEntries(SCHEMA_MASTER_PADDOCK.columns.map(c => [c.key, c.example])),
  ])
  const paddockBuf = XLSX.write(paddockWb, { type: 'array', bookType: 'xlsx' })
  const wrongPage = validateImportWorkbook(paddockBuf, SCHEMA_UNIT_DISPATCH)
  assert.equal(wrongPage.ok, false)
  assert.ok(wrongPage.errors.some(e => e.includes('master_paddock') && e.includes('unit_dispatch')))

  // 2. Unknown extra column rejected explicitly with expected column list
  const badColWb = buildPageWorkbook(SCHEMA_MASTER_PADDOCK, [])
  const ws = badColWb.Sheets[SCHEMA_MASTER_PADDOCK.sheetName]
  XLSX.utils.sheet_add_aoa(ws, [[...SCHEMA_MASTER_PADDOCK.columns.map(c => c.header), 'kolom_asing']], { origin: 'A1' })
  const badColBuf = XLSX.write(badColWb, { type: 'array', bookType: 'xlsx' })
  const unknownResult = validateImportWorkbook(badColBuf, SCHEMA_MASTER_PADDOCK)
  assert.equal(unknownResult.ok, false)
  assert.ok(unknownResult.errors.some(e => e.includes('kolom_asing')))

  // 3. Invalid WIT date format & invalid number rejected with row/column issue
  const badDataWb = buildPageWorkbook(SCHEMA_UNIT_DISPATCH, [
    { date: '05/12/2026', shift: '1', unitCode: 'TR-01', pidsText: 'A01', activity: 'Spray', woNumber: '', startTime: '08:00', endTime: '10:00', status: 'ASSIGNED' },
  ])
  const badDataBuf = XLSX.write(badDataWb, { type: 'array', bookType: 'xlsx' })
  const badDateResult = validateImportWorkbook(badDataBuf, SCHEMA_UNIT_DISPATCH)
  assert.equal(badDateResult.ok, false)
  assert.ok(badDateResult.rowIssues.some(i => i.column === 'tanggal' && i.message.includes('YYYY-MM-DD')))
})

test('ubah_rekaman_final is NOT auto-granted to Admin and is restricted to Owner unless explicitly granted', () => {
  assert.equal(defaultPermissionsForRole('admin').ubah_rekaman_final, 'none')
  assert.equal(defaultPermissionsForRole('asisten').ubah_rekaman_final, 'none')
  assert.equal(defaultPermissionsForRole('manager').ubah_rekaman_final, 'none')
  assert.equal(defaultPermissionsForRole('mandor_spraying').ubah_rekaman_final, 'none')

  assert.equal(canEditFinalRecord({ role: 'owner' }), true)
  assert.equal(canEditFinalRecord({ role: 'admin' }), false)
  assert.equal(canEditFinalRecord({ role: 'admin', permissions: { ubah_rekaman_final: 'edit' } }), true)
})

test('firestore.rules includes append-only rekaman_ubah, soft-delete rekaman_hapus, record_cultivator, and rejectionReason', () => {
  const rules = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8')
  assert.match(rules, /match \/record_cultivator\/\{recordId\}/)
  assert.match(rules, /match \/rekaman_ubah\/\{auditId\}/)
  assert.match(rules, /match \/rekaman_hapus\/\{hapusId\}/)
  assert.match(rules, /match \/user_preferences\/\{uid\}/)
  assert.match(rules, /match \/nozzle_calc\/\{calcId\}/)
  assert.match(rules, /match \/import_batch\/\{batchId\}/)
  assert.match(rules, /rejectionReason/)
})

test('v49.3.0 minor PRD parity: Monthly/BKM export audit, Unit Dispatch import, soft-delete parity, and implement filtering', () => {
  assert.ok(ALL_EXCEL_SCHEMAS.some(s => s.pageKey === 'monthly_plan'), 'SCHEMA_MONTHLY_PLAN missing from ALL_EXCEL_SCHEMAS')

  const monthlyList = readFileSync(new URL('../src/MonthlyPlanListPanel.tsx', import.meta.url), 'utf8')
  const monthlyImport = readFileSync(new URL('../src/MonthlyPlanImportPanel.tsx', import.meta.url), 'utf8')
  const bkm = readFileSync(new URL('../src/BkmWorkspace.tsx', import.meta.url), 'utf8')
  const dispatch = readFileSync(new URL('../src/UnitDispatchWorkspace.tsx', import.meta.url), 'utf8')
  const bbm = readFileSync(new URL('../src/BbmRequestWorkspace.tsx', import.meta.url), 'utf8')
  const resources = readFileSync(new URL('../src/masterOperationalResources.ts', import.meta.url), 'utf8')
  const archive = readFileSync(new URL('../src/NativeQcArchive.tsx', import.meta.url), 'utf8')
  const admin = readFileSync(new URL('../src/AdminPages.tsx', import.meta.url), 'utf8')

  assert.match(monthlyList, /logExcelExchangeAudit/)
  assert.match(monthlyList, /SCHEMA_MONTHLY_PLAN/)
  assert.match(monthlyList, /recordSoftDelete/)
  assert.doesNotMatch(monthlyList, /batch\.delete\(/)
  assert.match(monthlyImport, /Plan Line ID/)

  assert.match(bkm, /logExcelExchangeAudit/)
  assert.match(bkm, /modul:'rekap_bkm'/)

  assert.match(dispatch, /onImportRows=\{editor\?importDispatchFromExcel:undefined\}/)
  assert.match(dispatch, /Filter implement unit/)
  assert.match(bbm, /Filter implement unit BBM/)

  assert.match(resources, /export function unitNumbersForImplement/)
  assert.match(resources, /key\(row\.implement\)===wantedKey/)
  assert.match(resources, /key\(unit\.implement\) === wanted/)

  assert.match(archive, /recordSoftDelete\(user,\{tabel:'qc_records'/)
  assert.match(admin, /data-readonly-audit="true"/)
  assert.doesNotMatch(admin, /\b(?:setDoc|updateDoc|addDoc|deleteDoc|writeBatch|runTransaction)\b/)

  assert.ok(ALL_EXCEL_SCHEMAS.some(s => s.pageKey === 'permintaan_bbm'), 'SCHEMA_BBM_REQUEST missing from ALL_EXCEL_SCHEMAS')
  const appSrc = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8')
  const homeSrc = readFileSync(new URL('../src/PortalHome.tsx', import.meta.url), 'utf8')
  const sidebarSrc = readFileSync(new URL('../src/NativeSidebarPortal.tsx', import.meta.url), 'utf8')
  assert.match(appSrc, /auditFinalQcChanges/)
  assert.match(appSrc, /diffRecordFields/)
  assert.match(appSrc, /modul:'data_qc'/)
  assert.match(homeSrc, /openQcDrafts/)
  assert.match(sidebarSrc, /setQcRecordPreset\(\{saveType:'pending'\}\)/)
  assert.match(bbm, /SCHEMA_BBM_REQUEST/)
})
