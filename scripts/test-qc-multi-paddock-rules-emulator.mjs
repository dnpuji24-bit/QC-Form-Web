// Uses only the local Firestore rules emulator, never live Firebase.
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {initializeTestEnvironment,assertSucceeds,assertFails} from '@firebase/rules-unit-testing'
import {doc,writeBatch,setDoc,serverTimestamp,getDoc} from 'firebase/firestore'

const projectId='demo-qc-multi-paddock'
const environment=await initializeTestEnvironment({
  projectId,
  firestore:{host:'127.0.0.1',port:8085,
    rules:readFileSync(new URL('../firestore.rules',import.meta.url),'utf8')}
})
const uid='mandor-qc-multi',username='mandor'
try{
  await environment.withSecurityRulesDisabled(async context=>{
    await setDoc(doc(context.firestore(),'users',uid),{
      active:true,status:'approved',username,role:'mandor_spraying'
    })
    await setDoc(doc(context.firestore(),'users','owner-qc-multi'),{
      active:true,status:'approved',username:'owner',role:'owner'
    })
    await setDoc(doc(context.firestore(),'daily_reports','qcactual_qc-v2-hist-legacy'),{
      actualReportId:'qcactual_qc-v2-hist-legacy',sourceOrigin:'QC',qcRecordId:'qc-v2-hist-legacy',
      dailyPlanId:'DP-HIST',monthlyPlanLineId:'MP-HIST',woNumber:'WO-HIST',pid:'A-HIST',
      actualAreaHa:4,inputtedBy:username,date:'2026-11-20',shift:'1'
    })
  })
  const db=environment.authenticatedContext(uid).firestore()
  const ownerDb=environment.authenticatedContext('owner-qc-multi').firestore()
  function addQc(targetDb,batch,id,{multi=true,actorUid=uid,actorUsername=username}={}){
    const work1={dailyPlanId:'DP-001',monthlyPlanLineId:'MP-001',woNumber:'WO-001',
      pid:'A-001',areaHa:5}
    const work2={dailyPlanId:'DP-002',monthlyPlanLineId:'MP-002',woNumber:'WO-002',
      pid:'A-002',areaHa:7}
    batch.set(doc(targetDb,'qc_records',id),{
      id,ownerUid:actorUid,clientRevision:'rev-001',operationalSaveId:'job-001',
      inputtedBy:actorUsername,formType:'spray',saveType:'ready',date:'2026-11-22',
      actualSyncMode:'BKM_ONLY',
      dailyPlanId:'DP-001',monthlyPlanLineId:'MP-001',woNumber:'WO-001',
      paddock:'A-001',actualAreaHa:multi?12:5,multiPaddockMode:multi,
      ...(multi?{paddockWorkById:{work_1:work1,work_2:work2},paddockWorks:[
        {workId:'work_1',...work1,completed:true,materialAllocations:{}},
        {workId:'work_2',...work2,completed:true,materialAllocations:{}}
      ]}:{}),updatedAt:serverTimestamp()
    })
    batch.set(doc(targetDb,'qc_operational_audit',id+':rev-001'),{
      recordId:id,revision:'rev-001',actorUid,username:actorUsername,formType:'spray',
      saveType:'ready',createdAt:serverTimestamp()
    })
  }
  function addActual(targetDb,batch,id,workId,{day,area,wo,pid,reportId,actorUsername=username}={}){
    const row=workId==='work_1'?{
      dailyPlanId:'DP-001',monthlyPlanLineId:'MP-001',woNumber:'WO-001',pid:'A-001',areaHa:5
    }:{
      dailyPlanId:'DP-002',monthlyPlanLineId:'MP-002',woNumber:'WO-002',pid:'A-002',areaHa:7
    }
    const actualId=reportId||('qcactual_'+id+'__'+workId)
    batch.set(doc(targetDb,'daily_reports',actualId),{
      actualReportId:actualId,sourceOrigin:'QC',qcRecordId:id,
      qcWorkId:workId,sharedQcParentId:id,inputtedBy:actorUsername,
      dailyPlanId:day||row.dailyPlanId,
      monthlyPlanLineId:row.monthlyPlanLineId,
      woNumber:wo||row.woNumber,pid:pid||row.pid,
      actualAreaHa:area??row.areaHa,saveType:'ready',
      date:'2026-11-22',shift:'2'
    })
  }

  // (a) Mandor commits multi-paddock QC with BKM_ONLY and zero daily_reports writes.
  {
    const batch=writeBatch(db),id='qc-v2-good-multi-bkm-only'
    addQc(db,batch,id,{multi:true})
    await assertSucceeds(batch.commit())
    const saved=(await getDoc(doc(db,'qc_records',id))).data()
    assert.equal(saved.actualSyncMode,'BKM_ONLY')
    assert.equal(saved.paddockWorks.length,2)
  }

  // (b) Mandor commits single-paddock QC with BKM_ONLY and zero daily_reports writes.
  {
    const batch=writeBatch(db),id='qc-v2-good-single-bkm-only'
    addQc(db,batch,id,{multi:false})
    await assertSucceeds(batch.commit())
    const saved=(await getDoc(doc(db,'qc_records',id))).data()
    assert.equal(saved.actualSyncMode,'BKM_ONLY')
    assert.equal(saved.actualAreaHa,5)
  }

  // (c) Creating sourceOrigin == 'QC' in daily_reports (multi or 1:1, Mandor or Owner) is denied with atomic rollback.
  for(const [label,targetDb,actorUid,actorUsername,multi] of [
    ['mandor-multi',db,uid,username,true],
    ['mandor-single',db,uid,username,false],
    ['owner-multi',ownerDb,'owner-qc-multi','owner',true],
    ['owner-single',ownerDb,'owner-qc-multi','owner',false],
  ]){
    const batch=writeBatch(targetDb),id='qc-v2-denied-qc-actual-'+label
    addQc(targetDb,batch,id,{multi,actorUid,actorUsername})
    if(multi){
      addActual(targetDb,batch,id,'work_1',{actorUsername})
    }else{
      batch.set(doc(targetDb,'daily_reports','qcactual_'+id),{
        actualReportId:'qcactual_'+id,sourceOrigin:'QC',qcRecordId:id,
        inputtedBy:actorUsername,dailyPlanId:'DP-001',monthlyPlanLineId:'MP-001',
        actualAreaHa:5,shift:'1',date:'2026-11-22'
      })
    }
    await assertFails(batch.commit())
    await environment.withSecurityRulesDisabled(async context=>{
      const snap=await getDoc(doc(context.firestore(),'qc_records',id))
      assert.equal(snap.exists(),false,'Denied QC Actual batch must roll back cleanly: '+label)
    })
  }

  // (d) Historical Option A QC Actual rows remain readable by Mandor and Owner.
  const histMandor=await assertSucceeds(getDoc(doc(db,'daily_reports','qcactual_qc-v2-hist-legacy')))
  const histOwner=await assertSucceeds(getDoc(doc(ownerDb,'daily_reports','qcactual_qc-v2-hist-legacy')))
  assert.equal(histMandor.data().actualAreaHa,4)
  assert.equal(histOwner.data().actualAreaHa,4)

  process.stdout.write('PASS: BKM_ONLY multi & single QC succeed, new QC Actual writes denied for Mandor/Owner with rollback, historical QC Actual readable\n')
}finally{
  await environment.cleanup()
}
