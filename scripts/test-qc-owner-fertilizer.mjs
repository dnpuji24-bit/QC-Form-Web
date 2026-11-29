import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
import {test} from 'node:test'
import {createNativeAdminHandler} from '../server/qc-photo-access/nativeAdminHttp.mjs'
import {qcMultiMaterialRows,qcWorkMap} from '../src/qcMultiPaddock.mjs'
import {historicalFormChanges} from '../src/qcHistoricalForm.mjs'

const projectId='demo-qc-photo-test'
const emulator=process.env.FIRESTORE_EMULATOR_HOST||''
if(process.env.GCLOUD_PROJECT!==projectId||!/^127\.0\.0\.1:\d+$/.test(emulator))throw Error('Local demo Firestore emulator required')
const deps=createRequire(process.env.QC_TEST_FIREBASE_DEPS||new URL('../package.json',import.meta.url))
const {initializeApp,deleteApp}=deps('firebase-admin/app')
const {getFirestore,FieldValue}=deps('firebase-admin/firestore')
const {initializeTestEnvironment,assertSucceeds,assertFails}=deps('@firebase/rules-unit-testing')
const {deleteDoc,doc,serverTimestamp,writeBatch}=deps('firebase/firestore')

const [host,port]=emulator.split(':')
const env=await initializeTestEnvironment({projectId,firestore:{host,port:Number(port),rules:readFileSync(new URL('../firestore.rules',import.meta.url),'utf8')}})
const app=initializeApp({projectId})
const db=getFirestore(app)
const origin='http://127.0.0.1:4177'
const users={
 owner:{uid:'qa-owner',email:'owner@example.test',role:'owner',username:'qa_owner'},
 mandor:{uid:'qa-mandor',email:'mandor@example.test',role:'mandor_fertilizer',username:'qa_mandor'},
 other:{uid:'qa-other',email:'other@example.test',role:'mandor_fertilizer',username:'qa_other'},
}
const auth={verifyIdToken:async(token,checkRevoked)=>{
 assert.equal(checkRevoked,true)
 if(!Object.hasOwn(users,token))throw Object.assign(Error('Unknown token'),{code:'auth/invalid-id-token'})
 const {uid,email}=users[token]
 return {uid,email}
}}
const handler=createNativeAdminHandler({db,auth,allowedOrigin:origin,stamp:()=>FieldValue.serverTimestamp(),fertilizerAdminEnabled:true})
const server=createServer((req,res)=>void handler(req,res))
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
const url='http://127.0.0.1:'+server.address().port
const command=async(payload,token='owner')=>{
 const response=await fetch(url,{method:'POST',headers:{origin,authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(payload)})
 return {code:response.status,body:await response.json()}
}
const ref=(collection,id)=>db.collection(collection).doc(id)
const record=id=>ref('qc_records',id)
const actual=id=>ref('daily_reports','qcactual_'+id)
const owner=users.other
const materials=[{material:'DAP',dosePerHa:10,totalMaterial:20,unit:'kg'}]
const photo={main:{objectPath:'fixture/original.jpg'}}
function qc(id,overrides={}){
 return {id,ownerUid:owner.uid,inputtedBy:owner.username,formType:'fertilizer',saveType:'ready',firestoreSaveState:'confirmed',
  clientRevision:'initial',operationalSaveId:'operation_initial',paddock:'A-004',noUnit:'TR1',date:'2026-11-25',
  dailyPlanId:'DP-A',actualAreaHa:2,plannedDailyAreaHa:5,effectiveWorkingMinutes:60,catatan:'Lama',noted:'Lama',
  pengisianList:[{jumlah:20,hasilKerja:2,jenisPupuk:'DAP'}],actualPlanMaterials:materials,operationalPhotoManifest:photo,...overrides}
}
function linkedActual(id,overrides={}){
 return {sourceOrigin:'QC',qcRecordId:id,dailyPlanId:'DP-A',actualAreaHa:2,plannedDailyAreaHa:5,dailyVarianceHa:3,materials,
  inputtedBy:owner.username,notes:'AUTO QC · FERTILIZER · Lama',...overrides}
}
const baseAction=(action,recordId)=>({action,recordId})
const archive=(recordId,baseRevision='initial')=>({action:'archiveFertilizerQc',recordId,baseRevision,reason:'Laporan ganda',operationId:'archive-'+recordId})

await test('Owner manages another account’s Fertilizer report through the local HTTP service',async t=>{
 await env.clearFirestore()
 await Promise.all(Object.values(users).map(({uid,...profile})=>ref('users',uid).set({...profile,active:true,status:'approved'})))
 const id='qc-v2-other-fertilizer',own='qc-v2-mandor-fertilizer',spray='qc-v2-other-spray',multi='qc-v2-other-multi'
 const works=[
  {workId:'p1',dailyPlanId:'DP-A',pid:'A-004',materialAllocations:{f1:6,f2:2}},
  {workId:'p2',dailyPlanId:'DP-B',pid:'B-005',materialAllocations:{f1:9,f2:4}},
  {workId:'p3',dailyPlanId:'DP-C',pid:'C-006',materialAllocations:{f1:5,f2:4}},
 ].map(work=>({...work,activity:'Fertilizer application',areaHa:1,plannedDailyAreaHa:3,completed:true}))
 const fillings=[
  {sourceFillingId:'f1',jumlah:20,hasilKerja:2,jenisPupuk:'DAP',dosisAktual:10},
  {sourceFillingId:'f2',jumlah:10,hasilKerja:1,jenisPupuk:'DAP',dosisAktual:10},
 ]
 const sources=fillings.map(f=>({id:f.sourceFillingId,material:f.jenisPupuk,unit:'kg',quantity:f.jumlah}))
 const multiReport={multiPaddockMode:true,paddockWorks:works,paddockWorkById:qcWorkMap(works),
  actualAreaHa:3,multiMaterialSources:sources,pengisianList:fillings}
 const draft='qc-v2-other-draft-multi'
 await Promise.all([
  record(id).set(qc(id)),actual(id).set(linkedActual(id)),
  record(own).set(qc(own,{ownerUid:users.mandor.uid,inputtedBy:users.mandor.username})),
  record(spray).set(qc(spray,{formType:'spray'})),
  record(multi).set(qc(multi,multiReport)),
  record(draft).set(qc(draft,{...multiReport,saveType:'draft',paddockWorks:works.slice(0,2)})),
  ...works.map((w,i)=>actual(multi+'__'+w.workId).set(linkedActual(multi,{qcWorkId:w.workId,pid:w.pid,dailyPlanId:w.dailyPlanId,
   plannedDailyAreaHa:w.plannedDailyAreaHa,actualAreaHa:w.areaHa,dailyVarianceHa:2,materials:qcMultiMaterialRows(w,sources),
   notes:'AUTO QC · MULTI-PADDOCK · '+(i+1)+'/3 · Lama'}))),
 ])
 let correctedRevision
 await t.test('Mandor can edit own QC through ordinary Firestore access only',async()=>{
  const client=env.authenticatedContext(users.mandor.uid,{email:users.mandor.email}).firestore()
  const save=(id,revision)=>{
   const batch=writeBatch(client)
   batch.update(doc(client,'qc_records',id),{catatan:'Koreksi mandor',clientRevision:revision,operationalSaveId:'mandor_'+revision})
   batch.set(doc(client,'qc_operational_audit',id+':'+revision),{recordId:id,revision,actorUid:users.mandor.uid,username:users.mandor.username,formType:'fertilizer',saveType:'ready',createdAt:serverTimestamp()})
   return batch.commit()
  }
  await assertSucceeds(save(own,'mandor_own'))
  await assertFails(save(id,'mandor_other'))
  await assertFails(deleteDoc(doc(client,'qc_records',own)))
  assert.equal((await record(own).get()).data().catatan,'Koreksi mandor')
  assert.equal((await record(id).get()).data().catatan,'Lama')
  for(const payload of [baseAction('previewFertilizerCorrection',id),archive(id),archive(own)]){
   assert.deepEqual(await command(payload,'mandor'),{code:403,body:{error:'OWNER_REQUIRED'}})
  }
 })
 await t.test('Owner corrects another uploader, checks stale versions, and preserves original ownership',async()=>{
  const initial=await command(baseAction('previewFertilizerCorrection',id))
  assert.equal(initial.code,200)
  assert.equal(initial.body.record.note,'Lama')
  const edit={action:'correctFertilizerQc',recordId:id,operationId:'owner-edit',baseVersion:initial.body.version,reason:'Koreksi pengukuran',
   changes:{note:'Baru',fillings:[{jumlah:35,hasilKerja:3}]}}
  const preview=await command({...edit,action:'previewFertilizerCorrection'})
  assert.equal(preview.code,200)
  assert.equal(preview.body.actual.after.actualAreaHa,3)
  assert.equal((await record(id).get()).data().actualAreaHa,2)
  assert.equal((await command({...edit,baseActualVersion:'stale'})).code,409)
  assert.equal((await command({...edit,baseActualVersion:preview.body.actualVersion},'other')).code,403)
  const submit={...edit,baseActualVersion:preview.body.actualVersion}
  assert.deepEqual(await command(submit),{code:200,body:{ok:true,replayed:false}})
  assert.deepEqual(await command(submit),{code:200,body:{ok:true,replayed:true}})
  assert.equal((await command({...submit,operationId:'stale-qc'})).code,409)
  const saved=(await record(id).get()).data()
  const savedActual=(await actual(id).get()).data()
  correctedRevision=saved.clientRevision
  assert.equal(saved.actualAreaHa,3)
  assert.equal(saved.pengisianList[0].jumlah,35)
  assert.equal(saved.ownerUid,owner.uid)
  assert.equal(saved.inputtedBy,owner.username)
  assert.deepEqual(saved.operationalPhotoManifest,photo)
  assert.equal(savedActual.actualAreaHa,3)
  assert.equal(savedActual.dailyVarianceHa,2)
  assert.equal(savedActual.materials[0].totalMaterial,30)
  assert.equal(savedActual.inputtedBy,owner.username)
  assert.equal((await ref('qc_admin_audit','fertilizer_owner-edit').get()).data().actorUid,users.owner.uid)
 })
 await t.test('Owner removes and restores related Actual Plan, with fertilizer-only scope',async()=>{
  assert.equal((await command(baseAction('previewFertilizerCorrection',spray))).code,409)
  assert.equal((await command(archive(spray))).code,409)
  assert.equal((await command(archive(id))).code,409)
  assert.equal((await command(archive(id,correctedRevision))).code,200)
  assert.equal((await record(id).get()).exists,false)
  assert.equal((await actual(id).get()).exists,false)
  const history=(await ref('qc_archived_records',id).get()).data()
  assert.deepEqual(history.operationalPhotoManifest,photo)
  assert.equal(history.inputtedBy,owner.username)
  assert.equal((await command({action:'restoreFertilizerQc',recordId:id,operationId:'restore-single',archiveOperationId:'archive-'+id,reason:'Laporan diperlukan'})).code,200)
  assert.equal((await record(id).get()).data().actualAreaHa,3)
  assert.equal((await actual(id).get()).data().actualAreaHa,3)
 })
 await t.test('Multi-Paddock area and allocations update the matching Actual rows and QC totals',async()=>{
  const start=await command(baseAction('previewFertilizerCorrection',multi))
  assert.equal(start.code,200)
  assert.deepEqual(start.body.record.paddocks.map(w=>[w.pid,w.areaHa,w.materials.map(m=>[m.name,m.index,m.quantity])]),[
   ['A-004',1,[['DAP',1,6],['DAP',2,2]]],['B-005',1,[['DAP',1,9],['DAP',2,4]]],['C-006',1,[['DAP',1,5],['DAP',2,4]]],
  ])
  const before={...start.body.record,paddocks:start.body.record.paddocks.map(w=>({...w,areaHa:String(w.areaHa),
   materials:w.materials.map(m=>({...m,quantity:String(m.quantity)})),
  }))}
  const form=structuredClone(before)
  form.paddocks[0].areaHa='2.5'
  form.paddocks[0].materials[0].quantity='17'
  form.paddocks[1].materials[1].quantity='0'
  const changes=historicalFormChanges('fertilizer',before,form)
  assert.deepEqual(changes,{paddocks:[{workId:'p1',areaHa:2.5,allocations:{f1:17}},{workId:'p2',allocations:{f2:0}}]})
  const data={action:'previewFertilizerCorrection',recordId:multi,operationId:'multi-edit',baseVersion:start.body.version,reason:'Koreksi realisasi paddock',changes}
  for(const paddocks of [[{workId:'unknown',areaHa:2}],[{workId:'p1',areaHa:0}],[{workId:'p1',allocations:{f1:-1}}],
   [{workId:'p1',allocations:{wrong:6}}],works.map(w=>({workId:w.workId,allocations:{f2:0}}))]){
   assert.deepEqual(await command({...data,changes:{paddocks}}),{code:409,body:{error:'QC_FERTILIZER_PADDOCK_INVALID'}})
  }
  const unchanged=await actual(multi+'__p3').get()
  const preview=await command(data)
  assert.equal(preview.code,200)
  assert.equal(preview.body.actualCount,2)
  const [nextA,nextB]=preview.body.actualRows
  assert.equal(nextA.pid,'A-004')
  assert.equal(nextA.after.actualAreaHa,2.5)
  assert.equal(nextA.after.dailyVarianceHa,0.5)
  assert.deepEqual(nextA.after.materials.map(m=>[m.sourceFillingId,m.totalMaterial,m.dosePerHa]),[['f1',17,6.8],['f2',2,0.8]])
  assert.equal(nextB.pid,'B-005')
  assert.deepEqual(nextB.after.materials.map(m=>[m.sourceFillingId,m.totalMaterial]),[['f1',9]])
  assert.equal((await record(multi).get()).data().actualAreaHa,3,'Preview is read-only')
  assert.equal((await actual(multi+'__p1').get()).data().actualAreaHa,1)
  const submit={...data,action:'correctFertilizerQc',baseActualVersion:preview.body.actualVersion}
  assert.equal((await command(submit,'mandor')).code,403)
  assert.equal((await command({...submit,baseActualVersion:'stale'})).code,409)
  assert.equal((await command(submit)).code,200)
  const edited=(await record(multi).get()).data()
  assert.equal(edited.actualAreaHa,4.5)
  assert.equal(edited.paddockWorkById.p1.areaHa,2.5)
  assert.equal(edited.productivityHaPerHour,4.5)
  assert.deepEqual(edited.multiMaterialSources.map(m=>m.quantity),[31,6])
  assert.deepEqual(edited.pengisianList.map(f=>[f.jumlah,f.hasilKerja,f.dosisAktual]),[[31,2,15.5],[6,1,6]])
  assert.equal(edited.ownerUid,owner.uid)
  assert.deepEqual(edited.operationalPhotoManifest,photo)
  const savedA=(await actual(multi+'__p1').get()).data()
  const savedB=(await actual(multi+'__p2').get()).data()
  assert.equal(savedA.actualAreaHa,2.5)
  assert.deepEqual(savedA.materials,nextA.after.materials)
  assert.equal(savedB.actualAreaHa,1)
  assert.deepEqual(savedB.materials,nextB.after.materials)
  assert.deepEqual((await actual(multi+'__p3').get()).data(),unchanged.data())
  assert.ok((await actual(multi+'__p3').get()).updateTime.isEqual(unchanged.updateTime))

  assert.equal((await command(archive(multi,edited.clientRevision))).code,200)
  for(const w of works)assert.equal((await actual(multi+'__'+w.workId).get()).exists,false)
  assert.equal((await command({action:'restoreFertilizerQc',recordId:multi,operationId:'restore-multi',archiveOperationId:'archive-'+multi,reason:'Laporan diperlukan'})).code,200)
  for(const w of works)assert.equal((await actual(multi+'__'+w.workId).get()).data().dailyPlanId,w.dailyPlanId)
  assert.deepEqual((await actual(multi+'__p1').get()).data(),savedA)
 })
 await t.test('Multi-Paddock draft retains unallocated fertilizer and does not create Actual rows early',async()=>{
  const start=await command(baseAction('previewFertilizerCorrection',draft))
  const data={action:'previewFertilizerCorrection',recordId:draft,operationId:'multi-draft-edit',baseVersion:start.body.version,reason:'Koreksi draft',
   changes:{paddocks:[{workId:'p1',areaHa:2,allocations:{f1:8}}]}}
  const preview=await command(data)
  assert.equal(preview.code,200)
  assert.deepEqual(preview.body.actualRows,[])
  assert.equal((await command({...data,action:'correctFertilizerQc',baseActualVersion:null})).code,200)
  const edited=(await record(draft).get()).data()
  assert.equal(edited.actualAreaHa,3)
  assert.equal(edited.pengisianList[0].jumlah,22)
  assert.equal(edited.saveType,'draft')
  assert.equal((await db.collection('daily_reports').where('qcRecordId','==',draft).get()).size,0)
 })
}).finally(async()=>{
 await new Promise(resolve=>server.close(resolve))
 await env.cleanup()
 await deleteApp(app)
})
