import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {initializeTestEnvironment,assertFails} from '@firebase/rules-unit-testing'
import {collection,doc,getDocFromServer,getDocs,serverTimestamp,updateDoc,writeBatch} from 'firebase/firestore'
import {runOwnerFertilizerCorrection} from '../src/qcOwnerFertilizerFirestore.mjs'
import {planFertilizerCorrection} from '../src/qcFertilizerCorrectionPlan.mjs'
import {qcMultiMaterialRows,qcWorkMap} from '../src/qcMultiPaddock.mjs'

const projectId='demo-qc-photo-test',emulator=process.env.FIRESTORE_EMULATOR_HOST||''
if(process.env.GCLOUD_PROJECT!==projectId||!/^127\.0\.0\.1:\d+$/.test(emulator))throw Error('Loopback demo emulator only')
const [host,port]=emulator.split(':')
const rules=readFileSync(new URL('../firestore.rules',import.meta.url),'utf8')
const env=await initializeTestEnvironment({projectId,firestore:{host,port:Number(port),rules}})
const actors=Object.fromEntries(['owner','mandor','other','inactive'].map(name=>{
 const user={uid:'spark-'+name,email:name+'@example.test',username:'spark_'+name,
  role:['owner','inactive'].includes(name)?'owner':'mandor_fertilizer',active:name!=='inactive',status:'approved'}
 return [name,{user,db:env.authenticatedContext(user.uid,{email:user.email}).firestore()}]
}))
const reportId='qc-v2-spark-multi',draftId='qc-v2-spark-draft',singleId='qc-v2-spark-single',wideId='qc-v2-spark-eight'
function fixture(id,size,overrides={}){
 const works=Array.from({length:size},(_,i)=>({
  workId:'w'+i,dailyPlanId:'DP-'+i,pid:'A-00'+i,woNumber:'WO-1',activity:'Top Dressing',areaHa:1,
  plannedDailyAreaHa:3,completed:true,materialAllocations:{f1:5},
 }))
 const sources=[{id:'f1',material:'DAP',unit:'kg',quantity:size*5}]
 const row={id,formType:'fertilizer',date:'2001-01-01',ownerUid:actors.mandor.user.uid,inputtedBy:actors.mandor.user.username,
  saveType:'ready',createdAt:'2001-01-01T00:00:00Z',clientRevision:'old-1',operationalSaveId:'old-1',firestoreSaveState:'confirmed',
  dailyPlanId:'DP-0',pid:'A-000',paddock:'A-000',actualAreaHa:size,plannedDailyAreaHa:3,noted:'Lama',catatan:'Lama',
  effectiveWorkingMinutes:60,multiPaddockMode:true,paddockWorks:works,paddockWorkById:qcWorkMap(works),multiMaterialSources:sources,
  pengisianList:[{sourceFillingId:'f1',jenisPupuk:'DAP',jumlah:size*5,hasilKerja:size,dosisAktual:5}],
  operationalPhotoManifest:{main:{objectPath:'test-only-original'}},...overrides}
 const actual=row.saveType==='draft'?[]:works.map((w,i)=>({
  id:'qcactual_'+id+(row.multiPaddockMode?'__'+w.workId:''),
  data:{sourceOrigin:'QC',qcRecordId:id,qcFormType:'fertilizer',qcWorkId:w.workId,pid:w.pid,dailyPlanId:w.dailyPlanId,
   woNumber:w.woNumber,date:row.date,actualAreaHa:w.areaHa,plannedDailyAreaHa:3,dailyVarianceHa:2,
   notes:row.multiPaddockMode?'AUTO QC · MULTI-PADDOCK · '+(i+1)+'/'+size+' · Lama':'AUTO QC · FERTILIZER · Lama',
   materials:row.multiPaddockMode?qcMultiMaterialRows(w,sources):row.actualPlanMaterials},
 }))
 return {row,actual}
}
const multi=fixture(reportId,2),draft=fixture(draftId,2,{saveType:'draft'}),wide=fixture(wideId,8)
const single=fixture(singleId,1,{multiPaddockMode:false,actualPlanMaterials:[{material:'DAP',dosePerHa:5,totalMaterial:5,unit:'kg'}]})
const read=(actor,path,id)=>getDocFromServer(doc(actors[actor].db,path,id)).then(s=>s.data())
const execute=(name,command)=>{
 const {user,db}=actors[name]
 return runOwnerFertilizerCorrection({db,actor:user,currentUid:()=>user.uid,command})
}
const initial=recordId=>execute('owner',{action:'previewFertilizerCorrection',recordId})
const qcOldFields=['actualAreaHa','area','resultArea','paddockWorks','paddockWorkById','multiMaterialSources','pengisianList','actualPlanMaterials',
 'averageActualDosage','weightedActualDosage','productivityHaPerHour','catatan','noted']
const values=(row,fields)=>Object.fromEntries(fields.map(key=>[key,row[key]??null]))
const actualOldFields=['actualAreaHa','dailyVarianceHa','materials','notes']
const edits={paddocks:[{workId:'w0',areaHa:2.5,allocations:{f1:17}}]}
function direct(name,op,{patch={},skipActual=false,badHistory=false}={}){
 const {db,user}=actors[name],batch=writeBatch(db),revision='owner_'+op
 const planned=planFertilizerCorrection(multi.row,multi.actual,edits)
 batch.update(doc(db,'qc_records',reportId),{...planned.patch,...patch,clientRevision:revision,operationalSaveId:revision,updatedBy:user.username,updatedAt:serverTimestamp()})
 if(!skipActual)for(const item of planned.actualPatches)batch.update(doc(db,'daily_reports',item.id),{
  ...item.patch,lastModifiedSource:'QC_OWNER_CORRECTION',qcOwnerCorrectionRevision:revision,qcOwnerCorrectionWorkIndex:item.workIndex,
  updatedBy:user.username,updatedAt:serverTimestamp(),
 })
 batch.set(doc(db,'qc_fertilizer_owner_corrections',reportId+':'+revision),{
  recordId:reportId,revision,baseRevision:'old-1',actorUid:user.uid,reason:'Uji koreksi',createdAt:serverTimestamp(),changes:edits,
  beforeQc:badHistory?{}:values(multi.row,qcOldFields),
  beforeActual:Object.fromEntries(planned.actualPatches.map(item=>[item.id,values(item.before,actualOldFields)])),
 })
 return batch.commit()
}

try{
 await env.clearFirestore()
 await env.withSecurityRulesDisabled(async context=>{
  const batch=writeBatch(context.firestore())
  for(const {user} of Object.values(actors))batch.set(doc(context.firestore(),'users',user.uid),user)
  for(const test of [multi,draft,single,wide]){
   batch.set(doc(context.firestore(),'qc_records',test.row.id),test.row)
   for(const {id,data} of test.actual)batch.set(doc(context.firestore(),'daily_reports',id),data)
  }
  await batch.commit()
 })
 await assertFails(direct('other','foreign'))
 await assertFails(direct('mandor','mandor_owner_route'))
 await assertFails(direct('inactive','inactive'))
 await assertFails(direct('owner','partial',{skipActual:true}))
 await assertFails(direct('owner','tamper_history',{badHistory:true}))
 await assertFails(direct('owner','change_owner',{patch:{ownerUid:actors.other.user.uid}}))
 await assertFails(direct('owner','change_total',{patch:{actualAreaHa:99}}))
 await assertFails(updateDoc(doc(actors.owner.db,'daily_reports',multi.actual[0].id),{
  actualAreaHa:42,qcOwnerCorrectionRevision:'owner_forged',lastModifiedSource:'QC_OWNER_CORRECTION',updatedAt:serverTimestamp(),
 }))
 assert.equal((await read('owner','qc_records',reportId)).clientRevision,'old-1')
 assert.equal((await read('owner','daily_reports',multi.actual[0].id)).actualAreaHa,1)
 console.log('PASS: unauthorized, incomplete, stale, and forged transactions cannot change QC or Actual')

 async function previewAndCommit(recordId,changes,operationId){
  const {version}=await initial(recordId)
  const payload={recordId,baseVersion:version,operationId,changes,reason:'Koreksi hasil ukur'}
  const reviewed=await execute('owner',{...payload,action:'previewFertilizerCorrection'})
  const submit={...payload,action:'correctFertilizerQc',baseActualVersion:reviewed.actualVersion}
  await execute('owner',submit)
  return {reviewed,submit}
 }
 const {reviewed,submit}=await previewAndCommit(reportId,edits,'first')
 assert.equal(reviewed.actualRows.length,1)
 assert.equal(reviewed.actualRows[0].after.actualAreaHa,2.5)
 const corrected=await read('owner','qc_records',reportId)
 assert.equal(corrected.actualAreaHa,3.5)
 assert.equal(corrected.pengisianList[0].jumlah,22)
 assert.equal(corrected.ownerUid,multi.row.ownerUid)
 assert.equal(corrected.inputtedBy,multi.row.inputtedBy)
 assert.equal(corrected.createdAt,multi.row.createdAt)
 assert.deepEqual(corrected.operationalPhotoManifest,multi.row.operationalPhotoManifest)
 const actual1=await read('owner','daily_reports',multi.actual[0].id)
 assert.equal(actual1.actualAreaHa,2.5)
 assert.equal(actual1.materials[0].totalMaterial,17)
 assert.equal(actual1.materials[0].dosePerHa,6.8)
 assert.deepEqual(await read('owner','daily_reports',multi.actual[1].id),multi.actual[1].data)
 assert.ok((await execute('owner',submit)).replayed)
 const audit=await read('owner','qc_fertilizer_owner_corrections',reportId+':owner_first')
 assert.equal(audit.beforeQc.paddockWorks[0].areaHa,1)
 assert.equal(audit.beforeQc.paddockWorks[0].materialAllocations.f1,5)
 assert.equal(audit.beforeActual[multi.actual[0].id].materials[0].totalMaterial,5)
 await assertFails(updateDoc(doc(actors.owner.db,'qc_fertilizer_owner_corrections',reportId+':owner_first'),{reason:'Ubah riwayat'}))
 await previewAndCommit(reportId,{paddocks:[{workId:'w0',areaHa:3,allocations:{f1:18}}]},'second')
 const second=await read('owner','qc_fertilizer_owner_corrections',reportId+':owner_second')
 assert.equal(second.beforeQc.paddockWorks[0].areaHa,2.5)
 assert.equal(second.beforeActual[multi.actual[0].id].materials[0].totalMaterial,17)
 assert.deepEqual((await read('owner','qc_fertilizer_owner_corrections',reportId+':owner_first')).beforeQc,audit.beforeQc)
 assert.equal((await getDocs(collection(actors.owner.db,'qc_records'))).size,4)
 assert.equal((await getDocs(collection(actors.owner.db,'daily_reports'))).size,11)
 console.log('PASS: Owner updates the original QC and Actual IDs while preserving immutable revision history')

 await previewAndCommit(singleId,{fillings:[{jumlah:15,hasilKerja:2}]},'single')
 assert.equal((await read('owner','daily_reports',single.actual[0].id)).actualAreaHa,2)
 await previewAndCommit(draftId,edits,'draft')
 assert.equal((await read('owner','qc_records',draftId)).saveType,'draft')
 assert.equal((await getDocs(collection(actors.owner.db,'daily_reports'))).size,11)
 await previewAndCommit(wideId,{paddocks:wide.row.paddockWorks.map(w=>({
  workId:w.workId,areaHa:1.5,allocations:{f1:6},
 }))},'wide')
 assert.equal((await read('owner','qc_records',wideId)).actualAreaHa,12)
 for(const {id} of wide.actual)assert.equal((await read('owner','daily_reports',id)).materials[0].totalMaterial,6)
 console.log('PASS: single, draft, and eight-paddock transactions are accepted by the same rules')

 function ordinary(name,id,revision){
  const {db,user}=actors[name],batch=writeBatch(db)
  batch.update(doc(db,'qc_records',id),{clientRevision:revision,operationalSaveId:revision,noted:'Catatan mandor'})
  batch.set(doc(db,'qc_operational_audit',id+':'+revision),{
   recordId:id,revision,actorUid:user.uid,username:user.username,formType:'fertilizer',saveType:'ready',createdAt:serverTimestamp(),
  })
  return batch.commit()
 }
 await assertFails(ordinary('other',reportId,'not-own'))
 await ordinary('mandor',reportId,'ordinary-own')
 assert.equal((await read('mandor','qc_records',reportId)).noted,'Catatan mandor')
 console.log('PASS: Mandor still edits their own report only, including after Owner correction')
}finally{await env.cleanup()}
