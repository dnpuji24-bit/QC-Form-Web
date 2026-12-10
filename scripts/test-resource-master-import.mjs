import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {test} from 'node:test'
import * as XLSX from 'xlsx'
import {employeeDocId,identityKey,normalizeEmployeeNik,parseResourceRows,unitDocId,unitKindName} from '../src/resourceMasterImport.ts'
import {SCHEMA_MASTER_KARYAWAN,validateImportWorkbook} from '../src/excelExchangeCore.mjs'
import {conditionAt,normalizeUnitNumber} from '../src/unitDispatchModel.ts'
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8')
const employee=[
  ['DATA MASTER KARYAWAN UPKEEP & MANURING'],
  ['Edit karyawan'],
  ['Employee ID','Nama Karyawan','Join Date','Jabatan','Unit Code','Status','IMPLEMENT','KETERANGAN','FRONT','SHIFT','PEKERJAAN','TYPE','Kolom 13','Pengawas'],
  ['20251003206','SAMPEL A','25/10/2025','Sopir Dump Truck 5 Ton','DT123T','CADANGAN','DUMP TRUCK','','2','A','SOPIR','','','PENGAWAS A'],
  ['', 'SAMPEL B', '', 'Tenaga Stool Splitter','','','-','','#N/A','#N/A','TENAGA','','','PENGAWAS B']
]
const units=[
  ['DATA MASTER UNIT & ALAT BERAT'],
  ['Daftar seluruh unit'],
  ['UNIT CODE','IMPLEMENT','EQUIPMENT TYPE','BRAND','MODEL','YEAR','SERIAL NO','Plan PT','Plan User','QTY','Category','JUMLAH OP'],
  ['DT123T','DUMP TRUCK','DUMP TRUCK','MITSUBISHI','FE75SHDXN4X2M','2025','SERIAL-MOCK','GPA','UPKEEP & MANURING','5 Ton','','2'],
  ['TR001G','STOOL SPLITTER','TRACTOR','JOHN DEERE','7M-230','2025','','GPA','UPKEEP & MANURING','Stool Splitter','Operator Tractor >= 200 HP','1']
]
const sheets=[{name:'Sheet1',rows:employee},{name:'Sheet2',rows:units}]

function makeEmployeeXlsx(headers,dataRows,cellMutator){
  const wb=XLSX.utils.book_new()
  const ws=XLSX.utils.aoa_to_sheet([headers,...dataRows])
  if(cellMutator)cellMutator(ws)
  XLSX.utils.book_append_sheet(wb,ws,'Master_Karyawan')
  XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([['key','value'],['pageKey','master_karyawan'],['formatVersion','v1']]),'_META')
  return XLSX.write(wb,{type:'array',bookType:'xlsx'})
}

test('legacy ODS sheets are recognized by original headers and never mixed',()=>{
 const e=parseResourceRows(sheets,'employee'),u=parseResourceRows(sheets,'unit')
 assert.equal(e.sheetName,'Sheet1');assert.equal(u.sheetName,'Sheet2')
 assert.equal(e.employees.length,2);assert.equal(u.units.length,2)
})
test('missing Employee ID is never fabricated (marked invalid), source #N/A is marked for review',()=>{
 const rows=parseResourceRows(sheets,'employee').employees
 assert.equal(rows[0].employeeId,'20251003206')
 assert.equal(rows[0].joinDate,'2025-10-25')
 assert.equal(rows[0].reserveStatus,'CADANGAN')
 assert.equal(rows[0].invalid,false)
 assert.equal(rows[1].employeeId,'')
 assert.equal(rows[1].invalid,true)
 assert.ok(employeeDocId(rows[1]).startsWith('unverified-'))
 assert.equal(rows[1].front,'')
 assert.equal(rows[1].frontRaw,'#N/A')
 assert.equal(rows[1].shiftRaw,'#N/A')
 assert.ok(rows[1].warnings.length>=3)
})
test('each physical code is one unit; QTY is a capacity label, not unit count',()=>{
 const rows=parseResourceRows(sheets,'unit').units
 assert.equal(rows[0].code,'DT123T')
 assert.equal(rows[0].capacitySpec,'5 Ton')
 assert.equal(rows[0].operatorRequirement,2)
 assert.equal(unitKindName(rows[1]),'STOOL SPLITTER')
 assert.notEqual(unitDocId(unitKindName(rows[0]),rows[0].code),unitDocId(unitKindName(rows[1]),rows[1].code))
})
test('existing imported unit is available without mandatory inspection',()=>{
 const unit=normalizeUnitNumber('test',{name:'TR001G',parentUnitName:'STOOL SPLITTER',active:true,importNeedsInspection:true})
 assert.equal(unit.importNeedsInspection,true)
 assert.equal(conditionAt([],unit.id,100),'READY')
 assert.equal(conditionAt([{id:'legacy',unitId:unit.id,type:'PENDING_INSPECTION',effectiveMinute:90,date:'2026-11-22',shift:'1',note:'old',actorUid:'asisten'}],unit.id,100),'READY')
 assert.equal(conditionAt([{id:'e1',unitId:unit.id,type:'READY_APPROVED',effectiveMinute:90,date:'2026-11-22',shift:'1',note:'approved',actorUid:'asisten'}],unit.id,100,'PENDING_INSPECTION'),'READY')
})
test('separate menu, role permissions and Firestore-only import',()=>{
 const portal=read('src/NativeSidebarPortal.tsx'),nav=read('src/navigationMap.ts'),permissions=read('src/accessControl.ts'),rules=read('firestore.rules')
 const importer=read('src/MasterResourceImportPanel.tsx')
 assert.match(portal,/MasterEmployeeWorkspace/)
 assert.match(nav,/id:\s*'employees'/)
 assert.match(portal,/UnitDispatchWorkspace/)
 assert.match(permissions,/data_master_employees/)
 assert.match(rules,/match \/master_employees\//)
 assert.match(rules,/match \/master_resource_import_logs\//)
 assert.match(importer,/\.ods/)
 assert.match(importer,/importNeedsInspection:false/)
 assert.match(importer,/master_unit_numbers/)
 assert.match(importer,/master_employees/)
 assert.match(importer,/getDocsFromServer/)
 assert.match(importer,/supervisorEmployeeId:row\.supervisorEmployeeId\|\|''/)
 assert.doesNotMatch(importer,/localStorage|sessionStorage/)
 const workspace=read('src/MasterEmployeeWorkspace.tsx')
 assert.match(workspace,/createdByUid:actorUid,createdBy:user\.username,createdAt:serverTimestamp\(\)/)
 assert.match(workspace,/batch\.update\(ref,/)
 assert.match(workspace,/batch\.set\(ref,/)
 assert.match(workspace,/Pass 1:/)
 assert.match(workspace,/Pass 2:/)
})

test('NIK normalization: preserves leading zeros, reads Excel 12345.0 as "12345", rejects letters and whitespace-only',()=>{
 // Leading zeros preserved and distinct from non-zero-padded NIK
 const n00123=normalizeEmployeeNik('00123')
 const n123=normalizeEmployeeNik('123')
 assert.equal(n00123.valid,true)
 assert.equal(n00123.nik,'00123')
 assert.equal(n123.valid,true)
 assert.equal(n123.nik,'123')
 assert.notEqual(n00123.nik,n123.nik)
 assert.equal(employeeDocId({employeeId:'00123',fullName:'A'}),'emp-00123')
 assert.equal(employeeDocId({employeeId:'123',fullName:'B'}),'emp-123')
 assert.notEqual(employeeDocId({employeeId:'00123',fullName:'A'}),employeeDocId({employeeId:'123',fullName:'B'}))

 // Spaces, invisible chars, dots, hyphens stripped while keeping leading zeros
 assert.equal(normalizeEmployeeNik(' \u200B00-12.3\u00A0 ').nik,'00123')
 assert.equal(identityKey(' \u200B00-12.3\u00A0 '),'00123')
 assert.equal(employeeDocId({employeeId:' 00-12.3 ',fullName:'A'}),'emp-00123')

 // Excel numeric 12345.0 & scientific notation read as whole digits
 assert.equal(normalizeEmployeeNik(12345.0).nik,'12345')
 assert.equal(normalizeEmployeeNik('12345.0').nik,'12345')
 assert.equal(normalizeEmployeeNik('1.2345E+04').nik,'12345')

 // Letters or other symbols rejected explicitly (never silently stripped)
 const badAlpha=normalizeEmployeeNik('12345A')
 assert.equal(badAlpha.valid,false)
 assert.equal(badAlpha.nik,'')
 assert.match(badAlpha.reason,/angka/i)

 // Whitespace-only or invisible-only treated as empty
 const spaceOnly=normalizeEmployeeNik('   \t\u200B\u00A0 ')
 assert.equal(spaceOnly.valid,false)
 assert.equal(spaceOnly.empty,true)
 assert.match(spaceOnly.reason,/wajib/i)
})

test('both parseResourceRows and validateImportWorkbook enforce identical NIK+Nama rules and keep incomplete rows without rejecting',()=>{
 // 1. NIK + nama saja berhasil & ditandai belum lengkap (bukan kolom baru di SCHEMA_MASTER_KARYAWAN)
 assert.equal(SCHEMA_MASTER_KARYAWAN.columns.length,9)
 assert.equal(SCHEMA_MASTER_KARYAWAN.columns.some(c=>c.key==='incomplete'),false)

 const headers=['nik','nama','jabatan','atasan_nik','nama_atasan','kode_unit','front','shift','status']
 const minimalBuf=makeEmployeeXlsx(headers,[['00123','BUDI SANTOSO','','','','','','','']])
 const minimalRes=validateImportWorkbook(minimalBuf,SCHEMA_MASTER_KARYAWAN)
 assert.equal(minimalRes.ok,true)
 assert.equal(minimalRes.validRows.length,1)
 assert.equal(minimalRes.validRows[0].employeeId,'00123')
 assert.equal(minimalRes.validRows[0].fullName,'BUDI SANTOSO')
 assert.equal(minimalRes.validRows[0].jobTitle,'')
 assert.equal(minimalRes.validRows[0].incomplete,true)
 assert.equal(minimalRes.validRows[0].needsReview,true)

 const parsedMinimal=parseResourceRows([{name:'Master_Karyawan',rows:[headers,['00123','BUDI SANTOSO','','','','','','','']]}],'employee')
 assert.equal(parsedMinimal.employees.length,1)
 assert.equal(parsedMinimal.employees[0].invalid,false)
 assert.equal(parsedMinimal.employees[0].incomplete,true)
 assert.equal(parsedMinimal.employees[0].employeeId,'00123')

 // 2. Simpan tanpa NIK gagal & tanpa nama gagal & NIK spasi saja kosong & NIK 12345A ditolak
 const invalidBuf=makeEmployeeXlsx(headers,[
  ['','TANPA NIK','Mandor','','','','','',''],
  ['   ','NIK SPASI','Mandor','','','','','',''],
  ['260605434','','Mandor','','','','','',''],
  ['12345A','NIK HURUF','Mandor','','','','','',''],
 ])
 const invalidRes=validateImportWorkbook(invalidBuf,SCHEMA_MASTER_KARYAWAN)
 assert.equal(invalidRes.ok,false)
 assert.equal(invalidRes.validRows.length,0)
 assert.equal(invalidRes.rowIssues.length,4)
 assert.ok(invalidRes.rowIssues.some(i=>i.rowNumber===2&&i.column==='nik'))
 assert.ok(invalidRes.rowIssues.some(i=>i.rowNumber===3&&i.column==='nik'))
 assert.ok(invalidRes.rowIssues.some(i=>i.rowNumber===4&&i.column==='nama'))
 assert.ok(invalidRes.rowIssues.some(i=>i.rowNumber===5&&i.column==='nik'&&/12345A/.test(i.message)))

 const parsedInvalid=parseResourceRows([{name:'Master_Karyawan',rows:[
  headers,
  ['','TANPA NIK','Mandor','','','','','',''],
  ['   ','NIK SPASI','Mandor','','','','','',''],
  ['260605434','','Mandor','','','','','',''],
  ['12345A','NIK HURUF','Mandor','','','','','',''],
 ]}],'employee')
 assert.equal(parsedInvalid.employees.length,4)
 assert.ok(parsedInvalid.employees.every(r=>r.invalid===true))

 // 3. Excel numeric cell 12345.0 -> "12345", leading-zero formatted numeric cell -> "00123", distinct from "123", and atasan_nik normalized
 const numBuf=makeEmployeeXlsx(headers,[
  [12345.0,'ANGKA FLOAT','Operator',' 00-123 ','ATASAN','','','',''],
  [123,'FORMAT NOL DEPAN','Mandor','','','','','',''],
  ['123','TANPA NOL DEPAN','Mandor','','','','','',''],
 ],ws=>{
  ws.A2={t:'n',v:12345,w:'12345.0'}
  ws.A3={t:'n',v:123,w:'00123',z:'00000'}
 })
 const numRes=validateImportWorkbook(numBuf,SCHEMA_MASTER_KARYAWAN)
 assert.equal(numRes.ok,true,numRes.rowIssues.map(i=>i.message).join('; '))
 assert.equal(numRes.validRows.length,3)
 assert.equal(numRes.validRows[0].employeeId,'12345')
 assert.equal(numRes.validRows[0].supervisorEmployeeId,'00123')
 assert.equal(numRes.validRows[1].employeeId,'00123')
 assert.equal(numRes.validRows[2].employeeId,'123')
 assert.notEqual(numRes.validRows[1].employeeId,numRes.validRows[2].employeeId)

 // 4. Duplicate detection: same NIK (even formatted differently) or same NIK+nama resolves to same docId and is flagged duplicate in parseResourceRows
 const dupParsed=parseResourceRows([{name:'Master_Karyawan',rows:[
  headers,
  ['00123','BUDI SANTOSO','Mandor','','','','','',''],
  [' 00-123 ','BUDI SANTOSO','Mandor','','','','','',''],
 ]}],'employee')
 assert.equal(dupParsed.employees[0].invalid,false)
 assert.equal(dupParsed.employees[1].invalid,true)
 assert.ok(dupParsed.employees[1].warnings.some(w=>/duplikat/i.test(w)))
 assert.equal(employeeDocId(dupParsed.employees[0]),employeeDocId(dupParsed.employees[1]))
 assert.equal(employeeDocId(dupParsed.employees[0]),'emp-00123')
})
