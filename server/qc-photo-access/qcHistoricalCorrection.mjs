import {isDeepStrictEqual} from 'node:util'
import {isApprovedOwner} from './qcArchiveCore.mjs'
import {areaOf,formValues,historicalPatch,num,optional,fertilizerCorrectionForm,planFertilizerCorrection} from '../../src/qcFertilizerCorrectionPlan.mjs'
export {historicalPatch}
// Historical corrections: trusted Owner, explicit version, narrow field allowlist.
const valid=(v,n)=>typeof v==='string'&&v.length<=n&&/^[A-Za-z0-9_-]+$/.test(v)
const version=s=>s.updateTime.seconds+':'+s.updateTime.nanoseconds
function checkRow(s,id){
 if(!s.exists)throw Error('QC_HISTORICAL_CONFLICT')
 const r=s.data()
 if((r.id&&r.id!==id)||id.startsWith('qc-v2-')||r.operationalSaveId||r.operationalPhotoManifest||r.saveType!=='uploaded'||!['spray','fertilizer'].includes(r.formType))throw Error('QC_HISTORICAL_REVIEW_REQUIRED')
 return r
}
async function requireOwner(tx,db,actor){
 const p=(await tx.get(db.collection('users').doc(actor.uid))).data()
 if(!isApprovedOwner(p,actor))throw Error('OWNER_REQUIRED')
 return p
}

// The original author and the operational photo manifest stay attached to the report.
export async function correctOperationalFertilizer({db,actor,command,stamp}){
 const {recordId,operationId,baseVersion,reason,changes}=command
 const preview=command.action==='previewFertilizerCorrection'
 if(!valid(recordId,160)||!recordId.startsWith('qc-v2-'))throw Error('INVALID_COMMAND')
 const initial=preview&&changes===undefined
 if(!initial&&(!valid(operationId,100)||typeof baseVersion!=='string'||typeof reason!=='string'||reason.trim().length<5||reason.length>300))throw Error('INVALID_COMMAND')
 return db.runTransaction(async tx=>{
  const profile=await requireOwner(tx,db,actor)
  const q=db.collection('qc_records').doc(recordId),marker=db.collection('qc_archive_markers').doc(recordId)
  const log=initial?null:db.collection('qc_admin_audit').doc('fertilizer_'+operationId)
  const [qs,ms,ls]=await Promise.all([tx.get(q),tx.get(marker),log?tx.get(log):null])
  if(ls?.exists){
   const old=ls.data()
   if(!preview&&old.action==='correctFertilizerQc'&&old.actorUid===actor.uid&&old.target===recordId&&old.baseVersion===baseVersion&&old.reason===reason.trim()&&isDeepStrictEqual(old.changes,changes))return {ok:true,replayed:true}
   throw Error('QC_REVISION_CONFLICT')
  }
  const r=qs.data()
  if(ms.exists||!r||r.id!==recordId||r.formType!=='fertilizer'||!r.ownerUid||!r.inputtedBy||!r.clientRevision||!r.operationalSaveId||
     r.firestoreSaveState!=='confirmed'||!['draft','ready','uploaded'].includes(r.saveType))throw Error('QC_HISTORICAL_REVIEW_REQUIRED')
  if(initial)return {ok:true,version:version(qs),record:fertilizerCorrectionForm(r)}
  if(version(qs)!==baseVersion)throw Error('QC_REVISION_CONFLICT')
  const actualRef=db.collection('daily_reports').doc('qcactual_'+recordId)
  const [actual,linked]=await Promise.all([tx.get(actualRef),tx.get(db.collection('daily_reports').where('qcRecordId','==',recordId))])
  const rows=r.multiPaddockMode?[...linked.docs].sort((a,b)=>a.id.localeCompare(b.id)):actual.exists?[actual]:[]
  if(r.multiPaddockMode&&actual.exists||!r.multiPaddockMode&&linked.docs.some(s=>s.id!==actualRef.id))throw Error('QC_ACTUAL_LINK_CONFLICT')
  const actualVersion=rows.length?rows.map(s=>s.id+'@'+version(s)).join(','):null
  if(!preview&&command.baseActualVersion!==actualVersion)throw Error('QC_REVISION_CONFLICT')
  const {patch,before,actualPatches,preview:planned}=planFertilizerCorrection(r,rows.map(s=>({id:s.id,data:s.data()})),changes)
  if(preview)return {ok:true,version:baseVersion,actualVersion,...planned}
  const revision='owner_'+operationId,username=profile.username||actor.uid
  tx.update(q,{...patch,clientRevision:revision,operationalSaveId:revision,updatedAt:stamp(),updatedBy:username})
  for(const item of actualPatches)tx.update(db.collection('daily_reports').doc(item.id),{...item.patch,updatedAt:stamp(),updatedBy:username,lastModifiedSource:'QC_OWNER_CORRECTION'})
  tx.create(db.collection('qc_operational_audit').doc(recordId+':'+revision),{recordId,revision,actorUid:actor.uid,username,formType:r.formType,saveType:r.saveType,createdAt:stamp()})
  tx.create(log,{action:'correctFertilizerQc',actorUid:actor.uid,target:recordId,reason:reason.trim(),baseVersion,revision,changes,before,after:patch,createdAt:stamp()})
  return {ok:true,replayed:false}
 })
}

export async function historicalQc({db,actor,command,stamp}){
 const {recordId,operationId,baseVersion,reason,changes}=command
 if(!valid(recordId,160))throw Error('INVALID_COMMAND')
 return db.runTransaction(async tx=>{
  const profile=await requireOwner(tx,db,actor)
  const q=db.collection('qc_records').doc(recordId),a=db.collection('daily_reports').doc('qcactual_'+recordId)
  const marker=db.collection('qc_historical_correction_locks').doc(recordId)
  const qs=await tx.get(q),r=checkRow(qs,recordId)
  if(command.action==='previewHistoricalQc'&&changes===undefined){
   return {ok:true,version:version(qs),record:formValues(r,recordId)}
  }
  const previewOnly=command.action==='previewHistoricalQc'
  if((!previewOnly&&command.action!=='correctHistoricalQc')||!valid(operationId,100)||typeof baseVersion!=='string'||typeof reason!=='string'||reason.trim().length<5||reason.length>300)throw Error('INVALID_COMMAND')
  const log=db.collection('qc_admin_audit').doc('historical_'+operationId)
  const [as,ls,ms,linked]=await Promise.all([tx.get(a),tx.get(log),tx.get(marker),tx.get(db.collection('daily_reports').where('qcRecordId','==',recordId))])
  if(ls.exists){
   if(previewOnly)throw Error('QC_HISTORICAL_CONFLICT')
   const l=ls.data()
   if(l.action==='correctHistoricalQc'&&l.target===recordId&&l.actorUid===actor.uid&&l.baseVersion===baseVersion&&l.reason===reason.trim()&&isDeepStrictEqual(l.changes,changes))return {ok:true,replayed:true}
   throw Error('QC_HISTORICAL_CONFLICT')
  }
  if(version(qs)!==baseVersion)throw Error('QC_REVISION_CONFLICT')
  const actualVersion=as.exists?version(as):null
  if(!previewOnly&&Object.hasOwn(command,'baseActualVersion')&&command.baseActualVersion!==actualVersion)throw Error('QC_REVISION_CONFLICT')
  const oldArea=areaOf(r),oldActual=as.exists?as.data():null
  if(linked.docs.some(d=>d.id!==a.id)||oldActual&&(oldActual.sourceOrigin!=='QC'||oldActual.qcRecordId!==recordId||String(oldActual.dailyPlanId||'')!==String(r.dailyPlanId||'')||num(oldActual.actualAreaHa)!==oldArea)||Boolean(r.dailyPlanId&&oldArea>0)!==Boolean(oldActual))throw Error('QC_ACTUAL_LINK_CONFLICT')
  const patch=historicalPatch(r,changes),next={...r,...patch},revision='historical_'+operationId
  const actualPatch={}
  if(oldActual){
   if('actualAreaHa'in patch){
    actualPatch.actualAreaHa=patch.actualAreaHa
    actualPatch.dailyVarianceHa=optional(oldActual.plannedDailyAreaHa??r.plannedDailyAreaHa)-patch.actualAreaHa
    if('actualPlanMaterials'in patch){
     if(!isDeepStrictEqual(oldActual.materials??[],r.actualPlanMaterials))throw Error('QC_HISTORICAL_REVIEW_REQUIRED')
     actualPatch.materials=patch.actualPlanMaterials
    }
    else if(Array.isArray(oldActual.materials)&&oldActual.materials.length)throw Error('QC_HISTORICAL_REVIEW_REQUIRED')
   }
   if('note'in changes){
    const previous=['AUTO QC',r.formType.toUpperCase(),r.noted||r.catatan||''].filter(Boolean).join(' · ')
    if(oldActual.notes&&oldActual.notes!==previous)throw Error('QC_HISTORICAL_REVIEW_REQUIRED')
    actualPatch.notes=['AUTO QC',r.formType.toUpperCase(),next.noted||next.catatan||''].filter(Boolean).join(' · ')
   }
  }
  if(previewOnly){
   const fields=Object.keys(patch)
   return {ok:true,version:baseVersion,actualVersion,
    before:Object.fromEntries(fields.map(k=>[k,r[k]??null])),
    after:patch,actual:oldActual?{before:Object.fromEntries(Object.keys(actualPatch).map(k=>[k,oldActual[k]??null])),after:actualPatch}:null}
  }
  tx.update(q,{...patch,clientRevision:revision,updatedAt:stamp(),updatedBy:profile.username||actor.uid})
  if(oldActual)tx.update(a,{...actualPatch,updatedAt:stamp(),updatedBy:profile.username||actor.uid,lastModifiedSource:'QC_HISTORICAL_CORRECTION'})
  tx.set(marker,{recordId,lastOperationId:operationId,updatedAt:stamp()})
  tx.create(log,{action:'correctHistoricalQc',actorUid:actor.uid,target:recordId,reason:reason.trim(),baseVersion,revision,changes,before:Object.fromEntries(Object.keys(patch).map(k=>[k,r[k]??null])),after:patch,createdAt:stamp()})
  return {ok:true,replayed:false}
 })
}
