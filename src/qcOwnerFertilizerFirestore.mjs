import {doc,runTransaction,serverTimestamp} from 'firebase/firestore'
import {equalCorrectionValues,fertilizerCorrectionForm,planFertilizerCorrection} from './qcFertilizerCorrectionPlan.mjs'
import {qcActualWorkId} from './qcMultiPaddock.mjs'

const qcHistoryFields=['actualAreaHa','area','resultArea','paddockWorks','paddockWorkById','multiMaterialSources',
 'pengisianList','actualPlanMaterials','averageActualDosage','weightedActualDosage','productivityHaPerHour','catatan','noted',
 'estUsagePesticide1','estUsagePesticide2','estUsagePesticide3','estUsagePesticide4','estUsageAdjuvant',
 'actUsagePesticide1','actUsagePesticide2','actUsagePesticide3','actUsagePesticide4','actUsageAdjuvant']
const actualHistoryFields=['actualAreaHa','dailyVarianceHa','materials','notes']
const values=(row,fields)=>Object.fromEntries(fields.map(field=>[field,row[field]??null]))
const validId=(value,max)=>typeof value==='string'&&value.length<=max&&/^[A-Za-z0-9_-]+$/.test(value)
const normalizeEmail=value=>String(value??'').trim().toLowerCase()

async function actualVersion(rows){
 if(!rows.length)return null
 const serial=JSON.stringify(rows.map(({id,data})=>[id,values(data,['actualAreaHa','plannedDailyAreaHa','dailyVarianceHa',
  'materials','notes','updatedAt','qcOwnerCorrectionRevision'])]))
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(serial))
 return Array.from(new Uint8Array(bytes),part=>part.toString(16).padStart(2,'0')).join('')
}

// This uses the signed-in user's Firestore session. Security Rules independently
// require the report's role permission, matching audit, and linked Actual updates.
export async function runQcReportCorrection({db,actor,currentUid,command}){
 const {action,recordId,operationId,baseVersion,reason,changes}=command
 const preview=action==='previewFertilizerCorrection'
 const initial=preview&&changes===undefined
 if(!validId(recordId,160)||!recordId.startsWith('qc-v2-')||!preview&&action!=='correctFertilizerQc')
  throw Error('INVALID_COMMAND')
 if(!initial&&(!validId(operationId,80)||!validId(baseVersion,160)||typeof reason!=='string'||reason.trim().length<5||reason.length>300))
  throw Error('INVALID_COMMAND')
 const revision=initial?'':'owner_'+operationId
 const auditRef=initial?null:doc(db,'qc_fertilizer_owner_corrections',recordId+':'+revision)
 const qcRef=doc(db,'qc_records',recordId)
 const assertSession=()=>{if(!actor.uid||currentUid()!==actor.uid)throw Error('AUTH_SESSION_CHANGED')}
 assertSession()
 return runTransaction(db,async tx=>{
  assertSession()
  const profile=(await tx.get(doc(db,'users',actor.uid))).data()
  if(!profile||profile.active!==true||!['approved','APPROVED'].includes(profile.status)||
     !actor.email||normalizeEmail(profile.email)!==normalizeEmail(actor.email))throw Error('QC_REPORT_ACCESS_DENIED')
  const [qcSnap,auditSnap]=await Promise.all([tx.get(qcRef),auditRef?tx.get(auditRef):null])
  const replay=auditSnap?.data()
  if(replay){
   if(!preview&&replay.actorUid===actor.uid&&replay.baseRevision===baseVersion&&replay.reason===reason.trim()&&equalCorrectionValues(replay.changes,changes))
    return {ok:true,replayed:true}
   throw Error('QC_REVISION_CONFLICT')
  }
  const row=qcSnap.data()
  if(!row||row.id!==recordId||!['spray','fertilizer'].includes(row.formType)||!row.ownerUid||!row.inputtedBy||
     !row.operationalSaveId||!validId(row.clientRevision,160)||row.firestoreSaveState!=='confirmed'||
     !['draft','ready','uploaded'].includes(row.saveType))throw Error('QC_HISTORICAL_REVIEW_REQUIRED')
  if(initial){assertSession();return {ok:true,version:row.clientRevision,record:fertilizerCorrectionForm(row)}}
  if(row.clientRevision!==baseVersion)throw Error('QC_REVISION_CONFLICT')
  const canonical='qcactual_'+recordId
  const actualIds=row.multiPaddockMode&&row.saveType!=='draft'
   ?[canonical,...(row.paddockWorks??[]).map(work=>qcActualWorkId(recordId,work.workId))].sort()
   :[canonical]
  const snapshots=await Promise.all(actualIds.map(id=>tx.get(doc(db,'daily_reports',id))))
  const rows=snapshots.filter(s=>s.exists()).map(s=>({id:s.id,data:s.data()}))
  const version=await actualVersion(rows)
  const {patch,actualPatches,preview:planned}=planFertilizerCorrection(row,rows,changes)
  assertSession()
  if(preview)return {ok:true,version:baseVersion,actualVersion:version,...planned}
  if(command.baseActualVersion!==version)throw Error('QC_REVISION_CONFLICT')
  tx.update(qcRef,{...patch,clientRevision:revision,operationalSaveId:revision,updatedAt:serverTimestamp(),updatedBy:profile.username})
  for(const item of actualPatches)tx.update(doc(db,'daily_reports',item.id),{
   ...item.patch,qcOwnerCorrectionRevision:revision,qcOwnerCorrectionWorkIndex:item.workIndex,
   updatedAt:serverTimestamp(),updatedBy:profile.username,lastModifiedSource:'QC_OWNER_CORRECTION',
  })
  tx.set(auditRef,{
   recordId,revision,baseRevision:baseVersion,actorUid:actor.uid,reason:reason.trim(),changes,createdAt:serverTimestamp(),
   beforeQc:Object.fromEntries(qcHistoryFields.filter(field=>Object.hasOwn(row,field)).map(field=>[field,row[field]])),
   beforeActual:Object.fromEntries(actualPatches.map(item=>[item.id,values(item.before,actualHistoryFields)])),
  })
  return {ok:true,replayed:false}
 })
}

export {runQcReportCorrection as runOwnerFertilizerCorrection}
