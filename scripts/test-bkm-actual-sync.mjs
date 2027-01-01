import assert from 'node:assert/strict'
import {test} from 'node:test'
import {bkmOperationRows} from '../src/bkmOperation.ts'
import {bkmActualDocId,buildBkmActualPlan,ensureBkmRowKeys,normalizeBkmShift} from '../src/bkmActualSync.mjs'
import {buildBkmPrintPageCss,computeBkmPdfMetrics,DEFAULT_BKM_PDF_LAYOUT,normalizeBkmPdfLayout} from '../src/bkmPdfLayout.mjs'
import {commitQcAndActual} from '../src/qcAtomicCommit.mjs'
import {planFertilizerCorrection} from '../src/qcFertilizerCorrectionPlan.mjs'

const baseCandidate={
 id:'cand-1',
 company:'GPA',
 pid:'J-012',
 wo:'WO-901',
 operationCode:'107241',
 description:'Top Dressing C',
 activity:'Top Dressing C',
 area:25,
 hk:6,
 uom:'Ha',
 target:20,
 hi:null,
 shi:12,
 progress:null,
 notes:'Catatan plan',
 warnings:[],
 conflict:false,
 actualIds:[],
 material:[],
 monthlyPlanLineId:'MP-1',
 dailyPlanId:'DP-1',
 plannedDailyAreaHa:10,
 farm:'F1',
 coaCode:'60100302',
 department:'Upkeep',
 shift:'2',
 plannedShift:'1',
 foreman:'Mandor Budi',
 sourceType:'MONTHLY',
}

test('buildBkmActualPlan creates deterministic BKM payloads, respects Shift/HK/HI, skips zero HI, and avoids double-counting material',()=>{
 const rows=ensureBkmRowKeys([
  {rowKey:'rk_a',filterWo:'WO-901',candidate:baseCandidate,bkm:'BKM-01',shift:'1',note:'Blok utara',hiManual:true,hiOverride:8,hkOverride:5,extra:['Baik']},
  {rowKey:'rk_b',filterWo:'WO-901',candidate:baseCandidate,bkm:'BKM-02',shift:'',note:'Lanjutan',hiManual:true,hiOverride:4,hkOverride:2,extra:['Baik']},
  {rowKey:'rk_zero',filterWo:'WO-901',candidate:{...baseCandidate,id:'cand-zero',pid:'J-099'},bkm:'BKM-03',shift:'2',note:'Belum jalan',hiManual:true,hiOverride:0,hkOverride:0},
  {rowKey:'rk_blank',filterWo:'',candidate:null,bkm:'',shift:'',note:''},
 ],()=>'gen_key')
 const resolved=bkmOperationRows(rows,'GPA')
 const materialEntries=[
  {pid:'J-012',code:'M01',name:'NK 20:30',unit:'Kg',hi:300,shi:500,wo:'WO-901',bkm:'BKM-01',note:'',extra:[]},
  {pid:'J-012',code:'M02',name:'Borate',unit:'Kg',hi:20,shi:20,wo:'WO-901',bkm:'BKM-02',note:'',extra:[]},
 ]
 const plan=buildBkmActualPlan({
  bkmDocId:'bkm-doc-1',
  revision:2,
  date:'2026-12-01',
  company:'GPA',
  number:'HDR-01',
  resolvedRows:resolved,
  materialEntries,
  username:'asisten_gpa',
  existingSyncedIds:[bkmActualDocId('bkm-doc-1','rk_a'),bkmActualDocId('bkm-doc-1','rk_removed')],
 })

 assert.equal(plan.entries.length,2)
 assert.equal(plan.toCreate.length,1)
 assert.equal(plan.toUpdate.length,1)
 assert.deepEqual(plan.toSoftDelete,[bkmActualDocId('bkm-doc-1','rk_removed')])
 assert.equal(plan.skipped.length,1)
 assert.equal(plan.skipped[0].pid,'J-099')

 const first=plan.entries[0]
 const second=plan.entries[1]
 assert.equal(first.docId,'bkmactual_bkm-doc-1__rk_a')
 assert.equal(first.isUpdate,true)
 assert.equal(first.payload.sourceOrigin,'BKM')
 assert.equal(first.payload.bkmDocId,'bkm-doc-1')
 assert.equal(first.payload.bkmRowKey,'rk_a')
 assert.equal(first.payload.shift,'1')
 assert.equal(first.payload.actualAreaHa,8)
 assert.equal(first.payload.manpower,5)
 assert.equal(first.payload.unitName,'')
 assert.equal(first.payload.unitReady,0)
 assert.equal(first.payload.dailyPlanId,'DP-1')
 assert.equal(first.payload.monthlyPlanLineId,'MP-1')
 assert.equal(first.payload.foreman,'Mandor Budi')
 assert.equal(first.payload.dailyVarianceHa,2)
 assert.equal(first.payload.notes,'BKM BKM-01 · Blok utara')
 assert.equal(first.payload.materials.length,1)
 assert.equal(first.payload.materials[0].material,'NK 20:30')
 assert.equal(first.payload.materials[0].totalMaterial,300)

 assert.equal(second.docId,'bkmactual_bkm-doc-1__rk_b')
 assert.equal(second.payload.shift,'2','falls back to candidate shift when BKM shift cell is blank')
 assert.equal(second.payload.actualAreaHa,4)
 assert.equal(second.payload.manpower,2)
 assert.equal(second.payload.materials.length,1)
 assert.equal(second.payload.materials[0].material,'Borate')
 assert.equal(second.payload.materials[0].totalMaterial,20)
})

test('normalizeBkmShift normalizes Shift 1 and Shift 2 cleanly',()=>{
 assert.equal(normalizeBkmShift('Shift 1'),'1')
 assert.equal(normalizeBkmShift('shift 2'),'2')
 assert.equal(normalizeBkmShift('1'),'1')
 assert.equal(normalizeBkmShift(''),'');
})

test('bkmPdfLayout computes scale, paper dimensions for A4/F4/Letter, and @page CSS',()=>{
 const norm=normalizeBkmPdfLayout({paperSize:'f4',orientation:'portrait',marginMm:99,scalePercent:200,fontSizePt:4})
 assert.equal(norm.paperSize,'f4')
 assert.equal(norm.marginMm,25)
 assert.equal(norm.scalePercent,115)
 assert.equal(norm.fontSizePt,7)

 const wideA4Landscape=computeBkmPdfMetrics({...DEFAULT_BKM_PDF_LAYOUT,fitToWidth:true},1500)
 assert.equal(wideA4Landscape.pageWidthMm,297)
 assert.equal(wideA4Landscape.pageHeightMm,210)
 assert.ok(wideA4Landscape.effectiveScale<1,'wide table auto-scales below 100% to fit width')

 const css=buildBkmPrintPageCss({paperSize:'f4',orientation:'landscape',marginMm:6})
 assert.equal(css,'@page { size: 330mm 215mm; margin: 6mm; }')
})

test('Decoupled QC commitQcAndActual with skipActualSync writes qc_records only and allows Owner correction without Actuals',async()=>{
 const qcWrites=[],actualWrites=[]
 const saved=await commitQcAndActual({
  record:{id:'qc-v2-decoupled-1',formType:'fertilizer',ownerUid:'u1',inputtedBy:'mandor',saveType:'ready',clientRevision:'rev1',multiPaddockMode:true,paddockWorks:[{workId:'w1',dailyPlanId:'DP-1',areaHa:5},{workId:'w2',dailyPlanId:'DP-2',areaHa:7}]},
  baseRevision:null,
  jobId:'job-1',
  uploaderUid:'u1',
 },{
  currentUid:async()=> 'u1',
  skipActualSync:true,
  transaction:async fn=>fn({
   readQc:async()=>null,
   readActual:async()=>{throw Error('readActual should not be called')},
   writeQc:(id,row)=>qcWrites.push({id,row}),
   writeActual:(id,row)=>actualWrites.push({id,row}),
  }),
 })
 assert.equal(qcWrites.length,1)
 assert.equal(actualWrites.length,0)
 assert.equal(saved.actualSyncMode,'BKM_ONLY')

 const bkmOnlyRecord={
  id:'qc-v2-decoupled-1',formType:'spray',saveType:'ready',dailyPlanId:'DP-1',actualAreaHa:5,
  noted:'Lama',actualSyncMode:'BKM_ONLY',
 }
 const correction=planFertilizerCorrection(bkmOnlyRecord,[],{area:6,note:'Baru'})
 assert.equal(correction.actualPatches.length,0)
 assert.equal(correction.preview.actualCount,0)
 assert.equal(correction.preview.actual,null)
})

test('Non-Ha BKM output (Kg/Ton/Sak) never enters actualAreaHa, dosePerHa, dailyVarianceHa, or Luasan Ha totals',async()=>{
 const {isAreaUnit,resolveActualQuantity}=await import('../src/bkmActualSync.mjs')
 const {buildBkmCandidates}=await import('../src/bkmAggregation.mjs')
 const {reconcileWithdrawalWithBkm}=await import('../src/materialWithdrawalModel.mjs')

 assert.equal(isAreaUnit('Ha'),true)
 assert.equal(isAreaUnit('hektar'),true)
 assert.equal(isAreaUnit(''),true)
 assert.equal(isAreaUnit('Kg'),false)
 assert.equal(isAreaUnit('Ton'),false)
 assert.equal(isAreaUnit('Sak'),false)

 // buildBkmActualPlan with Kg row
 const kgRow={
  ...baseCandidate,
  id:'cand-kg',
  pid:'J-020',
  wo:'WO-KG-1',
  description:'Tabur Kapur',
  activity:'Tabur Kapur',
  uom:'Kg',
  plannedDailyAreaHa:10,
 }
 const rows=ensureBkmRowKeys([
  {rowKey:'rk_kg',filterWo:'WO-KG-1',candidate:kgRow,bkm:'BKM-KG',shift:'1',note:'Hasil timbang',hiManual:true,hiOverride:1500,hkOverride:4},
 ],()=>'gen_kg')
 const resolved=bkmOperationRows(rows,'GPA')
 const plan=buildBkmActualPlan({
  bkmDocId:'bkm-kg-1',
  revision:1,
  date:'2026-12-22',
  company:'GPA',
  number:'HDR-KG',
  resolvedRows:resolved,
  materialEntries:[{pid:'J-020',code:'MK1',name:'Dolomit',unit:'Kg',hi:1500,shi:1500,wo:'WO-KG-1',bkm:'BKM-KG',note:'',extra:[]}],
  username:'asisten_gpa',
  existingSyncedIds:[],
 })

 assert.equal(plan.entries.length,1)
 const payload=plan.entries[0].payload
 assert.equal(payload.actualAreaHa,0)
 assert.equal(payload.areaUnit,'Kg')
 assert.equal(payload.actualOutputQty,1500)
 assert.equal(payload.actualOutputUnit,'Kg')
 assert.equal(payload.dailyVarianceHa,0)
 assert.equal(payload.materials[0].totalMaterial,1500)
 assert.equal(payload.materials[0].unit,'Kg')
 assert.equal(payload.materials[0].dosePerHa,0)

 // buildBkmActualPlan with Ha row keeps full area behavior
 const haRows=ensureBkmRowKeys([
  {rowKey:'rk_ha',filterWo:'WO-901',candidate:baseCandidate,bkm:'BKM-HA',shift:'1',note:'',hiManual:true,hiOverride:6,hkOverride:3},
 ],()=>'gen_ha')
 const haPlan=buildBkmActualPlan({
  bkmDocId:'bkm-ha-1',
  revision:1,
  date:'2026-12-22',
  company:'GPA',
  number:'HDR-HA',
  resolvedRows:bkmOperationRows(haRows,'GPA'),
  materialEntries:[{pid:'J-012',code:'M01',name:'NK 20:30',unit:'Kg',hi:300,shi:300,wo:'WO-901',bkm:'BKM-HA',note:'',extra:[]}],
  username:'asisten_gpa',
  existingSyncedIds:[],
 })
 assert.equal(haPlan.entries[0].payload.actualAreaHa,6)
 assert.equal(haPlan.entries[0].payload.actualOutputQty,6)
 assert.equal(haPlan.entries[0].payload.actualOutputUnit,'Ha')
 assert.equal(haPlan.entries[0].payload.dailyVarianceHa,4)
 assert.equal(haPlan.entries[0].payload.materials[0].dosePerHa,50)

 // Legacy doc where Kg was mistakenly stored inside actualAreaHa
 const legacyDoc={
  id:'bkmactual_legacy__rk1',
  date:'2026-12-22',
  companyCode:'GPA',
  pid:'J-020',
  woNumber:'WO-KG-1',
  monthlyPlanLineId:'MP-KG-1',
  dailyPlanId:'DP-KG-1',
  operationCode:'107999',
  description:'Tabur Kapur',
  activity:'Tabur Kapur',
  actualAreaHa:1500,
  areaUnit:'Kg',
  manpower:4,
  sourceOrigin:'BKM',
  bkmDocId:'legacy-bkm',
  bkmRowKey:'rk1',
  materials:[{material:'Dolomit',totalMaterial:1500,unit:'Kg'}],
 }
 assert.deepEqual(resolveActualQuantity(legacyDoc),{isArea:false,areaHa:0,outputQty:1500,outputUnit:'Kg'})

 // New doc with actualAreaHa: 0 and actualOutputQty: 1500
 const newDoc={...legacyDoc,id:'bkmactual_new__rk2',bkmDocId:'new-bkm',bkmRowKey:'rk2',actualAreaHa:0,actualOutputQty:1500,actualOutputUnit:'Kg'}
 assert.deepEqual(resolveActualQuantity(newDoc),{isArea:false,areaHa:0,outputQty:1500,outputUnit:'Kg'})

 // bkmAggregation ignores both legacy and new Kg values for Ha HI/SHI
 const cands=buildBkmCandidates({
  date:'2026-12-22',
  actual:[legacyDoc,newDoc],
  history:[legacyDoc,newDoc],
  monthly:[{id:'MP-KG-1',planLineId:'MP-KG-1',companyCode:'GPA',pid:'J-020',operationCode:'107999',targetAreaHa:20,woNumber:'WO-KG-1'}],
  paddocks:[{pid:'J-020',companyCode:'GPA',farm:'F1',areaPlantedHa:20}],
 })
 assert.equal(cands.length,1)
 assert.equal(cands[0].hi,0)
 assert.equal(cands[0].shi,0)

 // reconcileWithdrawalWithBkm keeps pemakaianMaterial while luasHasil stays 0 Ha
 const wdMatch=reconcileWithdrawalWithBkm(
  {tanggal:'2026-12-22',namaMaterial:'Dolomit',nomorWo:'WO-KG-1',lokasi:'J-020',kodePaddock:'J-020',luarPaddock:false},
  [legacyDoc,newDoc],
 )
 assert.equal(wdMatch.pemakaianMaterial,3000)
 assert.equal(wdMatch.luasHasil,0)
})

test('Daily Plan keeps open Monthly Plan selectable when linked BKM Actuals are non-Ha (Kg) and all 6 modules use resolveActualQuantity',async()=>{
 const {readFileSync}=await import('node:fs')
 const {resolve}=await import('node:path')
 const {resolveActualQuantity}=await import('../src/bkmActualSync.mjs')

 // Exact user scenario: MP-GPA-202612-0202 (WO GPA_RFEB_0005, JAGF-2-H-029, Pupuk Extra)
 // Target 5.00 Ha with 5 Kg BKM records (including legacy docs storing Kg in actualAreaHa).
 const legacyKgReports=Array.from({length:5},(_,i)=>({
  id:`bkmactual_kg_${i+1}`,
  monthlyPlanLineId:'MP-GPA-202612-0202',
  pid:'JAGF-2-H-029',
  activity:'Pupuk Extra',
  actualAreaHa:250,
  areaUnit:'Kg',
  sourceOrigin:'BKM',
  deleted:false,
 }))
 const linkedHa=legacyKgReports.reduce((sum,r)=>sum+resolveActualQuantity(r).areaHa,0)
 assert.equal(linkedHa,0)
 const targetAreaHa=5
 const manualActualAreaHa=0
 assert.equal((linkedHa+manualActualAreaHa)<targetAreaHa-0.0001,true,'Monthly Plan must stay selectable in Daily Plan')

 const root=resolve(new URL('..',import.meta.url).pathname)
 const read=p=>readFileSync(resolve(root,p),'utf8')

 const dailySrc=read('src/DailyPlanWebEntryPanel.tsx')
 assert.match(dailySrc,/import\s*\{\s*resolveActualQuantity\s*\}\s*from\s*'\.\/bkmActualSync\.mjs'/)
 assert.match(dailySrc,/r\.deleted===true/)
 assert.doesNotMatch(dailySrc,/planNum\((r|data)\.actualAreaHa\)/)

 for(const file of [
  'src/MonthlyPlanImportPanel.tsx',
  'src/monthlyPlanPdfModel.mjs',
  'src/PlanReconciliationPanel.tsx',
  'src/unclearWorkModel.ts',
  'src/ActualPlanImportPanel.tsx',
 ]){
  const src=read(file)
  assert.match(src,/import\s*\{\s*resolveActualQuantity\s*\}\s*from\s*'\.\/bkmActualSync\.mjs'/,`${file} must import resolveActualQuantity`)
  assert.match(src,/resolveActualQuantity\(/,`${file} must use resolveActualQuantity`)
 }
 assert.match(read('src/MonthlyPlanPdfReport.tsx'),/parseActualFromDailyReport/, 'MonthlyPlanPdfReport must parse actuals via monthlyPlanPdfModel')
})

test('BKM Data Rekap date-range filter, inputter account resolution, sorting, and composite index',async()=>{
 const {readFileSync}=await import('node:fs')
 const {resolve}=await import('node:path')
 const {normalizeBkmDateRange,resolveBkmInputterAccount,sortBkmRecapsForList}=await import('../src/bkmActualSync.mjs')

 // Date range validation
 assert.deepEqual(normalizeBkmDateRange('2026-12-20'),{valid:true,from:'2026-12-20',to:'2026-12-20',error:''})
 assert.deepEqual(normalizeBkmDateRange('2026-12-01','2026-12-26'),{valid:true,from:'2026-12-01',to:'2026-12-26',error:''})
 assert.equal(normalizeBkmDateRange('2026-12-27','2026-12-01').valid,false)
 assert.match(normalizeBkmDateRange('2026-12-27','2026-12-01').error,/tidak boleh lebih besar/)
 assert.equal(normalizeBkmDateRange('26-12-2026','2026-12-26').valid,false)
 assert.equal(normalizeBkmDateRange('','2026-12-26').valid,false)

 // Inputter account resolution fallbacks
 assert.deepEqual(
  resolveBkmInputterAccount({ownerUid:'u12345678',profile:{fullName:'Budi Santoso',username:'budi_asisten',email:'budi@test.id',role:'asisten'}}),
  {label:'Budi Santoso',username:'budi_asisten',role:'Asisten'},
 )
 assert.deepEqual(
  resolveBkmInputterAccount({ownerUid:'u12345678',profile:{username:'owner_unm',email:'owner@test.id',role:'owner'}}),
  {label:'owner_unm',username:'',role:'Owner'},
 )
 assert.deepEqual(
  resolveBkmInputterAccount({ownerUid:'u12345678',profile:{fullName:'Siti',email:'siti@test.id',role:'mandor_spraying'}}),
  {label:'Siti',username:'siti@test.id',role:'Mandor Spraying'},
 )
 assert.deepEqual(
  resolveBkmInputterAccount({ownerUid:'u12345678',profile:{email:'akun@test.id'}}),
  {label:'akun@test.id',username:'',role:''},
 )
 assert.deepEqual(
  resolveBkmInputterAccount({ownerUid:'u12345678',profile:null,fallbackUsername:'synced_user'}),
  {label:'synced_user',username:'',role:''},
 )
 assert.deepEqual(
  resolveBkmInputterAccount({ownerUid:'abcdef123456',profile:null}),
  {label:'UID abcdef12',username:'',role:''},
 )

 // Stored doc fallback (non-Owner viewer without users/{uid} read access)
 assert.deepEqual(
  resolveBkmInputterAccount({ownerUid:'other99999',profile:{fullName:'Budi Santoso',username:'budi_asisten',role:'asisten'}}),
  {label:'Budi Santoso',username:'budi_asisten',role:'Asisten'},
 )

 // Sorting: date DESC, company ASC, numeric number ASC
 const sorted=sortBkmRecapsForList([
  {id:'1',date:'2026-12-20',company:'GPA',number:'BKM-10'},
  {id:'2',date:'2026-12-25',company:'MNM',number:'BKM-2'},
  {id:'3',date:'2026-12-25',company:'GPA',number:'BKM-10'},
  {id:'4',date:'2026-12-25',company:'GPA',number:'BKM-2'},
 ])
 assert.deepEqual(sorted.map(x=>x.id),['4','3','2','1'])

 // Static contracts
 const root=resolve(new URL('..',import.meta.url).pathname)
 const read=p=>readFileSync(resolve(root,p),'utf8')
 const ws=read('src/BkmWorkspace.tsx')
 assert.match(ws,/Dari Tanggal/)
 assert.match(ws,/Sampai Tanggal/)
 assert.match(ws,/Diinput Oleh/)
 assert.match(ws,/bkm-inputter-cell/)
 assert.match(ws,/Hari ini/)
 assert.match(ws,/7 Hari/)
 assert.match(ws,/Bulan ini/)
 assert.match(ws,/isForeignRecap/)
 assert.match(ws,/canCreateOrEditBkm/)
 assert.match(ws,/mode hanya-baca/)

 const fsSrc=read('src/bkmFirestore.ts')
 assert.match(fsSrc,/getUserProfileDoc/)
 assert.match(fsSrc,/where\('date','>=',from\)/)
 assert.match(fsSrc,/where\('date','<=',to\)/)
 assert.match(fsSrc,/inputtedBy:/)
 assert.match(fsSrc,/inputtedByUsername:/)
 assert.match(fsSrc,/inputtedByRole:/)
 assert.match(fsSrc,/storedProfile/)

 const rulesSrc=read('firestore.rules')
 assert.match(rulesSrc,/allow get, list: if bkmView\(\);/)
 assert.match(rulesSrc,/allow update: if bkmEdit\(\) && validBkmSnapshot\(\)\s*&& \(role\(\) == 'owner' \|\| resource\.data\.ownerUid == request\.auth\.uid\)/)
 assert.match(rulesSrc,/'inputtedBy','inputtedByUsername','inputtedByRole'/)

 const indexes=JSON.parse(read('firestore.indexes.json'))
 const hasBkmIndex=indexes.indexes.some(idx=>
  idx.collectionGroup==='foreman_work_recaps'
  && idx.fields?.length===2
  && idx.fields[0].fieldPath==='ownerUid'
  && idx.fields[1].fieldPath==='date',
 )
 assert.equal(hasBkmIndex,true,'firestore.indexes.json must include foreman_work_recaps (ownerUid, date) index')
})

test('BKM bulk download ZIP archive, ExcelJS round-trip, filename uniqueness, target selection, and UI contracts',async()=>{
 const {readFileSync}=await import('node:fs')
 const {resolve}=await import('node:path')
 const {default:ExcelJS}=await import('exceljs')
 const {buildBkmWorkbook}=await import('../src/bkmTemplateWorkbook.mjs')
 const {
  crc32,
  buildStoreZip,
  buildBkmBulkFileName,
  buildBkmBulkArchiveName,
  resolveBkmBulkTargets,
 }=await import('../src/bkmBulkExport.mjs')

 // Standard IEEE CRC-32 test vector
 assert.equal(crc32(new TextEncoder().encode('123456789')),0xcbf43926)

 // Filename sanitization and uniqueness
 const used=new Set()
 const n1=buildBkmBulkFileName({date:'2026-12-22',company:'GPA',division:'UnM',number:'BKM/01',inputtedByLabel:'Puji Hartono (Owner)'},0,used)
 const n2=buildBkmBulkFileName({date:'2026-12-22',company:'GPA',division:'UnM',number:'BKM/01',inputtedByLabel:'Puji Hartono (Owner)'},1,used)
 const n3=buildBkmBulkFileName({date:'2026-12-22',company:'GPA',division:'UnM',number:'BKM/01',inputtedByLabel:'Puji Hartono (Owner)'},2,used)
 assert.doesNotMatch(n1,/[<>:"/\\|?*]/)
 assert.match(n1,/\.xlsx$/)
 assert.match(n2,/_2\.xlsx$/)
 assert.match(n3,/_3\.xlsx$/)

 // Archive names
 assert.equal(buildBkmBulkArchiveName('zip','2026-12-22','2026-12-22',3),'Rekap-BKM-Bulk_2026-12-22_(3-rekap).zip')
 assert.equal(buildBkmBulkArchiveName('pdf','2026-12-21','2026-12-28',7),'Rekap-BKM-Bulk_2026-12-21_sd_2026-12-28_(7-rekap).pdf')

 // Target selection & chronological ordering
 const sample=[
  {id:'b',date:'2026-12-22',company:'GPA',number:'BKM-10'},
  {id:'a',date:'2026-12-21',company:'GPA',number:'BKM-1'},
  {id:'c',date:'2026-12-22',company:'GPA',number:'BKM-2'},
 ]
 assert.deepEqual(resolveBkmBulkTargets(sample,[]).map(x=>x.id),['a','c','b'])
 assert.deepEqual(resolveBkmBulkTargets(sample,['b','a']).map(x=>x.id),['a','b'])

 // Build real BKM .xlsx workbooks, bundle into STORE ZIP, parse headers & reload with ExcelJS
 const wb1=buildBkmWorkbook({company:'GPA',division:'UnM',date:'2026-12-21',number:'1',exactRowCounts:true,operations:[[1,'OP1','Spray','A-001',10,4,'Ha',10,5,5,0.5,'WO-1','1','1','']]})
 const wb2=buildBkmWorkbook({company:'GPA',division:'UnM',date:'2026-12-22',number:'2',exactRowCounts:true,operations:[[1,'OP2','Pupuk','A-002',8,3,'Ha',8,4,4,0.5,'WO-2','2','2','']]})
 const b1=new Uint8Array(await wb1.xlsx.writeBuffer())
 const b2=new Uint8Array(await wb2.xlsx.writeBuffer())
 const zip=buildStoreZip([{name:'Rekap-BKM-2026-12-21.xlsx',data:b1},{name:'Rekap-BKM-2026-12-22.xlsx',data:b2}])
 const dv=new DataView(zip.buffer,zip.byteOffset,zip.byteLength)
 assert.equal(dv.getUint32(0,true),0x04034b50,'ZIP must start with local file header signature')
 assert.equal(dv.getUint32(zip.length-22,true),0x06054b50,'ZIP must end with EOCD record')
 assert.equal(dv.getUint16(zip.length-22+10,true),2,'EOCD must report 2 entries')

 // Walk local headers, verify extracted bytes match originals and ExcelJS parses each workbook
 let off=0
 const extracted=[]
 while(dv.getUint32(off,true)===0x04034b50){
  const compSize=dv.getUint32(off+18,true)
  const nameLen=dv.getUint16(off+26,true)
  const extraLen=dv.getUint16(off+28,true)
  const name=new TextDecoder().decode(zip.subarray(off+30,off+30+nameLen))
  const dataStart=off+30+nameLen+extraLen
  const fileBytes=zip.subarray(dataStart,dataStart+compSize)
  extracted.push({name,fileBytes})
  off=dataStart+compSize
 }
 assert.equal(extracted.length,2)
 assert.deepEqual(extracted[0].fileBytes,b1)
 assert.deepEqual(extracted[1].fileBytes,b2)
 const reloaded=new ExcelJS.Workbook()
 await reloaded.xlsx.load(Buffer.from(extracted[0].fileBytes))
 assert.equal(reloaded.getWorksheet('Rekap BKM')?.getCell('D5').value,'2026-12-21')

 // Static UI & CSS isolation contracts
 const root=resolve(new URL('..',import.meta.url).pathname)
 const read=p=>readFileSync(resolve(root,p),'utf8')
 const ws=read('src/BkmWorkspace.tsx')
 assert.match(ws,/bkm-bulk-bar/)
 assert.match(ws,/handleBulkExcelZip/)
 assert.match(ws,/handleBulkPdf/)
 assert.match(ws,/Unduh Excel ZIP/)
 assert.match(ws,/Pilih semua rekap/)
 assert.match(ws,/buildBkmPdfDocument/)
 assert.match(ws,/toBkmPdfRecapInput/)
 assert.doesNotMatch(ws,/appendCanvasToPdf/)
 assert.doesNotMatch(ws,/bkm-bulk-pdf-stage/)

 const bkmCss=read('src/bkm-modern.css')
 assert.match(bkmCss,/\.bkm-bulk-bar\b/)
 assert.match(bkmCss,/\.bkm-bulk-excel-btn\b/)
 assert.match(bkmCss,/\.bkm-bulk-pdf-btn\b/)
 assert.doesNotMatch(bkmCss,/@media\s*\(\s*max-width:/,'bkm-modern.css must remain free of mobile max-width media queries')

 const mobileCss=read('src/ui-mobile.css')
 assert.match(mobileCss,/\.bkm-workspace\s+\.bkm-bulk-bar\b/)
 assert.match(mobileCss,/\.bkm-workspace\s+\.bkm-bulk-actions\b/)
})

test('buildCleanedBkmDocument resets entries while keeping date/company/division/global format and Clean button contracts',async()=>{
 const {readFileSync}=await import('node:fs')
 const {resolve}=await import('node:path')
 const {buildCleanedBkmDocument}=await import('../src/bkmActualSync.mjs')

 const cleaned=buildCleanedBkmDocument({
  current:{
   date:'2026-12-29',
   company:'GPA',
   division:'UnM',
   sheetTitle:'Judul Lama',
  },
  format:{
   sheetTitle:'REKAP BUKU KERJA ASISTEN',
   operationColumns:['Mandor','Cuaca'],
   materialColumns:['No Yonyou'],
  },
  createBlankRow:extraCount=>({extra:Array(extraCount).fill(''),bkm:'',note:''}),
  createBlankMaterial:extraCount=>({extra:Array(extraCount).fill(''),name:''}),
 })

 assert.equal(cleaned.id,'')
 assert.equal(cleaned.revision,0)
 assert.equal(cleaned.number,'')
 assert.equal(cleaned.date,'2026-12-29')
 assert.equal(cleaned.company,'GPA')
 assert.equal(cleaned.division,'UnM')
 assert.equal(cleaned.sheetTitle,'REKAP BUKU KERJA ASISTEN')
 assert.equal(cleaned.actualSync,undefined)
 assert.equal(cleaned.operationTotal,undefined)
 assert.equal(cleaned.ownerUid,undefined)
 assert.equal(cleaned.inputtedByLabel,undefined)
 assert.equal(cleaned.inputtedByUsername,undefined)
 assert.equal(cleaned.inputtedByRole,undefined)
 assert.deepEqual(cleaned.operationColumns,['Mandor','Cuaca'])
 assert.deepEqual(cleaned.materialColumns,['No Yonyou'])
 assert.equal(cleaned.rows.length,10)
 assert.equal(cleaned.rows[0].extra.length,2)
 assert.equal(cleaned.materialEntries?.length,10)
 assert.equal(cleaned.materialEntries?.[0].extra.length,1)

 const cleanedNoMatCols=buildCleanedBkmDocument({
  current:{date:'2026-12-29',company:'MNM',division:''},
  format:{sheetTitle:'',operationColumns:[],materialColumns:[]},
  createBlankRow:extraCount=>({extra:Array(extraCount).fill('')}),
  createBlankMaterial:extraCount=>({extra:Array(extraCount).fill('')}),
 })
 assert.equal(cleanedNoMatCols.division,'UnM')
 assert.equal(cleanedNoMatCols.sheetTitle,'REKAP BUKU KERJA MANDOR')
 assert.equal(cleanedNoMatCols.materialEntries,undefined)

 const root=resolve(new URL('..',import.meta.url).pathname)
 const read=p=>readFileSync(resolve(root,p),'utf8')
 const ws=read('src/BkmWorkspace.tsx')
 assert.match(ws,/cleanInputForm/)
 assert.match(ws,/bkm-clean-btn/)
 assert.match(ws,/Clean input Rekap BKM/)
 assert.match(ws,/dirtySinceSave/)

 const bkmCss=read('src/bkm-modern.css')
 assert.match(bkmCss,/\.bkm-clean-btn\b/)
 assert.doesNotMatch(bkmCss,/@media\s*\(\s*max-width:/,'bkm-modern.css must remain free of mobile max-width media queries')

 const mobileCss=read('src/ui-mobile.css')
 assert.match(mobileCss,/\.bkm-workspace\s+\.bkm-input-actions\s+\.bkm-clean-btn\b/)
 assert.match(mobileCss,/\.bkm-workspace\s+\.bkm-input-actions\s+\.bkm-mobile-icon-btn\s*\{[\s\S]*width:\s*36px\s*!important;[\s\S]*padding:\s*0\s*!important;/)
 assert.match(mobileCss,/\.bkm-workspace\s+\.bkm-input-actions\s+\.bkm-mobile-icon-btn\s+\.bkm-desktop-label\s*\{\s*display:\s*none\s*!important;\s*\}/)
 assert.match(ws,/'sync'\|'draft'/)
 assert.match(ws,/bkm-mobile-icon-btn bkm-load-source-btn/)
 assert.match(ws,/bkm-mobile-icon-btn bkm-local-draft-btn/)
 assert.match(ws,/aria-label="Simpan draft lokal"/)
 assert.match(bkmCss,/\.bkm-workspace\s+\.bkm-mobile-icon-btn\s+svg\b/)
})

test('shouldAutoSyncBkmSource triggers only for editable new BKM drafts with valid changed dates and UI contracts',async()=>{
 const {readFileSync}=await import('node:fs')
 const {resolve}=await import('node:path')
 const {shouldAutoSyncBkmSource}=await import('../src/bkmActualSync.mjs')

 const base={view:'input',serverAvailable:true,uid:'user-1',editable:true,reportId:'',date:'2026-12-30',loadedDate:''}
 assert.equal(shouldAutoSyncBkmSource(base),true)
 assert.equal(shouldAutoSyncBkmSource({...base,loadedDate:'2026-12-29'}),true)
 assert.equal(shouldAutoSyncBkmSource({...base,loadedDate:'2026-12-30'}),false)
 assert.equal(shouldAutoSyncBkmSource({...base,reportId:'saved-doc-1'}),false)
 assert.equal(shouldAutoSyncBkmSource({...base,date:''}),false)
 assert.equal(shouldAutoSyncBkmSource({...base,date:'2026-12'}),false)
 assert.equal(shouldAutoSyncBkmSource({...base,view:'data'}),false)
 assert.equal(shouldAutoSyncBkmSource({...base,view:'preview'}),false)
 assert.equal(shouldAutoSyncBkmSource({...base,serverAvailable:false}),false)
 assert.equal(shouldAutoSyncBkmSource({...base,editable:false}),false)
 assert.equal(shouldAutoSyncBkmSource({...base,uid:''}),false)

 const root=resolve(new URL('..',import.meta.url).pathname)
 const ws=readFileSync(resolve(root,'src/BkmWorkspace.tsx'),'utf8')
 assert.match(ws,/shouldAutoSyncBkmSource/)
 assert.match(ws,/sourceSyncing/)
 assert.match(ws,/tersinkron otomatis/)
 assert.match(ws,/aria-label="Muat sumber tanggal"/)
 assert.match(ws,/forceRefreshMaster:true/)
})

test('extractBkmDateScope and mergeScopedBkmSources scope reads to date/WO/PID without leaking future dates or non-BKM actuals',async()=>{
 const {extractBkmDateScope,mergeScopedBkmSources}=await import('../src/bkmActualSync.mjs')

 const scope=extractBkmDateScope({
  daily:[
   {monthlyPlanLineId:'MP-1',woNumber:'wo_001',pid:'j-001'},
   {monthlyPlanLineId:'MP-2',woNumber:'WO_002',pid:'J-002'},
  ],
  actual:[
   {monthlyPlanLineId:'MP-1',woNumber:'WO_001',paddockRaw:'j-003'},
   {monthlyPlanLineId:'',woNumber:'',pid:''},
  ],
 })
 assert.deepEqual(scope.lines,['MP-1','MP-2'])
 assert.deepEqual(scope.activeWos,['wo_001','WO_001','WO_002'])
 assert.deepEqual(scope.activePids,['j-001','J-001','J-002','j-003','J-003'])

 const merged=mergeScopedBkmSources({
  date:'2026-12-30',
  withdrawalsToday:[
   {id:'w1',tanggal:'2026-12-30',namaMaterial:'Urea'},
  ],
  withdrawalsByWo:[
   {id:'w1',tanggal:'2026-12-30',namaMaterial:'Urea'},
   {id:'w2',tanggal:'2026-12-25',namaMaterial:'NPK'},
   {id:'w-future',tanggal:'2026-12-31',namaMaterial:'Future'},
  ],
  withdrawalsByPid:[
   {id:'w3',tanggal:'2026-12-20',namaMaterial:'Borate'},
  ],
  actual:[
   {id:'a-qc',date:'2026-12-30',sourceOrigin:'QC'},
   {id:'a-bkm-today',date:'2026-12-30',sourceOrigin:'BKM'},
  ],
  history:[
   {id:'a-bkm-prev',date:'2026-12-25',bkmDocId:'bkm-1'},
   {id:'a-web',date:'2026-12-25',sourceOrigin:'WEB'},
  ],
  bkmActualsByWo:[
   {id:'a-bkm-prev',date:'2026-12-25',bkmDocId:'bkm-1'},
   {id:'a-bkm-future',date:'2026-12-31',sourceOrigin:'BKM'},
  ],
 })
 assert.deepEqual(merged.withdrawals.map(w=>w.id),['w1','w2','w3'])
 assert.deepEqual(merged.bkmActuals.map(a=>a.id),['a-bkm-today','a-bkm-prev'])
})

test('summarizeBkmRecapJobs merges duplicate WO + location into 1 item with per-unit HI totals and UI contracts',async()=>{
 const {readFileSync}=await import('node:fs')
 const {resolve}=await import('node:path')
 const {summarizeBkmRecapJobs,bkmActualDocId}=await import('../src/bkmActualSync.mjs')

 // 4 rows sharing the same WO & Paddock (mixed Ha and Jam units) -> MUST collapse into 1 unique group
 const sameWoRows=[
  {rowKey:'r1',shift:'1',hkOverride:1,candidate:{wo:'GPA_RFPS_0006',pid:'JAGF-2-H-011',description:'First Post Emergent Herbicide',uom:'Jam',hk:1},realization:{hi:9}},
  {rowKey:'r2',shift:'1',hkOverride:0.5,candidate:{wo:'GPA_RFPS_0006',pid:'JAGF-2-H-011',description:'First Post Emergent Herbicide',uom:'Ha',hk:0.5},realization:{hi:9.45}},
  {rowKey:'r3',shift:'1',hkOverride:1,candidate:{wo:'gpa_rfps_0006',pid:'jagf-2-h-011',description:'First Post Emergent Herbicide',uom:'Jam',hk:1},realization:{hi:8}},
  {rowKey:'r4',shift:'2',hkOverride:1,candidate:{wo:'GPA_RFPS_0006',pid:'JAGF-2-H-011',description:'Supervisi Support',uom:'Jam',hk:1},realization:{hi:8}},
 ]
 const resSame=summarizeBkmRecapJobs({
  resolvedRows:sameWoRows,
  bkmDocId:'doc-1',
  syncedActualIds:sameWoRows.map(r=>bkmActualDocId('doc-1',r.rowKey)),
 })
 assert.equal(resSame.totalRows,4)
 assert.equal(resSame.uniqueGroups,1)
 assert.equal(resSame.items[0].rowCount,4)
 assert.equal(resSame.items[0].syncedRowCount,4)
 assert.equal(resSame.items[0].wo,'GPA_RFPS_0006')
 assert.equal(resSame.items[0].pid,'JAGF-2-H-011')
 assert.equal(resSame.items[0].totalHk,3.5)
 assert.deepEqual(resSame.items[0].shifts,['1','2'])
 assert.deepEqual(resSame.items[0].activities,['First Post Emergent Herbicide','Supervisi Support'])
 assert.deepEqual(resSame.items[0].outputsByUnit,[
  {unit:'Jam',total:25},
  {unit:'Ha',total:9.45},
 ])

 // Same WO on different paddocks stays separate; manual rows without WO group by pid + activity
 const mixedRes=summarizeBkmRecapJobs({
  resolvedRows:[
   {rowKey:'a1',shift:'1',hkOverride:1,candidate:{wo:'WO-1',pid:'P-01',description:'Spray',uom:'Ha',hk:1},realization:{hi:5}},
   {rowKey:'a2',shift:'1',hkOverride:1,candidate:{wo:'WO-1',pid:'P-02',description:'Spray',uom:'Ha',hk:1},realization:{hi:3}},
   {rowKey:'m1',shift:'1',hkOverride:2,candidate:{wo:'',pid:'KM5',description:'Angkut Air',uom:'Jam',hk:2},realization:{hi:4}},
   {rowKey:'m2',shift:'2',hkOverride:1,candidate:{wo:'',pid:'KM5',description:'Angkut Air',uom:'Jam',hk:1},realization:{hi:2}},
  ],
 })
 assert.equal(mixedRes.totalRows,4)
 assert.equal(mixedRes.uniqueGroups,3)
 const manualItem=mixedRes.items.find(i=>!i.wo)
 assert.equal(manualItem?.rowCount,2)
 assert.equal(manualItem?.totalHk,3)
 assert.deepEqual(manualItem?.outputsByUnit,[{unit:'Jam',total:6}])

 const root=resolve(new URL('..',import.meta.url).pathname)
 const read=p=>readFileSync(resolve(root,p),'utf8')
 const ws=read('src/BkmWorkspace.tsx')
 assert.match(ws,/summarizeBkmRecapJobs/)
 assert.doesNotMatch(ws,/bkm-summary-btn/)
 assert.match(ws,/Ringkasan Pekerjaan & Lokasi/)
 assert.match(ws,/bkm-sync-badge is-clickable/)
 assert.doesNotMatch(ws,/useProgressiveRows\s*\(\s*displayedSaved\s*,\s*\{\s*getId\s*:/)

 const bkmCss=read('src/bkm-modern.css')
 assert.doesNotMatch(bkmCss,/\.bkm-summary-btn\b/)
 assert.match(bkmCss,/\.bkm-recap-summary-item\b/)
 assert.doesNotMatch(bkmCss,/@media\s*\(\s*max-width:/,'bkm-modern.css must remain free of mobile max-width media queries')

 const mobileCss=read('src/ui-mobile.css')
 assert.doesNotMatch(mobileCss,/\.bkm-workspace\s+button\.bkm-summary-btn\b/)
})

test('extractBkmRecapWoNumbers and sortAndFilterBkmRecaps sort by date/inputter/WO, filter fast, and match UI contracts',async()=>{
 const {readFileSync}=await import('node:fs')
 const {resolve}=await import('node:path')
 const {extractBkmRecapWoNumbers,sortAndFilterBkmRecaps}=await import('../src/bkmActualSync.mjs')

 assert.deepEqual(
  extractBkmRecapWoNumbers({
   rows:[
    {candidate:{wo:'WO_10'},filterWo:'wo_10'},
    {operationFields:{wo:'WO_2'}},
   ],
   materialEntries:[{wo:'WO_1'},{wo:'wo_2'}],
  }),
  ['WO_1','WO_2','WO_10'],
 )

 const sample=[
  {id:'r-nowo',date:'2026-12-28',company:'GPA',division:'UnM',number:'1',inputtedByLabel:'',rows:[{candidate:{pid:'KM5',description:'Angkut Air'}}]},
  {id:'r-b',date:'2026-12-30',company:'GPA',division:'UnM',number:'2',inputtedByLabel:'Siti Rahma',rows:[{candidate:{wo:'GPA_RFPS_0010',pid:'JAGF-2-H-011',description:'Spray'}}]},
  {id:'r-a',date:'2026-12-29',company:'MNM',division:'UnM',number:'3',inputtedByLabel:'Budi Santoso',rows:[{candidate:{wo:'GPA_RFPS_0002',pid:'JAGF-1-A-001',description:'Pupuk'}}]},
  {id:'r-c',date:'2026-12-29',company:'GPA',division:'UnM',number:'4',inputtedByLabel:'Agus Wijaya',rows:[{candidate:{wo:'GPA_RFPS_0006',pid:'JAGF-2-I-048',description:'Herbicide'}}]},
 ]

 // Sort by date desc & asc
 assert.deepEqual(sortAndFilterBkmRecaps(sample,{sortBy:'date',sortDir:'desc'}).map(x=>x.id),['r-b','r-c','r-a','r-nowo'])
 assert.deepEqual(sortAndFilterBkmRecaps(sample,{sortBy:'date',sortDir:'asc'}).map(x=>x.id),['r-nowo','r-c','r-a','r-b'])

 // Sort by inputter asc & desc (blank always last)
 assert.deepEqual(sortAndFilterBkmRecaps(sample,{sortBy:'inputter',sortDir:'asc'}).map(x=>x.id),['r-c','r-a','r-b','r-nowo'])
 assert.deepEqual(sortAndFilterBkmRecaps(sample,{sortBy:'inputter',sortDir:'desc'}).map(x=>x.id),['r-b','r-a','r-c','r-nowo'])

 // Sort by WO numeric asc & desc (blank WO always last)
 assert.deepEqual(sortAndFilterBkmRecaps(sample,{sortBy:'wo',sortDir:'asc'}).map(x=>x.id),['r-a','r-c','r-b','r-nowo'])
 assert.deepEqual(sortAndFilterBkmRecaps(sample,{sortBy:'wo',sortDir:'desc'}).map(x=>x.id),['r-b','r-c','r-a','r-nowo'])

 // Quick search by WO, inputter, and paddock
 assert.deepEqual(sortAndFilterBkmRecaps(sample,{query:'0006'}).map(x=>x.id),['r-c'])
 assert.deepEqual(sortAndFilterBkmRecaps(sample,{query:'siti'}).map(x=>x.id),['r-b'])
 assert.deepEqual(sortAndFilterBkmRecaps(sample,{query:'km5'}).map(x=>x.id),['r-nowo'])

 const root=resolve(new URL('..',import.meta.url).pathname)
 const read=p=>readFileSync(resolve(root,p),'utf8')
 const ws=read('src/BkmWorkspace.tsx')
 assert.match(ws,/sortAndFilterBkmRecaps/)
 assert.match(ws,/Urutkan Data Rekap/)
 assert.match(ws,/Cari Data Rekap/)
 assert.match(ws,/bkm-data-sort-bar/)
 assert.match(ws,/bkm-sort-th-btn/)
 assert.match(ws,/bkm-data-wo-chip/)

 const bkmCss=read('src/bkm-modern.css')
 assert.match(bkmCss,/\.bkm-data-sort-bar\b/)
 assert.match(bkmCss,/\.bkm-sort-th-btn\b/)
 assert.match(bkmCss,/\.bkm-data-wo-chip\b/)
 assert.doesNotMatch(bkmCss,/@media\s*\(\s*max-width:/,'bkm-modern.css must remain free of mobile max-width media queries')

 const mobileCss=read('src/ui-mobile.css')
 assert.match(mobileCss,/\.bkm-workspace\s+\.bkm-data-sort-bar\b/)
})




