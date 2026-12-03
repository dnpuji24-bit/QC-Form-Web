import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {initializeTestEnvironment,assertFails} from '@firebase/rules-unit-testing'
import {collection,deleteDoc,doc,getDocFromServer,getDocs,serverTimestamp,updateDoc,writeBatch} from 'firebase/firestore'
import {runQcReportCorrection} from '../src/qcOwnerFertilizerFirestore.mjs'
import {archiveQcReportInFirestore} from '../src/qcReportArchiveFirestore.mjs'
import {planFertilizerCorrection} from '../src/qcFertilizerCorrectionPlan.mjs'
import {qcMultiMaterialRows,qcWorkMap} from '../src/qcMultiPaddock.mjs'

const projectId='demo-qc-photo-test',emulator=process.env.FIRESTORE_EMULATOR_HOST||''
if(process.env.GCLOUD_PROJECT!==projectId||!/^127\.0\.0\.1:\d+$/.test(emulator))throw Error('Loopback demo emulator only')
const [host,port]=emulator.split(':')
const rules=readFileSync(new URL('../firestore.rules',import.meta.url),'utf8')
const env=await initializeTestEnvironment({projectId,firestore:{host,port:Number(port),rules}})
const actors=Object.fromEntries(['owner','mandor','other','inactive','manager'].map(name=>{
 const user={uid:'spark-'+name,email:name+'@example.test',username:'spark_'+name,
  role:['owner','inactive'].includes(name)?'owner':name==='manager'?'manager':'mandor_fertilizer',active:name!=='inactive',status:'approved'}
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
 return runQcReportCorrection({db,actor:user,currentUid:()=>user.uid,command})
}
const qcOldFields=['actualAreaHa','area','resultArea','paddockWorks','paddockWorkById','multiMaterialSources','pengisianList','actualPlanMaterials',
 'averageActualDosage','weightedActualDosage','productivityHaPerHour','catatan','noted',
 'estUsagePesticide1','estUsagePesticide2','estUsagePesticide3','estUsagePesticide4','estUsageAdjuvant',
 'actUsagePesticide1','actUsagePesticide2','actUsagePesticide3','actUsagePesticide4','actUsageAdjuvant']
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
  beforeQc:badHistory?{}:Object.fromEntries(qcOldFields.filter(field=>Object.hasOwn(multi.row,field)).map(field=>[field,multi.row[field]])),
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

 async function previewAndCommit(recordId,changes,operationId,name='owner'){
  const {version}=await execute(name,{action:'previewFertilizerCorrection',recordId})
  const payload={recordId,baseVersion:version,operationId,changes,reason:'Koreksi hasil ukur'}
  const reviewed=await execute(name,{...payload,action:'previewFertilizerCorrection'})
  const submit={...payload,action:'correctFertilizerQc',baseActualVersion:reviewed.actualVersion}
  await execute(name,submit)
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

 const sprayId='qc-v2-spark-spray', spray=fixture(sprayId,2,{formType:'spray',pengisianList:[],actUsagePesticide1:'10',area:'2'})
 const spraySources=[{id:'p1',material:'Herbisida',unit:'L',quantity:10}]
 const sprayWorks=spray.row.paddockWorks.map(work=>({...work,materialAllocations:{p1:5}}))
 Object.assign(spray.row,{paddockWorks:sprayWorks,paddockWorkById:qcWorkMap(sprayWorks),multiMaterialSources:spraySources})
 spray.actual.forEach((item,i)=>Object.assign(item.data,{qcFormType:'spray',materials:qcMultiMaterialRows(sprayWorks[i],spraySources)}))
 await env.withSecurityRulesDisabled(async context=>{
  const db=context.firestore(),batch=writeBatch(db)
  batch.set(doc(db,'qc_records',sprayId),spray.row)
  for(const {id,data} of spray.actual)batch.set(doc(db,'daily_reports',id),data)
  await batch.commit()
 })

 const menuKeys=['qc_dashboard','qc_spraying','qc_fertilizer','qc_records','qc_logs','qc_settings',
  'data_plan_summary','data_plan_monthly','data_plan_monthly_import','data_plan_daily','data_plan_daily_import',
  'data_plan_actual','data_plan_actual_import','data_plan_reconciliation','data_master_paddock_list','data_master_paddock_import',
  'data_master_activity_list','data_master_activity_manage','data_master_activity_resources','data_master_activity_import',
  'data_company','data_unit_dispatch','data_master_employees']
 function savePermissions(role,sequence,permissions){
  const {db,user}=actors.owner,batch=writeBatch(db),adminAuditId='ua_'+String(sequence).padStart(24,'0')
  batch.set(doc(db,'role_access',role),{role,permissions:{...Object.fromEntries(menuKeys.map(key=>[key,'view'])),...permissions},
   updatedAt:serverTimestamp(),updatedBy:user.uid,adminAuditId})
  batch.set(doc(db,'qc_admin_audit',adminAuditId),{action:'setPermissions',target:role,before:'template',after:'updated',
   actorUid:user.uid,createdAt:serverTimestamp()})
  return batch.commit()
 }
 const archive=(name,id,baseRevision,operationId)=>{
  const {db,user}=actors[name]
  return archiveQcReportInFirestore({db,uid:user.uid,currentUid:()=>user.uid,id,baseRevision,operationId,reason:'Uji arsip laporan'})
 }
 const sprayEdit={paddocks:[{workId:'w0',areaHa:2.5,allocations:{p1:7}}]}
 await assertFails(savePermissions('mandor_fertilizer',1,{qc_fertilizer_report_delete:'edit'}))
 await savePermissions('mandor_fertilizer',2,{qc_fertilizer:'edit',qc_fertilizer_report_edit:'view',qc_fertilizer_report_delete:'view'})
 await savePermissions('manager',3,{qc_spray_report_edit:'edit',qc_spray_report_delete:'none',qc_fertilizer_report_edit:'none'})
 await assertFails(previewAndCommit(reportId,{note:'Edit Fertilizer'},'manager_denied','manager'))
 await previewAndCommit(sprayId,sprayEdit,'spray_manager','manager')
 const sprayEdited=await read('owner','qc_records',sprayId)
 assert.equal(sprayEdited.actUsagePesticide1,'12')
 assert.equal(sprayEdited.actualAreaHa,3.5)
 assert.equal(sprayEdited.ownerUid,actors.mandor.user.uid)
 assert.equal((await read('owner','daily_reports',spray.actual[0].id)).materials[0].totalMaterial,7)
 assert.equal((await read('owner','daily_reports',spray.actual[0].id)).actualAreaHa,2.5)
 assert.deepEqual(await read('owner','daily_reports',spray.actual[1].id),spray.actual[1].data)
 await assertFails(archive('manager',sprayId,'owner_spray_manager','manager_denied'))
 await assertFails(archive('other',wideId,'owner_wide','mandor_denied'))
 await assertFails(deleteDoc(doc(actors.owner.db,'qc_records',wideId)))
 assert.equal((await read('owner','qc_records',wideId)).actualAreaHa,12)
 console.log('PASS: saved role permissions distinguish type and action, and Mandor cannot manage another author')

 await savePermissions('manager',4,{qc_spray_report_edit:'none',qc_spray_report_delete:'edit'})
 await assertFails(previewAndCommit(sprayId,{note:'Akses edit ditarik'},'revoked','manager'))
 await previewAndCommit(sprayId,{note:'Edit langsung oleh Owner'},'spray_owner')
 const sprayBackup=await read('owner','qc_records',sprayId)
 await assert.rejects(archive('manager',sprayId,'owner_spray_manager','stale'),/QC_REVISION_CONFLICT/)
 await archive('manager',sprayId,'owner_spray_owner','archive-spray')
 assert.equal(await read('owner','qc_records',sprayId),undefined)
 assert.deepEqual(await read('owner','qc_archived_records',sprayId),sprayBackup)
 assert.equal((await archive('manager',sprayId,'owner_spray_owner','archive-spray')).replayed,true)
 const archivedSprayActual=await read('owner','qc_archived_actuals',sprayId)
 assert.equal(archivedSprayActual.byId[spray.actual[0].id].materials[0].totalMaterial,7)
 for(const {id} of spray.actual)assert.equal(await read('owner','daily_reports',id),undefined)
 await archive('mandor',draftId,'owner_draft','archive-own-draft')
 assert.equal(await read('owner','qc_records',draftId),undefined)
 assert.equal(await read('owner','qc_archived_actuals',draftId),undefined)
 await savePermissions('manager',5,{qc_fertilizer_report_edit:'edit'})
 await previewAndCommit(wideId,{paddocks:wide.row.paddockWorks.map(work=>({
  workId:work.workId,areaHa:2,allocations:{f1:9},
 }))},'manager_eight','manager')
 const wideBackup=await read('owner','qc_records',wideId)
 assert.equal(wideBackup.actualAreaHa,16)
 await archive('owner',wideId,'owner_manager_eight','archive-eight')
 assert.deepEqual(await read('owner','qc_archived_records',wideId),wideBackup)
 assert.equal(await read('owner','qc_records',wideId),undefined)
 const archivedWideActual=await read('owner','qc_archived_actuals',wideId)
 for(const {id} of wide.actual){
  assert.equal(await read('owner','daily_reports',id),undefined)
  assert.equal(archivedWideActual.byId[id].actualAreaHa,2)
 }
 console.log('PASS: Spraying and Fertilizer archive originals and remove linked Actual rows atomically, including eight paddocks')
}finally{await env.cleanup()}
