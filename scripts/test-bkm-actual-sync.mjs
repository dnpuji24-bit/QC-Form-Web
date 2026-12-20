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
