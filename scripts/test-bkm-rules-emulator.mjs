import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {initializeTestEnvironment,assertSucceeds,assertFails} from '@firebase/rules-unit-testing'
import {doc,setDoc,getDoc,getDocs,collection,query,where,updateDoc,deleteDoc,serverTimestamp} from 'firebase/firestore'
import {runQcReportCorrection} from '../src/qcOwnerFertilizerFirestore.mjs'
import {archiveQcReportInFirestore} from '../src/qcReportArchiveFirestore.mjs'
const env=await initializeTestEnvironment({projectId:'demo-qc-bkm',firestore:{host:'127.0.0.1',port:8085,rules:readFileSync(new URL('../firestore.rules',import.meta.url),'utf8')}})
try{
 await env.withSecurityRulesDisabled(async c=>{
  const db=c.firestore()
  for(const [uid,role,email] of [
   ['owner1','owner','owner1@example.test'],
   ['asisten1','asisten','asisten1@example.test'],
   ['asisten2','asisten','asisten2@example.test'],
   ['manager1','manager','manager1@example.test'],
   ['mandor1','mandor_spraying','mandor1@example.test'],
  ])await setDoc(doc(db,'users',uid),{username:uid,email,active:true,status:'approved',role})
  await setDoc(doc(db,'role_access','manager'),{role:'manager',permissions:{data_plan_actual:'view'}})
  await setDoc(doc(db,'qc_records','qc-v2-bkm-only'),{
   id:'qc-v2-bkm-only',ownerUid:'mandor1',inputtedBy:'mandor1',formType:'spray',saveType:'ready',
   firestoreSaveState:'confirmed',clientRevision:'rev1',operationalSaveId:'rev1',dailyPlanId:'DP-1',
   actualAreaHa:5,noted:'Lama',actualSyncMode:'BKM_ONLY',
  })
 })
 const db=(uid,email)=>env.authenticatedContext(uid,email?{email}:undefined).firestore()
 const unauthDb=env.unauthenticatedContext().firestore()
 const ref=(uid,id='recap1')=>doc(db(uid),'foreman_work_recaps',id)
 const data=uid=>({schemaVersion:1,ownerUid:uid,revision:1,date:'2026-11-27',company:'GPA',division:'UnM',number:'',rows:[{bkm:'',filterWo:'',candidate:{pid:'J-012'}}],createdAt:serverTimestamp(),updatedAt:serverTimestamp()})
 await assertSucceeds(setDoc(ref('asisten1'),data('asisten1')))
 await assertSucceeds(getDoc(ref('asisten1')))
 await assertSucceeds(getDoc(ref('owner1')))
 // Cross-role read visibility: approved roles with data_plan_actual view/edit can read & list other accounts' recaps.
 await assertSucceeds(getDoc(ref('asisten2')))
 await assertSucceeds(getDocs(query(collection(db('asisten2'),'foreman_work_recaps'),where('date','==','2026-11-27'))))
 await assertSucceeds(getDoc(ref('manager1')))
 await assertSucceeds(getDocs(query(collection(db('manager1'),'foreman_work_recaps'),where('date','==','2026-11-27'))))
 // Unauthorized role and unauthenticated context remain blocked.
 await assertFails(getDoc(ref('mandor1')))
 await assertFails(getDocs(query(collection(db('mandor1'),'foreman_work_recaps'),where('date','==','2026-11-27'))))
 await assertFails(getDoc(doc(unauthDb,'foreman_work_recaps','recap1')))
 // Write/update ownership remains locked to creator or owner.
 await assertFails(setDoc(ref('manager1','recap2'),data('manager1')))
 await assertFails(updateDoc(ref('manager1'),{revision:2,number:'hijack-mgr',updatedAt:serverTimestamp()}))
 await assertFails(updateDoc(ref('asisten2'),{revision:2,number:'hijack-as2',updatedAt:serverTimestamp()}))
 await assertFails(setDoc(ref('asisten2','recap2'),data('asisten1')))
 await assertFails(updateDoc(ref('asisten1'),{revision:2,ownerUid:'asisten2',updatedAt:serverTimestamp()}))
 // Optional inputter snapshot metadata validation.
 await assertSucceeds(setDoc(ref('asisten1','recap_meta'),{...data('asisten1'),inputtedBy:'Budi Santoso',inputtedByUsername:'budi_asisten',inputtedByRole:'asisten'}))
 await assertFails(setDoc(ref('asisten1','recap_meta_bad_name'),{...data('asisten1'),inputtedBy:'x'.repeat(121)}))
 await assertFails(setDoc(ref('asisten1','recap_meta_bad_role'),{...data('asisten1'),inputtedByRole:'r'.repeat(61)}))
 await assertSucceeds(updateDoc(ref('owner1'),{revision:2,number:'BKM-1',updatedAt:serverTimestamp()}))
 await assertFails(updateDoc(ref('asisten1'),{revision:2,number:'stale',updatedAt:serverTimestamp()}))
 await assertFails(deleteDoc(ref('owner1')))
 assert.equal((await getDoc(ref('asisten1'))).data().number,'BKM-1')
 await assertSucceeds(updateDoc(ref('owner1'),{revision:3,operationColumns:['Mandor'],materialEntries:[{pid:'J-012',name:'NK',unit:'Kg',hi:15,extra:['ISS-001']}],materialColumns:['No Issue'],updatedAt:serverTimestamp()}))
 await assertFails(updateDoc(ref('owner1'),{revision:4,materialColumns:Array(9).fill('x'),updatedAt:serverTimestamp()}))
 await assertFails(updateDoc(ref('owner1'),{revision:4,operationColumns:Array(9).fill('x'),updatedAt:serverTimestamp()}))
 await assertFails(updateDoc(ref('owner1'),{revision:4,operationTotal:{uom:'Jam',hiOverride:-1},updatedAt:serverTimestamp()}))
 await assertFails(updateDoc(ref('owner1'),{revision:4,operationTotal:{uom:'Ha',hiOverride:'5'},updatedAt:serverTimestamp()}))
 await assertSucceeds(updateDoc(ref('owner1'),{revision:4,operationTotal:{uom:'Jam',hiOverride:0},updatedAt:serverTimestamp()}))
 await assertSucceeds(updateDoc(ref('owner1'),{revision:5,actualSync:{syncedAt:'2026-11-27T10:00:00.000Z',syncedBy:'owner1',syncedCount:1,syncedActualIds:['bkmactual_recap1__r1'],revision:5},updatedAt:serverTimestamp()}))
 assert.deepEqual((await getDoc(ref('asisten1'))).data().operationTotal,{uom:'Jam',hiOverride:0})

 const formatPayload={
  schemaVersion:1,sheetTitle:'REKAP BKM STANDAR',operationColumns:['Lokasi'],materialColumns:['No FPB'],
  pdfLayout:{paperSize:'a4',orientation:'landscape',marginMm:10,fitToWidth:true,scalePercent:100,fontSizePt:9.5,hideEmptyRows:false,showMaterialTable:true,showSignature:true},
  updatedBy:'asisten1',updatedAt:serverTimestamp(),
 }
 await assertSucceeds(setDoc(doc(db('asisten1'),'foreman_work_recap_formats','default'),formatPayload))
 await assertSucceeds(getDoc(doc(db('owner1'),'foreman_work_recap_formats','default')))
 await assertSucceeds(getDoc(doc(db('manager1'),'foreman_work_recap_formats','default')))
 await assertFails(setDoc(doc(db('manager1'),'foreman_work_recap_formats','default'),formatPayload))
 await assertFails(setDoc(doc(db('mandor1'),'foreman_work_recap_formats','default'),formatPayload))
 await assertFails(setDoc(doc(db('owner1'),'foreman_work_recap_formats','other'),formatPayload))
 await assertFails(setDoc(doc(db('owner1'),'foreman_work_recap_formats','default'),{...formatPayload,operationColumns:Array(9).fill('x')}))
 await assertFails(deleteDoc(doc(db('owner1'),'foreman_work_recap_formats','default')))

 const bkmActual={sourceOrigin:'BKM',lastModifiedSource:'BKM',bkmDocId:'recap1',bkmRowKey:'r1',pid:'J-012',actualAreaHa:5,status:'final',finalized:true,deleted:false}
 await assertSucceeds(setDoc(doc(db('asisten1'),'daily_reports','bkmactual_recap1__r1'),bkmActual))
 await assertSucceeds(updateDoc(doc(db('asisten1'),'daily_reports','bkmactual_recap1__r1'),{actualAreaHa:6.5,updatedAt:serverTimestamp()}))
 await assertSucceeds(updateDoc(doc(db('asisten1'),'daily_reports','bkmactual_recap1__r1'),{deleted:true,updatedAt:serverTimestamp()}))
 await assertFails(setDoc(doc(db('asisten2'),'daily_reports','bkmactual_recap1__r2'),bkmActual))
 await assertFails(updateDoc(doc(db('asisten2'),'daily_reports','bkmactual_recap1__r1'),{deleted:false,updatedAt:serverTimestamp()}))
 await assertFails(setDoc(doc(db('mandor1'),'daily_reports','qcactual_qc-v2-bkm-only'),{sourceOrigin:'QC',qcRecordId:'qc-v2-bkm-only',dailyPlanId:'DP-1',actualAreaHa:5,inputtedBy:'mandor1'}))
 await assertFails(setDoc(doc(db('owner1'),'daily_reports','qcactual_qc-v2-bkm-only'),{sourceOrigin:'QC',qcRecordId:'qc-v2-bkm-only',dailyPlanId:'DP-1',actualAreaHa:5,inputtedBy:'owner1'}))

 // Non-BKM daily_reports: asisten1 creates/updates draft cleanly without CEL overflow, denied on finalized; owner1 succeeds on finalized.
 const webDraft={sourceOrigin:'WEB',status:'draft',finalized:false,pid:'J-012',date:'2026-12-16',actualAreaHa:3,inputtedBy:'asisten1'}
 await assertSucceeds(setDoc(doc(db('asisten1'),'daily_reports','webactual_draft_1'),webDraft))
 await assertSucceeds(updateDoc(doc(db('asisten1'),'daily_reports','webactual_draft_1'),{actualAreaHa:4.5,updatedAt:serverTimestamp()}))
 const webFinal={sourceOrigin:'WEB',status:'final',finalized:true,pid:'J-012',date:'2026-12-16',actualAreaHa:5,inputtedBy:'asisten1'}
 await assertSucceeds(setDoc(doc(db('owner1'),'daily_reports','webactual_final_1'),webFinal))
 await assertFails(updateDoc(doc(db('asisten1'),'daily_reports','webactual_final_1'),{actualAreaHa:6,updatedAt:serverTimestamp()}))
 await assertSucceeds(updateDoc(doc(db('owner1'),'daily_reports','webactual_final_1'),{actualAreaHa:6,updatedAt:serverTimestamp()}))

 // BKM_ONLY QC record: owner1 corrects and archives without any daily_reports rows.
 await env.withSecurityRulesDisabled(async c=>{
  const adminDb=c.firestore()
  await setDoc(doc(adminDb,'users','owner1'),{email:'owner1@example.test'},{merge:true})
  await setDoc(doc(adminDb,'qc_records','qc-v2-bkm-only'),{
   id:'qc-v2-bkm-only',ownerUid:'mandor1',inputtedBy:'mandor1',formType:'spray',saveType:'ready',
   actualSyncMode:'BKM_ONLY',paddock:'J-012',date:'2026-12-16',dailyPlanId:'DP-1',area:'5',actualAreaHa:5,
   noted:'Awal BKM only',effectiveWorkingMinutes:60,clientRevision:'rev_bkm_only_1',operationalSaveId:'op_bkm_only_1',
   firestoreSaveState:'confirmed',updatedAt:serverTimestamp()
  },{merge:true})
 })
 const ownerEmailDb=env.authenticatedContext('owner1',{email:'owner1@example.test'}).firestore()
 const ownerActor={uid:'owner1',email:'owner1@example.test'}
 const corrPreview=await assertSucceeds(runQcReportCorrection({
  db:ownerEmailDb,actor:ownerActor,currentUid:()=>'owner1',
  command:{action:'previewFertilizerCorrection',recordId:'qc-v2-bkm-only',operationId:'corr1',baseVersion:'rev_bkm_only_1',reason:'Koreksi luas BKM only',changes:{area:6,note:'Sesudah koreksi'}}
 }))
 assert.equal(corrPreview.actualCount,0)
 assert.equal(corrPreview.actual,null)
 await assertSucceeds(runQcReportCorrection({
  db:ownerEmailDb,actor:ownerActor,currentUid:()=>'owner1',
  command:{action:'correctFertilizerQc',recordId:'qc-v2-bkm-only',operationId:'corr1',baseVersion:'rev_bkm_only_1',baseActualVersion:corrPreview.actualVersion,reason:'Koreksi luas BKM only',changes:{area:6,note:'Sesudah koreksi'}}
 }))
 const correctedQc=await getDoc(doc(ownerEmailDb,'qc_records','qc-v2-bkm-only'))
 assert.equal(correctedQc.data().actualAreaHa,6)
 assert.equal(correctedQc.data().clientRevision,'owner_corr1')
 await assertSucceeds(archiveQcReportInFirestore({
  db:ownerEmailDb,uid:'owner1',currentUid:()=>'owner1',
  id:'qc-v2-bkm-only',baseRevision:'owner_corr1',reason:'Arsip setelah BKM only',operationId:'arch1'
 }))
 assert.equal((await getDoc(doc(ownerEmailDb,'qc_records','qc-v2-bkm-only'))).exists(),false)
 assert.equal((await getDoc(doc(ownerEmailDb,'qc_archived_records','qc-v2-bkm-only'))).exists(),true)

 console.log('PASS: BKM snapshot, global formats, BKM Actual sync/isolation, QC Actual block, non-BKM draft/final rules, BKM_ONLY correction/archive, and revision/delete protection')
}finally{await env.cleanup()}
