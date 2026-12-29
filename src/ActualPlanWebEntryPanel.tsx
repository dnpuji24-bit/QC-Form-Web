import { FormEvent, useEffect, useMemo, useRef, useState } from 'react'
import { getUserProfileDoc } from './userRepository'
import { collection, doc, getDocFromServer, query as fsQuery, serverTimestamp, setDoc, where, writeBatch } from 'firebase/firestore'
import { firebaseAuth, firebaseAuthPersistenceReady, firestoreDb } from './firebase'
import DailyActionIcon from './DailyPlanActionIcon'
import { actualPlansToWhatsApp } from './actualPlanActions'
import { buildLongWhatsAppNotice, buildSafeWhatsAppShare } from './whatsappShare.mjs'
import type { ActualComposerRequest, SavedActualRow } from './actualPlanWorkspaceTypes'
import { aggregateMaterials, clearPlanDraft, materialLinesFromComponents, planHa, planNum, planRowId, planText, readPlanDraft, writePlanDraft, type PlanMaterialLine } from './planInputUtils'
import { loadOperationalResources } from './masterOperationalResources'
import type { User } from './types'
import { canEditAccess } from './accessControl'
import YinYangRefreshButton from './YinYangRefreshButton'
import { getPlanDocsWithCache } from './planOfflineReads'
import ActualWoSmartSearch from './ActualWoSmartSearch'
import {actualShiftSnapshot,isActualCrossShift,type ActualWoChoice} from './actualWoSelection'
import {supportUnitRows,unitCodes,type SupportUnitRequirement} from './dailyUnitSupport'
import DailyPlanCancellationDialog, { DailyCancellationNote } from './DailyPlanCancellationDialog'
import {dailyPlanCancellation,type DailyPlanCancellation,type DailyCancellationTarget} from './dailyPlanCancellation'
import { canModifyFinalRecord, diffRecordFields, logFinalRecordChanges } from './finalRecordGovernance'
import { flushActualPlanOfflineQueue, queueActualPlanBatchOffline, type QueuedPlanRow } from './planAndBkmOfflineSync'
import { resolveActualQuantity } from './bkmActualSync.mjs'
import './daily-wo-layout.css'

type Props={
  user:User
  prefillDailyPlanIds?:string[]
  selectedDate?:string
  initialShift?:string
  onDateChange?:(date:string)=>void
  onSaved?:()=>void
  composerRequest?:ActualComposerRequest
  draftScope?:string
  prefillAsEditor?:boolean
  onComposerRequestHandled?:()=>void
  activeSection?:'entry'|'review'
  onDraftCountChange?:(count:number)=>void
  onRequestReviewTab?:()=>void
  onRequestEntryTab?:()=>void
}
type Daily={id:string;workGroupId:string;cancellation:DailyPlanCancellation|null;dailyPlanId:string;date:string;shift:string;woNumber:string;plannedShift:string;operationCode:string;coaCode:string;department:string;monthlyPlanLineId:string;sourceType:string;companyCode:string;farm:string;pid:string;activity:string;description:string;areaHa:number;manpower:number;unitName:string;unitPreferredCodes:string[];supportUnits:SupportUnitRequirement[];unitReady:number;unitStandby:number;unitBreakdown:number;foreman:string;assistant:string;notes:string;componentsSnapshot:unknown[];materials:PlanMaterialLine[]}
type ActualRef={id:string;actualReportId:string;dailyPlanId:string;date:string;actualAreaHa:number;planningOrder:number;workGroupId:string}
type WorkDraft={id:string;dailyId:string;dailySearch:string;woSearch:string;shift:string;area:string;manpower:string;unitName:string;unitReady:string;unitStandby:string;unitBreakdown:string;assistant?:string;notes:string;persistedDocId?:string;persistedActualReportId?:string}
type DraftState={date:string;foreman:string;active:WorkDraft;works:WorkDraft[];editingId:string}
type WorkInfo={work:WorkDraft;selected:Daily|null;area:number;done:number;remaining:number;variance:number;materials:PlanMaterialLine[]}
type PersistedEditContext={id:string;actualReportId:string;planningOrder:number;workGroupId:string;originalArea:number}

function blankWork(patch:Partial<WorkDraft>={}):WorkDraft{return{id:planRowId('actual'),dailyId:'',dailySearch:'',woSearch:'',shift:'',area:'',manpower:'0',unitName:'',unitReady:'0',unitStandby:'0',unitBreakdown:'0',assistant:'',notes:'',...patch}}
function cloneWork(work:WorkDraft,newId=true):WorkDraft{return{...work,id:newId?planRowId('actual'):work.id,persistedDocId:undefined,persistedActualReportId:undefined}}
function materialsFromData(value:unknown):PlanMaterialLine[]{if(!Array.isArray(value))return[];return value.map(item=>{const x=(item&&typeof item==='object'?item:{}) as Record<string,unknown>;return{material:planText(x.material),dosePerHa:planNum(x.dosePerHa),doseUnit:planText(x.doseUnit),totalMaterial:planNum(x.totalMaterial),unit:planText(x.unit)}}).filter(x=>x.material)}
function normalizeWork(value:unknown):WorkDraft{const row=(value&&typeof value==='object'?value:{}) as Record<string,unknown>;return blankWork({id:planText(row.id)||planRowId('actual'),dailyId:planText(row.dailyId),dailySearch:planText(row.dailySearch),woSearch:planText(row.woSearch),shift:planText(row.shift),area:planText(row.area),manpower:planText(row.manpower||'0'),unitName:planText(row.unitName),unitReady:planText(row.unitReady||'0'),unitStandby:planText(row.unitStandby||'0'),unitBreakdown:planText(row.unitBreakdown||'0'),assistant:planText(row.assistant),notes:planText(row.notes)})}
function normalizeDraft(raw:unknown):DraftState{
  const today=new Date().toISOString().slice(0,10)
  if(!raw||typeof raw!=='object')return{date:today,foreman:'',active:blankWork(),works:[],editingId:''}
  const row=raw as Record<string,unknown>,date=planText(row.date)||today,foreman=planText(row.foreman)
  if(row.active)return{date,foreman,active:normalizeWork(row.active),works:Array.isArray(row.works)?row.works.map(normalizeWork):[],editingId:planText(row.editingId)}
  const legacyWorks=Array.isArray(row.works)?row.works.map(normalizeWork):[]
  return{date,foreman,active:blankWork(),works:legacyWorks,editingId:''}
}
function dailyLabel(row:Daily){return (row.woNumber?'WO '+row.woNumber+' — ':'')+row.dailyPlanId+' — Shift '+(row.shift||'-')+' — '+row.pid+' — '+row.activity}
function PlannedUnits({daily}:{daily:Daily|null}){
  if(!daily)return null
  const primary=daily.unitPreferredCodes
  const support=daily.supportUnits.filter(row=>row.unitPreferredCodes.length)
  if(!primary.length&&!support.length)return null
  return <details className="daily-unit-plan-summary">
    <summary>Unit dari Daily Plan · {primary.length} utama · {support.reduce((count,row)=>count+row.unitPreferredCodes.length,0)} support</summary>
    {primary.length>0&&<p><strong>Utama</strong> {primary.join(', ')}</p>}
    {support.map(row=><p key={row.id}><strong>{row.unitName}</strong> {row.unitPreferredCodes.join(', ')}</p>)}
  </details>
}
async function writer(appUser:User){
  const db=firestoreDb,auth=firebaseAuth;if(!db||!auth)throw new Error('Firebase belum tersedia.')
  await firebaseAuthPersistenceReady
  if(typeof auth.authStateReady==='function')await auth.authStateReady()
  const current=auth.currentUser;if(!current)throw new Error('Sesi Firebase belum aktif di perangkat ini. Buka ulang halaman atau login ulang, lalu coba simpan Actual Plan.')
  const snap=await getUserProfileDoc(current.uid,{db:db});if(!snap.exists())throw new Error('Profil user tidak ditemukan.')
  const p=snap.data() as Record<string,unknown>;if(p.active!==true||!['owner','asisten'].includes(planText(p.role))||!canEditAccess(appUser,'data_plan_actual'))throw new Error('Role tidak memiliki izin membuat Actual Plan.')
  return{db,username:planText(p.username)||appUser.username}
}

export default function ActualPlanWebEntryPanel({user,prefillDailyPlanIds=[],selectedDate,initialShift,onDateChange,onSaved,composerRequest,onComposerRequestHandled,draftScope,prefillAsEditor=false,activeSection,onDraftCountChange,onRequestReviewTab,onRequestEntryTab}:Props){
  const draftKey='plan_actual_web_draft_'+user.username+(draftScope?'_'+draftScope:'')
  const storedInitial=normalizeDraft(readPlanDraft<unknown>(draftKey,null))
  const initial={...storedInitial,date:selectedDate||storedInitial.date}
  const[daily,setDaily]=useState<Daily[]>([]),[actuals,setActuals]=useState<ActualRef[]>([])
  const[resourceUnits,setResourceUnits]=useState<string[]>([]),[resourceForemen,setResourceForemen]=useState<string[]>([]),[resourceAssistants,setResourceAssistants]=useState<string[]>([])
  const[state,setState]=useState<DraftState>(initial),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[draggingId,setDraggingId]=useState(''),[persistedEdit,setPersistedEdit]=useState<PersistedEditContext|null>(()=>readPlanDraft<PersistedEditContext|null>(draftKey+'_saved_edit',null))
  const saveFeedbackRef=useRef<HTMLDivElement|null>(null),prefillHandledRef=useRef('')
  const [cancelTarget, setCancelTarget] = useState<DailyCancellationTarget | null>(null)
  const [entrySubTab, setEntrySubTab] = useState<'entry'|'review'>('entry')
  const currentSubTab = activeSection || entrySubTab
  const [waPreviewText, setWaPreviewText] = useState('')
  const [waCopiedHint, setWaCopiedHint] = useState('')
  const [detailWorkId, setDetailWorkId] = useState('')
  const [expandedDraftIds, setExpandedDraftIds] = useState<Record<string,boolean>>({})

  async function load(date=state.date){
    if(!firestoreDb||!date)return
    setBusy(true)
    try{
      const[d,a]=await Promise.all([
        getPlanDocsWithCache(fsQuery(collection(firestoreDb,'daily_plans'),where('date','==',date))),
        getPlanDocsWithCache(fsQuery(collection(firestoreDb,'daily_reports'),where('date','==',date))),
      ])
      setDaily(d.docs.map(x=>{const r=x.data() as Record<string,unknown>;return{id:x.id,workGroupId:planText(r.workGroupId),cancellation:dailyPlanCancellation(r),dailyPlanId:planText(r.dailyPlanId||x.id),date:planText(r.date),shift:planText(r.shift),monthlyPlanLineId:planText(r.monthlyPlanLineId),woNumber:planText(r.woNumber),plannedShift:planText(r.plannedShift),operationCode:planText(r.operationCode),coaCode:planText(r.coaCode),department:planText(r.department),sourceType:planText(r.sourceType),companyCode:planText(r.companyCode),farm:planText(r.farm),pid:planText(r.pid),activity:planText(r.activity),description:planText(r.description),areaHa:planNum(r.areaHa),manpower:planNum(r.manpower),unitName:planText(r.unitName),unitPreferredCodes:unitCodes(r.unitPreferredCodes),supportUnits:supportUnitRows(r.supportUnits),unitReady:planNum(r.unitReady),unitStandby:planNum(r.unitStandby),unitBreakdown:planNum(r.unitBreakdown),foreman:planText(r.foreman),assistant:planText(r.assistant),notes:planText(r.notes),componentsSnapshot:Array.isArray(r.componentsSnapshot)?r.componentsSnapshot:[],materials:materialsFromData(r.materials)}}).sort((a,b)=>a.shift.localeCompare(b.shift,undefined,{numeric:true})||a.dailyPlanId.localeCompare(b.dailyPlanId,undefined,{numeric:true})))
      setActuals(a.docs.map(x=>{const r=x.data() as Record<string,unknown>;return{id:x.id,actualReportId:planText(r.actualReportId||x.id),dailyPlanId:planText(r.dailyPlanId),date:planText(r.date),actualAreaHa:resolveActualQuantity(r).areaHa,planningOrder:planNum(r.planningOrder),workGroupId:planText(r.workGroupId)}}))
    }catch(e){setMessage(e instanceof Error?e.message:'Data Actual periode gagal dimuat.')}finally{setBusy(false)}
  }
  useEffect(()=>{
    void Promise.all([loadOperationalResources('unit'), loadOperationalResources('foreman'),loadOperationalResources('assistant')]).then(([units, foremen,assistants])=>{
      setResourceUnits(units.map(x=>x.name))
      setResourceForemen(foremen.map(x=>x.name))
      setResourceAssistants(assistants.map(x=>x.name))
    }).catch(()=>{})
  },[])
  useEffect(()=>{void load(state.date);onDateChange?.(state.date)},[state.date])
  useEffect(()=>{if(selectedDate&&selectedDate!==state.date)setState(current=>({...current,date:selectedDate}))},[selectedDate])
  useEffect(()=>{writePlanDraft(draftKey,state)},[state,draftKey])
  useEffect(()=>{if(persistedEdit)writePlanDraft(draftKey+'_saved_edit',persistedEdit);else clearPlanDraft(draftKey+'_saved_edit')},[persistedEdit,draftKey])

  const actualByDaily=useMemo(()=>{const map=new Map<string,number>();actuals.forEach(row=>{if(row.dailyPlanId)map.set(row.dailyPlanId,(map.get(row.dailyPlanId)||0)+row.actualAreaHa)});return map},[actuals])
  const openDaily=useMemo(()=>daily.filter(row=>!row.cancellation&&(actualByDaily.get(row.dailyPlanId)||0)<row.areaHa-0.0001),[daily,actualByDaily])

  function buildInfo(work:WorkDraft):WorkInfo{
    const selected=daily.find(x=>x.id===work.dailyId||x.dailyPlanId===work.dailyId)||null,area=planNum(work.area)
    const currentExisting=work.persistedActualReportId?actuals.find(x=>x.actualReportId===work.persistedActualReportId)?.actualAreaHa||0:0
    const done=selected?Math.max((actualByDaily.get(selected.dailyPlanId)||0)-currentExisting,0):0
    const remaining=selected?Math.max(selected.areaHa-done,0):0
    const variance=area-remaining
    const materials=selected?.componentsSnapshot.length?materialLinesFromComponents(selected.componentsSnapshot,area):(selected?.materials||[]).map(m=>({...m,totalMaterial:Number((m.dosePerHa*area).toFixed(4))}))
    return{work,selected,area,done,remaining,variance,materials}
  }
  const activeInfo=useMemo(()=>buildInfo(state.active),[state.active,daily,actualByDaily,actuals])
  const draftInfos=useMemo(()=>state.works.map(buildInfo),[state.works,daily,actualByDaily,actuals])
  useEffect(()=>{onDraftCountChange?.(draftInfos.length)},[draftInfos.length,onDraftCountChange])
  useEffect(()=>{if(initialShift&&(initialShift==='1'||initialShift==='2')&&!persistedEdit&&!state.editingId&&!state.active.dailyId)setState(current=>current.active.shift===initialShift?current:{...current,active:{...current.active,shift:initialShift}})},[initialShift,persistedEdit,state.editingId,state.active.dailyId])
  const totalMaterials=aggregateMaterials(draftInfos.map(info=>info.materials))
  const totals=useMemo(()=>draftInfos.reduce((acc,x)=>({records:acc.records+1,area:acc.area+x.area,planned:acc.planned+(x.selected?.areaHa||0),manpower:acc.manpower+planNum(x.work.manpower),ready:acc.ready+planNum(x.work.unitReady),standby:acc.standby+planNum(x.work.unitStandby),breakdown:acc.breakdown+planNum(x.work.unitBreakdown)}),{records:0,area:0,planned:0,manpower:0,ready:0,standby:0,breakdown:0}),[draftInfos])
  const shifts=useMemo(()=>[...new Set(draftInfos.map(info=>info.work.shift||info.selected?.shift||'-'))].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true})),[draftInfos])
  const activeDailyChoices=useMemo(()=>{
    const q=state.active.dailySearch.trim().toLowerCase(),pool=persistedEdit?daily.filter(row=>!row.cancellation):openDaily
    return pool.filter(row=>!q||[row.dailyPlanId,row.monthlyPlanLineId,row.woNumber,row.operationCode,row.coaCode,row.pid,row.activity,row.description,row.companyCode,row.farm].join(' ').toLowerCase().includes(q))
  },[state.active.dailySearch,daily,openDaily,persistedEdit])

  useEffect(()=>{
    const key=prefillDailyPlanIds.join('|')
    if(!key||prefillHandledRef.current===key||!daily.length)return
    const selected=daily.filter(row=>!row.cancellation&&prefillDailyPlanIds.includes(row.dailyPlanId))
    if(!selected.length)return
    prefillHandledRef.current=key
    const prefill=selected.map(row=>blankWork({
      dailyId:row.id,dailySearch:dailyLabel(row),woSearch:row.woNumber,area:String(Math.max(row.areaHa-(actualByDaily.get(row.dailyPlanId)||0),0)),
      shift:row.shift,manpower:String(row.manpower||0),unitName:row.unitName||'',unitReady:String(row.unitReady||0),
      unitStandby:String(row.unitStandby||0),unitBreakdown:String(row.unitBreakdown||0),assistant:row.assistant,notes:row.notes||'',
    }))
    setState(current=>{
      const works=prefill.filter(work=>!current.works.some(old=>old.dailyId===work.dailyId)&&current.active.dailyId!==work.dailyId)
      const next={...current,date:selected[0].date,foreman:current.foreman||selected[0].foreman}
      if(prefillAsEditor&&works.length===1&&!current.active.dailyId&&!persistedEdit)return {...next,active:works[0]}
      return {...next,works:[...current.works,...works]}
    })
    setMessage(prefillAsEditor?'WO dan paddock diambil dari Daily Plan. Periksa luas dan HK.':selected.length+' Daily Plan masuk ke Draft Actual. Periksa luas hasil lalu Simpan Semua Actual.')
  },[prefillDailyPlanIds.join('|'),daily.length])

  useEffect(()=>{
    if(!composerRequest)return
    const source=composerRequest.row,found=daily.find(row=>row.dailyPlanId===source.dailyPlanId),work=blankWork({
      dailyId:found?.id||source.dailyPlanId,dailySearch:found?dailyLabel(found):source.dailyPlanId,woSearch:found?.woNumber||source.woNumber||'',shift:source.shift,area:String(source.actualAreaHa),manpower:String(source.manpower||0),unitName:source.unitName||'',unitReady:String(source.unitReady||0),unitStandby:String(source.unitStandby||0),unitBreakdown:String(source.unitBreakdown||0),assistant:source.assistant||'',notes:source.notes||'',
      ...(composerRequest.mode==='edit-saved'?{persistedDocId:source.id,persistedActualReportId:source.actualReportId}:{})
    })
    setEntrySubTab('entry')
    setState(current=>({...current,date:source.date,foreman:source.foreman||current.foreman,active:work,editingId:''}))
    if(composerRequest.mode==='edit-saved')setPersistedEdit({id:source.id,actualReportId:source.actualReportId,planningOrder:source.planningOrder,workGroupId:source.workGroupId,originalArea:source.actualAreaHa})
    else setPersistedEdit(null)
    setMessage(composerRequest.mode==='edit-saved'?'Actual dimuat ke form utama. Actual ID tetap saat disimpan.':'Actual diduplikat ke form sebagai record baru.')
    onComposerRequestHandled?.()
    requestAnimationFrame(()=>document.getElementById('actual-active-form')?.scrollIntoView({behavior:'smooth',block:'start'}))
  },[composerRequest,daily])

  function showSaveFeedback(text:string){setMessage(text);requestAnimationFrame(()=>saveFeedbackRef.current?.scrollIntoView({behavior:'smooth',block:'nearest'}))}
  function patchActive(patch:Partial<WorkDraft>){setState(current=>({...current,active:{...current.active,...patch}}))}
  function chooseDailyValue(value:string){
    const found=daily.find(row=>!row.cancellation&&(dailyLabel(row)===value||row.dailyPlanId===value||row.id===value))
    const changed=found?.id!==state.active.dailyId
    patchActive({dailySearch:value,dailyId:found?.id||'',woSearch:found?.woNumber||'',
      ...(found?{shift:persistedEdit?(state.active.shift||found.shift):(changed?found.shift:state.active.shift||found.shift),
        area:changed?String(Math.max(found.areaHa-(actualByDaily.get(found.dailyPlanId)||0),0)):
          (state.active.area||String(Math.max(found.areaHa-(actualByDaily.get(found.dailyPlanId)||0),0))),
        manpower:state.active.manpower==='0'?String(found.manpower||0):state.active.manpower,
        assistant:state.active.assistant||found.assistant,
        unitName:state.active.unitName||found.unitName,
        unitReady:state.active.unitReady==='0'?String(found.unitReady||0):state.active.unitReady,
        unitStandby:state.active.unitStandby==='0'?String(found.unitStandby||0):state.active.unitStandby,
        unitBreakdown:state.active.unitBreakdown==='0'?String(found.unitBreakdown||0):state.active.unitBreakdown
      }:{area:'',shift:''})})
    if(found&&!state.foreman)setState(current=>({...current,foreman:found.foreman||current.foreman}))
  }
  function chooseWoDaily(row:Daily){chooseDailyValue(row.id)}
  function typeWoSearch(query:string){patchActive({woSearch:query,dailyId:'',dailySearch:'',area:''})}
  const woChoices=useMemo<ActualWoChoice[]>(()=>daily.filter(row=>row.woNumber&&!row.cancellation).map(row=>({
    id:row.id,dailyPlanId:row.dailyPlanId,woNumber:row.woNumber,plannedShift:row.plannedShift,
    dailyShift:row.shift,pid:row.pid,activity:row.activity,description:row.description,
    operationCode:row.operationCode,coaCode:row.coaCode,department:row.department,
    date:row.date,areaHa:row.areaHa,doneHa:actualByDaily.get(row.dailyPlanId)||0
  })),[daily,actualByDaily])
  function resetInput(){setPersistedEdit(null);setState(current=>({...current,active:blankWork(),editingId:''}))}
  function clearAll(){if(!window.confirm('Hapus semua input dan Draft Actual pada perangkat ini?'))return;clearPlanDraft(draftKey);setPersistedEdit(null);setState({date:state.date,foreman:'',active:blankWork(),works:[],editingId:''});setMessage('Input dan Draft Actual dikosongkan.')}

  function validateInfo(info:WorkInfo){if(!info.selected)return'Pilih WO atau Daily Plan terlebih dahulu.';if(info.selected.cancellation)return'Kegiatan sudah dibatalkan: '+info.selected.cancellation.reason;if(!['1','2'].includes(info.work.shift||info.selected.shift))return'Shift Aktual harus 1 atau 2.';if(info.area<0)return'Luas Actual tidak boleh negatif.';return''}
  function saveToDraft(e:FormEvent){
    e.preventDefault();const error=validateInfo(activeInfo);if(error){setMessage(error);return}
    if(activeInfo.area>activeInfo.remaining+0.0001&&!window.confirm('Actual melebihi sisa Daily Plan. Tetap tambahkan ke draft?'))return
    setState(current=>{const saved=cloneWork(current.active,false),next=current.editingId?current.works.map(work=>work.id===current.editingId?saved:work):[...current.works,saved];return{...current,works:next,active:blankWork(),editingId:''}})
    setMessage(state.editingId?'Draft Actual diperbarui.':'Actual ditambahkan ke Draft. Anda dapat menambah PID/Daily Plan berikutnya.')
  }
  function editDraft(work:WorkDraft){setEntrySubTab('entry');onRequestEntryTab?.();setPersistedEdit(null);setState(current=>({...current,active:cloneWork(work,false),editingId:work.id}));setMessage('Draft Actual dimuat ke form untuk diedit.');requestAnimationFrame(()=>document.getElementById('actual-active-form')?.scrollIntoView({behavior:'smooth',block:'start'}))}
  function deleteDraft(id:string){if(!window.confirm('Hapus Actual ini dari draft?'))return;setState(current=>({...current,works:current.works.filter(work=>work.id!==id),editingId:current.editingId===id?'':current.editingId,active:current.editingId===id?blankWork():current.active}))}
  function duplicateDraft(work:WorkDraft){setState(current=>({...current,works:[...current.works,cloneWork(work,true)]}));setMessage('Draft Actual diduplikat.')}
  function moveDraft(id:string,direction:-1|1){setState(current=>{const index=current.works.findIndex(work=>work.id===id),target=index+direction;if(index<0||target<0||target>=current.works.length)return current;const next=[...current.works];[next[index],next[target]]=[next[target],next[index]];return{...current,works:next}})}
  function dropDraft(targetId:string){if(!draggingId||draggingId===targetId){setDraggingId('');return}setState(current=>{const source=current.works.find(work=>work.id===draggingId);if(!source)return current;const next=current.works.filter(work=>work.id!==draggingId),index=next.findIndex(work=>work.id===targetId);next.splice(index,0,source);return{...current,works:next}});setDraggingId('')}

  function draftTransfers(infos:WorkInfo[]):SavedActualRow[]{return infos.flatMap((info,index)=>{const selected=info.selected;if(!selected)return[];return[{id:'draft-'+info.work.id,actualReportId:'draft-'+info.work.id,workGroupId:info.work.id,planningOrder:state.works.findIndex(work=>work.id===info.work.id)+1,date:state.date,monthKey:state.date.slice(0,7),...actualShiftSnapshot(selected,info.work.shift||selected.shift),sourceType:selected.sourceType,dailyLinkStatus:'LINKED',monthlyLinkStatus:selected.monthlyPlanLineId?'LINKED':'NOT_APPLICABLE',dailyPlanId:selected.dailyPlanId,monthlyPlanLineId:selected.monthlyPlanLineId,companyCode:selected.companyCode,farm:selected.farm,pid:selected.pid,activity:selected.activity,actualAreaHa:info.area,plannedDailyAreaHa:selected.areaHa,dailyVarianceHa:selected.areaHa-info.area,manpower:planNum(info.work.manpower),unitName:info.work.unitName,unitReady:planNum(info.work.unitReady),unitStandby:planNum(info.work.unitStandby),unitBreakdown:planNum(info.work.unitBreakdown),foreman:state.foreman,assistant:info.work.assistant||'',notes:info.work.notes,materials:info.materials}]})}
  function openWaPreview(infos=draftInfos){
    if(!infos.length){setMessage('Belum ada Draft Actual untuk disalin ke WhatsApp.');return}
    const wa=actualPlansToWhatsApp(draftTransfers(infos))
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
      setMessage(forOpenWa?'Draft Actual tersalin. Silakan Paste (Ctrl+V) di chat tujuan WhatsApp.':'Draft Actual disalin ke clipboard. Tinggal paste ke WhatsApp.')
    }catch{
      const el=document.getElementById('actual-wa-preview-box') as HTMLTextAreaElement|null
      if(el){el.focus();el.select();document.execCommand('copy');setWaCopiedHint(hint);setMessage('Draft Actual disalin ke clipboard.')}
      else window.prompt('Salin Actual berikut:',waPreviewText)
    }
  }
  function toggleDraftExpanded(id:string){
    setExpandedDraftIds(current=>({...current,[id]:current[id]===false}))
  }

  async function checkDailyStillActive(db: NonNullable<typeof firestoreDb>, infos: WorkInfo[]) {
    const ids = new Set(infos.map(info => info.selected!.id))
    await Promise.all([...ids].map(async id => {
      const snap = await getDocFromServer(doc(db, 'daily_plans', id))
      if (!snap.exists()) throw new Error('Daily Plan '+id+' sudah tidak tersedia.')
      const cancellation = dailyPlanCancellation(snap.data())
      if (cancellation) throw new Error('Daily Plan '+id+' dibatalkan: '+cancellation.reason)
    }))
  }

  useEffect(()=>{
    const sync=async()=>{
      if(!navigator.onLine)return
      const res=await flushActualPlanOfflineQueue(user).catch(()=>({sent:0,left:0,failures:[]}))
      if(res.sent>0){showSaveFeedback(`${res.sent} batch Actual Plan dari antrean offline berhasil terkirim.`);await load(state.date);onSaved?.()}
    }
    void sync()
    window.addEventListener('online',sync)
    return()=>window.removeEventListener('online',sync)
  },[user.firebaseUid])

  async function savePersistedEdit(e:FormEvent){
    if(!navigator.onLine){e.preventDefault();showSaveFeedback('Offline: perubahan pada rekaman Actual final memerlukan koneksi untuk audit perubahan.');return}
    e.preventDefault();if(!persistedEdit)return
    const error=validateInfo(activeInfo);if(error){setMessage(error);return}
    if(activeInfo.area>activeInfo.remaining+0.0001&&!window.confirm('Actual melebihi sisa Daily Plan. Tetap simpan perubahan?'))return
    setBusy(true);showSaveFeedback('Menyimpan perubahan '+persistedEdit.actualReportId+'…')
    try{
      const{db,username}=await writer(user),selected=activeInfo.selected!,actualAreaHa=activeInfo.area
      const existingDoc=await getDocFromServer(doc(db,'daily_reports',persistedEdit.id))
      const existingData=(existingDoc.exists()?existingDoc.data():{}) as Record<string,unknown>
      const isFinalRow=existingData.finalized===true||existingData.status==='final'
      let editReason=''
      if(isFinalRow){
        if(!canModifyFinalRecord(user)){
          showSaveFeedback('Rekaman Actual Plan final terkunci bagi pembuatnya. Diperlukan izin Ubah Rekaman Final.')
          setBusy(false)
          return
        }
        const reasonInput=window.prompt('Alasan perubahan rekaman Actual Plan final (wajib, min. 3 karakter):','')
        if(!reasonInput||reasonInput.trim().length<3){
          showSaveFeedback('Alasan perubahan minimal 3 karakter wajib diisi untuk menyunting Actual Plan final.')
          setBusy(false)
          return
        }
        editReason=reasonInput.trim()
      }
      await checkDailyStillActive(db,[activeInfo])
      const nextPayload={actualReportId:persistedEdit.actualReportId,workGroupId:persistedEdit.workGroupId||persistedEdit.actualReportId,planningOrder:persistedEdit.planningOrder||1,dailySourcePlanIdRaw:selected.dailyPlanId,sourceType:selected.sourceType||'MONTHLY',dailyPlanId:selected.dailyPlanId,dailyLinkStatus:'LINKED',monthlyPlanLineId:selected.monthlyPlanLineId,monthlyLinkStatus:selected.monthlyPlanLineId?'LINKED':'NOT_APPLICABLE',date:state.date,year:Number(state.date.slice(0,4)),monthKey:state.date.slice(0,7),...actualShiftSnapshot(selected,activeInfo.work.shift||selected.shift),activity:selected.activity,description:selected.description,paddockRaw:selected.pid,pid:selected.pid,actualAreaHa,areaUnit:'Ha',manpower:planNum(activeInfo.work.manpower),unitName:activeInfo.work.unitName,unitReady:planNum(activeInfo.work.unitReady),unitStandby:planNum(activeInfo.work.unitStandby),unitBreakdown:planNum(activeInfo.work.unitBreakdown),foreman:state.foreman,assistant:activeInfo.work.assistant||'',notes:activeInfo.work.notes,materials:activeInfo.materials,plannedDailyAreaHa:selected.areaHa,dailyVarianceHa:selected.areaHa-actualAreaHa,companyCode:selected.companyCode,farm:selected.farm,masterPending:false,sourceOrigin:'WEB',lastModifiedSource:'WEB',status:'final',finalized:true,deleted:false,updatedAt:serverTimestamp(),updatedBy:username}
      if(isFinalRow){
        const diffs=diffRecordFields(
          {date:existingData.date,pid:existingData.pid,activity:existingData.activity,actualAreaHa:existingData.actualAreaHa,notes:existingData.notes},
          {date:nextPayload.date,pid:nextPayload.pid,activity:nextPayload.activity,actualAreaHa:nextPayload.actualAreaHa,notes:nextPayload.notes},
        )
        if(diffs.length)await logFinalRecordChanges(user,{tabel:'daily_reports',idRekaman:persistedEdit.id,alasan:editReason,diffs})
      }
      await setDoc(doc(db,'daily_reports',persistedEdit.id),nextPayload,{merge:true})
      const savedId=persistedEdit.actualReportId;setPersistedEdit(null);setState(current=>({...current,active:blankWork(),editingId:''}));showSaveFeedback('Actual '+savedId+' berhasil diperbarui. Actual ID tetap, jejak audit tercatat, dan PID mengikuti Daily Plan terpilih.')
      await load(state.date);onSaved?.()
    }catch(err){showSaveFeedback(err instanceof Error?err.message:'Actual gagal diperbarui.')}finally{setBusy(false)}
  }

  function saveInline(event:FormEvent){
    event.preventDefault()
    void saveAll([activeInfo],true)
  }

  async function saveAll(infos=draftInfos, saveActive=false){
    if(!infos.length){showSaveFeedback('Belum ada Draft Actual yang akan disimpan. Klik Simpan ke Draft terlebih dahulu.');return}
    for(const info of infos){const error=validateInfo(info);if(error){showSaveFeedback(error);return}}
    const over=infos.filter(info=>info.area>info.remaining+0.0001)
    if(over.length&&!window.confirm(over.length+' Actual melebihi sisa Daily Plan. Tetap simpan?'))return
    const keys=new Set<string>(),duplicates=infos.filter(info=>{const key=info.selected?.dailyPlanId||'';if(!key)return false;if(keys.has(key))return true;keys.add(key);return false})
    if(duplicates.length&&!window.confirm('Ada Daily Plan yang dipilih lebih dari sekali dalam Draft Actual. Tetap simpan sebagai record terpisah?'))return
    if(!navigator.onLine){
      const prefix='AR-'+state.date.replaceAll('-','')+'-'
      let seq=actuals.map(r=>r.actualReportId.startsWith(prefix)?Number(r.actualReportId.slice(prefix.length)):0).filter(Number.isFinite).reduce((m,x)=>Math.max(m,x),0)
      const usernameFallback=user.username||user.fullName||'user'
      const queuedRows:QueuedPlanRow[]=[]
      const createdOffline:ActualRef[]=[]
      for(const info of infos){
        const selected=info.selected!;seq++;const actualReportId=prefix+String(seq).padStart(4,'0')
        const planningOrder=saveActive?actuals.length+seq:state.works.findIndex(work=>work.id===info.work.id)+1
        queuedRows.push({
          docId:actualReportId,
          payload:{actualReportId,workGroupId:info.work.id,planningOrder,dailySourcePlanIdRaw:selected.dailyPlanId,sourceType:selected.sourceType||'MONTHLY',dailyPlanId:selected.dailyPlanId,dailyLinkStatus:'LINKED',monthlyPlanLineId:selected.monthlyPlanLineId,monthlyLinkStatus:selected.monthlyPlanLineId?'LINKED':'NOT_APPLICABLE',date:state.date,year:Number(state.date.slice(0,4)),monthKey:state.date.slice(0,7),...actualShiftSnapshot(selected,info.work.shift||selected.shift),activity:selected.activity,description:selected.description,paddockRaw:selected.pid,pid:selected.pid,actualAreaHa:info.area,areaUnit:'Ha',manpower:planNum(info.work.manpower),unitName:info.work.unitName,unitReady:planNum(info.work.unitReady),unitStandby:planNum(info.work.unitStandby),unitBreakdown:planNum(info.work.unitBreakdown),foreman:state.foreman,assistant:info.work.assistant||'',notes:info.work.notes,materials:info.materials,plannedDailyAreaHa:selected.areaHa,dailyVarianceHa:selected.areaHa-info.area,companyCode:selected.companyCode,farm:selected.farm,masterPending:false,sourceOrigin:'WEB',lastModifiedSource:'WEB',status:'final',finalized:true,deleted:false,createdBy:usernameFallback,updatedBy:usernameFallback},
        })
        createdOffline.push({id:actualReportId,actualReportId,dailyPlanId:selected.dailyPlanId,date:state.date,actualAreaHa:info.area,planningOrder,workGroupId:info.work.id})
      }
      queueActualPlanBatchOffline(user,state.date,queuedRows)
      setActuals(rows=>[...rows,...createdOffline])
      if(!saveActive)clearPlanDraft(draftKey)
      setState(current=>({...current,active:blankWork(),works:saveActive?current.works:[],editingId:''}))
      showSaveFeedback(`Offline: ${queuedRows.length} Actual Plan masuk antrean kirim otomatis dan akan terkirim saat sinyal kembali.`)
      return
    }
    setBusy(true);showSaveFeedback('Menyimpan '+infos.length+' Actual…')
    try{
      const{db,username}=await writer(user),existingSnap=await getPlanDocsWithCache(fsQuery(collection(db,'daily_reports'),where('date','==',state.date))),prefix='AR-'+state.date.replaceAll('-','')+'-'
      await checkDailyStillActive(db,infos)
      let seq=existingSnap.docs.map(item=>{const r=item.data() as Record<string,unknown>,id=planText(r.actualReportId||item.id);return id.startsWith(prefix)?Number(id.slice(prefix.length)):0}).filter(Number.isFinite).reduce((m,x)=>Math.max(m,x),0)
      const batch=writeBatch(db),created:ActualRef[]=[]
      for(const info of infos){
        const selected=info.selected!;seq++;const actualReportId=prefix+String(seq).padStart(4,'0')
        const planningOrder=saveActive?existingSnap.size+1:state.works.findIndex(work=>work.id===info.work.id)+1
        batch.set(doc(db,'daily_reports',actualReportId),{actualReportId,workGroupId:info.work.id,planningOrder,dailySourcePlanIdRaw:selected.dailyPlanId,sourceType:selected.sourceType||'MONTHLY',dailyPlanId:selected.dailyPlanId,dailyLinkStatus:'LINKED',monthlyPlanLineId:selected.monthlyPlanLineId,monthlyLinkStatus:selected.monthlyPlanLineId?'LINKED':'NOT_APPLICABLE',date:state.date,year:Number(state.date.slice(0,4)),monthKey:state.date.slice(0,7),...actualShiftSnapshot(selected,info.work.shift||selected.shift),activity:selected.activity,description:selected.description,paddockRaw:selected.pid,pid:selected.pid,actualAreaHa:info.area,areaUnit:'Ha',manpower:planNum(info.work.manpower),unitName:info.work.unitName,unitReady:planNum(info.work.unitReady),unitStandby:planNum(info.work.unitStandby),unitBreakdown:planNum(info.work.unitBreakdown),foreman:state.foreman,assistant:info.work.assistant||'',notes:info.work.notes,materials:info.materials,plannedDailyAreaHa:selected.areaHa,dailyVarianceHa:selected.areaHa-info.area,companyCode:selected.companyCode,farm:selected.farm,masterPending:false,sourceOrigin:'WEB',lastModifiedSource:'WEB',status:'final',finalized:true,deleted:false,createdAt:serverTimestamp(),createdBy:username,updatedAt:serverTimestamp(),updatedBy:username})
        created.push({id:actualReportId,actualReportId,dailyPlanId:selected.dailyPlanId,date:state.date,actualAreaHa:info.area,planningOrder,workGroupId:info.work.id})
      }
      await batch.commit()
      setActuals(rows=>[...rows,...created])
      if(!saveActive)clearPlanDraft(draftKey)
      setState(current=>({...current,active:blankWork(),works:saveActive?current.works:[],editingId:''}))
      showSaveFeedback(created.length+' Actual berhasil disimpan.')
      onSaved?.()
    }catch(err){showSaveFeedback(err instanceof Error?err.message:'Gagal menyimpan Actual.')}finally{setBusy(false)}
  }

  return <section className="plan-entry-screen daily-mobile-workspace actual-plan-entry">
    {cancelTarget&&<DailyPlanCancellationDialog user={user} target={cancelTarget} onClose={()=>setCancelTarget(null)}
      onSaved={()=>{void load();onSaved?.()}}/>}
    <div className="section-head daily-entry-head">
      <div className="plan-modern-heading">
        <div className="plan-eyebrow-row">
          <span className="plan-eyebrow-pill">{currentSubTab==='review'&&!prefillAsEditor?'VERIFIKASI SEBELUM FINALISASI':'ACTUAL PLAN · INPUT ACTUAL PLAN'}</span>
          {!prefillAsEditor&&<span className="plan-count-badge">{draftInfos.length} draft · {planHa(totals.area)}</span>}
        </div>
        <h2>{currentSubTab==='review'&&!prefillAsEditor?'Periksa Hasil Actual':'Input Actual Plan'}</h2>
      </div>
      <div className="row-actions">
        <YinYangRefreshButton busy={busy} label="Refresh" onClick={()=>void load()}/>
        <button type="button" className="plan-glyph danger" title="Reset draft Actual" aria-label="Reset draft Actual" onClick={clearAll} disabled={busy}><DailyActionIcon name="trash"/></button>
      </div>
    </div>
    {message&&<div ref={saveFeedbackRef} className="alert daily-save-feedback" role="status" aria-live="polite">{message}</div>}

    {!prefillAsEditor&&!activeSection&&<div className="plan-entry-subtabs" role="tablist" aria-label="Submenu Input Actual Plan">
      <button type="button" role="tab" aria-selected={currentSubTab==='entry'} className={currentSubTab==='entry'?'is-active':''} onClick={()=>setEntrySubTab('entry')}>Input Actual Plan</button>
      <button type="button" role="tab" aria-selected={currentSubTab==='review'} className={currentSubTab==='review'?'is-active':''} onClick={()=>setEntrySubTab('review')}>Periksa Hasil Actual ({draftInfos.length})</button>
    </div>}

    <form id="actual-active-form" hidden={!prefillAsEditor&&currentSubTab!=='entry'} onSubmit={persistedEdit?savePersistedEdit:prefillAsEditor&&!state.editingId?saveInline:saveToDraft}
      className="panel plan-section daily-single-form actual-single-form">
      <div className="daily-form-toolbar"><div><span className="eyebrow">{persistedEdit?'EDIT ACTUAL TERSIMPAN':state.editingId?'EDIT DRAFT ACTUAL':'INPUT REALISASI'}</span><h3>{persistedEdit?'Edit Actual Tersimpan':state.editingId?'Edit Draft Actual':'Isi hasil pekerjaan'}</h3></div>
        <div className="daily-form-toolbar-actions"><span className="status-pill">{persistedEdit?'Actual ID tetap':'Draft otomatis'}</span>{(persistedEdit||state.editingId)&&<button type="button" className="plan-secondary-cta" onClick={resetInput}>Batal Edit</button>}</div></div>
      <div className="plan-grid actual-quick-grid">
        {!selectedDate&&<label className="daily-date-field"><span>Tanggal Actual</span><input type="date" value={state.date} onChange={e=>setState(current=>({...current,date:e.target.value}))}/></label>}
        <div className="plan-span-2"><ActualWoSmartSearch rows={woChoices}
          value={state.active.woSearch} selectedId={state.active.dailyId} disabled={busy}
          onQuery={typeWoSearch}
          onSelect={choice=>{const found=daily.find(row=>row.id===choice.id);if(found)chooseWoDaily(found)}}
          onClear={()=>patchActive({woSearch:'',dailyId:'',dailySearch:'',area:''})}/></div>
        <div className="plan-span-2"><details className="actual-legacy-selector"><summary>Pilih Daily / PID tanpa WO (data lama)</summary>
          <label className="daily-activity-field"><span>Daily Plan / PID</span><input list="actual-active-daily-options" value={state.active.dailySearch} onFocus={e=>e.currentTarget.select()} onChange={e=>chooseDailyValue(e.target.value)} placeholder="Ketik PID / Daily ID / kegiatan"/><datalist id="actual-active-daily-options">{activeDailyChoices.map(row=><option key={row.id} value={dailyLabel(row)}/>)}</datalist><small className="plan-search-hint">{activeInfo.selected?'Terpilih: '+dailyLabel(activeInfo.selected):state.active.dailySearch?(activeDailyChoices.length?activeDailyChoices.length+' pilihan aktif':'0 pilihan aktif — Daily yang sudah selesai disembunyikan'):'Ketik PID / Daily ID'}</small></label>
        </details></div>

        {activeInfo.selected&&<div className="plan-span-2 plan-scene-context">
          <strong>{activeInfo.selected.activity}</strong><span>{activeInfo.selected.pid} · Daily {activeInfo.selected.dailyPlanId}</span>
          <span>Rencana {planHa(activeInfo.selected.areaHa)} · Sisa {planHa(activeInfo.remaining)}</span>
        </div>}
        {activeInfo.selected?.cancellation&&<div className="plan-span-2"><DailyCancellationNote cancellation={activeInfo.selected.cancellation}/></div>}
        {activeInfo.selected&&!activeInfo.selected.cancellation&&!persistedEdit&&canEditAccess(user,'data_plan_daily')&&
          <div className="plan-span-2"><button type="button" className="daily-icon-action danger" title="Batalkan kegiatan" aria-label="Batalkan kegiatan"
            disabled={busy} onClick={()=>setCancelTarget(activeInfo.selected)}><DailyActionIcon name="cancel"/></button></div>}

        <label className="daily-pid-area"><span>Luas aktual (Ha)</span><input type="number" min="0" step="0.0001" value={state.active.area}
          onChange={e=>patchActive({area:e.target.value})}/></label>
        <label><span>Jumlah HK</span><input type="number" min="0" step="1" value={state.active.manpower} onChange={e=>patchActive({manpower:e.target.value})}/></label>
      </div>
      <details className="plan-scene-extra"><summary>Shift, unit, personel dan catatan</summary>
        <div className="plan-grid actual-detail-grid">
        <label className="plan-schedule-wide"><span>Shift Aktual</span><select value={state.active.shift||activeInfo.selected?.shift||'1'}
          onChange={e=>patchActive({shift:e.target.value})}><option value="1">Shift 1</option><option value="2">Shift 2</option></select>
          <small>Shift Aktual boleh berbeda dari Shift WO dan Shift Daily.</small></label>

        <label className="plan-schedule-wide"><span>Mandor / Foreman</span><input list="actual-resource-foremen" value={state.foreman} onChange={e=>setState(current=>({...current,foreman:e.target.value}))} placeholder="Ketik nama mandor"/><datalist id="actual-resource-foremen">{resourceForemen.map(x=><option key={x} value={x}/>)}</datalist></label>
          <label className="plan-schedule-wide"><span>Asisten</span><input list="actual-resource-assistants" value={state.active.assistant||''}
            onChange={e=>patchActive({assistant:e.target.value})} placeholder="Cari atau isi"/>
            <datalist id="actual-resource-assistants">{resourceAssistants.map(name=><option key={name} value={name}/>)}</datalist></label>
        <PlannedUnits daily={activeInfo.selected}/>
        <label className="daily-unit-field"><span>Kode / Nama Unit</span><input list="actual-resource-units" value={state.active.unitName} onChange={e=>patchActive({unitName:e.target.value})} placeholder="Ketik S untuk Stool Splitter"/><datalist id="actual-resource-units">{resourceUnits.map(x=><option key={x} value={x}/>)}</datalist></label>
        <label className="daily-status-field ready"><span>Unit Ready</span><input type="number" min="0" step="1" value={state.active.unitReady} onChange={e=>patchActive({unitReady:e.target.value})}/></label>
        <label className="daily-status-field breakdown"><span>Unit Breakdown</span><input type="number" min="0" step="1" value={state.active.unitBreakdown} onChange={e=>patchActive({unitBreakdown:e.target.value})}/></label>
        <label className="daily-status-field standby"><span>Unit Standby</span><input type="number" min="0" step="1" value={state.active.unitStandby} onChange={e=>patchActive({unitStandby:e.target.value})}/></label>
        <label className="plan-span-2 daily-notes-field"><span>Keterangan</span><input value={state.active.notes} onChange={e=>patchActive({notes:e.target.value})} placeholder="Opsional"/></label>
          {activeInfo.selected&&<p className="plan-span-2">Operation Code (otomatis) {activeInfo.selected.operationCode||'—'} · CoA (otomatis) {activeInfo.selected.coaCode||'—'} · Shift WO (rencana) {activeInfo.selected.plannedShift||'—'} · Shift Daily {activeInfo.selected.shift||'—'}</p>}
          {activeInfo.selected&&isActualCrossShift(activeInfo.selected.plannedShift,state.active.shift||activeInfo.selected.shift)&&<div className="plan-span-2 monthly-over-area-note">Lintas shift: WO {activeInfo.selected.plannedShift} → Aktual {state.active.shift||activeInfo.selected.shift}</div>}
        </div>
      </details>
      {activeInfo.materials.length>0&&<details className="plan-scene-extra"><summary>Bahan dan dosis</summary>
      <div className="daily-activity-material-preview"><div className="daily-material-preview-head"><div><span className="eyebrow">BAHAN &amp; DOSIS ACTUAL</span><strong>{activeInfo.selected?.activity||'Pilih Daily Plan terlebih dahulu'}</strong></div>{activeInfo.area>=0&&activeInfo.selected&&<span className="status-pill">{planHa(activeInfo.area)} actual</span>}</div>{activeInfo.materials.length?<div className="daily-material-dose-list">{activeInfo.materials.map(m=><div key={m.material+'|'+m.unit}><span><b>{m.material}</b><small>Dosis {m.dosePerHa.toLocaleString('id-ID',{maximumFractionDigits:4})} {m.unit}/Ha</small></span><strong>Total {m.totalMaterial.toLocaleString('id-ID',{maximumFractionDigits:4})} {m.unit}</strong></div>)}</div>:<div className="daily-material-empty">Pilih Daily Plan untuk melihat estimasi bahan berdasarkan luas actual.</div>}</div>
      </details>}
      <div className="daily-single-form-actions">
        <button type="button" className="plan-secondary-cta ux-bounce-glass" onClick={resetInput}>{persistedEdit||state.editingId?'Batal Edit':'Bersihkan Form'}</button>
        <button type="submit" className="plan-primary-cta ux-bounce-glass" disabled={busy}>
          <DailyActionIcon name="check"/>
          <span>{persistedEdit||prefillAsEditor&&!state.editingId?'✓ Simpan Aktual':state.editingId?'Simpan Perubahan Draft':'＋ Tambah ke Draft Actual'}</span>
        </button>
      </div>
      {!prefillAsEditor&&draftInfos.length>0&&!persistedEdit&&<div className="plan-draft-jump-footer">
        <div>
          <strong>{draftInfos.length} hasil kerja siap diperiksa di Draft Actual</strong>
          <small>Actual {planHa(totals.area)} · Plan {planHa(totals.planned)} · {totals.manpower} HK</small>
        </div>
        <button type="button" className="plan-secondary-cta ux-bounce-glass" onClick={()=>{if(onRequestReviewTab)onRequestReviewTab();else setEntrySubTab('review')}}>Buka Periksa Hasil Actual →</button>
      </div>}
    </form>

    {(!prefillAsEditor||draftInfos.length>0)&&<section className="panel plan-section daily-draft-board" hidden={!prefillAsEditor&&currentSubTab!=='review'}>
      <div className="plan-section-title">
        <div>
          <span className="eyebrow">VERIFIKASI SEBELUM FINALISASI</span>
          <h3>Periksa Hasil Actual</h3>
          <p className="muted">Belum disimpan ke database. Susun urutan, periksa rincian, edit, duplikat, hapus, atau Copy WA sebelum simpan final.</p>
        </div>
        <div className="row-actions plan-review-head-actions">
          <button type="button" className="plan-secondary-cta ux-bounce-glass" onClick={()=>openWaPreview()} disabled={!draftInfos.length}>Preview &amp; Copy WA</button>
          <button type="button" className="plan-danger-cta ux-bounce-glass" onClick={clearAll} disabled={!draftInfos.length||busy}>Hapus Semua</button>
          <button type="button" className="plan-primary-cta ux-bounce-glass" onClick={()=>void saveAll()} disabled={!draftInfos.length||busy}>{busy?'Menyimpan…':'✓ Finalisasi & Simpan Actual'}</button>
        </div>
      </div>
      {!draftInfos.length?<div className="daily-draft-empty">
        <p>Belum ada Draft Actual. Buka sub-menu <strong>Input Actual Plan</strong> lalu klik <strong>＋ Tambah ke Draft Actual</strong>.</p>
        {onRequestEntryTab&&<button type="button" className="plan-secondary-cta ux-bounce-glass" onClick={onRequestEntryTab}>← Kembali ke Input Actual Plan</button>}
      </div>:<>
        <div className="plan-summary-grid daily-draft-summary"><div><span>Record</span><strong>{totals.records}</strong></div><div><span>Plan Harian</span><strong>{planHa(totals.planned)}</strong></div><div><span>Actual</span><strong>{planHa(totals.area)}</strong></div><div><span>Total HK</span><strong>{totals.manpower}</strong></div><div><span>Ready / BD / SB</span><strong>{totals.ready} / {totals.breakdown} / {totals.standby}</strong></div></div>
        {totalMaterials.length>0&&<div className="plan-material-summary">{totalMaterials.map(m=><span key={m.material+'|'+m.unit}>{m.material}<strong>{m.totalMaterial.toLocaleString('id-ID',{maximumFractionDigits:4})} {m.unit}</strong></span>)}</div>}
        <div className="daily-draft-shifts">{shifts.map(shift=><section key={shift} className="daily-draft-shift"><div className="daily-draft-shift-title"><strong>SHIFT {shift}</strong><span>{draftInfos.filter(info=>(info.work.shift||info.selected?.shift||'-')===shift).length} actual</span></div><div className="daily-draft-card-list">{draftInfos.filter(info=>(info.work.shift||info.selected?.shift||'-')===shift).map((info,index)=>{const globalIndex=draftInfos.findIndex(x=>x.work.id===info.work.id);const isOpen=expandedDraftIds[info.work.id]!==false;return <article className={'daily-draft-card '+(draggingId===info.work.id?'is-dragging':'')} key={info.work.id} draggable onDragStart={()=>setDraggingId(info.work.id)} onDragEnd={()=>setDraggingId('')} onDragOver={e=>e.preventDefault()} onDrop={()=>dropDraft(info.work.id)}><div className="daily-draft-card-head"><div className="daily-draft-title-row"><span className="daily-drag-handle" title="Geser untuk mengubah urutan">☰</span><div><span className="eyebrow"># {index+1} · ACTUAL</span><h4>{info.selected?.activity||'-'} <small>({planHa(info.area)})</small></h4></div></div><div className="daily-order-actions" aria-label="Aksi draft Actual"><button type="button" className="daily-draft-pill-btn ux-bounce-glass" onClick={()=>setDetailWorkId(info.work.id)}>Buka Rincian</button><button type="button" className="daily-draft-pill-btn ux-bounce-glass" onClick={()=>toggleDraftExpanded(info.work.id)}>{isOpen?'Tutup ▲':'Detail ▼'}</button><button type="button" className="daily-icon-action" title="Naik" aria-label="Naik" onClick={()=>moveDraft(info.work.id,-1)} disabled={globalIndex===0}><DailyActionIcon name="up"/></button><button type="button" className="daily-icon-action" title="Turun" aria-label="Turun" onClick={()=>moveDraft(info.work.id,1)} disabled={globalIndex===draftInfos.length-1}><DailyActionIcon name="down"/></button><button type="button" className="daily-icon-action wa" title="Preview & Copy ke WhatsApp" aria-label="Preview & Copy ke WhatsApp" onClick={()=>openWaPreview([info])}><DailyActionIcon name="wa"/></button><button type="button" className="daily-icon-action" title="Duplikat" aria-label="Duplikat" onClick={()=>duplicateDraft(info.work)}><DailyActionIcon name="copy"/></button><button type="button" className="daily-icon-action" title="Edit" aria-label="Edit" onClick={()=>editDraft(info.work)}><DailyActionIcon name="edit"/></button><button type="button" className="daily-icon-action danger" title="Hapus" aria-label="Hapus" onClick={()=>deleteDraft(info.work.id)}><DailyActionIcon name="trash"/></button></div></div>{isOpen&&<><div className="daily-draft-pids"><span>📍 {info.selected?.pid||'-'} <b>{planHa(info.area)}</b></span>{info.selected?.woNumber&&<small>WO <b>{info.selected.woNumber}</b> · Operation {info.selected.operationCode||'-'} · CoA {info.selected.coaCode||'-'} · Shift WO {info.selected.plannedShift||'-'} → Aktual {info.work.shift||info.selected.shift}</small>}</div><div className="daily-draft-details"><span>👷 Mandor <b>{state.foreman||'-'}</b></span><span>👤 Asisten <b>{info.work.assistant||'-'}</b></span><span>HK <b>{planNum(info.work.manpower)}</b></span><span>🚜 Alat <b>{info.work.unitName||'-'}</b></span><span>⚙️ 🟢{planNum(info.work.unitReady)} · 🔴{planNum(info.work.unitBreakdown)} · 🟡{planNum(info.work.unitStandby)}</span></div><PlannedUnits daily={info.selected}/>{info.materials.length>0&&<div className="daily-draft-materials">{info.materials.map(m=><span key={m.material+'|'+m.unit}><b>{m.material}</b> · {m.dosePerHa} {m.unit}/Ha · Tot {m.totalMaterial.toLocaleString('id-ID',{maximumFractionDigits:4})} {m.unit}</span>)}</div>}{info.work.notes&&<div className="daily-draft-note">ℹ️ {info.work.notes}</div>}</>}</article>})}</div></section>)}</div>
      </>}
    </section>}

    {waPreviewText&&(()=>{const waShare=buildSafeWhatsAppShare(waPreviewText);const closeWa=()=>{setWaPreviewText('');setWaCopiedHint('')};return <div className="plan-glass-modal-backdrop" role="dialog" aria-modal="true" aria-label="Preview Pesan WhatsApp Actual Plan" onClick={closeWa}>
      <div className="plan-glass-modal-card" onClick={e=>e.stopPropagation()}>
        <div className="plan-glass-modal-head"><div><span className="eyebrow">FORMAT SIAP KIRIM WHATSAPP</span><h4>Preview Pesan Actual Plan</h4></div><button type="button" className="daily-icon-action" aria-label="Tutup" onClick={closeWa}>×</button></div>
        {waShare.isLong&&<div className="alert" style={{marginBottom:10}}>{buildLongWhatsAppNotice('Actual Plan',waShare.charCount)}</div>}
        {waCopiedHint&&<div className="plan-wa-copied-hint" role="status">{waCopiedHint}</div>}
        <textarea id="actual-wa-preview-box" className="plan-glass-wa-textarea" rows={18} value={waPreviewText} onChange={e=>{setWaPreviewText(e.target.value);setWaCopiedHint('')}}/>
        <div className="plan-glass-modal-foot">
          <a href={waShare.url} target="_blank" rel="noopener noreferrer" className="daily-draft-pill-btn" onClick={waShare.isLong?()=>void copyWaFromModal(true):undefined}>{waShare.isLong?'Salin & Buka WhatsApp ↗':'Buka WhatsApp ↗'}</a>
          <div className="row-actions"><button type="button" onClick={closeWa}>Tutup</button><button type="button" className="primary" onClick={()=>void copyWaFromModal(false)}>Salin Teks WA</button></div>
        </div>
      </div>
    </div>})()}

    {(()=>{const detailInfo=draftInfos.find(x=>x.work.id===detailWorkId);if(!detailInfo)return null;return <div className="plan-glass-modal-backdrop" role="dialog" aria-modal="true" aria-label="Rincian Hasil Input Actual Plan" onClick={()=>setDetailWorkId('')}>
      <div className="plan-glass-modal-card" onClick={e=>e.stopPropagation()}>
        <div className="plan-glass-modal-head"><div><span className="eyebrow">RINCIAN ACTUAL · SHIFT {detailInfo.work.shift||detailInfo.selected?.shift||'-'}</span><h4>{detailInfo.selected?.activity||'-'} ({planHa(detailInfo.area)})</h4></div><button type="button" className="daily-icon-action" aria-label="Tutup" onClick={()=>setDetailWorkId('')}>×</button></div>
        <div className="plan-glass-detail-grid">
          <div><span>Tanggal</span><strong>{state.date}</strong></div>
          <div><span>PID / WO</span><strong>{detailInfo.selected?.pid||'-'} {detailInfo.selected?.woNumber?'· WO '+detailInfo.selected.woNumber:''}</strong></div>
          <div><span>Plan vs Actual</span><strong>{planHa(detailInfo.selected?.areaHa||0)} → {planHa(detailInfo.area)}</strong></div>
          <div><span>Mandor / Asisten</span><strong>{state.foreman||'-'} / {detailInfo.work.assistant||'-'}</strong></div>
          <div><span>HK / Unit</span><strong>{planNum(detailInfo.work.manpower)} HK · {detailInfo.work.unitName||'-'}</strong></div>
          <div><span>Ready / BD / SB</span><strong>🟢{planNum(detailInfo.work.unitReady)} · 🔴{planNum(detailInfo.work.unitBreakdown)} · 🟡{planNum(detailInfo.work.unitStandby)}</strong></div>
        </div>
        {detailInfo.materials.length>0&&<div className="daily-draft-materials">{detailInfo.materials.map(m=><span key={m.material+'|'+m.unit}><b>{m.material}</b> · {m.dosePerHa} {m.unit}/Ha · Tot {m.totalMaterial.toLocaleString('id-ID',{maximumFractionDigits:4})} {m.unit}</span>)}</div>}
        {detailInfo.work.notes&&<div className="daily-draft-note">ℹ️ {detailInfo.work.notes}</div>}
        <div className="plan-glass-modal-foot">
          <button type="button" className="daily-draft-pill-btn" onClick={()=>{setDetailWorkId('');openWaPreview([detailInfo])}}>Preview &amp; Copy WA</button>
          <div className="row-actions"><button type="button" onClick={()=>{setDetailWorkId('');editDraft(detailInfo.work)}}>Edit</button><button type="button" className="primary" onClick={()=>setDetailWorkId('')}>Tutup</button></div>
        </div>
      </div>
    </div>})()}
  </section>
}