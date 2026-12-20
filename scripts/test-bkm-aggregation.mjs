import assert from 'node:assert/strict'
import {test} from 'node:test'
import {buildBkmCandidates,bkmAvailableCandidates} from '../src/bkmAggregation.mjs'
const date='2026-11-27',past='2026-11-26'
const line={companyCode:'GPA',pid:'J-012',monthlyPlanLineId:'P1',woNumber:'WO-1',activity:'Fertilizer',description:'Top Dressing C',operationCode:'107241'}
test('dropdown candidates only represent the selected company and date',()=>{
 const rows=buildBkmCandidates({date,daily:[
  {...line,id:'selected',date},
  {...line,id:'other-company',date,companyCode:'MNM',pid:'OTHER',woNumber:'WO-MNM'},
  {...line,id:'other-date',date:past,pid:'OLD',woNumber:'WO-OLD'},
 ]})
 assert.deepEqual(bkmAvailableCandidates(rows,'GPA','').map(row=>[row.pid,row.wo]),[['J-012','WO-1']])
 assert.deepEqual(bkmAvailableCandidates(rows,'MNM','').map(row=>[row.pid,row.wo]),[['OTHER','WO-MNM']])
})
const other={...line,monthlyPlanLineId:'P2',pid:'J-013'}
const daily=[{...line,id:'D1',dailyPlanId:'D1',date,shift:'1'},{...line,id:'D2',dailyPlanId:'D2',date,shift:'2'},{...other,id:'D3',dailyPlanId:'D3',date,shift:'1'}]
const a=(id,extra={})=>({...line,id,actualReportId:id,dailyPlanId:'D1',date,shift:'1',actualAreaHa:5,manpower:3,sourceOrigin:'WEB',...extra})
const actual=[a('A1'),a('A2',{dailyPlanId:'D2',shift:'2',actualAreaHa:8,manpower:4}),a('A3',{...other,dailyPlanId:'D3',actualAreaHa:2})]
const history=[a('A0',{date:past,actualAreaHa:4}),...actual,a('future',{date:'2026-11-28',actualAreaHa:99})]
const monthly=[{...line,id:'P1',planLineId:'P1',targetAreaHa:20},{...other,id:'P2',planLineId:'P2',targetAreaHa:10}]
const paddocks=[{id:'J-012',pid:'J-012',companyCode:'GPA',areaPlantedHa:25},{id:'J-013',pid:'J-013',companyCode:'GPA',areaPlantedHa:14}]
test('same WO on distinct paddocks, both shifts, as-of SHI, no duplicate record',()=>{
 const rows=buildBkmCandidates({date,daily,actual,history,monthly,paddocks})
 assert.equal(rows.length,2)
 assert.equal(rows[0].hi,13);assert.equal(rows[0].shi,17)
 assert.equal(rows[0].target,20);assert.equal(rows[0].progress,85);assert.equal(rows[0].hk,7)
 assert.equal(rows[0].area,25);assert.equal(rows[1].hi,2)
 assert.equal(bkmAvailableCandidates(rows,'GPA','WO-1').length,2)
 assert.equal(bkmAvailableCandidates(rows,'GPA','').length,2)
 assert.equal(bkmAvailableCandidates(rows,'GPA','WO-OTHER').length,0)
 assert.equal(bkmAvailableCandidates(rows,' gpa ','wo-1').length,2)
})
test('optional WO and missing monthly link never invent a target or cumulative quantity',()=>{
 const r={...line,id:'D4',dailyPlanId:'D4',monthlyPlanLineId:'',woNumber:'',date}
 const [c]=buildBkmCandidates({date,daily:[r],actual:[{...r,id:'A4',actualReportId:'A4',actualAreaHa:3}],paddocks})
 assert.equal(c.wo,'');assert.equal(c.hi,3);assert.equal(c.shi,null);assert.equal(c.target,null);assert.equal(c.progress,null)
})
test('QC and manual actual overlap is blocked; no guessed HK or duplicated quantities',()=>{
 const rows=buildBkmCandidates({date,daily:[daily[0]],actual:[a('manual'),a('qc',{sourceOrigin:'QC',qcRecordId:'QC1'})],monthly,paddocks})
 assert.equal(rows[0].conflict,true);assert.equal(rows[0].hi,null);assert.equal(rows[0].shi,null)
})
test('material candidates come strictly from Pengambilan Material and prior BKM usage, never QC sourceFillingId',()=>{
 const measured=a('Q1',{sourceOrigin:'QC',qcRecordId:'Q1',qcWorkId:'W1',materials:[{material:'NK',unit:'Kg',totalMaterial:100,sourceFillingId:'fill1'},{material:'DAP',unit:'Kg',totalMaterial:20}]})
 const withdrawals=[
  {id:'w-1',tanggal:date,namaMaterial:'Urea',uom:'Kg',qtyDiambil:500,kodePaddock:'J-012',lokasi:'J-012',nomorWo:'WO-1',noYonyouReqF1:'F1-01',status:'Belum',deleted:false},
  {id:'w-cancel',tanggal:date,namaMaterial:'Urea',uom:'Kg',qtyDiambil:999,kodePaddock:'J-012',lokasi:'J-012',nomorWo:'WO-1',status:'Cancel',deleted:false},
  {id:'w-del',tanggal:date,namaMaterial:'Urea',uom:'Kg',qtyDiambil:999,kodePaddock:'J-012',lokasi:'J-012',nomorWo:'WO-1',status:'Belum',deleted:true},
  {id:'w-future',tanggal:'2026-11-28',namaMaterial:'Urea',uom:'Kg',qtyDiambil:999,kodePaddock:'J-012',lokasi:'J-012',nomorWo:'WO-1',status:'Belum',deleted:false},
 ]
 const bkmActuals=[
  {id:'b-prev',sourceOrigin:'BKM',bkmDocId:'bkm-prev',date:past,pid:'J-012',woNumber:'WO-1',deleted:false,materials:[{material:'Urea',totalMaterial:150,unit:'Kg'}]},
 ]
 const [r]=buildBkmCandidates({
  date,
  daily:[daily[0]],
  actual:[measured,{...measured,id:'duplicate'}],
  history:[{...measured,id:'Q0',qcRecordId:'Q0',date:past}],
  monthly,
  paddocks,
  withdrawals,
  bkmActuals,
  materials:[{id:'m1',materialName:'Urea',materialCode:'MAT-UREA',unit:'Kg'}],
 })
 assert.equal(r.hi,5);assert.equal(r.shi,10);assert.equal(r.hk,null)
 assert.equal(r.material.length,1)
 assert.equal(r.material[0].name,'Urea')
 assert.equal(r.material[0].code,'MAT-UREA')
 assert.equal(r.material[0].hi,500)
 assert.equal(r.material[0].shi,650)
 assert.equal(r.material[0].priorUsed,150)
 assert.equal(r.material[0].withdrawnToDate,500)
 assert.equal(r.material[0].remaining,-150)
 assert.ok(!r.warnings.some(w=>w.includes('material')))
})
test('excludeBkmDocId prevents self-counting loop, soft-deleted rows are ignored, and link fields propagate',()=>{
 const ownBkm=a('bkmactual_bkm1__r1',{sourceOrigin:'BKM',bkmDocId:'bkm1',bkmRowKey:'r1',actualAreaHa:9,manpower:5,shift:'2'})
 const deletedRow=a('bkmactual_old__r1',{sourceOrigin:'BKM',bkmDocId:'old',bkmRowKey:'r1',deleted:true,actualAreaHa:50})
 const priorActual=a('A0',{date:past,actualAreaHa:4,manpower:2})
 const [cand]=buildBkmCandidates({
  date,
  daily:[daily[0]],
  actual:[ownBkm,deletedRow],
  history:[priorActual,ownBkm,deletedRow],
  monthly,
  paddocks,
  excludeBkmDocId:'bkm1',
 })
 assert.equal(cand.hi,0)
 assert.equal(cand.shi,4)
 assert.equal(cand.monthlyPlanLineId,'P1')
 assert.equal(cand.dailyPlanId,'D1')
 assert.equal(cand.shift,'1')

 const conflictRows=buildBkmCandidates({
  date,
  daily:[daily[0]],
  actual:[a('manual'),{...ownBkm,shift:'1'}],
  monthly,
  paddocks,
 })
 assert.equal(conflictRows[0].conflict,true)
})
