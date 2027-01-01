import { FormEvent, useEffect, useMemo, useRef, useState } from 'react'
import { getUserProfileDoc } from './userRepository'
import { collection, doc, getDocFromServer, query as fsQuery, limit, serverTimestamp, where, writeBatch } from 'firebase/firestore'
import { firebaseAuth, firebaseAuthPersistenceReady, firestoreDb } from './firebase'
import DailyActionIcon from './DailyPlanActionIcon'
import DailyUnitAvailability from './DailyUnitAvailability'
import {supportUnitRows,unitCodes,duplicateUnitCode,updateSupportUnit,type SupportUnitRequirement} from './dailyUnitSupport'
import { dailyPlansToWhatsApp, type DailyPlanTransfer } from './dailyPlanActions'
import { buildLongWhatsAppNotice, buildSafeWhatsAppShare } from './whatsappShare.mjs'
import type { DailyComposerRequest } from './dailyPlanWorkspaceTypes'
import { clearPlanDraft, materialLinesFromComponents, planHa, planNum, planRowId, planText, readPlanDraft, writePlanDraft } from './planInputUtils'
import type { User } from './types'
import { canEditAccess, canViewAccess } from './accessControl'
import { loadOperationalResources, type OperationalResource } from './masterOperationalResources'
import YinYangRefreshButton from './YinYangRefreshButton'
import { getPlanDocsWithCache } from './planOfflineReads'
import { getCachedMasterCollection } from './masterDataCache'
import DailyWoSmartSearch from './DailyWoSmartSearch'
import './daily-wo-layout.css'
import {
  dailyWoSnapshot,
  formatMonthlyDateRange,
  intersectMonthlyDateRanges,
  isDateWithinMonthlyRange,
  normalizeWo,
  resolveMonthlyPlanDateRange,
  searchDailyWo,
  shiftIsCrossOver,
  type DailyWoChoice,
  type MonthlyDateRange,
} from './dailyWoPlanning'
import { getWeekRange, resolveWeekFromDate } from './planWeekCore.mjs'
import { getCachedMonthWeeks, useMonthWeekConfig } from './planWeekStore'
import { dailyPlanCancellation } from './dailyPlanCancellation'
import { canModifyFinalRecord, diffRecordFields, logFinalRecordChanges, recordSoftDelete } from './finalRecordGovernance'
import { flushDailyPlanOfflineQueue, queueDailyPlanBatchOffline, type QueuedPlanRow } from './planAndBkmOfflineSync'
import { resolveActualQuantity } from './bkmActualSync.mjs'

type Props={
  user:User
  selectedDate?:string
  initialShift?:string
  onDateChange?:(date:string)=>void
  onSaved?:()=>void
  composerRequest?:DailyComposerRequest
  onComposerRequestHandled?:()=>void
  activeSection?:'entry'|'review'
  onDraftCountChange?:(count:number)=>void
  onRequestReviewTab?:()=>void
  onRequestEntryTab?:()=>void
}
type Monthly=DailyWoChoice&{companyCode:string;farm:string;manualActualAreaHa:number;sourceStatus:string;status:string;type:string;activityCategory:string;stage:string;masterVariety:string;componentsSnapshot:unknown[];catalogActivityId:string;activityCode:string}
type Daily={dailyPlanId:string;monthlyPlanLineId:string;date:string;shift:string;pid:string;activity:string;description:string;areaHa:number;woNumber?:string;plannedShift?:string;coaCode?:string;operationCode?:string;department?:string;catalogActivityId?:string;activityCode?:string}
type Actual={id:string;monthlyPlanLineId:string;pid:string;activity:string;description:string;actualAreaHa:number}
type MasterPaddock={pid:string;companyCode:string;farm:string;stage:string;variety:string}
type MasterActivity={id:string;description:string;activity:string;type:string;activityCategory:string;active:boolean;componentsSnapshot:unknown[]}
type PidDraft={id:string;search:string;woSearch:string;monthlyId:string;pid:string;area:string;pidNotes:string;descriptionSearch:string;masterActivityId:string;persistedDocId?:string;persistedDailyPlanId?:string}
type WorkDraft={id:string;supportUnits:SupportUnitRequirement[];sourceType:'MONTHLY'|'ADHOC'|'SUPPORT';shift:string;foreman:string;assistant?:string;activitySearch:string;manpower:string;unitName:string;unitRequired:string;unitPreferredCodes:string[];unitReady:string;unitStandby:string;unitBreakdown:string;notes:string;pids:PidDraft[]}
type DraftState={date:string;active:WorkDraft;works:WorkDraft[];editingId:string}
type PersistedEditContext={groupKey:string;workGroupId:string;planningOrder:number;originalRows:Array<{id:string;dailyPlanId:string;monthlyPlanLineId:string}>}
type PidInfo={pid:PidDraft;choices:Monthly[];selected:Monthly|null;range:MonthlyDateRange|null;outOfRange:boolean;paddock:MasterPaddock|null;area:number;actual:number;remaining:number;description:string;masterActivity:MasterActivity|null;taskOptions:MasterActivity[];materials:ReturnType<typeof materialLinesFromComponents>}
type WorkInfo={work:WorkDraft;activityOptions:string[];pids:PidInfo[];area:number}

function blankPid():PidDraft{return{id:planRowId('pid'),search:'',woSearch:'',monthlyId:'',pid:'',area:'',pidNotes:'',descriptionSearch:'',masterActivityId:''}}
function blankWork(seed?:Partial<WorkDraft>):WorkDraft{return{id:planRowId('daily'),sourceType:'MONTHLY',shift:'1',foreman:'',assistant:'',activitySearch:'',manpower:'0',unitName:'',unitRequired:'0',unitPreferredCodes:[],supportUnits:[],unitReady:'0',unitStandby:'0',unitBreakdown:'0',notes:'',pids:[blankPid()],...seed}}
function normalizeWork(value:unknown,legacyShift='1',legacyForeman=''):WorkDraft{
  const row=(value&&typeof value==='object'?value:{}) as Record<string,unknown>
  const source=(['MONTHLY','ADHOC','SUPPORT'].includes(planText(row.sourceType))?planText(row.sourceType):'MONTHLY') as WorkDraft['sourceType']
  const rawPids=Array.isArray(row.pids)?row.pids:[{search:row.search,monthlyId:row.monthlyId,pid:row.adhocPid,area:row.area}]
  const pids=rawPids.length?rawPids.map(item=>{const p=(item&&typeof item==='object'?item:{}) as Record<string,unknown>;return{id:planText(p.id)||planRowId('pid'),search:planText(p.search),woSearch:planText(p.woSearch),monthlyId:planText(p.monthlyId),pid:planText(p.pid).toUpperCase(),area:planText(p.area),pidNotes:planText(p.pidNotes||p.notes),descriptionSearch:planText(p.descriptionSearch||p.description),masterActivityId:planText(p.masterActivityId),persistedDocId:planText(p.persistedDocId)||undefined,persistedDailyPlanId:planText(p.persistedDailyPlanId)||undefined}}):[blankPid()]
  return{id:planText(row.id)||planRowId('daily'),sourceType:source,shift:planText(row.shift)||legacyShift||'1',foreman:planText(row.foreman)||legacyForeman,assistant:planText(row.assistant),activitySearch:planText(row.activitySearch||row.adhocActivity),manpower:planText(row.manpower)||'0',unitName:planText(row.unitName),unitRequired:planText(row.unitRequired)||'0',unitPreferredCodes:unitCodes(row.unitPreferredCodes),supportUnits:supportUnitRows(row.supportUnits),unitReady:planText(row.unitReady)||'0',unitStandby:planText(row.unitStandby)||'0',unitBreakdown:planText(row.unitBreakdown)||'0',notes:planText(row.notes),pids}
}
function normalizeDraft(raw:unknown):DraftState{
  const today=new Date().toISOString().slice(0,10)
  if(!raw||typeof raw!=='object')return{date:today,active:blankWork(),works:[],editingId:''}
  const row=raw as Record<string,unknown>,date=planText(row.date)||today,legacyShift=planText(row.shift)||'1',legacyForeman=planText(row.foreman)
  if(row.active){
    return{date,active:normalizeWork(row.active,legacyShift,legacyForeman),works:Array.isArray(row.works)?row.works.map(item=>normalizeWork(item,legacyShift,legacyForeman)):[],editingId:planText(row.editingId)}
  }
  const legacyWorks=Array.isArray(row.works)?row.works.map(item=>normalizeWork(item,legacyShift,legacyForeman)):[]
  return{date,active:blankWork({shift:legacyShift,foreman:legacyForeman}),works:legacyWorks,editingId:''}
}
function cloneWork(work:WorkDraft,newId=true):WorkDraft{return{...work,id:newId?planRowId('daily'):work.id,supportUnits:work.supportUnits.map(x=>({...x,id:newId?planRowId('support-unit'):x.id,unitPreferredCodes:[...x.unitPreferredCodes]})),pids:work.pids.map(pid=>({...pid,id:newId?planRowId('pid'):pid.id}))}}
function normalizedActivityText(value:unknown){return planText(value).normalize('NFKC').replace(/[\u200B-\u200D\uFEFF]/g,'').replace(/\u00A0/g,' ').replace(/\s+/g,' ').trim()}
function searchKey(value:unknown){return normalizedActivityText(value).toLocaleLowerCase('id-ID')}
function monthlyOptionLabel(row:Monthly){
  const wo=row.woNumber?(/^WO[\s_-]/i.test(row.woNumber)?row.woNumber:'WO '+row.woNumber):''
  return wo?wo+' — '+row.pid:row.pid
}
function monthBounds(date:string){const monthKey=date.slice(0,7),[year,month]=monthKey.split('-').map(Number),nextMonth=month===12?`${year+1}-01`:`${year}-${String(month+1).padStart(2,'0')}`;return{monthKey,startDate:monthKey+'-01',nextStartDate:nextMonth+'-01'}}
function activityLabel(row:Monthly){return normalizedActivityText(row.activity||row.description)}
function paddockKey(value:unknown){return planText(value).toUpperCase().replace(/\s+/g,'').trim()}
function compactPaddockKey(value:unknown){return paddockKey(value).replace(/[^A-Z0-9]/g,'')}
function shortPaddockCode(pid:string){const parts=paddockKey(pid).split('-').filter(Boolean);return parts.length>=2?parts.slice(-2).join('-'):parts.join('-')}
function monthlyStatusClosed(row:Monthly){const status=searchKey(row.sourceStatus+' '+row.status);return ['cancel','done','selesai','complete'].some(token=>status.includes(token))}
function activeActualFromDoc(id:string,r:Record<string,unknown>):Actual|null{
  if(r.deleted===true)return null
  return{
    id,
    monthlyPlanLineId:planText(r.monthlyPlanLineId),
    pid:planText(r.pid||r.paddockRaw).toUpperCase(),
    activity:planText(r.activity),
    description:planText(r.description||r.activity),
    actualAreaHa:resolveActualQuantity(r).areaHa,
  }
}
function monthlyIdentityBase(row:{planLineId?:string;monthlyPlanLineId?:string;pid?:string}){return searchKey(row.planLineId||row.monthlyPlanLineId)+'|'+compactPaddockKey(row.pid)}
function sameMonthlyIdentity(plan:Monthly,item:{monthlyPlanLineId:string;pid:string;activity?:string;description?:string},rows:Monthly[]){
  if(monthlyIdentityBase(plan)!==monthlyIdentityBase(item))return false
  const siblings=rows.filter(row=>monthlyIdentityBase(row)===monthlyIdentityBase(plan))
  if(siblings.length<=1)return true
  const planTask=searchKey(plan.description||plan.activity),itemTask=searchKey(item.description||item.activity)
  return Boolean(planTask&&itemTask&&planTask===itemTask)
}
function monthlyActivityCompatible(row:Monthly,activity:string,_rows:Monthly[]){
  const activityKey=searchKey(activity)
  if(!activityKey)return true
  return searchKey(row.activity||row.description)===activityKey
}
function monthlyPidMatches(row:Monthly,input:string){
  const q=searchKey(input)
  if(!q)return true
  if(searchKey(row.planLineId).startsWith(q)||searchKey(row.woNumber).includes(q))return true
  const code=paddockKey(input),compact=compactPaddockKey(input)
  if(!code)return false
  const full=paddockKey(row.pid),short=shortPaddockCode(row.pid),fullCompact=compactPaddockKey(full),shortCompact=compactPaddockKey(short)
  return full.startsWith(code)||short.startsWith(code)||fullCompact.startsWith(compact)||shortCompact.startsWith(compact)||full.includes(code)||fullCompact.includes(compact)
}
function smartMonthlyChoices(rows:Monthly[],input:string,activity:string){
  const compatible=rows.filter(row=>monthlyActivityCompatible(row,activity,rows)),q=searchKey(input)
  if(!q)return compatible
  const matches=rows.filter(row=>monthlyPidMatches(row,input))
  const compatibleMatches=matches.filter(row=>monthlyActivityCompatible(row,activity,rows))
  return compatibleMatches.length?compatibleMatches:matches
}
function uniqueActivityNames(values:unknown[],input=''){
  const q=searchKey(input),seen=new Set<string>(),out:string[]=[]
  for(const raw of values){const label=normalizedActivityText(raw),key=searchKey(label);if(!label||seen.has(key)||q&&!key.includes(q))continue;seen.add(key);out.push(label)}
  return out.sort((a,b)=>a.localeCompare(b,'id-ID',{sensitivity:'base'})).slice(0,80)
}
function activityChoices(rows:Monthly[],masters:MasterActivity[],input:string){return uniqueActivityNames([...masters.filter(item=>item.active).map(item=>item.activity),...rows.map(row=>row.activity)],input)}
async function writer(appUser:User){const db=firestoreDb,auth=firebaseAuth;if(!db||!auth)throw new Error('Firebase belum tersedia.');await firebaseAuthPersistenceReady;if(typeof auth.authStateReady==='function')await auth.authStateReady();const current=auth.currentUser;if(!current)throw new Error('Sesi Firebase belum aktif di perangkat ini. Buka ulang halaman atau login ulang, lalu coba Simpan Semua Daily Plan.');const snap=await getUserProfileDoc(current.uid,{db:db});if(!snap.exists())throw new Error('Profil user tidak ditemukan.');const p=snap.data() as Record<string,unknown>;if(p.active!==true||!canEditAccess(appUser,'data_plan_daily'))throw new Error('Hak akses Edit Daily Plan belum diberikan.');return{db,username:planText(p.username)||appUser.username}}

export default function DailyPlanWebEntryPanel({user,selectedDate,initialShift,onDateChange,onSaved,composerRequest,onComposerRequestHandled,activeSection,onDraftCountChange,onRequestReviewTab,onRequestEntryTab}:Props){
  const draftKey='plan_daily_web_draft_'+user.username
  const [state,setState]=useState<DraftState>(()=>{
    const saved=readPlanDraft<unknown>(draftKey,null),initial=normalizeDraft(saved)
    return {...initial,date:selectedDate||initial.date,active:saved||!initialShift?initial.active:{...initial.active,shift:initialShift}}
  })
  const[monthly,setMonthly]=useState<Monthly[]>([]),[activityMonthly,setActivityMonthly]=useState<Monthly[]>([]),[pinnedMonthly,setPinnedMonthly]=useState<Monthly[]>([]),[daily,setDaily]=useState<Daily[]>([]),[linkedDaily,setLinkedDaily]=useState<Daily[]>([]),[actuals,setActuals]=useState<Actual[]>([]),[linkedActuals,setLinkedActuals]=useState<Actual[]>([]),[paddocks,setPaddocks]=useState<MasterPaddock[]>([]),[activities,setActivities]=useState<MasterActivity[]>([])
  const[resourceUnits,setResourceUnits]=useState<OperationalResource[]>([]),[resourceShifts,setResourceShifts]=useState<string[]>([]),[resourceForemen,setResourceForemen]=useState<string[]>([])
  const[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[draggingId,setDraggingId]=useState(''),[persistedEdit,setPersistedEdit]=useState<PersistedEditContext|null>(()=>readPlanDraft<PersistedEditContext|null>(draftKey+'_saved_edit',null))
  const[resourceAssistants,setResourceAssistants]=useState<string[]>([])
  const[activityOpen,setActivityOpen]=useState(false),[pidSearchBusy,setPidSearchBusy]=useState(false)
  const[pidMonthly,setPidMonthly]=useState<Monthly[]>([]),[woMonthly,setWoMonthly]=useState<Monthly[]>([]),[woSearchBusy,setWoSearchBusy]=useState(false)
  const[entrySubTab,setEntrySubTab]=useState<'entry'|'review'>('entry')
  const currentSubTab=activeSection||entrySubTab
  const[waPreviewText,setWaPreviewText]=useState('')
  const[waCopiedHint,setWaCopiedHint]=useState('')
  const[detailWorkId,setDetailWorkId]=useState('')
  const[expandedDraftIds,setExpandedDraftIds]=useState<Record<string,boolean>>({})
  const saveFeedbackRef=useRef<HTMLDivElement|null>(null)
  const activityLookupRef=useRef(0),pidLookupRef=useRef(0),woLookupRef=useRef(0),woTimerRef=useRef<ReturnType<typeof setTimeout>|null>(null),loadedActivityKeysRef=useRef(new Set<string>()),loadedPidKeysRef=useRef(new Set<string>()),loadedWoKeysRef=useRef(new Set<string>())
  const activeMonthKey=/^\d{4}-\d{2}/.test(state.date)?state.date.slice(0,7):''
  const { weeks: activeMonthWeeks } = useMonthWeekConfig(activeMonthKey)
  function pinMonthly(row:Monthly){
    setPinnedMonthly(current=>{
      const map=new Map<string,Monthly>()
      current.forEach(item=>map.set(item.id,item))
      map.set(row.id,row)
      return [...map.values()]
    })
  }
  function weeksForRow(row:Pick<Monthly,'monthKey'>){
    return row.monthKey===activeMonthKey?activeMonthWeeks:getCachedMonthWeeks(row.monthKey)
  }
  function monthlyRangeFor(row:Monthly):MonthlyDateRange|null{
    return resolveMonthlyPlanDateRange(row,weeksForRow(row))
  }
  function monthlyInDailyRange(row:Monthly,targetDate=state.date):boolean{
    return isDateWithinMonthlyRange(targetDate,row,weeksForRow(row))
  }
  const availableMonthly=useMemo(()=>{const map=new Map<string,Monthly>();[...monthly,...activityMonthly,...pidMonthly,...woMonthly,...pinnedMonthly].forEach(row=>map.set(row.id,row));return[...map.values()].sort((a,b)=>a.monthKey.localeCompare(b.monthKey)||a.week.localeCompare(b.week,undefined,{numeric:true})||a.planLineId.localeCompare(b.planLineId,undefined,{numeric:true}))},[monthly,activityMonthly,pidMonthly,woMonthly,pinnedMonthly])
  const availableDaily=useMemo(()=>{const map=new Map<string,Daily>();[...daily,...linkedDaily].forEach(row=>map.set(row.dailyPlanId,row));return[...map.values()]},[daily,linkedDaily])
  const effectiveActuals=useMemo(()=>{const reports=new Map<string,Actual>();[...actuals,...linkedActuals].forEach(row=>reports.set(row.id,row));return[...reports.values()]},[actuals,linkedActuals])
  function actualForMonthly(row:Monthly){return effectiveActuals.filter(item=>sameMonthlyIdentity(row,item,availableMonthly)).reduce((sum,item)=>sum+item.actualAreaHa,0)}
  function dailyForMonthly(row:Monthly){return availableDaily.filter(item=>sameMonthlyIdentity(row,item,availableMonthly))}
  const openMonthly=useMemo(()=>availableMonthly.filter(row=>!monthlyStatusClosed(row)&&(actualForMonthly(row)+row.manualActualAreaHa)<row.targetAreaHa-0.0001),[availableMonthly,effectiveActuals,availableDaily])
  const selectableMonthly=useMemo(()=>openMonthly.filter(row=>monthlyInDailyRange(row,state.date)),[openMonthly,state.date,activeMonthWeeks])
  const woChoices=useMemo(()=>selectableMonthly.filter(row=>row.woNumber).map(row=>{const range=monthlyRangeFor(row);return range&&(!row.startDate||!row.endDate)?{...row,startDate:range.start,endDate:range.end}:row}),[selectableMonthly,activeMonthWeeks,activeMonthKey])
  const outOfRangeWoRows=useMemo(()=>openMonthly.filter(row=>row.woNumber&&!monthlyInDailyRange(row,state.date)),[openMonthly,state.date,activeMonthWeeks])

  async function loadMasters(forceRefresh=false){if(!firestoreDb)return;try{const[pDocs,aDocs]=await Promise.all([getCachedMasterCollection('master_paddocks',{db:firestoreDb,forceRefresh}),getCachedMasterCollection('master_activities',{db:firestoreDb,forceRefresh})]);setPaddocks(pDocs.map(x=>{const r=x.data;return{pid:planText(r.pid||x.id).toUpperCase(),companyCode:planText(r.companyCode).toUpperCase(),farm:planText(r.farm),stage:planText(r.currentStage||r.stage),variety:planText(r.variety)}}));setActivities(aDocs.map(x=>{const r=x.data;return{id:x.id,description:planText(r.description),activity:planText(r.activity),type:planText(r.type),activityCategory:planText(r.activityCategory||r.category),active:r.active!==false,componentsSnapshot:Array.isArray(r.components)?r.components:Array.isArray(r.componentsSnapshot)?r.componentsSnapshot:[]}}).filter(x=>x.activity||x.description))}catch(e){setMessage(e instanceof Error?e.message:'Master data gagal dimuat.')}}
  async function loadPeriod(date=state.date){
    if(!firestoreDb||!date)return
    setBusy(true)
    try{
      const{monthKey,startDate,nextStartDate}=monthBounds(date),monthlyCollection=collection(firestoreDb,'monthly_plans')
      const[byMonthKey,byStartDate,d]=await Promise.all([
        getPlanDocsWithCache(fsQuery(monthlyCollection,where('monthKey','==',monthKey))),
        getPlanDocsWithCache(fsQuery(monthlyCollection,where('startDate','>=',startDate),where('startDate','<',nextStartDate))),
        getPlanDocsWithCache(fsQuery(collection(firestoreDb,'daily_plans'),where('monthKey','==',monthKey))),
      ])
      const mergedMonthly=new Map<string,(typeof byMonthKey.docs)[number]>()
      ;[...byMonthKey.docs,...byStartDate.docs].forEach(item=>mergedMonthly.set(item.id,item))
      const monthlyRows=[...mergedMonthly.values()].map(x=>{const r=x.data() as Record<string,unknown>;return{id:x.id,planLineId:planText(r.planLineId||x.id),monthKey:planText(r.monthKey),week:planText(r.week),companyCode:planText(r.companyCode),farm:planText(r.farm),pid:planText(r.pid),description:planText(r.description),activity:planText(r.activity),targetAreaHa:planNum(r.targetAreaHa),manualActualAreaHa:planNum(r.manualActualAreaHa),sourceStatus:planText(r.sourceStatus),status:planText(r.status),type:planText(r.type),activityCategory:planText(r.activityCategory),stage:planText(r.stage),masterVariety:planText(r.masterVariety),woNumber:planText(r.woNumber),plannedShift:planText(r.plannedShift),plannedDate:planText(r.plannedDate),startDate:planText(r.startDate),endDate:planText(r.endDate),coaCode:planText(r.coaCode),operationCode:planText(r.operationCode),department:planText(r.department),catalogActivityId:planText(r.catalogActivityId),activityCode:planText(r.activityCode),componentsSnapshot:Array.isArray(r.componentsSnapshot)?r.componentsSnapshot:[]}}).sort((a,b)=>a.week.localeCompare(b.week,undefined,{numeric:true})||a.planLineId.localeCompare(b.planLineId,undefined,{numeric:true}))
      const ids=[...new Set(monthlyRows.map(row=>row.planLineId).filter(Boolean))],periodActuals:Actual[]=[]
      for(let i=0;i<ids.length;i+=30){const part=ids.slice(i,i+30),snap=await getPlanDocsWithCache(fsQuery(collection(firestoreDb,'daily_reports'),where('monthlyPlanLineId','in',part)));snap.docs.forEach(x=>{const mapped=activeActualFromDoc(x.id,x.data() as Record<string,unknown>);if(mapped)periodActuals.push(mapped)})}
      setMonthly(monthlyRows)
      setActuals(periodActuals)
      setDaily(d.docs.map(x=>{const r=x.data() as Record<string,unknown>;return{dailyPlanId:planText(r.dailyPlanId||x.id),monthlyPlanLineId:planText(r.monthlyPlanLineId),date:planText(r.date),shift:planText(r.shift),pid:planText(r.pid||r.paddockRaw).toUpperCase(),activity:planText(r.activity),description:planText(r.description||r.activity),areaHa:planNum(r.areaHa)}}))
    }catch(e){setMessage(e instanceof Error?e.message:'Data periode Daily gagal dimuat.')}finally{setBusy(false)}
  }
  async function loadMonthlyActivity(activityName:string,force=false){
    if(!firestoreDb)return
    const label=activityName.trim(),key=searchKey(label)
    if(!key||(!force&&loadedActivityKeysRef.current.has(key)))return
    const token=++activityLookupRef.current
    try{
      const monthlyCollection=collection(firestoreDb,'monthly_plans')
      const[byDescription,byActivity]=await Promise.all([
        getPlanDocsWithCache(fsQuery(monthlyCollection,where('description','==',label))),
        getPlanDocsWithCache(fsQuery(monthlyCollection,where('activity','==',label))),
      ])
      if(token!==activityLookupRef.current)return
      const docs=new Map<string,(typeof byDescription.docs)[number]>()
      ;[...byDescription.docs,...byActivity.docs].forEach(item=>docs.set(item.id,item))
      const rows=[...docs.values()].map(x=>{const r=x.data() as Record<string,unknown>;return{id:x.id,planLineId:planText(r.planLineId||x.id),monthKey:planText(r.monthKey),week:planText(r.week),companyCode:planText(r.companyCode),farm:planText(r.farm),pid:planText(r.pid),description:planText(r.description),activity:planText(r.activity),targetAreaHa:planNum(r.targetAreaHa),manualActualAreaHa:planNum(r.manualActualAreaHa),sourceStatus:planText(r.sourceStatus),status:planText(r.status),type:planText(r.type),activityCategory:planText(r.activityCategory),stage:planText(r.stage),masterVariety:planText(r.masterVariety),woNumber:planText(r.woNumber),plannedShift:planText(r.plannedShift),plannedDate:planText(r.plannedDate),startDate:planText(r.startDate),endDate:planText(r.endDate),coaCode:planText(r.coaCode),operationCode:planText(r.operationCode),department:planText(r.department),catalogActivityId:planText(r.catalogActivityId),activityCode:planText(r.activityCode),componentsSnapshot:Array.isArray(r.componentsSnapshot)?r.componentsSnapshot:[]}}).sort((a,b)=>a.monthKey.localeCompare(b.monthKey)||a.week.localeCompare(b.week,undefined,{numeric:true})||a.planLineId.localeCompare(b.planLineId,undefined,{numeric:true}))
      loadedActivityKeysRef.current.add(key)
      setActivityMonthly(current=>{const merged=new Map<string,Monthly>();[...current,...rows].forEach(row=>merged.set(row.id,row));return[...merged.values()]})
      const ids=[...new Set(rows.map(row=>row.planLineId).filter(Boolean))],linked:Daily[]=[],linkedActual:Actual[]=[]
      for(let i=0;i<ids.length;i+=30){
        const part=ids.slice(i,i+30)
        const[dailySnap,actualSnap]=await Promise.all([
          getPlanDocsWithCache(fsQuery(collection(firestoreDb,'daily_plans'),where('monthlyPlanLineId','in',part))),
          getPlanDocsWithCache(fsQuery(collection(firestoreDb,'daily_reports'),where('monthlyPlanLineId','in',part))),
        ])
        dailySnap.docs.forEach(x=>{const r=x.data() as Record<string,unknown>;linked.push({dailyPlanId:planText(r.dailyPlanId||x.id),monthlyPlanLineId:planText(r.monthlyPlanLineId),date:planText(r.date),shift:planText(r.shift),pid:planText(r.pid||r.paddockRaw).toUpperCase(),activity:planText(r.activity),description:planText(r.description||r.activity),areaHa:planNum(r.areaHa)})})
        actualSnap.docs.forEach(x=>{const mapped=activeActualFromDoc(x.id,x.data() as Record<string,unknown>);if(mapped)linkedActual.push(mapped)})
      }
      if(token!==activityLookupRef.current)return
      if(linked.length)setLinkedDaily(current=>{const merged=new Map<string,Daily>();[...current,...linked].forEach(row=>merged.set(row.dailyPlanId,row));return[...merged.values()]})
      setLinkedActuals(current=>[...current.filter(row=>!ids.includes(row.monthlyPlanLineId)),...linkedActual])
    }catch(e){setMessage(e instanceof Error?e.message:'Monthly Plan lintas bulan gagal dimuat.')}
  }
  async function loadMonthlyPid(input:string){
    if(!firestoreDb)return
    const rawPid=planText(input).toUpperCase(),q=searchKey(input),code=paddockKey(input),compact=compactPaddockKey(input)
    if(!q||q.length<2||!code)return
    const candidatePids=[...new Set([rawPid,code,...[...availableMonthly.map(row=>row.pid),...paddocks.map(row=>row.pid)].filter(pid=>{
      const full=paddockKey(pid),short=shortPaddockCode(pid),fullCompact=compactPaddockKey(full),shortCompact=compactPaddockKey(short)
      return full.startsWith(code)||short.startsWith(code)||fullCompact.startsWith(compact)||shortCompact.startsWith(compact)||full.includes(code)||fullCompact.includes(compact)
    }).map(pid=>paddockKey(pid))].filter(Boolean))]
    if(!candidatePids.length)return
    const lookupKey=candidatePids.sort().join('|')
    if(loadedPidKeysRef.current.has(lookupKey))return
    const db=firestoreDb,token=++pidLookupRef.current
    setPidSearchBusy(true)
    try{
      const docs=new Map<string,any>()
      for(const pid of candidatePids.slice(0,12)){
        const snap=await getPlanDocsWithCache(fsQuery(collection(db,'monthly_plans'),where('pid','==',pid)))
        snap.docs.forEach(item=>docs.set(item.id,item))
      }
      if(token!==pidLookupRef.current)return
      const rows:Monthly[]=[...docs.values()].map(x=>{const r=x.data() as Record<string,unknown>;return{id:x.id,planLineId:planText(r.planLineId||x.id),monthKey:planText(r.monthKey),week:planText(r.week),companyCode:planText(r.companyCode),farm:planText(r.farm),pid:planText(r.pid),description:planText(r.description),activity:planText(r.activity),targetAreaHa:planNum(r.targetAreaHa),manualActualAreaHa:planNum(r.manualActualAreaHa),sourceStatus:planText(r.sourceStatus),status:planText(r.status),type:planText(r.type),activityCategory:planText(r.activityCategory),stage:planText(r.stage),masterVariety:planText(r.masterVariety),woNumber:planText(r.woNumber),plannedShift:planText(r.plannedShift),plannedDate:planText(r.plannedDate),startDate:planText(r.startDate),endDate:planText(r.endDate),coaCode:planText(r.coaCode),operationCode:planText(r.operationCode),department:planText(r.department),catalogActivityId:planText(r.catalogActivityId),activityCode:planText(r.activityCode),componentsSnapshot:Array.isArray(r.componentsSnapshot)?r.componentsSnapshot:[]}}).sort((a,b)=>b.monthKey.localeCompare(a.monthKey)||b.week.localeCompare(a.week,undefined,{numeric:true})||a.planLineId.localeCompare(b.planLineId,undefined,{numeric:true}))
      loadedPidKeysRef.current.add(lookupKey)
      setPidMonthly(current=>{const merged=new Map<string,Monthly>();[...current,...rows].forEach(row=>merged.set(row.id,row));return[...merged.values()]})
      const ids=[...new Set(rows.map(row=>row.planLineId).filter(Boolean))],linked:Daily[]=[],linkedActual:Actual[]=[]
      for(let i=0;i<ids.length;i+=30){
        const part=ids.slice(i,i+30)
        const[dailySnap,actualSnap]=await Promise.all([
          getPlanDocsWithCache(fsQuery(collection(db,'daily_plans'),where('monthlyPlanLineId','in',part))),
          getPlanDocsWithCache(fsQuery(collection(db,'daily_reports'),where('monthlyPlanLineId','in',part))),
        ])
        dailySnap.docs.forEach(x=>{const r=x.data() as Record<string,unknown>;linked.push({dailyPlanId:planText(r.dailyPlanId||x.id),monthlyPlanLineId:planText(r.monthlyPlanLineId),date:planText(r.date),shift:planText(r.shift),pid:planText(r.pid||r.paddockRaw).toUpperCase(),activity:planText(r.activity),description:planText(r.description||r.activity),areaHa:planNum(r.areaHa)})})
        actualSnap.docs.forEach(x=>{const mapped=activeActualFromDoc(x.id,x.data() as Record<string,unknown>);if(mapped)linkedActual.push(mapped)})
      }
      if(token!==pidLookupRef.current)return
      if(linked.length)setLinkedDaily(current=>{const merged=new Map<string,Daily>();[...current,...linked].forEach(row=>merged.set(row.dailyPlanId,row));return[...merged.values()]})
      setLinkedActuals(current=>[...current.filter(row=>!ids.includes(row.monthlyPlanLineId)),...linkedActual])
    }catch(e){setMessage(e instanceof Error?e.message:'Pencarian PID Monthly lintas week/bulan gagal.')}finally{if(token===pidLookupRef.current)setPidSearchBusy(false)}
  }

  async function loadMonthlyWo(value:string){
    if(!firestoreDb)return
    const q=normalizeWo(value)
    if(q.length<2||loadedWoKeysRef.current.has(q))return
    const token=++woLookupRef.current
    setWoSearchBusy(true)
    try{
      const db=firestoreDb
      const snap=await getPlanDocsWithCache(fsQuery(collection(db,'monthly_plans'),
        where('woNumber','>=',q),where('woNumber','<=',q+'\uf8ff'),limit(30)))
      if(token!==woLookupRef.current)return
      const rows:Monthly[]=snap.docs.map(x=>{
        const r=x.data() as Record<string,unknown>
        return{id:x.id,planLineId:planText(r.planLineId||x.id),monthKey:planText(r.monthKey),
          week:planText(r.week),companyCode:planText(r.companyCode),farm:planText(r.farm),
          pid:planText(r.pid).toUpperCase(),description:planText(r.description),activity:planText(r.activity),
          targetAreaHa:planNum(r.targetAreaHa),manualActualAreaHa:planNum(r.manualActualAreaHa),
          sourceStatus:planText(r.sourceStatus),status:planText(r.status),type:planText(r.type),
          activityCategory:planText(r.activityCategory),stage:planText(r.stage),
          masterVariety:planText(r.masterVariety),componentsSnapshot:Array.isArray(r.componentsSnapshot)?r.componentsSnapshot:[],
          woNumber:planText(r.woNumber),plannedShift:planText(r.plannedShift),plannedDate:planText(r.plannedDate),
          startDate:planText(r.startDate),endDate:planText(r.endDate),
          coaCode:planText(r.coaCode),operationCode:planText(r.operationCode),
          department:planText(r.department),catalogActivityId:planText(r.catalogActivityId),
          activityCode:planText(r.activityCode)}
      })
      loadedWoKeysRef.current.add(q)
      setWoMonthly(current=>{
        const next=new Map<string,Monthly>()
        ;[...current,...rows].forEach(row=>next.set(row.id,row))
        return [...next.values()]
      })
      const ids=[...new Set(rows.map(row=>row.planLineId).filter(Boolean))]
      const linked:Daily[]=[],linkedActual:Actual[]=[]
      for(let i=0;i<ids.length;i+=30){
        const part=ids.slice(i,i+30)
        const [d,a]=await Promise.all([
          getPlanDocsWithCache(fsQuery(collection(db,'daily_plans'),where('monthlyPlanLineId','in',part))),
          getPlanDocsWithCache(fsQuery(collection(db,'daily_reports'),where('monthlyPlanLineId','in',part)))
        ])
        d.docs.forEach(x=>{const r=x.data() as Record<string,unknown>;linked.push({
          dailyPlanId:planText(r.dailyPlanId||x.id),monthlyPlanLineId:planText(r.monthlyPlanLineId),
          date:planText(r.date),shift:planText(r.shift),pid:planText(r.pid||r.paddockRaw).toUpperCase(),
          activity:planText(r.activity),description:planText(r.description||r.activity),areaHa:planNum(r.areaHa)})})
        a.docs.forEach(x=>{const mapped=activeActualFromDoc(x.id,x.data() as Record<string,unknown>);if(mapped)linkedActual.push(mapped)})
      }
      if(token!==woLookupRef.current)return
      setLinkedDaily(current=>{const merged=new Map<string,Daily>();[...current,...linked].forEach(row=>merged.set(row.dailyPlanId,row));return[...merged.values()]})
      setLinkedActuals(current=>[...current.filter(row=>!ids.includes(row.monthlyPlanLineId)),...linkedActual])
    }catch(e){setMessage(e instanceof Error?e.message:'Pencarian WO lintas bulan gagal.')}
    finally{if(token===woLookupRef.current)setWoSearchBusy(false)}
  }
  function scheduleWoSearch(value:string){
    if(woTimerRef.current)clearTimeout(woTimerRef.current)
    if(normalizeWo(value).length<2)return
    woTimerRef.current=setTimeout(()=>void loadMonthlyWo(value),280)
  }
  useEffect(()=>()=>{if(woTimerRef.current)clearTimeout(woTimerRef.current)},[])

  // Restore WO references in older cross-month drafts after the browser reloads.
  useEffect(()=>{
    const stored=[state.active,...state.works].flatMap(work=>work.pids)
      .filter(pid=>pid.monthlyId&&pid.woSearch).map(pid=>pid.woSearch)
    const unique=[...new Set(stored)]
    void (async()=>{for(const code of unique)await loadMonthlyWo(code)})()
  },[])

  useEffect(()=>{
    void loadMasters()
    void loadOperationalResources('unit').then(setResourceUnits).catch(()=>{})
    void loadOperationalResources('assistant').then(rows=>setResourceAssistants(rows.map(row=>row.name))).catch(()=>{})
    void Promise.all([loadOperationalResources('shift'), loadOperationalResources('foreman')]).then(([shifts, foremen])=>{
      setResourceShifts(shifts.map(x=>x.name))
      setResourceForemen(foremen.map(x=>x.name))
    }).catch(()=>{})
  },[])
  useEffect(()=>{void loadPeriod(state.date);onDateChange?.(state.date)},[state.date])
  useEffect(()=>{if(selectedDate&&selectedDate!==state.date)setState(current=>({...current,date:selectedDate}))},[selectedDate])
  useEffect(()=>{if(state.active.sourceType!=='MONTHLY')return;const label=state.active.activitySearch.trim(),key=searchKey(label);if(!key)return;const exact=availableMonthly.some(row=>searchKey(row.activity||row.description)===key)||activities.some(row=>row.active&&searchKey(row.activity)===key);if(exact)void loadMonthlyActivity(label)},[state.active.sourceType,state.active.activitySearch,availableMonthly,activities])
  useEffect(()=>{writePlanDraft(draftKey,state)},[state,draftKey])
  useEffect(()=>{if(persistedEdit)writePlanDraft(draftKey+'_saved_edit',persistedEdit);else clearPlanDraft(draftKey+'_saved_edit')},[persistedEdit,draftKey])
  useEffect(()=>{
    if(!composerRequest)return
    const group=composerRequest.group
    if(group.sourceType==='MONTHLY'&&group.rows.some(row=>row.monthlyPlanLineId)&&!monthly.length)return
    const duplicate=composerRequest.mode==='duplicate-saved'
    const pids:PidDraft[]=group.rows.map(row=>{
      const monthlyRow=availableMonthly.find(item=>item.planLineId===row.monthlyPlanLineId&&compactPaddockKey(item.pid)===compactPaddockKey(row.pid)&&(!row.description||searchKey(item.description||item.activity)===searchKey(row.description)))||availableMonthly.find(item=>item.planLineId===row.monthlyPlanLineId&&compactPaddockKey(item.pid)===compactPaddockKey(row.pid))||availableMonthly.find(item=>item.planLineId===row.monthlyPlanLineId)||null
      if(monthlyRow)pinMonthly(monthlyRow)
      return{id:planRowId('pid'),search:monthlyRow?monthlyOptionLabel(monthlyRow):row.pid,woSearch:monthlyRow?.woNumber||'',monthlyId:monthlyRow?.id||'',pid:row.pid,area:String(row.areaHa),pidNotes:row.pidNotes||'',descriptionSearch:row.description||'',masterActivityId:'',persistedDocId:duplicate?undefined:row.id,persistedDailyPlanId:duplicate?undefined:row.dailyPlanId}
    })
    const work=blankWork({id:duplicate?planRowId('daily'):group.workGroupId,sourceType:(['MONTHLY','ADHOC','SUPPORT'].includes(group.sourceType)?group.sourceType:'MONTHLY') as WorkDraft['sourceType'],shift:group.shift,foreman:group.foreman,assistant:group.assistant,activitySearch:group.activity||group.description,manpower:String(group.manpower),unitName:group.unitName,unitRequired:String(group.unitRequired||0),unitPreferredCodes:duplicate?[]:group.unitPreferredCodes||[],supportUnits:(group.supportUnits||[]).map(x=>({...x,unitPreferredCodes:duplicate?[]:[...x.unitPreferredCodes]})),unitReady:String(group.unitReady),unitStandby:String(group.unitStandby),unitBreakdown:String(group.unitBreakdown),notes:group.notes,pids})
    setEntrySubTab('entry')
    setState(current=>({...current,date:group.date,active:work,editingId:''}))
    setPersistedEdit(duplicate?null:{groupKey:group.groupKey,workGroupId:group.workGroupId,planningOrder:group.planningOrder,originalRows:group.rows.map(row=>({id:row.id,dailyPlanId:row.dailyPlanId,monthlyPlanLineId:row.monthlyPlanLineId}))})
    onDateChange?.(group.date)
    onComposerRequestHandled?.()
    setMessage(duplicate?'Kegiatan tersimpan diduplikat ke form. Koreksi lalu Simpan ke Draft.':'Daily Plan dimuat ke form utama. Daily ID tetap dipertahankan saat disimpan.')
    requestAnimationFrame(()=>document.getElementById('daily-active-form')?.scrollIntoView({behavior:'smooth',block:'start'}))
  },[composerRequest,availableMonthly])

  function buildInfo(work:WorkDraft):WorkInfo{
    const groupActivity=work.activitySearch.trim(),groupKey=searchKey(groupActivity)
    const pids=work.pids.map(pid=>{
      const activeWoToken=normalizeWo(pid.woSearch||work.pids.find(item=>item.woSearch)?.woSearch||'')
      const baseChoices=work.sourceType==='MONTHLY'?smartMonthlyChoices(selectableMonthly,pid.search,groupActivity):[]
      const woMatchedChoices=activeWoToken?baseChoices.filter(item=>normalizeWo(item.woNumber).includes(activeWoToken)):baseChoices
      const choices=woMatchedChoices.length?woMatchedChoices:baseChoices
      const selected=availableMonthly.find(x=>x.id===pid.monthlyId)||null
      const range=selected?monthlyRangeFor(selected):null
      const outOfRange=Boolean(work.sourceType==='MONTHLY'&&selected&&!monthlyInDailyRange(selected,state.date))
      const paddock=paddocks.find(p=>p.pid===pid.pid.toUpperCase())||null
      const area=planNum(pid.area)
      const linkedActual=selected?actualForMonthly(selected):0
      const actual=selected?linkedActual+selected.manualActualAreaHa:0
      const remaining=selected?selected.targetAreaHa-actual:0
      const selectedMaster=selected?activities.find(item=>searchKey(item.activity)===searchKey(selected.activity||groupActivity)&&searchKey(item.description)===searchKey(selected.description))||null:null
      const manualMaster=work.sourceType==='MONTHLY'?selectedMaster:null
      const taskOptions:MasterActivity[]=[]
      const description=work.sourceType==='MONTHLY'?(selected?.description||selectedMaster?.description||''):groupActivity
      const components=work.sourceType==='MONTHLY'?((selected?.componentsSnapshot?.length?selected.componentsSnapshot:selectedMaster?.componentsSnapshot)||[]):[]
      const materials=work.sourceType==='MONTHLY'?materialLinesFromComponents(components,area):[]
      return{pid,choices,selected,range,outOfRange,paddock,area,actual,remaining,description,masterActivity:manualMaster,taskOptions,materials}
    })
    return{work,activityOptions:activityChoices(availableMonthly,activities,groupActivity),pids,area:pids.reduce((s,x)=>s+x.area,0)}
  }

  const activeInfo=useMemo(()=>buildInfo(state.active),[state.active,state.date,activeMonthWeeks,availableMonthly,selectableMonthly,availableDaily,effectiveActuals,activities,paddocks])
  const draftInfos=useMemo(()=>state.works.map(buildInfo),[state.works,state.date,activeMonthWeeks,availableMonthly,selectableMonthly,availableDaily,effectiveActuals,activities,paddocks])
  const activeWeekCode=state.date?resolveWeekFromDate(state.date,activeMonthWeeks):''
  const activeWeekRange=activeMonthKey&&activeWeekCode?getWeekRange(activeMonthKey,activeWeekCode,activeMonthWeeks):null
  const activeDateBounds=state.active.sourceType==='MONTHLY'?intersectMonthlyDateRanges(activeInfo.pids.map(p=>p.range)):null
  useEffect(()=>{onDraftCountChange?.(draftInfos.length)},[draftInfos.length,onDraftCountChange])
  useEffect(()=>{if(initialShift&&(initialShift==='1'||initialShift==='2')&&!persistedEdit&&!state.editingId)setState(current=>current.active.shift===initialShift?current:{...current,active:{...current.active,shift:initialShift}})},[initialShift,persistedEdit,state.editingId])
  const totals=useMemo(()=>draftInfos.reduce((acc,g)=>({groups:acc.groups+1,pids:acc.pids+g.pids.length,area:acc.area+g.area,manpower:acc.manpower+planNum(g.work.manpower),ready:acc.ready+planNum(g.work.unitReady),standby:acc.standby+planNum(g.work.unitStandby),breakdown:acc.breakdown+planNum(g.work.unitBreakdown)}),{groups:0,pids:0,area:0,manpower:0,ready:0,standby:0,breakdown:0}),[draftInfos])
  const shifts=useMemo(()=>[...new Set(draftInfos.map(g=>g.work.shift||'-'))].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true})),[draftInfos])

  function showSaveFeedback(text:string){setMessage(text);requestAnimationFrame(()=>saveFeedbackRef.current?.scrollIntoView({behavior:'smooth',block:'nearest'}))}
  function patchActive(patch:Partial<WorkDraft>){setState(current=>({...current,active:{...current.active,...patch}}))}
  function selectActivity(value:string){patchActive({activitySearch:normalizedActivityText(value),pids:state.active.pids.map(pid=>({...pid,search:'',woSearch:'',monthlyId:'',descriptionSearch:'',masterActivityId:''}))});setActivityOpen(false)}
  function patchActivePid(pidId:string,patch:Partial<PidDraft>){setState(current=>({...current,active:{...current.active,pids:current.active.pids.map(pid=>pid.id===pidId?{...pid,...patch}:pid)}}))}
  function selectDailyWo(pidId:string,monthlyRow:Monthly){
    // Keep multi-PID group consistent: one group activity; individual WOs
    // may have different PIDs and planned shifts.
    if(!monthlyInDailyRange(monthlyRow,state.date)){
      const range=monthlyRangeFor(monthlyRow)
      setMessage('WO '+monthlyRow.woNumber+' ('+monthlyRow.monthKey+'/'+monthlyRow.week+(range?': '+formatMonthlyDateRange(range):'')+') berada di luar tanggal Daily Plan '+state.date+'. Ubah tanggal Daily Plan ke dalam rentang Monthly Plan.')
      return
    }
    const others=state.active.pids.filter(p=>p.id!==pidId&&p.monthlyId)
      .map(p=>availableMonthly.find(row=>row.id===p.monthlyId))
      .filter((p):p is Monthly=>Boolean(p))
    if(others.some(row=>searchKey(row.activity)!==searchKey(monthlyRow.activity))){
      setMessage('WO '+monthlyRow.woNumber+' memiliki Activity '+monthlyRow.activity+
        '. Buat kegiatan Daily terpisah untuk Activity yang berbeda.')
      return
    }
    if(monthlyStatusClosed(monthlyRow)||actualForMonthly(monthlyRow)+monthlyRow.manualActualAreaHa>=monthlyRow.targetAreaHa-0.0001){
      setMessage('WO '+monthlyRow.woNumber+' sudah DONE atau tidak mempunyai sisa aktual.');return
    }
    pinMonthly(monthlyRow)
    const remaining=Math.max(0,monthlyRow.targetAreaHa-
      actualForMonthly(monthlyRow)-monthlyRow.manualActualAreaHa)
    setState(current=>({...current,active:{...current.active,
      activitySearch:monthlyRow.activity||monthlyRow.description,
      pids:current.active.pids.map(pid=>pid.id===pidId?{...pid,
        woSearch:monthlyRow.woNumber,
        search:monthlyOptionLabel(monthlyRow),monthlyId:monthlyRow.id,pid:monthlyRow.pid,
        area:String(Number(remaining.toFixed(4))),descriptionSearch:monthlyRow.description,
        masterActivityId:''}:pid)}}))
    setMessage('WO '+monthlyRow.woNumber+' dipilih. PID, Activity dan luas sisa otomatis terisi. Shift Aktual tetap dapat diubah.')
  }
  function addActivePid(){setState(current=>({...current,active:{...current.active,pids:[...current.active.pids,blankPid()]}}))}
  function removeActivePid(pidId:string){setState(current=>({...current,active:{...current.active,pids:current.active.pids.length>1?current.active.pids.filter(pid=>pid.id!==pidId):[blankPid()]}}))}
  function resetInput(preservePeople=true){setPersistedEdit(null);setState(current=>({...current,active:blankWork(preservePeople?{shift:current.active.shift,foreman:current.active.foreman}:undefined),editingId:''}))}
  function clearAll(){if(!window.confirm('Hapus semua input dan draft Daily Plan pada perangkat ini?'))return;clearPlanDraft(draftKey);setPersistedEdit(null);setState({date:state.date,active:blankWork(),works:[],editingId:''});setMessage('Input dan draft Daily Plan dikosongkan.')}

  function validateGroup(info:WorkInfo,checkExisting=false){
    if(!state.date)return'Tanggal Daily Plan wajib diisi.'
    if(!info.work.shift.trim()||!info.work.foreman.trim()||!info.work.activitySearch.trim())return'Shift, Mandor, dan Activity wajib diisi.'
    if(planNum(info.work.unitRequired)<0||!Number.isInteger(Number(info.work.unitRequired)))return'Jumlah kebutuhan unit harus bilangan bulat tidak negatif.'
    if(planNum(info.work.unitRequired)>0&&!info.work.unitName.trim())return'Pilih jenis unit untuk kebutuhan Unit Dispatch.'
    if(info.work.unitPreferredCodes.length>planNum(info.work.unitRequired))return'Jumlah kode unit usulan melebihi kebutuhan.'
    for(const item of info.work.supportUnits){
      if(!item.unitName.trim()||!Number.isInteger(Number(item.unitRequired))||Number(item.unitRequired)<1)return'Setiap unit support wajib memiliki jenis equipment dan jumlah minimal 1.'
      if(item.unitPreferredCodes.length>Number(item.unitRequired))return'Kode unit support melebihi jumlah yang diperlukan.'
    }
    const duplicateCode=duplicateUnitCode(info.work.unitPreferredCodes,supportUnitRows(info.work.supportUnits))
    if(duplicateCode)return'Kode unit '+duplicateCode+' dipilih lebih dari sekali dalam satu pekerjaan.'
    const invalid=info.pids.find(p=>p.area<=0||(info.work.sourceType==='MONTHLY'&&!p.selected)||(info.work.sourceType!=='MONTHLY'&&!p.pid.pid.trim()))
    if(invalid)return invalid.area<=0?'Luas setiap PID harus lebih dari 0.':info.work.sourceType==='MONTHLY'?'Pilih PID/Monthly Plan yang valid.':'Paddock wajib diisi.'
    const mismatch=info.pids.some(p=>info.work.sourceType==='MONTHLY'&&p.selected&&!monthlyActivityCompatible(p.selected,info.work.activitySearch,availableMonthly))
    if(mismatch)return'Ada PID Monthly dengan Activity yang berbeda dari Activity pada form.'
    const outOfRangePid=info.pids.find(p=>info.work.sourceType==='MONTHLY'&&p.selected&&!monthlyInDailyRange(p.selected,state.date))
    if(outOfRangePid&&outOfRangePid.selected){
      const range=monthlyRangeFor(outOfRangePid.selected)
      const label=outOfRangePid.selected.woNumber?'WO '+outOfRangePid.selected.woNumber+' / '+outOfRangePid.selected.pid:outOfRangePid.selected.pid
      return 'Tanggal Daily Plan ('+state.date+') berada di luar rentang Monthly Plan untuk '+label+' ('+outOfRangePid.selected.monthKey+'/'+outOfRangePid.selected.week+(range?': '+formatMonthlyDateRange(range):'')+').'
    }
    const keys=new Set<string>()
    for(const p of info.pids){const key=info.work.sourceType==='MONTHLY'?(p.selected?.planLineId||''):p.pid.pid.toUpperCase();if(key&&keys.has(key))return'Ada PID yang sama dipilih lebih dari sekali pada kegiatan ini.';keys.add(key)}
    if(checkExisting){const duplicate=info.pids.some(p=>info.work.sourceType==='MONTHLY'&&p.selected&&availableDaily.some(d=>p.selected&&d.date===state.date&&d.shift===info.work.shift&&sameMonthlyIdentity(p.selected,d,availableMonthly)));if(duplicate)return'Ada PID yang sudah memiliki Daily Plan pada tanggal/shift yang sama.'}
    return''
  }

  function saveToDraft(e:FormEvent){e.preventDefault();const error=validateGroup(activeInfo);if(error){setMessage(error);return}
    setState(current=>{
      const saved=cloneWork(current.active,false)
      const nextWorks=current.editingId?current.works.map(work=>work.id===current.editingId?saved:work):[...current.works,saved]
      return{...current,works:nextWorks,active:blankWork({shift:current.active.shift,foreman:current.active.foreman}),editingId:''}
    })
    setMessage(state.editingId?'Draft kegiatan diperbarui.':'Kegiatan ditambahkan ke Draft Daily Planning. Silakan input kegiatan berikutnya.')
  }

  useEffect(()=>{
    const sync=async()=>{
      if(!navigator.onLine)return
      const res=await flushDailyPlanOfflineQueue(user).catch(()=>({sent:0,left:0,failures:[]}))
      if(res.sent>0){showSaveFeedback(`${res.sent} batch Daily Plan dari antrean offline berhasil terkirim.`);await loadPeriod(state.date);onSaved?.()}
    }
    void sync()
    window.addEventListener('online',sync)
    return()=>window.removeEventListener('online',sync)
  },[user.firebaseUid])

  async function savePersistedEdit(e:FormEvent){
    if(!navigator.onLine){e.preventDefault();showSaveFeedback('Offline: perubahan pada rekaman final tersimpan memerlukan koneksi untuk audit perubahan.');return}
    e.preventDefault()
    if(!persistedEdit)return
    const error=validateGroup(activeInfo)
    if(error){setMessage(error);return}
    const retainedIds=new Set(activeInfo.pids.map(row=>row.pid.persistedDocId).filter(Boolean) as string[])
    const removed=persistedEdit.originalRows.filter(row=>!retainedIds.has(row.id))
    setBusy(true);setMessage('Menyimpan perubahan Daily Plan tersimpan…')
    try{
      const{db,username}=await writer(user)
      const currentRows=await Promise.all(persistedEdit.originalRows.map(row=>getDocFromServer(doc(db,'daily_plans',row.id))))
      let hasFinalizedRow=false
      const currentById=new Map<string,Record<string,unknown>>()
      for(const row of currentRows){
        if(!row.exists())throw new Error('Kegiatan berubah. Muat ulang Daily Plan.')
        const data=row.data() as Record<string,unknown>
        currentById.set(row.id,data)
        if(data.finalized===true||data.status==='final')hasFinalizedRow=true
        const cancellation=dailyPlanCancellation(data)
        if(cancellation)throw new Error('Kegiatan sudah dibatalkan: '+cancellation.reason)
      }
      let editReason=''
      if(hasFinalizedRow){
        if(!canModifyFinalRecord(user)){
          setMessage('Baris Daily Plan final terkunci bagi pembuatnya. Diperlukan izin Ubah Rekaman Final.')
          setBusy(false)
          return
        }
        const reasonInput=window.prompt('Alasan perubahan baris Daily Plan final (wajib, min. 3 karakter):','')
        if(!reasonInput||reasonInput.trim().length<3){
          setMessage('Alasan perubahan minimal 3 karakter wajib diisi untuk menyunting Daily Plan final.')
          setBusy(false)
          return
        }
        editReason=reasonInput.trim()
      }
      if(removed.length){
        const removedDailyIds=removed.map(row=>row.dailyPlanId).filter(Boolean)
        for(let i=0;i<removedDailyIds.length;i+=30){
          const linked=await getPlanDocsWithCache(fsQuery(collection(db,'daily_reports'),where('dailyPlanId','in',removedDailyIds.slice(i,i+30))))
          if(!linked.empty){setMessage('PID tidak dapat dihapus karena sudah memiliki Actual Plan terkait. Edit atau hapus Actual terlebih dahulu.');setBusy(false);return}
        }
      }
      const targetSnap=await getPlanDocsWithCache(fsQuery(collection(db,'daily_plans'),where('date','==',state.date))),prefix='DP-'+state.date.replaceAll('-','')+'-'
      let seq=targetSnap.docs.map(item=>{const data=item.data() as Record<string,unknown>,id=planText(data.dailyPlanId||item.id);return id.startsWith(prefix)?Number(id.slice(prefix.length)):0}).filter(Number.isFinite).reduce((m,x)=>Math.max(m,x),0)
      const batch=writeBatch(db),pidCount=activeInfo.pids.length
      for(const row of activeInfo.pids){
        const isMonthly=activeInfo.work.sourceType==='MONTHLY',selected=row.selected,paddock=row.paddock
        const dailyPlanId=row.pid.persistedDailyPlanId||prefix+String(++seq).padStart(4,'0'),docId=row.pid.persistedDocId||dailyPlanId
        const pid=isMonthly?(selected?.pid||row.pid.pid.toUpperCase()):row.pid.pid.toUpperCase()
        const activity=(selected?.activity||activeInfo.work.activitySearch).trim()
        const description=isMonthly?(selected?.description||row.description||activeInfo.work.activitySearch):activeInfo.work.activitySearch
        const components=isMonthly?((selected?.componentsSnapshot?.length?selected.componentsSnapshot:row.masterActivity?.componentsSnapshot)||[]):[]
        const payload={dailyPlanId,workGroupId:persistedEdit.workGroupId,workGroupPidCount:pidCount,planningOrder:persistedEdit.planningOrder,sourcePlanIdRaw:isMonthly?(selected?.planLineId||''):'',sourceType:activeInfo.work.sourceType,monthlyLinkStatus:isMonthly?(selected?'LINKED':'NOT_FOUND'):'NOT_APPLICABLE',monthlyPlanLineId:isMonthly?(selected?.planLineId||''):'',woNumber:isMonthly?(selected?.woNumber||''):'',plannedShift:isMonthly?(selected?.plannedShift||''):'',coaCode:isMonthly?(selected?.coaCode||''):'',operationCode:isMonthly?(selected?.operationCode||''):'',department:isMonthly?(selected?.department||''):'',catalogActivityId:isMonthly?(selected?.catalogActivityId||''):'',activityCode:isMonthly?(selected?.activityCode||''):'',date:state.date,year:Number(state.date.slice(0,4)),monthKey:state.date.slice(0,7),shift:activeInfo.work.shift,activity,description,paddockRaw:pid,pid,areaHa:row.area,areaUnit:'Ha',manpower:planNum(activeInfo.work.manpower),unitName:activeInfo.work.unitName,unitRequired:planNum(activeInfo.work.unitRequired),unitPreferredCodes:activeInfo.work.unitPreferredCodes,supportUnits:supportUnitRows(activeInfo.work.supportUnits),unitReady:planNum(activeInfo.work.unitReady),unitStandby:planNum(activeInfo.work.unitStandby),unitBreakdown:planNum(activeInfo.work.unitBreakdown),foreman:activeInfo.work.foreman,assistant:activeInfo.work.assistant||'',notes:activeInfo.work.notes,pidNotes:row.pid.pidNotes,companyCode:isMonthly?(selected?.companyCode||''):(paddock?.companyCode||''),farm:isMonthly?(selected?.farm||''):(paddock?.farm||''),stage:isMonthly?(selected?.stage||''):(paddock?.stage||''),masterVariety:isMonthly?(selected?.masterVariety||''):(paddock?.variety||''),masterPending:!isMonthly&&!paddock,materials:isMonthly?row.materials:[],componentsSnapshot:components,type:isMonthly?(selected?.type||row.masterActivity?.type||''):'',activityCategory:isMonthly?(selected?.activityCategory||row.masterActivity?.activityCategory||''):'',sourceOrigin:'WEB',lastModifiedSource:'WEB',status:'final',finalized:true,deleted:false,updatedAt:serverTimestamp(),updatedBy:username}
        if(row.pid.persistedDocId){
          const before=currentById.get(row.pid.persistedDocId)
          if(before&&hasFinalizedRow){
            const diffs=diffRecordFields(
              {date:before.date,shift:before.shift,pid:before.pid,activity:before.activity,areaHa:before.areaHa,notes:before.notes},
              {date:payload.date,shift:payload.shift,pid:payload.pid,activity:payload.activity,areaHa:payload.areaHa,notes:payload.notes},
            )
            if(diffs.length)await logFinalRecordChanges(user,{tabel:'daily_plans',idRekaman:docId,alasan:editReason,diffs})
          }
          batch.set(doc(db,'daily_plans',docId),payload,{merge:true})
        }
        else batch.set(doc(db,'daily_plans',docId),{...payload,createdAt:serverTimestamp(),createdBy:username})
      }
      for(const row of removed){
        const softReason=editReason||'Baris PID dihapus saat sunting Daily Plan'
        const prev=currentById.get(row.id)||{}
        await recordSoftDelete(user,{tabel:'daily_plans',idRekaman:row.id,alasan:softReason,snapshot:{dailyPlanId:row.dailyPlanId,pid:prev.pid||'',date:prev.date||state.date,areaHa:prev.areaHa||0}})
        batch.set(doc(db,'daily_plans',row.id),{deleted:true,deletedBy:username,deletedReason:softReason,updatedAt:serverTimestamp(),updatedBy:username},{merge:true})
      }
      await batch.commit()

      for(const row of activeInfo.pids){
        if(!row.pid.persistedDailyPlanId)continue
        const linked=await getPlanDocsWithCache(fsQuery(collection(db,'daily_reports'),where('dailyPlanId','==',row.pid.persistedDailyPlanId)))
        if(linked.empty)continue
        const isMonthly=activeInfo.work.sourceType==='MONTHLY',selected=row.selected,pid=isMonthly?(selected?.pid||row.pid.pid.toUpperCase()):row.pid.pid.toUpperCase(),syncBatch=writeBatch(db)
        linked.docs.forEach(item=>{const data=item.data() as Record<string,unknown>,qty=resolveActualQuantity(data),reportPayload:Record<string,unknown>={monthlyPlanLineId:isMonthly?(selected?.planLineId||''):'',monthlyLinkStatus:isMonthly?(selected?'LINKED':'NOT_APPLICABLE'):'NOT_APPLICABLE',plannedDailyAreaHa:row.area,dailyVarianceHa:qty.isArea?row.area-qty.areaHa:0,lastModifiedSource:'WEB',updatedAt:serverTimestamp(),updatedBy:username,pid,paddockRaw:pid,activity:(selected?.activity||activeInfo.work.activitySearch),description:isMonthly?(selected?.description||row.description):activeInfo.work.activitySearch};if(selected)Object.assign(reportPayload,{companyCode:selected.companyCode,farm:selected.farm});syncBatch.set(item.ref,reportPayload,{merge:true})})
        await syncBatch.commit()
      }
      const savedDate=state.date
      setPersistedEdit(null);setState(current=>({...current,active:blankWork({shift:current.active.shift,foreman:current.active.foreman}),editingId:''}))
      setMessage('Daily Plan tersimpan berhasil diperbarui. Daily ID existing tetap dipertahankan, jejak audit tercatat, dan Actual terkait disinkronkan.')
      await loadPeriod(savedDate);onDateChange?.(savedDate);onSaved?.()
    }catch(err){setMessage(err instanceof Error?err.message:'Daily Plan tersimpan gagal diperbarui.')}finally{setBusy(false)}
  }

  function editDraft(work:WorkDraft){setEntrySubTab('entry');onRequestEntryTab?.();setState(current=>({...current,active:cloneWork(work,false),editingId:work.id}));setMessage('Draft dimuat ke form untuk diedit.');setTimeout(()=>document.getElementById('daily-active-form')?.scrollIntoView({behavior:'smooth',block:'start'}),0)}
  function deleteDraft(id:string){if(!window.confirm('Hapus kegiatan ini dari draft?'))return;setState(current=>({...current,works:current.works.filter(work=>work.id!==id),editingId:current.editingId===id?'':current.editingId,active:current.editingId===id?blankWork({shift:current.active.shift,foreman:current.active.foreman}):current.active}))}
  function duplicateDraft(work:WorkDraft){const copy=cloneWork(work,true);setState(current=>({...current,works:[...current.works,copy]}));setMessage('Draft kegiatan diduplikat.')}
  function moveDraft(id:string,direction:-1|1){
    setState(current=>{
      const source=current.works.find(work=>work.id===id);if(!source)return current
      const sameShift=current.works.filter(work=>work.shift===source.shift),localIndex=sameShift.findIndex(work=>work.id===id),target=sameShift[localIndex+direction]
      if(!target)return current
      const next=[...current.works],a=next.findIndex(work=>work.id===id),b=next.findIndex(work=>work.id===target.id);[next[a],next[b]]=[next[b],next[a]]
      return{...current,works:next}
    })
  }
  function dropDraft(targetId:string){
    if(!draggingId||draggingId===targetId){setDraggingId('');return}
    setState(current=>{
      const source=current.works.find(work=>work.id===draggingId),target=current.works.find(work=>work.id===targetId)
      if(!source||!target||source.shift!==target.shift)return current
      const next=current.works.filter(work=>work.id!==draggingId),targetIndex=next.findIndex(work=>work.id===targetId)
      next.splice(targetIndex,0,source)
      return{...current,works:next}
    })
    setDraggingId('')
  }
  function draftTransfers(infos:WorkInfo[]):DailyPlanTransfer[]{return infos.flatMap(group=>group.pids.map((row,index)=>{const selected=row.selected,isMonthly=group.work.sourceType==='MONTHLY',pid=isMonthly?(selected?.pid||''):row.pid.pid.toUpperCase(),activity=isMonthly?(selected?.activity||group.work.activitySearch):group.work.activitySearch;return{dailyPlanId:'draft-'+group.work.id+'-'+index,workGroupId:group.work.id,planningOrder:state.works.findIndex(work=>work.id===group.work.id)+1,date:state.date,shift:group.work.shift,sourceType:group.work.sourceType,...dailyWoSnapshot(isMonthly?(selected||undefined):undefined),department:isMonthly?(selected?.department||''):'',companyCode:isMonthly?(selected?.companyCode||''):(row.paddock?.companyCode||''),farm:isMonthly?(selected?.farm||''):(row.paddock?.farm||''),pid,activity,description:isMonthly?(selected?.description||row.description||group.work.activitySearch):group.work.activitySearch,areaHa:row.area,manpower:planNum(group.work.manpower),unitName:group.work.unitName,unitRequired:planNum(group.work.unitRequired),unitPreferredCodes:group.work.unitPreferredCodes,supportUnits:supportUnitRows(group.work.supportUnits),unitReady:planNum(group.work.unitReady),unitStandby:planNum(group.work.unitStandby),unitBreakdown:planNum(group.work.unitBreakdown),foreman:group.work.foreman,assistant:group.work.assistant||'',notes:group.work.notes,pidNotes:row.pid.pidNotes,materials:isMonthly?row.materials:[]}}))}
  function openWaPreview(infos=draftInfos){
    if(!infos.length){setMessage('Belum ada draft untuk disalin ke WhatsApp.');return}
    const wa=dailyPlansToWhatsApp(draftTransfers(infos))
    const share=buildSafeWhatsAppShare(wa)
    if(share.isLong){
      void navigator.clipboard?.writeText(wa).catch(()=>{})
      setWaCopiedHint('✓ Tersalin utuh ke clipboard — siap Paste (Ctrl+V) di WhatsApp')
    }else{
      setWaCopiedHint('')
    }
    setWaPreviewText(wa)
  }
  async function copyWaFromModal(forOpenWa=false){
    if(!waPreviewText)return
    const hint=forOpenWa?'✓ Tersalin — silakan Paste (Ctrl+V) di chat tujuan WhatsApp.':'✓ Teks utuh tersalin ke clipboard — siap Paste di WhatsApp.'
    try{
      await navigator.clipboard.writeText(waPreviewText)
      setWaCopiedHint(hint)
      setMessage(forOpenWa?'Draft Daily Plan tersalin. Silakan Paste (Ctrl+V) di chat tujuan WhatsApp.':'Draft Daily Plan disalin ke clipboard. Tinggal paste ke WhatsApp.')
    }catch{
      const el=document.getElementById('daily-wa-preview-box') as HTMLTextAreaElement|null
      if(el){el.focus();el.select();document.execCommand('copy');setWaCopiedHint(hint);setMessage('Draft Daily Plan disalin ke clipboard.')}
      else window.prompt('Salin Daily Plan berikut:',waPreviewText)
    }
  }
  function toggleDraftExpanded(id:string){
    setExpandedDraftIds(current=>({...current,[id]:current[id]===false}))
  }

  async function saveAll(){
    if(!draftInfos.length){showSaveFeedback('Belum ada Draft Daily Planning yang akan disimpan. Tambahkan kegiatan dengan tombol Simpan ke Draft terlebih dahulu.');return}
    for(const info of draftInfos){const error=validateGroup(info);if(error){showSaveFeedback('Periksa draft '+(info.work.activitySearch||'-')+': '+error);return}}
    const allPidRows=draftInfos.flatMap(g=>g.pids.map(p=>({g,p})))
    const existing=allPidRows.filter(({g,p})=>g.work.sourceType==='MONTHLY'&&p.selected&&availableDaily.some(d=>p.selected&&d.date===state.date&&d.shift===g.work.shift&&sameMonthlyIdentity(p.selected,d,availableMonthly)))
    if(existing.length&&!window.confirm(existing.length+' PID sudah memiliki Daily Plan pada tanggal/shift yang sama. Tetap buat Daily Plan baru?'))return
    const prefix='DP-'+state.date.replaceAll('-','')+'-'
    let seq=daily.map(x=>x.dailyPlanId.startsWith(prefix)?Number(x.dailyPlanId.slice(prefix.length)):0).filter(Number.isFinite).reduce((m,x)=>Math.max(m,x),0)
    const usernameFallback=user.username||user.fullName||'user'
    const preparedRows:Array<{docId:string;payload:Record<string,unknown>;createdRow:Daily}>=[]
    for(const group of draftInfos){const isMonthly=group.work.sourceType==='MONTHLY';for(const row of group.pids){seq++;const selected=row.selected,dailyPlanId=prefix+String(seq).padStart(4,'0'),pid=isMonthly?(selected?.pid||''):row.pid.pid.toUpperCase(),paddock=row.paddock,activity=(selected?.activity||group.work.activitySearch).trim(),description=isMonthly?(selected?.description||row.description||group.work.activitySearch):group.work.activitySearch,components=isMonthly?((selected?.componentsSnapshot?.length?selected.componentsSnapshot:row.masterActivity?.componentsSnapshot)||[]):[]
      preparedRows.push({
        docId:dailyPlanId,
        payload:{dailyPlanId,workGroupId:group.work.id,workGroupPidCount:group.pids.length,planningOrder:state.works.findIndex(work=>work.id===group.work.id)+1,sourcePlanIdRaw:isMonthly?(selected?.planLineId||''):'',sourceType:group.work.sourceType,monthlyLinkStatus:isMonthly?'LINKED':'NOT_APPLICABLE',monthlyPlanLineId:isMonthly?(selected?.planLineId||''):'',woNumber:isMonthly?(selected?.woNumber||''):'',plannedShift:isMonthly?(selected?.plannedShift||''):'',coaCode:isMonthly?(selected?.coaCode||''):'',operationCode:isMonthly?(selected?.operationCode||''):'',department:isMonthly?(selected?.department||''):'',catalogActivityId:isMonthly?(selected?.catalogActivityId||''):'',activityCode:isMonthly?(selected?.activityCode||''):'',date:state.date,year:Number(state.date.slice(0,4)),monthKey:state.date.slice(0,7),shift:group.work.shift,activity,description,paddockRaw:pid,pid,areaHa:row.area,areaUnit:'Ha',manpower:planNum(group.work.manpower),unitName:group.work.unitName,unitRequired:planNum(group.work.unitRequired),unitPreferredCodes:group.work.unitPreferredCodes,supportUnits:supportUnitRows(group.work.supportUnits),unitReady:planNum(group.work.unitReady),unitStandby:planNum(group.work.unitStandby),unitBreakdown:planNum(group.work.unitBreakdown),foreman:group.work.foreman,assistant:group.work.assistant||'',notes:group.work.notes,pidNotes:row.pid.pidNotes,companyCode:isMonthly?(selected?.companyCode||''):(paddock?.companyCode||''),farm:isMonthly?(selected?.farm||''):(paddock?.farm||''),stage:isMonthly?(selected?.stage||''):(paddock?.stage||''),masterVariety:isMonthly?(selected?.masterVariety||''):(paddock?.variety||''),masterPending:!isMonthly&&!paddock,materials:isMonthly?row.materials:[],componentsSnapshot:components,type:isMonthly?(selected?.type||row.masterActivity?.type||''):'',activityCategory:isMonthly?(selected?.activityCategory||row.masterActivity?.activityCategory||''):'',sourceOrigin:'WEB',lastModifiedSource:'WEB',status:'final',finalized:true,deleted:false,createdBy:usernameFallback,updatedBy:usernameFallback},
        createdRow:{dailyPlanId,monthlyPlanLineId:isMonthly?(selected?.planLineId||''):'',woNumber:isMonthly?(selected?.woNumber||''):'',plannedShift:isMonthly?(selected?.plannedShift||''):'',coaCode:isMonthly?(selected?.coaCode||''):'',operationCode:isMonthly?(selected?.operationCode||''):'',department:isMonthly?(selected?.department||''):'',catalogActivityId:isMonthly?(selected?.catalogActivityId||''):'',activityCode:isMonthly?(selected?.activityCode||''):'',date:state.date,shift:group.work.shift,pid,activity,description,areaHa:row.area},
      })
    }}
    if(!navigator.onLine){
      const queuedRows:QueuedPlanRow[]=preparedRows.map(r=>({docId:r.docId,payload:r.payload}))
      queueDailyPlanBatchOffline(user,state.date,queuedRows)
      setDaily(rows=>[...rows,...preparedRows.map(r=>r.createdRow)])
      clearPlanDraft(draftKey);setState(current=>({date:current.date,active:blankWork(),works:[],editingId:''}))
      showSaveFeedback(`Offline: ${queuedRows.length} Daily Plan masuk antrean kirim otomatis dan akan terkirim saat sinyal kembali.`)
      return
    }
    setBusy(true);showSaveFeedback('Menyimpan '+allPidRows.length+' Daily Plan dari '+draftInfos.length+' draft kegiatan…')
    try{
      const{db,username}=await writer(user),batch=writeBatch(db)
      for(const item of preparedRows){
        batch.set(doc(db,'daily_plans',item.docId),{...item.payload,createdAt:serverTimestamp(),createdBy:username,updatedAt:serverTimestamp(),updatedBy:username})
      }
      await batch.commit();setDaily(rows=>[...rows,...preparedRows.map(r=>r.createdRow)]);clearPlanDraft(draftKey);setState(current=>({date:current.date,active:blankWork(),works:[],editingId:''}));showSaveFeedback(preparedRows.length+' Daily Plan berhasil disimpan. Draft lokal sudah dibersihkan.');onSaved?.()
    }catch(err){showSaveFeedback(err instanceof Error?err.message:'Gagal menyimpan Daily Plan.')}finally{setBusy(false)}
  }

  return <section className="plan-entry-screen daily-mobile-workspace daily-plan-entry">
    <div className="section-head daily-entry-head">
      <div className="plan-modern-heading">
        <div className="plan-eyebrow-row">
          <span className="plan-eyebrow-pill">{currentSubTab==='review'?'VERIFIKASI SEBELUM FINALISASI':'DAILY PLAN · INPUT DAILY'}</span>
          <span className="plan-count-badge">{draftInfos.length} draft · {planHa(totals.area)}</span>
        </div>
        <h2>{currentSubTab==='review'?'Periksa Hasil Plan':'Input Daily'}</h2>
      </div>
      <div className="row-actions">
        <YinYangRefreshButton busy={busy} label="Refresh" onClick={()=>void Promise.all([loadMasters(),loadPeriod(),loadMonthlyActivity(state.active.activitySearch,true)])}/>
        <button type="button" className="plan-glyph danger" title="Hapus semua draft Daily" aria-label="Hapus semua draft Daily" onClick={clearAll} disabled={busy}><DailyActionIcon name="trash"/></button>
      </div>
    </div>
    {message&&<div className="alert">{message}</div>}

    {!activeSection&&<div className="plan-entry-subtabs" role="tablist" aria-label="Submenu Input Daily Plan">
      <button type="button" role="tab" aria-selected={currentSubTab==='entry'} className={currentSubTab==='entry'?'is-active':''} onClick={()=>setEntrySubTab('entry')}>Input Daily</button>
      <button type="button" role="tab" aria-selected={currentSubTab==='review'} className={currentSubTab==='review'?'is-active':''} onClick={()=>setEntrySubTab('review')}>Periksa Hasil Plan ({draftInfos.length})</button>
    </div>}

    <form id="daily-active-form" hidden={currentSubTab!=='entry'} onSubmit={persistedEdit?savePersistedEdit:saveToDraft} className="panel plan-section daily-single-form">
      <div className="daily-form-toolbar"><div><span className="eyebrow">{persistedEdit?'EDIT DAILY TERSIMPAN':state.editingId?'EDIT DRAFT':'INPUT PLANNING'}</span><h3>{persistedEdit?'Edit Daily Tersimpan':state.editingId?'Edit Kegiatan':'Tambah Kegiatan'}</h3></div><div className="daily-form-toolbar-actions"><span className="status-pill">{persistedEdit?'Daily ID tetap':'Draft otomatis'}</span>{(persistedEdit||state.editingId)&&<button type="button" className="plan-secondary-cta" onClick={()=>resetInput()}>Batal Edit</button>}</div></div>

      <section className="daily-form-group">
        <div className="daily-form-group-title"><strong>Pekerjaan dan shift rencana</strong></div>
        {state.active.sourceType==='MONTHLY'&&activeWeekRange?.start&&<div className="daily-range-scope-badge" role="note">Periode {activeWeekCode} ({activeWeekRange.start} s.d. {activeWeekRange.end}) · WO &amp; PID sesuai rentang Monthly Plan</div>}
        <div className={'plan-grid daily-schedule-grid'+(selectedDate?' no-inline-date':'')}>
          {!selectedDate&&<label className="daily-date-field"><span>Tanggal</span><input type="date" min={activeDateBounds?.start} max={activeDateBounds?.end} value={state.date} onChange={e=>setState(current=>({...current,date:e.target.value}))}/></label>}
          <label><span>Shift Aktual</span><input list="daily-resource-shifts" value={state.active.shift} onChange={e=>patchActive({shift:e.target.value})} placeholder="Ketik shift"/><datalist id="daily-resource-shifts">{resourceShifts.map(x=><option key={x} value={x}/>)}</datalist></label>
          <label className="plan-schedule-wide"><span>Sumber</span><select value={state.active.sourceType} disabled={!!persistedEdit}
  onChange={e=>patchActive({sourceType:e.target.value as WorkDraft['sourceType'],activitySearch:'',pids:[blankPid()]})}>
  <option value="MONTHLY">MONTHLY (WO)</option><option value="ADHOC">ADHOC</option><option value="SUPPORT">SUPPORT</option>
</select></label>
{state.active.sourceType==='MONTHLY'&&state.active.pids[0]&&<div className="plan-span-2">
  <DailyWoSmartSearch value={state.active.pids[0].woSearch||''}
    selectedId={state.active.pids[0].monthlyId} rows={woChoices}
    activeDate={state.date}
    outOfRangeCount={state.active.pids[0].woSearch.trim()?searchDailyWo(outOfRangeWoRows,state.active.pids[0].woSearch,50).length:0}
    loading={woSearchBusy} disabled={busy} onQuery={v=>{
      patchActivePid(state.active.pids[0].id,{woSearch:v,search:'',monthlyId:'',pid:'',area:'',descriptionSearch:''})
      scheduleWoSearch(v)
    }} onSelect={choice=>{const selected=availableMonthly.find(row=>row.id===choice.id);if(selected)selectDailyWo(state.active.pids[0].id,selected)}}
    onClear={()=>patchActivePid(state.active.pids[0].id,{woSearch:'',search:'',monthlyId:'',pid:'',area:''})}/>
  </div>}
          <label className="daily-activity-field"><span>Activity</span><div className="daily-activity-combobox"><input value={state.active.activitySearch} readOnly={state.active.sourceType==='MONTHLY'&&state.active.pids.some(pid=>Boolean(pid.monthlyId&&availableMonthly.find(row=>row.id===pid.monthlyId)?.woNumber))} autoComplete="off" spellCheck={false} aria-autocomplete="list" aria-expanded={activityOpen} aria-controls="daily-activity-options" onFocus={()=>setActivityOpen(true)} onBlur={()=>window.setTimeout(()=>setActivityOpen(false),120)} onKeyDown={e=>{if(e.key==='Escape')setActivityOpen(false)}} onChange={e=>{patchActive({activitySearch:e.target.value,pids:state.active.pids.map(pid=>({...pid,search:'',woSearch:'',monthlyId:'',descriptionSearch:'',masterActivityId:''}))});setActivityOpen(true)}} placeholder="Activity otomatis dari WO; untuk legacy pilih manual"/><button type="button" className="daily-activity-toggle" tabIndex={-1} aria-label="Buka pilihan activity" disabled={state.active.sourceType==='MONTHLY'&&state.active.pids.some(pid=>Boolean(pid.monthlyId&&availableMonthly.find(row=>row.id===pid.monthlyId)?.woNumber))} onMouseDown={e=>e.preventDefault()} onClick={()=>setActivityOpen(value=>!value)}>⌄</button>{activityOpen&&!(state.active.sourceType==='MONTHLY'&&state.active.pids.some(pid=>Boolean(pid.monthlyId&&availableMonthly.find(row=>row.id===pid.monthlyId)?.woNumber)))&&<div id="daily-activity-options" className="daily-activity-options" role="listbox">{activeInfo.activityOptions.length?activeInfo.activityOptions.map(x=><button type="button" role="option" aria-selected={searchKey(x)===searchKey(state.active.activitySearch)} key={searchKey(x)} onMouseDown={e=>e.preventDefault()} onClick={()=>selectActivity(x)}>{x}</button>):<div className="daily-activity-no-option">Tidak ada activity yang cocok</div>}</div>}</div></label>
        </div>
      </section>



      <div className="daily-pid-section">
        <div className="daily-pid-head"><div><strong>Multiple PID</strong><span>{state.active.sourceType==='MONTHLY'?'Pilih WO untuk setiap PID. PID, Activity dan Operation mengikuti Monthly; beberapa WO bisa digabung bila Activity sama.':'Pilih paddock dan luas rencana. Kegiatan & bahan tidak diperlukan untuk ADHOC / SUPPORT.'}</span></div></div>
        <div className="daily-pid-list">{activeInfo.pids.map((row,index)=><div className={'daily-pid-row'+(state.active.sourceType==='MONTHLY'&&index>0?' has-daily-wo':'')} key={row.pid.id}>
          <span className="daily-pid-number">{index+1}</span>
  {state.active.sourceType==='MONTHLY'&&index>0&&<DailyWoSmartSearch
    value={row.pid.woSearch||''} selectedId={row.pid.monthlyId} rows={woChoices}
    activeDate={state.date}
    outOfRangeCount={row.pid.woSearch.trim()?searchDailyWo(outOfRangeWoRows,row.pid.woSearch,50).length:0}
    loading={woSearchBusy} disabled={busy} onQuery={v=>{
      patchActivePid(row.pid.id,{woSearch:v,search:'',monthlyId:'',pid:'',area:'',descriptionSearch:''})
      scheduleWoSearch(v)
    }} onSelect={choice=>{const selected=availableMonthly.find(item=>item.id===choice.id);if(selected)selectDailyWo(row.pid.id,selected)}}
    onClear={()=>patchActivePid(row.pid.id,{woSearch:'',search:'',monthlyId:'',pid:'',area:''})}/>}
  
          {state.active.sourceType==='MONTHLY'?<label className="daily-pid-search"><span>PID / Monthly Plan</span><input list={'monthly-active-options-'+row.pid.id} value={row.pid.search} onFocus={e=>e.currentTarget.select()} onChange={e=>{const value=e.target.value,matched=availableMonthly.find(month=>row.choices.some(c=>c.id===month.id)&&(monthlyOptionLabel(month)===value||month.planLineId===value))||availableMonthly.find(month=>monthlyOptionLabel(month)===value||month.planLineId===value);if(matched&&!monthlyInDailyRange(matched,state.date)){const range=monthlyRangeFor(matched);setMessage('PID '+matched.pid+' ('+matched.monthKey+'/'+matched.week+(range?': '+formatMonthlyDateRange(range):'')+') berada di luar tanggal Daily Plan '+state.date+'. Ubah tanggal Daily Plan ke dalam rentang Monthly Plan.');patchActivePid(row.pid.id,{search:value,woSearch:'',monthlyId:'',pid:'',descriptionSearch:'',masterActivityId:''});return}if(matched)pinMonthly(matched);patchActivePid(row.pid.id,{search:value,woSearch:matched?.woNumber||'',monthlyId:matched?.id||'',pid:matched?.pid||'',descriptionSearch:matched?.description||'',masterActivityId:''});if(!matched)void loadMonthlyPid(value)}} placeholder="Ketik G-007"/><datalist id={'monthly-active-options-'+row.pid.id}>{row.choices.map(x=><option key={x.id} value={monthlyOptionLabel(x)}/>)}</datalist><small className="plan-search-hint">{row.selected?'Terpilih: '+monthlyOptionLabel(row.selected):state.active.activitySearch?(row.pid.search?(pidSearchBusy?'Mencari PID lintas week/bulan…':row.choices.length?row.choices.length+' pilihan aktif dengan Activity yang sama':'0 pilihan aktif sesuai rentang tanggal '+state.date+' — DONE/luar rentang disembunyikan'):'Ketik kode paddock'):'Pilih Activity dahulu'}</small></label>:<label className="daily-pid-search"><span>Paddock</span><input list={'daily-active-paddocks-'+row.pid.id} value={row.pid.pid} onChange={e=>patchActivePid(row.pid.id,{pid:e.target.value.toUpperCase()})} placeholder="Contoh: JAGF-2-G-007"/><datalist id={'daily-active-paddocks-'+row.pid.id}>{paddocks.map(p=><option key={p.pid} value={p.pid}/>)}</datalist></label>}
          <label className="daily-pid-area"><span>Luas rencana (Ha)</span><input type="number" min="0" step="0.0001" value={row.pid.area} onChange={e=>patchActivePid(row.pid.id,{area:e.target.value})}/></label>
          {state.active.sourceType==='SUPPORT'&&<label className="daily-pid-note"><span>Keterangan PID</span><input value={row.pid.pidNotes} onChange={e=>patchActivePid(row.pid.id,{pidNotes:e.target.value})} placeholder="Opsional: unit / perlakuan khusus"/></label>}
          <button type="button" className="danger daily-pid-remove" onClick={()=>removeActivePid(row.pid.id)}>Hapus</button>
          {(row.pid.persistedDailyPlanId||row.selected)&&<div className="daily-pid-meta">{row.pid.persistedDailyPlanId&&<span>Daily ID <b>{row.pid.persistedDailyPlanId}</b></span>}{row.selected&&<><span>Monthly ID <b>{row.selected.planLineId}</b></span>{row.range&&<span>Rentang <b>{formatMonthlyDateRange(row.range)}</b></span>}{row.outOfRange&&<span className="daily-range-error-chip">Di luar rentang Monthly Plan · tgl Daily {state.date}</span>}{row.selected.woNumber&&<><span>WO <b>{row.selected.woNumber}</b></span><span>Operation <b>{row.selected.operationCode||'-'}</b></span><span>CoA <b>{row.selected.coaCode||'-'}</b></span><span>Shift Rencana <b>{row.selected.plannedShift||'-'}</b></span>{shiftIsCrossOver(row.selected.plannedShift,state.active.shift)&&<span className="monthly-over-area-note">Dikerjakan Shift {state.active.shift} (lintas shift)</span>}</>}<span>Target {planHa(row.selected.targetAreaHa)}</span><span>Actual <b>{planHa(row.actual)}</b></span>{row.selected.manualActualAreaHa>0&&<span>Progress manual <b>{planHa(row.selected.manualActualAreaHa)}</b></span>}<span>Sisa <b className={row.remaining< -0.0001?'plan-danger-text':''}>{planHa(row.remaining)}</b></span></>}</div>}
          {state.active.sourceType==='MONTHLY'?<div className="daily-pid-work-detail">
            <div className="daily-pid-work-head"><div><span>Kegiatan</span><strong>{row.description||'Pilih nomor WO atau PID/Monthly Plan terlebih dahulu'}</strong></div>{state.active.activitySearch&&<span className="daily-pid-activity-chip">Activity: {state.active.activitySearch}</span>}</div>
            {row.materials.length?<div className="daily-pid-materials">{row.materials.map(m=><div key={m.material+'|'+m.unit}><span><b>{m.material}</b><small>Dosis {m.dosePerHa.toLocaleString('id-ID',{maximumFractionDigits:4})} {m.doseUnit||m.unit}/Ha</small></span><strong>Total {m.totalMaterial.toLocaleString('id-ID',{maximumFractionDigits:4})} {m.unit||m.doseUnit}</strong></div>)}</div>:<div className="daily-pid-material-empty">{row.description?'Belum ada bahan/dosis untuk kegiatan ini.':'Pilih PID / Monthly Plan untuk melihat bahan dan dosis.'}</div>}
          </div>:<div className="daily-pid-work-detail">
            <div className="daily-pid-work-head"><div><span>Sumber</span><strong>{state.active.sourceType}</strong></div>{state.active.activitySearch&&<span className="daily-pid-activity-chip">Activity: {state.active.activitySearch}</span>}</div>
            <div className="daily-pid-material-empty">Tidak perlu memilih Kegiatan atau memasukkan bahan untuk sumber {state.active.sourceType}.</div>
          </div>}
        </div>)}</div>
        <div className="daily-pid-add-footer"><button type="button" className="daily-pid-add-bottom ux-bounce-glass" onClick={addActivePid}>＋ Tambah PID</button></div>
      </div>

      <details className="daily-form-group plan-scene-extra">
        <summary>Equipment, kebutuhan unit, HK dan personel</summary>
        <div className="plan-grid daily-resource-grid">
          <label><span>Jumlah HK</span><input type="number" min="0" step="1" value={state.active.manpower} onChange={e=>patchActive({manpower:e.target.value})}/></label>
          <DailyUnitAvailability key={state.active.id} unitTypes={resourceUnits} unitName={state.active.unitName}
            date={state.date} shift={state.active.shift} canViewDispatch={canViewAccess(user,'data_unit_dispatch')}
            required={planNum(state.active.unitRequired)} preferred={state.active.unitPreferredCodes} support={state.active.supportUnits}
            onEquipment={unitName=>patchActive({unitName,unitRequired:'0',unitPreferredCodes:[]})}
            onPreferred={codes=>patchActive({unitPreferredCodes:codes,unitRequired:String(codes.length)})}
            onSupport={(code,name,selected)=>patchActive({
              supportUnits:updateSupportUnit(state.active.supportUnits,code,name,selected,planRowId('support-unit')),
            })}
            onSupportNotes={(id,notes)=>patchActive({supportUnits:state.active.supportUnits.map(item=>item.id===id?{...item,notes}:item)})}
            onRemoveSupport={id=>patchActive({supportUnits:state.active.supportUnits.filter(item=>item.id!==id)})}/>
          <label className="plan-schedule-wide"><span>Mandor / Foreman</span><input list="daily-resource-foremen" value={state.active.foreman} onChange={e=>patchActive({foreman:e.target.value})} placeholder="Ketik nama mandor"/><datalist id="daily-resource-foremen">{resourceForemen.map(x=><option key={x} value={x}/>)}</datalist></label>
          <label className="plan-schedule-wide"><span>Asisten</span><input list="daily-resource-assistants" value={state.active.assistant||''}
            onChange={e=>patchActive({assistant:e.target.value})} placeholder="Cari atau isi"/>
            <datalist id="daily-resource-assistants">{resourceAssistants.map(name=><option key={name} value={name}/>)}</datalist></label>
          <label className="plan-span-2 daily-notes-field"><span>Keterangan</span><input value={state.active.notes} onChange={e=>patchActive({notes:e.target.value})} placeholder="Opsional"/></label>
        </div>
      </details>
      <div className="daily-single-form-actions">
        <button type="button" className="plan-secondary-cta ux-bounce-glass" onClick={()=>resetInput(false)}>{persistedEdit||state.editingId?'Batal Edit':'Reset Form'}</button>
        <button type="submit" className="plan-primary-cta ux-bounce-glass" disabled={busy}>
          <DailyActionIcon name="check"/>
          <span>{persistedEdit?'Simpan Perubahan Daily':state.editingId?'Simpan Perubahan Draft':'＋ Tambah ke Draft Daily'}</span>
        </button>
      </div>
      {draftInfos.length>0&&!persistedEdit&&<div className="plan-draft-jump-footer">
        <div>
          <strong>{draftInfos.length} kegiatan siap diperiksa di Draft Daily</strong>
          <small>Total {totals.pids} PID · {planHa(totals.area)} · {totals.manpower} HK</small>
        </div>
        <button type="button" className="plan-secondary-cta ux-bounce-glass" onClick={()=>{if(onRequestReviewTab)onRequestReviewTab();else setEntrySubTab('review')}}>Buka Periksa Hasil Plan →</button>
      </div>}
    </form>

    <section className="panel plan-section daily-draft-board" hidden={currentSubTab!=='review'}>
      <div className="plan-section-title">
        <div>
          <span className="eyebrow">VERIFIKASI SEBELUM FINALISASI</span>
          <h3>Periksa Hasil Plan</h3>
          <p className="muted">Belum disimpan ke database. Susun urutan dengan drag card atau tombol Naik/Turun; urutan ini dipakai pada Copy WA.</p>
        </div>
        <div className="row-actions plan-review-head-actions">
          <button type="button" className="plan-secondary-cta ux-bounce-glass" onClick={()=>openWaPreview()} disabled={!draftInfos.length}>Preview &amp; Copy WA</button>
          <button type="button" className="plan-danger-cta ux-bounce-glass" onClick={clearAll} disabled={!draftInfos.length||busy}>Hapus Semua</button>
          <button type="button" className="plan-primary-cta ux-bounce-glass" onClick={()=>void saveAll()} disabled={!draftInfos.length||busy}>{busy?'Menyimpan…':'✓ Finalisasi & Simpan Plan'}</button>
        </div>
      </div>
      {message&&<div ref={saveFeedbackRef} className="alert daily-save-feedback" role="status" aria-live="polite">{message}</div>}
      {draftInfos.some(g=>g.pids.some(p=>p.outOfRange))&&<div className="alert error daily-range-review-alert" role="alert">Ada draft Daily Plan yang berada di luar rentang tanggal Monthly Plan untuk tanggal {state.date}. Ubah tanggal Daily Plan atau perbarui draft sebelum finalisasi.</div>}
      {!draftInfos.length?<div className="daily-draft-empty">
        <p>Belum ada draft. Buka sub-menu <strong>Input Daily</strong> lalu klik <strong>＋ Tambah ke Draft Daily</strong>.</p>
        {onRequestEntryTab&&<button type="button" className="plan-secondary-cta ux-bounce-glass" onClick={onRequestEntryTab}>← Kembali ke Input Daily</button>}
      </div>:<>
        <div className="plan-summary-grid daily-draft-summary"><div><span>Kegiatan</span><strong>{totals.groups}</strong></div><div><span>Total PID</span><strong>{totals.pids}</strong></div><div><span>Total Luas</span><strong>{planHa(totals.area)}</strong></div><div><span>Total HK</span><strong>{totals.manpower}</strong></div><div><span>Ready / BD / SB</span><strong>{totals.ready} / {totals.breakdown} / {totals.standby}</strong></div></div>
        <div className="daily-draft-shifts">{shifts.map(shift=><section key={shift} className="daily-draft-shift"><div className="daily-draft-shift-title"><strong>SHIFT {shift}</strong><span>{draftInfos.filter(g=>g.work.shift===shift).length} kegiatan</span></div><div className="daily-draft-card-list">{draftInfos.filter(g=>g.work.shift===shift).map((group,index)=>{const isOpen=expandedDraftIds[group.work.id]!==false;return <article className={'daily-draft-card '+(draggingId===group.work.id?'is-dragging':'')} key={group.work.id} draggable onDragStart={()=>setDraggingId(group.work.id)} onDragEnd={()=>setDraggingId('')} onDragOver={e=>e.preventDefault()} onDrop={()=>dropDraft(group.work.id)}><div className="daily-draft-card-head"><div className="daily-draft-title-row"><span className="daily-drag-handle" title="Geser untuk mengubah urutan">☰</span><div><span className="eyebrow"># {index+1} · {group.work.sourceType}</span><h4>{group.work.activitySearch||'-'} <small>({planHa(group.area)})</small></h4></div></div><div className="daily-order-actions" aria-label="Aksi draft kegiatan"><button type="button" className="daily-draft-pill-btn ux-bounce-glass" onClick={()=>setDetailWorkId(group.work.id)}>Buka Rincian</button><button type="button" className="daily-draft-pill-btn ux-bounce-glass" onClick={()=>toggleDraftExpanded(group.work.id)}>{isOpen?'Tutup ▲':'Detail ▼'}</button><button type="button" className="daily-icon-action" title="Naik" aria-label="Naik" onClick={()=>moveDraft(group.work.id,-1)} disabled={index===0}><DailyActionIcon name="up"/></button><button type="button" className="daily-icon-action" title="Turun" aria-label="Turun" onClick={()=>moveDraft(group.work.id,1)} disabled={index===draftInfos.filter(g=>g.work.shift===shift).length-1}><DailyActionIcon name="down"/></button><button type="button" className="daily-icon-action wa" title="Preview & Copy ke WhatsApp" aria-label="Preview & Copy ke WhatsApp" onClick={()=>openWaPreview([group])}><DailyActionIcon name="wa"/></button><button type="button" className="daily-icon-action" title="Duplikat" aria-label="Duplikat" onClick={()=>duplicateDraft(group.work)}><DailyActionIcon name="copy"/></button><button type="button" className="daily-icon-action" title="Edit" aria-label="Edit" onClick={()=>editDraft(group.work)}><DailyActionIcon name="edit"/></button><button type="button" className="daily-icon-action danger" title="Hapus" aria-label="Hapus" onClick={()=>deleteDraft(group.work.id)}><DailyActionIcon name="trash"/></button></div></div>{isOpen&&<><div className="daily-draft-pids daily-draft-pid-details">{group.pids.map(row=><div className="daily-draft-pid-card" key={row.pid.id}><div className="daily-draft-pid-title">📍 <b>{row.selected?.pid||row.pid.pid||'-'}</b><strong>{planHa(row.area)}</strong></div>{row.selected?.woNumber&&<small>WO <b>{row.selected.woNumber}</b> · Operation {row.selected.operationCode||'-'} · CoA {row.selected.coaCode||'-'} · Rencana Shift {row.selected.plannedShift||'-'} · Aktual Shift {group.work.shift}</small>}{row.outOfRange&&<small className="daily-range-error-chip">Di luar rentang Monthly Plan ({formatMonthlyDateRange(row.range)}) untuk tanggal {state.date}</small>}{group.work.sourceType==='MONTHLY'?<><div className="daily-draft-pid-task"><span>Kegiatan</span><b>{row.description||'-'}</b></div>{row.materials.length>0?<div className="daily-draft-pid-materials">{row.materials.map(m=><span key={m.material+'|'+m.unit}><b>{m.material}</b><small>Dosis {m.dosePerHa} {m.doseUnit||m.unit}/Ha · Total {m.totalMaterial.toLocaleString('id-ID',{maximumFractionDigits:4})} {m.unit||m.doseUnit}</small></span>)}</div>:<small className="daily-draft-pid-no-material">Bahan/dosis belum tersedia</small>}</>:<div className="daily-draft-pid-task"><span>Activity</span><b>{group.work.activitySearch||'-'}</b></div>}{row.pid.pidNotes&&<small className="daily-draft-pid-note">ℹ️ {row.pid.pidNotes}</small>}</div>)}</div><div className="daily-draft-details"><span>👷 Mandor <b>{group.work.foreman||'-'}</b></span><span>👤 Asisten <b>{group.work.assistant||'-'}</b></span><span>HK <b>{planNum(group.work.manpower)}</b></span><span>🚜 Unit <b>{[group.work.unitName,...group.work.supportUnits.map(u=>u.unitName)].filter(Boolean).join(' + ')||'-'}</b></span><span>⚙️ 🟢{planNum(group.work.unitReady)} · 🔴{planNum(group.work.unitBreakdown)} · 🟡{planNum(group.work.unitStandby)}</span></div>{group.work.notes&&<div className="daily-draft-note">ℹ️ {group.work.notes}</div>}</>}</article>})}</div></section>)}</div>
      </>}
    </section>

    {waPreviewText&&(()=>{const waShare=buildSafeWhatsAppShare(waPreviewText);const closeWa=()=>{setWaPreviewText('');setWaCopiedHint('')};return <div className="plan-glass-modal-backdrop" role="dialog" aria-modal="true" aria-label="Preview Pesan WhatsApp Daily Plan" onClick={closeWa}>
      <div className="plan-glass-modal-card" onClick={e=>e.stopPropagation()}>
        <div className="plan-glass-modal-head"><div><span className="eyebrow">FORMAT SIAP KIRIM WHATSAPP</span><h4>Preview Pesan Daily Plan</h4></div><button type="button" className="daily-icon-action" aria-label="Tutup" onClick={closeWa}>×</button></div>
        {waShare.isLong&&<div className="alert" style={{marginBottom:10}}>{buildLongWhatsAppNotice('Daily Plan',waShare.charCount)}</div>}
        {waCopiedHint&&<div className="plan-wa-copied-hint" role="status">{waCopiedHint}</div>}
        <textarea id="daily-wa-preview-box" className="plan-glass-wa-textarea" rows={18} value={waPreviewText} onChange={e=>{setWaPreviewText(e.target.value);setWaCopiedHint('')}}/>
        <div className="plan-glass-modal-foot">
          <a href={waShare.url} target="_blank" rel="noopener noreferrer" className="daily-draft-pill-btn" onClick={waShare.isLong?()=>void copyWaFromModal(true):undefined}>{waShare.isLong?'Salin & Buka WhatsApp ↗':'Buka WhatsApp ↗'}</a>
          <div className="row-actions"><button type="button" onClick={closeWa}>Tutup</button><button type="button" className="primary" onClick={()=>void copyWaFromModal(false)}>Salin Teks WA</button></div>
        </div>
      </div>
    </div>})()}

    {(()=>{const detailGroup=draftInfos.find(g=>g.work.id===detailWorkId);if(!detailGroup)return null;return <div className="plan-glass-modal-backdrop" role="dialog" aria-modal="true" aria-label="Rincian Hasil Input Daily Plan" onClick={()=>setDetailWorkId('')}>
      <div className="plan-glass-modal-card" onClick={e=>e.stopPropagation()}>
        <div className="plan-glass-modal-head"><div><span className="eyebrow">RINCIAN HASIL INPUT · SHIFT {detailGroup.work.shift} · {detailGroup.work.sourceType}</span><h4>{detailGroup.work.activitySearch||'-'} ({planHa(detailGroup.area)})</h4></div><button type="button" className="daily-icon-action" aria-label="Tutup" onClick={()=>setDetailWorkId('')}>×</button></div>
        <div className="plan-glass-detail-grid">
          <div><span>Tanggal</span><strong>{state.date}</strong></div>
          <div><span>Mandor</span><strong>{detailGroup.work.foreman||'-'}</strong></div>
          <div><span>Asisten</span><strong>{detailGroup.work.assistant||'-'}</strong></div>
          <div><span>HK / Unit</span><strong>{planNum(detailGroup.work.manpower)} HK · {[detailGroup.work.unitName,...detailGroup.work.supportUnits.map(u=>u.unitName)].filter(Boolean).join(' + ')||'-'}</strong></div>
        </div>
        <div className="daily-draft-pids daily-draft-pid-details">{detailGroup.pids.map(row=><div className="daily-draft-pid-card" key={row.pid.id}><div className="daily-draft-pid-title">📍 <b>{row.selected?.pid||row.pid.pid||'-'}</b><strong>{planHa(row.area)}</strong></div>{row.selected?.woNumber&&<small>WO <b>{row.selected.woNumber}</b> · Operation {row.selected.operationCode||'-'} · CoA {row.selected.coaCode||'-'}</small>}<div className="daily-draft-pid-task"><span>Kegiatan</span><b>{row.description||detailGroup.work.activitySearch||'-'}</b></div>{row.materials.length>0&&<div className="daily-draft-pid-materials">{row.materials.map(m=><span key={m.material+'|'+m.unit}><b>{m.material}</b><small>Dosis {m.dosePerHa} {m.doseUnit||m.unit}/Ha · Total {m.totalMaterial.toLocaleString('id-ID',{maximumFractionDigits:4})} {m.unit||m.doseUnit}</small></span>)}</div>}{row.pid.pidNotes&&<small className="daily-draft-pid-note">ℹ️ {row.pid.pidNotes}</small>}</div>)}</div>
        {detailGroup.work.notes&&<div className="daily-draft-note">ℹ️ {detailGroup.work.notes}</div>}
        <div className="plan-glass-modal-foot">
          <button type="button" className="daily-draft-pill-btn" onClick={()=>{setDetailWorkId('');openWaPreview([detailGroup])}}>Preview &amp; Copy WA</button>
          <div className="row-actions"><button type="button" onClick={()=>{setDetailWorkId('');editDraft(detailGroup.work)}}>Edit</button><button type="button" className="primary" onClick={()=>setDetailWorkId('')}>Tutup</button></div>
        </div>
      </div>
    </div>})()}
  </section>
}