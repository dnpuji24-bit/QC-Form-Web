import {collection,doc,getDocsFromServer,query,runTransaction,serverTimestamp,where} from 'firebase/firestore'
import {checkMultiActuals} from './qcMultiFertilizerCorrection.mjs'

function checkLinkedActuals(row,items){
 if(row.actualSyncMode==='BKM_ONLY'){
  if(items.length)throw Error('QC_ACTUAL_LINK_CONFLICT')
  return
 }
 if(row.multiPaddockMode){checkMultiActuals(row,items);return}
 const {id,data:a}=items[0]??{}
 const area=Number(row.actualAreaHa??row.area??row.resultArea??0)
 const required=row.saveType!=='draft'&&Boolean(row.dailyPlanId)&&area>0
 if(items.length>1||required&&!a||a&&(id!=='qcactual_'+row.id||a.qcRecordId!==row.id||a.sourceOrigin!=='QC'||
    a.dailyPlanId!==row.dailyPlanId||Number(a.actualAreaHa)!==area))throw Error('QC_ACTUAL_LINK_CONFLICT')
}

export async function archiveQcReportInFirestore({db,uid,currentUid,id,baseRevision,reason,operationId}){
 if(!/^qc-v2-[A-Za-z0-9_-]{1,154}$/.test(id)||typeof baseRevision!=='string'||!baseRevision||
    !/^[A-Za-z0-9_-]{1,80}$/.test(operationId)||typeof reason!=='string'||reason.trim().length<5||reason.length>300)
  throw Error('INVALID_COMMAND')
 const assertSession=()=>{if(!uid||currentUid()!==uid)throw Error('AUTH_SESSION_CHANGED')}
 assertSession()
 const found=await getDocsFromServer(query(collection(db,'daily_reports'),where('qcRecordId','==',id)))
 const refs=found.docs.map(item=>item.ref)
 const qcRef=doc(db,'qc_records',id)
 const marker=doc(db,'qc_archive_markers',id)
 return runTransaction(db,async tx=>{
  assertSession()
  const previous=await tx.get(marker)
  if(previous.exists()){
   const archived=previous.data()
   if(archived.actorUid===uid&&archived.operationId===operationId&&archived.baseRevision===baseRevision&&archived.reason===reason.trim())
    return {replayed:true}
   throw Error('QC_ALREADY_ARCHIVED')
  }
  const row=(await tx.get(qcRef)).data()
  if(!row||row.id!==id||!row.operationalSaveId||row.firestoreSaveState!=='confirmed'||
     !['spray','fertilizer'].includes(row.formType)||!['draft','ready','uploaded'].includes(row.saveType))
   throw Error('QC_HISTORICAL_REVIEW_REQUIRED')
  if(row.clientRevision!==baseRevision)throw Error('QC_REVISION_CONFLICT')
  const reports=await Promise.all(refs.map(ref=>tx.get(ref)))
  if(reports.some(report=>!report.exists()))throw Error('QC_ACTUAL_LINK_CONFLICT')
  const items=reports.map(snap=>({id:snap.id,data:snap.data(),ref:snap.ref}))
  checkLinkedActuals(row,items)
  assertSession()
  tx.set(doc(db,'qc_archived_records',id),row)
  tx.set(marker,{recordId:id,operationId,actorUid:uid,baseRevision,reason:reason.trim(),
   formType:row.formType,storageVersion:'spark-v1',archivedAt:serverTimestamp()})
  if(items.length){
   tx.set(doc(db,'qc_archived_actuals',id),{recordId:id,byId:Object.fromEntries(items.map(item=>[item.id,item.data]))})
   for(const item of items)tx.delete(item.ref)
  }
  tx.delete(qcRef)
  return {replayed:false}
 })
}
