import {serverTimestamp} from 'firebase/firestore'
import {firebaseAuth} from './firebase'
import type {QcRecord, User} from './types'
import {validateQcMultiPaddock,qcActualWorkId,qcMultiMaterialRows} from './qcMultiPaddock.mjs'

function qcActualArea(record:QcRecord){const value=Number(record.actualAreaHa??record.area??record.resultArea??0);return Number.isFinite(value)?value:0}
function qcActualEligible(record:QcRecord){
  const saveType=String(record.saveType||'').toLowerCase(),uploadState=String(record.uploadState||'').toLowerCase()
  return Boolean(record.dailyPlanId)&&qcActualArea(record)>0&&(saveType==='ready'||saveType==='uploaded'||saveType==='upload_queued'||uploadState==='queued'||uploadState==='uploading'||uploadState==='uploaded'||uploadState==='failed')
}
function qcActualReportId(recordId:string){return 'qcactual_'+recordId}
function qcActualMaterials(record:QcRecord){return Array.isArray(record.actualPlanMaterials)?record.actualPlanMaterials:[]}
export function buildQcActualPayload(record:QcRecord,user?:User){
  if(record.multiPaddockMode||!qcActualEligible(record))return null
  const actualAreaHa=qcActualArea(record),plannedDailyAreaHa=Number(record.plannedDailyAreaHa||0)||0,actualReportId=qcActualReportId(record.id)
  return {
    actualReportId,
    workGroupId:'QCA-'+record.id,
    planningOrder:Number(record.dailyPlanningOrder||0)||999999,
    dailySourcePlanIdRaw:String(record.dailyPlanId||''),
    sourceType:String(record.dailyPlanSourceType||'QC'),
    dailyPlanId:String(record.dailyPlanId||''),
    dailyLinkStatus:'LINKED',
    monthlyPlanLineId:String(record.monthlyPlanLineId||''),
    woNumber:String(record.woNumber||''),
    plannedShift:String(record.plannedShift||''),
    dailyShift:String(record.dailyShift||''),
    operationCode:String(record.operationCode||''),
    coaCode:String(record.coaCode||''),
    department:String(record.department||''),
    activityCode:String(record.activityCode||''),
    catalogActivityId:String(record.catalogActivityId||''),
    monthlyLinkStatus:record.monthlyPlanLineId?'LINKED':'NOT_APPLICABLE',
    date:String(record.date||''),
    year:Number(String(record.date||'').slice(0,4))||0,
    monthKey:String(record.date||'').slice(0,7),
    shift:String(record.shift||''),
    activity:String(record.activity||record.deskripsi||''),
    description:String(record.deskripsi||record.activity||''),
    paddockRaw:String(record.paddock||''),
    pid:String(record.paddock||''),
    actualAreaHa,
    areaUnit:'Ha',
    manpower:0,
    unitName:String(record.unit||''),
    unitReady:record.unit||record.noUnit?1:0,
    unitStandby:0,
    unitBreakdown:0,
    foreman:String(record.name||record.inputtedBy||''),
    notes:['AUTO QC',String(record.formType||'').toUpperCase(),String(record.noted||record.catatan||'')].filter(Boolean).join(' · '),
    materials:qcActualMaterials(record),
    plannedDailyAreaHa,
    dailyVarianceHa:plannedDailyAreaHa-actualAreaHa,
    companyCode:String(record.companyCode||''),
    farm:String(record.farm||''),
    masterPending:false,
    sourceOrigin:'QC',
    lastModifiedSource:'QC_FORM',
    qcRecordId:record.id,
    qcFormType:record.formType,
    qcSessionId:String(record.sessionId||''),
    inputtedBy:user?.username||String(record.inputtedBy||''),
    createdAt:String(record.createdAt||new Date().toISOString()),
    updatedAt:serverTimestamp(),
    updatedBy:user?.username||String(record.inputtedBy||firebaseAuth?.currentUser?.email||'firebase-user'),
  }
}

/** One parent QC Unit Record, many individually linked Actual entries.
 * No duplicate parent Actual is created, and only Ready/Uploaded may create Actual.
 */
export function buildQcMultiActualPayloads(record:QcRecord,user?:User){
  if(!record.multiPaddockMode)return []
  const status=String(record.saveType||'').toLowerCase()
  if(!['ready','uploaded','upload_queued'].includes(status))return []
  const works=record.paddockWorks||[],sources=record.multiMaterialSources||[]
  const problem=validateQcMultiPaddock(works,sources,{ready:true,totalArea:Number(record.actualAreaHa)})
  if(problem)throw Error('QC_MULTI_INVALID: '+problem)
  return works.map((work,index)=>{
    const updated:QcRecord={...record,multiPaddockMode:false,
      dailyPlanId:work.dailyPlanId,monthlyPlanLineId:work.monthlyPlanLineId,
      woNumber:work.woNumber,paddock:work.pid,
      activity:work.activity,deskripsi:work.description,
      plannedShift:work.plannedShift,dailyShift:work.dailyShift,dailyForeman:work.dailyForeman,
      operationCode:work.operationCode,coaCode:work.coaCode,department:work.department,
      plannedDailyAreaHa:work.plannedDailyAreaHa,actualAreaHa:work.areaHa,
      actualPlanMaterials:qcMultiMaterialRows(work,sources)}
    const base=buildQcActualPayload(updated,user)
    if(!base)throw Error('QC_MULTI_ACTUAL_NOT_ELIGIBLE')
    const actualReportId=qcActualWorkId(record.id,work.workId)
    return{...base,actualReportId,
      qcWorkId:work.workId,workGroupId:'QCA-'+record.id,
      unitReady:index===0?base.unitReady:0,
      sharedUnitSecondary:index>0,
      sharedQcParentId:record.id,
      notes:'AUTO QC · MULTI-PADDOCK · '+(index+1)+'/'+works.length+
        (record.noted?' · '+record.noted:'')}
  })
}
