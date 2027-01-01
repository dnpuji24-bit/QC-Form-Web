import { Button, Input } from 'antd'
import { getUserProfileDoc } from './userRepository'
import { FormEvent, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { collection, doc, getDocs, query as fsQuery, serverTimestamp, setDoc, where, writeBatch } from 'firebase/firestore'
import { firebaseAuth, firebaseAuthPersistenceReady, firestoreDb } from './firebase'
import type { User } from './types'
import { canEditAccess } from './accessControl'
import YinYangRefreshButton from './YinYangRefreshButton'
import ExcelExportMenu from './components/ExcelExportMenu'
import { SCHEMA_MONTHLY_PLAN, logExcelExchangeAudit } from './excelExchange'
import { archiveExcelToPrivateStorage } from './qcExcelStorageClient'
import { recordSoftDelete } from './finalRecordGovernance'
import { TableSkeletonRows } from './components/TableSkeletonRows'
import { TablePaginationFooter } from './components/TablePaginationFooter'
import { SoftDeleteRestorePanel } from './components/SoftDeleteRestorePanel'
import { useDebouncedValue } from './hooks/useDebouncedValue'
import { useProgressiveRows } from './hooks/useProgressiveRows'
import {
  arePlanComponentsEqual,
  buildMaterialsPreviewForArea,
  buildMonthlyActivityPatch,
  formatMonthlyCascadeSummary,
  hasMonthlyActivityChange,
  isValidMonthlyWo,
  normalizeMonthlyWo,
  normalizePlanComponents,
  type MonthlyPlanComponentItem,
} from './monthlyWoRename.mjs'
import { executeMonthlyWoCascade, previewMonthlyWoCascade, type WoCascadePreview } from './monthlyWoCascadeFirestore'
import { resolveActualQuantity } from './bkmActualSync.mjs'
import { ACTIVITY_COA_COLLECTION, parseCoaActivity, type CoaActivity } from './MasterActivityCatalogPanel'
import { findCatalogForValidation } from './activityCatalogModel'
import MonthlyActivitySmartSearch from './MonthlyActivitySmartSearch'
import type { MonthlyActivityChoice } from './monthlyActivitySearch'
import { compareWeekCodes, getWeekRange, isValidWeekCode, mergeWeekCodesForMonth } from './planWeekCore.mjs'
import { loadMonthWeekConfig, useMonthWeekConfig } from './planWeekStore'
import { getCachedMasterCollection } from './masterDataCache'
import {
  MIN_CROSS_MONTH_SEARCH_CHARS,
  canRunCrossMonthSearch,
  isCatalogFresh,
  selectHydrationPlanIds,
} from './monthlySearchCore.mjs'

type Props={user:User;selectedMonth?:string;selectedWeek?:string;compact?:boolean;refreshKey?:number;onSummaryChange?:(summary:{monthTotal:number;filteredCount:number;busy:boolean})=>void;onOpenDailyPlan?:(request:{date:string;monthlyPlanLineId:string;pid:string})=>void;onOpenActualSource?:(request:{monthlyPlanLineId:string;actualReportIds:string[];label:string})=>void}
type PlanMaterialItem={material:string;dosePerHa:number;unit:string;totalMaterial:number}
type EditMasterActivity={id:string;activityCode:string;description:string;activity:string;coaCode:string;catalogActivityId:string;type:string;activityCategory:string;companyScope:string;active:boolean;components:MonthlyPlanComponentItem[]}
type EditMasterMaterial={materialName:string;activeIngredient:string;unit:string;active:boolean}
type EditMaterialDraft={key:string;label:string;material:string;dosePerHa:string;unit:string}
type PlanRow={id:string;planLineId:string;woNumber:string;coaCode:string;operationCode:string;department:string;activityCode:string;masterActivityId:string;catalogActivityId:string;plannedShift:string;plannedDate:string;year:number;monthKey:string;monthLabel:string;week:string;inputDate:string;startDate:string;endDate:string;companyCode:string;farm:string;pid:string;outsidePaddock:boolean;description:string;activity:string;targetAreaHa:number;sourceActualAreaHa:number;sourceBalanceHa:number;manualActualAreaHa:number;manualProgressNote:string;variety:string;masterVariety:string;sourceStatus:string;storedStatus:string;stage:string;notes:string;type:string;activityCategory:string;lastModifiedSource:string;cancelled:boolean;cancelReason:string;finished:boolean;finishReason:string;createdAt:string;updatedAt:string;componentsSnapshot:MonthlyPlanComponentItem[];materialsPreview:PlanMaterialItem[]}
type DailyRef={id:string;dailyPlanId:string;monthlyPlanLineId:string;date:string;shift:string;foreman:string;pid:string;activity:string;description:string;areaHa:number}
type ActualRef={id:string;monthlyPlanLineId:string;actualAreaHa:number;date:string;dailyPlanId:string;pid:string;activity:string;description:string;sourceOrigin:string;lastModifiedSource:string;qcFormType:string;qcRecordId:string;foreman:string;inputtedBy:string}
type ImportLog={id:string;sourceFileName:string;total:number;created:number;updated:number;unchanged:number;protected:number;warnings:number;errors:number;importedBy:string;importedAt:string}
type ViewRow=PlanRow&{scheduledAreaHa:number;unallocatedAreaHa:number;linkedActualAreaHa:number;systemActualAreaHa:number;systemBalanceHa:number;progressPct:number;systemStatus:string;isCancelled:boolean;isFinished:boolean}

function text(value:unknown){return value===null||value===undefined?'':String(value).trim()}
function num(value:unknown){const n=Number(value||0);return Number.isFinite(n)?n:0}
function decimalInputNum(value:unknown){const n=Number(String(value??'').replace(',','.').trim());return Number.isFinite(n)?n:0}
function searchKey(value:unknown){return text(value).toLowerCase().replace(/[^a-z0-9]/g,'')}
function shortDate(value:string){if(!value)return'-';const d=new Date(value+'T00:00:00');return Number.isNaN(d.getTime())?value:d.toLocaleDateString('id-ID',{day:'2-digit',month:'short',year:'numeric'})}
function dateValue(value:unknown){if(!value)return'';if(typeof value==='string')return value;if(typeof value==='object'&&value!==null&&'toDate' in value&&typeof (value as {toDate?:unknown}).toDate==='function'){try{return((value as {toDate:()=>Date}).toDate()).toISOString()}catch{return''}}return''}
function makeEditMaterialKey(){return'mat_'+Date.now().toString(36)+'_'+Math.random().toString(36).slice(2,7)}
function parsePlanMaterials(data:Record<string,unknown>,targetAreaHa:number):PlanMaterialItem[]{
  const preview=Array.isArray(data.materialsPreview)?data.materialsPreview:[]
  if(preview.length){
    return preview.map(raw=>{
      const m=(raw||{}) as Record<string,unknown>
      return{material:text(m.material||m.activeIngredient||m.name),dosePerHa:num(m.dosePerHa??m.dose),unit:text(m.unit||m.uom||m.doseUnit),totalMaterial:num(m.totalMaterial??m.total)}
    }).filter(m=>Boolean(m.material))
  }
  const comps=Array.isArray(data.componentsSnapshot)?data.componentsSnapshot:[]
  if(comps.length){
    return comps.map(raw=>{
      const c=(raw||{}) as Record<string,unknown>,dose=num(c.dosePerHa??c.dose??c.dosage)
      return{material:text(c.activeIngredient||c.material||c.label||c.name),dosePerHa:dose,unit:text(c.unit||c.uom),totalMaterial:Number((dose*targetAreaHa).toFixed(4))}
    }).filter(m=>Boolean(m.material))
  }
  return []
}
function rowFromData(id:string,data:Record<string,unknown>):PlanRow{const targetAreaHa=num(data.targetAreaHa);const rawComponents=Array.isArray(data.componentsSnapshot)?data.componentsSnapshot:[];const componentsSnapshot=normalizePlanComponents(rawComponents);return{id,planLineId:text(data.planLineId||data.planCode||id),woNumber:text(data.woNumber),coaCode:text(data.coaCode),operationCode:text(data.operationCode),department:text(data.department),activityCode:text(data.activityCode),masterActivityId:text(data.masterActivityId),catalogActivityId:text(data.catalogActivityId),plannedShift:text(data.plannedShift),plannedDate:text(data.plannedDate),year:num(data.year),monthKey:text(data.monthKey||data.month),monthLabel:text(data.monthLabel),week:text(data.week),inputDate:text(data.inputDate),startDate:text(data.startDate),endDate:text(data.endDate),companyCode:text(data.companyCode).toUpperCase(),farm:text(data.farm),pid:text(data.pid),outsidePaddock:data.outsidePaddock===true||data.masterPending===true,description:text(data.description),activity:text(data.activity),targetAreaHa,sourceActualAreaHa:num(data.actualAreaHa),sourceBalanceHa:num(data.balanceHa),manualActualAreaHa:num(data.manualActualAreaHa),manualProgressNote:text(data.manualProgressNote),variety:text(data.variety),masterVariety:text(data.masterVariety),sourceStatus:text(data.sourceStatus),storedStatus:text(data.status),stage:text(data.stage),notes:text(data.notes),type:text(data.type),activityCategory:text(data.activityCategory),lastModifiedSource:text(data.lastModifiedSource),cancelled:data.cancelled===true,cancelReason:text(data.cancelReason),finished:data.finished===true||text(data.sourceStatus).toUpperCase()==='FINISHED',finishReason:text(data.finishReason),createdAt:dateValue(data.createdAt),updatedAt:dateValue(data.updatedAt),componentsSnapshot,materialsPreview:parsePlanMaterials(data,targetAreaHa)}}
function logFromData(id:string,data:Record<string,unknown>):ImportLog{return{id,sourceFileName:text(data.sourceFileName),total:num(data.total),created:num(data.created),updated:num(data.updated),unchanged:num(data.unchanged),protected:num(data.protected),warnings:num(data.warnings),errors:num(data.errors),importedBy:text(data.importedBy),importedAt:dateValue(data.importedAt)}}
function formatHa(value:number,digits=2){return new Intl.NumberFormat('id-ID',{minimumFractionDigits:digits,maximumFractionDigits:digits}).format(value)+' Ha'}
function formatQty(value:number){return new Intl.NumberFormat('id-ID',{minimumFractionDigits:0,maximumFractionDigits:4}).format(value)}
function formatPct(value:number){return new Intl.NumberFormat('id-ID',{minimumFractionDigits:0,maximumFractionDigits:1}).format(value)+'%'}
function formatDateTime(value:string){if(!value)return'-';const d=new Date(value);return Number.isNaN(d.getTime())?value:d.toLocaleString('id-ID',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'})}
function actualRefFromData(id:string,data:Record<string,unknown>):ActualRef{return{id,monthlyPlanLineId:text(data.monthlyPlanLineId),actualAreaHa:resolveActualQuantity(data).areaHa,date:text(data.date),dailyPlanId:text(data.dailyPlanId||data.dailySourcePlanIdRaw),pid:text(data.pid||data.paddockRaw).toUpperCase(),activity:text(data.activity),description:text(data.description||data.activity),sourceOrigin:text(data.sourceOrigin).toUpperCase(),lastModifiedSource:text(data.lastModifiedSource).toUpperCase(),qcFormType:text(data.qcFormType).toLowerCase(),qcRecordId:text(data.qcRecordId),foreman:text(data.foreman),inputtedBy:text(data.inputtedBy)}}
function actualSourceLabel(row:ActualRef){if(row.sourceOrigin==='BKM'||row.lastModifiedSource==='BKM')return'Rekap BKM';if(row.sourceOrigin==='QC'||row.qcRecordId){if(row.qcFormType==='spray')return'QC Spray';if(row.qcFormType==='fertilizer')return'QC Fertilizer';return'Form QC'}if(row.sourceOrigin==='IMPORT'||row.lastModifiedSource==='IMPORT')return'Import Actual';if(row.sourceOrigin==='WEB'||row.lastModifiedSource==='WEB')return'Actual Web';return'Actual Plan'}
function planLinkKey(monthlyPlanLineId:string,pid:string){return searchKey(monthlyPlanLineId)+'|'+searchKey(pid)}
function samePlanIdentity(plan:PlanRow,item:{monthlyPlanLineId:string;pid:string;activity?:string;description?:string},siblings:PlanRow[]){
  if(planLinkKey(plan.planLineId,plan.pid)!==planLinkKey(item.monthlyPlanLineId,item.pid))return false
  const sameBase=siblings.filter(row=>planLinkKey(row.planLineId,row.pid)===planLinkKey(plan.planLineId,plan.pid))
  if(sameBase.length<=1)return true
  const planLabel=searchKey(plan.description||plan.activity),itemLabel=searchKey(item.description||item.activity)
  return Boolean(planLabel&&itemLabel&&planLabel===itemLabel)
}
function isCancelled(row:PlanRow){return row.cancelled||row.sourceStatus.toUpperCase().includes('CANCEL')}
function isFinished(row:PlanRow){return row.finished||row.sourceStatus.toUpperCase()==='FINISHED'}
function autoStatus(row:PlanRow,actual:number){if(isCancelled(row)||isFinished(row))return'DONE';if(actual<=0)return'PLANNED';if(actual<row.targetAreaHa-0.0001)return'ON PROGRESS';if(Math.abs(actual-row.targetAreaHa)<=0.0001)return'DONE';return'OVER ACTUAL'}
function MonthlyActionIcon({name}:{name:'edit'|'update'|'finish'|'cancel'|'trash'|'reopen'}){
  if(name==='edit')return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4l10.6-10.6a2.1 2.1 0 0 0-4-4L4 16v4Z"/><path d="m13.8 6.2 4 4"/></svg>
  if(name==='update')return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a9 9 0 1 0 8.5 6"/><path d="M21 3v6h-6"/><path d="M12 7v5l3 2"/></svg>
  if(name==='finish')return <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m8 12 2.5 2.5L16 9"/></svg>
  if(name==='cancel')return <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m9 9 6 6M15 9l-6 6"/></svg>
  if(name==='reopen')return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7v5h5"/><path d="M5.5 12a7 7 0 1 0 2-5"/><path d="M8 4 4 7"/></svg>
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="m6 7 1 13h10l1-13"/><path d="M10 11v5M14 11v5"/></svg>
}
function statusTone(value:string,cancelled=false){if(cancelled)return'cancelled';const status=text(value).toUpperCase();if(status==='DONE')return'done';if(status==='ON PROGRESS')return'progress';if(status==='OVER ACTUAL')return'over';return'planned'}
function ExcelIcon(){return <svg className="monthly-excel-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="5.5" y="3" width="14.5" height="18" rx="2.2" fill="currentColor" opacity=".18"/><path d="M11 6h7v2h-7zm0 4h7v2h-7zm0 4h7v2h-7z" fill="currentColor"/><rect x="2" y="5.5" width="10" height="13" rx="1.8" fill="currentColor"/><path d="m4.6 9 1.45 2.35L7.55 9h1.7l-2.3 3.48L9.4 16H7.62l-1.6-2.46L4.43 16H2.7l2.4-3.52L2.88 9z" fill="#fff"/></svg>}
async function writerContext(appUser:User){const db=firestoreDb,auth=firebaseAuth;if(!db||!auth)throw new Error('Firebase belum tersedia.');await firebaseAuthPersistenceReady;if(typeof auth.authStateReady==='function')await auth.authStateReady();const current=auth.currentUser;if(!current)throw new Error('Sesi Firebase belum aktif. Login ulang lalu coba lagi.');const snap=await getUserProfileDoc(current.uid,{db:db});if(!snap.exists())throw new Error('Profil user tidak ditemukan.');const p=snap.data() as Record<string,unknown>;if(p.active!==true||!canEditAccess(appUser,'data_plan_monthly'))throw new Error('Hak akses Edit Monthly Plan belum diberikan.');return{db,username:text(p.username)||appUser.username}}

const crossMonthCatalogCacheRef: { entry: { loadedAtMs: number; rows: PlanRow[] } | null } = { entry: null }
function invalidateCrossMonthCatalogCache() {
  crossMonthCatalogCacheRef.entry = null
}

export default function MonthlyPlanListPanel({user,selectedMonth,selectedWeek,compact=false,refreshKey=0,onSummaryChange,onOpenDailyPlan,onOpenActualSource}:Props){
  const defaultExportMonth=selectedMonth||new Date().toISOString().slice(0,7)
  const[rows,setRows]=useState<PlanRow[]>([]),[daily,setDaily]=useState<DailyRef[]>([]),[actuals,setActuals]=useState<ActualRef[]>([]),[logs,setLogs]=useState<ImportLog[]>([]),[busy,setBusy]=useState(false),[message,setMessage]=useState('')
  const[month,setMonth]=useState('ALL'),[week,setWeek]=useState('ALL'),[company,setCompany]=useState('ALL'),[farm,setFarm]=useState('ALL'),[status,setStatus]=useState('ALL'),[activityFilter,setActivityFilter]=useState('ALL'),[query,setQuery]=useState('')
  const[editMode,setEditMode]=useState<'details'|'progress'|''>(''),[editingId,setEditingId]=useState('')
  const[editTarget,setEditTarget]=useState(''),[editMonth,setEditMonth]=useState(''),[editVariety,setEditVariety]=useState(''),[editMasterVariety,setEditMasterVariety]=useState(''),[editStage,setEditStage]=useState(''),[editFarm,setEditFarm]=useState(''),[editWeek,setEditWeek]=useState('W1'),[editNotes,setEditNotes]=useState('')
  const[editWo,setEditWo]=useState(''),[applyWoToSiblings,setApplyWoToSiblings]=useState(false),[woPreview,setWoPreview]=useState<WoCascadePreview|null>(null),[woPreviewBusy,setWoPreviewBusy]=useState(false)
  const[editMasterActivityId,setEditMasterActivityId]=useState(''),[editSearchActivityId,setEditSearchActivityId]=useState(''),[editCatalogActivityId,setEditCatalogActivityId]=useState(''),[editActivityCode,setEditActivityCode]=useState(''),[editActivity,setEditActivity]=useState(''),[editDescription,setEditDescription]=useState(''),[editCoaCode,setEditCoaCode]=useState(''),[editOperationCode,setEditOperationCode]=useState(''),[editDepartment,setEditDepartment]=useState(''),[editType,setEditType]=useState(''),[editActivityCategory,setEditActivityCategory]=useState('')
  const[editMaterials,setEditMaterials]=useState<EditMaterialDraft[]>([])
  const[editMastersLoaded,setEditMastersLoaded]=useState(false),[editMastersBusy,setEditMastersBusy]=useState(false),[editMasterActivities,setEditMasterActivities]=useState<EditMasterActivity[]>([]),[editCoaCatalog,setEditCoaCatalog]=useState<CoaActivity[]>([]),[editMasterMaterials,setEditMasterMaterials]=useState<EditMasterMaterial[]>([])
  const[showAllDetails,setShowAllDetails]=useState<boolean>(()=>{try{return localStorage.getItem('qc_monthly_period_show_details_v1')==='1'}catch{return false}})
  const[expandedDetailIds,setExpandedDetailIds]=useState<string[]>([])
  const[activityDrawerOpen,setActivityDrawerOpen]=useState(false)
  const[periodSort,setPeriodSort]=useState<'paddock'|'activity'|'wo'|'recent'>('paddock')
  const[progressManual,setProgressManual]=useState(''),[progressNote,setProgressNote]=useState(''),[expandedDailyPlanId,setExpandedDailyPlanId]=useState('')
  const[exportOpen,setExportOpen]=useState(false),[exporting,setExporting]=useState(false),[exportFrom,setExportFrom]=useState(defaultExportMonth),[exportTo,setExportTo]=useState(defaultExportMonth),[exportWeeks,setExportWeeks]=useState<string[]>([])
  const[sourceCatalog,setSourceCatalog]=useState<PlanRow[]>([]),[sourceSearchLoaded,setSourceSearchLoaded]=useState(false),[sourceSearchBusy,setSourceSearchBusy]=useState(false)
  const[crossMonthMode,setCrossMonthMode]=useState(false)
  const[searchDaily,setSearchDaily]=useState<DailyRef[]>([]),[searchActuals,setSearchActuals]=useState<ActualRef[]>([])
  const hydratedCrossIdsRef=useRef<Set<string>>(new Set())
  const isOwner=user.role==='owner',canWrite=canEditAccess(user,'data_plan_monthly')
  const activeWeekMonth=selectedMonth||(month!=='ALL'?month:defaultExportMonth)
  const { weeks: activeMonthWeeks } = useMonthWeekConfig(activeWeekMonth)
  const { weeks: editMonthWeeks } = useMonthWeekConfig(editMonth||activeWeekMonth)
  const availableFilterWeeks=useMemo(()=>mergeWeekCodesForMonth(activeMonthWeeks,rows.map(r=>r.week).filter(isValidWeekCode)),[activeMonthWeeks,rows])
  const availableEditWeeks=useMemo(()=>mergeWeekCodesForMonth(editMonthWeeks,editWeek?[editWeek]:[]),[editMonthWeeks,editWeek])
  const availableExportWeeks=useMemo(()=>mergeWeekCodesForMonth(activeMonthWeeks,[...rows.map(r=>r.week).filter(isValidWeekCode),...exportWeeks]),[activeMonthWeeks,rows,exportWeeks])

  async function load(){if(!firestoreDb){setMessage('Firestore belum tersedia.');return}const db=firestoreDb;invalidateCrossMonthCatalogCache();hydratedCrossIdsRef.current=new Set();setCrossMonthMode(false);setSourceSearchLoaded(false);setSourceCatalog([]);setSearchDaily([]);setSearchActuals([]);setBusy(true);const monthFilter=selectedMonth||new Date().toISOString().slice(0,7);setMessage('Memuat Monthly '+monthFilter+'…');try{
    const planSnap=await getDocs(fsQuery(collection(db,'monthly_plans'),where('monthKey','==',monthFilter)))
    const next=planSnap.docs.filter(x=>(x.data() as Record<string,unknown>).deleted!==true).map(x=>rowFromData(x.id,x.data() as Record<string,unknown>)).sort((a,b)=>{const aTime=a.createdAt||a.updatedAt||a.inputDate,bTime=b.createdAt||b.updatedAt||b.inputDate;return bTime.localeCompare(aTime)||b.planLineId.localeCompare(a.planLineId,undefined,{numeric:true})||b.pid.localeCompare(a.pid,undefined,{numeric:true})})
    const ids=next.map(x=>x.planLineId).filter(Boolean),dailyDocs:any[]=[],actualDocs:any[]=[]
    for(let i=0;i<ids.length;i+=30){const part=ids.slice(i,i+30);const[d,a]=await Promise.all([getDocs(fsQuery(collection(db,'daily_plans'),where('monthlyPlanLineId','in',part))),getDocs(fsQuery(collection(db,'daily_reports'),where('monthlyPlanLineId','in',part)))]);dailyDocs.push(...d.docs);actualDocs.push(...a.docs)}
    setRows(next);setDaily(dailyDocs.filter(x=>(x.data() as Record<string,unknown>).deleted!==true).map(x=>{const d=x.data() as Record<string,unknown>;return{id:x.id,dailyPlanId:text(d.dailyPlanId||x.id),monthlyPlanLineId:text(d.monthlyPlanLineId),date:text(d.date),shift:text(d.shift),foreman:text(d.foreman),pid:text(d.pid||d.paddockRaw).toUpperCase(),activity:text(d.activity),description:text(d.description||d.activity),areaHa:num(d.areaHa)}}).sort((a,b)=>a.date.localeCompare(b.date)||a.shift.localeCompare(b.shift,undefined,{numeric:true})||a.dailyPlanId.localeCompare(b.dailyPlanId,undefined,{numeric:true})));setActuals(actualDocs.filter(x=>(x.data() as Record<string,unknown>).deleted!==true).map(x=>actualRefFromData(x.id,x.data() as Record<string,unknown>)))
    if(compact)setLogs([]);else{const logSnap=await getDocs(collection(db,'monthly_plan_import_logs'));setLogs(logSnap.docs.map(x=>logFromData(x.id,x.data() as Record<string,unknown>)).sort((a,b)=>b.importedAt.localeCompare(a.importedAt)).slice(0,10))}
    setMessage('Monthly '+monthFilter+': '+next.length+' Plan Line. Actual = Actual Plan terhubung + progress manual/historis.')
  }catch(error){setMessage(error instanceof Error?error.message:'Monthly Plan gagal dimuat.')}finally{setBusy(false)}}
  useEffect(()=>{void load()},[selectedMonth,refreshKey])
  useEffect(()=>{
    if(!exportOpen)return
    const previousOverflow=document.body.style.overflow
    document.body.style.overflow='hidden'
    const handleKey=(event:KeyboardEvent)=>{if(event.key==='Escape'&&!exporting)setExportOpen(false)}
    document.addEventListener('keydown',handleKey)
    return()=>{document.body.style.overflow=previousOverflow;document.removeEventListener('keydown',handleKey)}
  },[exportOpen,exporting])

  const debouncedQuery=useDebouncedValue(query)
  const searchNeedle=searchKey(debouncedQuery)
  const hasSearchText=Boolean(searchNeedle)
  const canCrossMonth=canRunCrossMonthSearch(searchNeedle)
  const searchingSource=crossMonthMode&&canCrossMonth
  useEffect(()=>{if(!hasSearchText&&crossMonthMode)setCrossMonthMode(false)},[hasSearchText,crossMonthMode])
  useEffect(()=>{if(searchingSource&&activityFilter!=='ALL')setActivityFilter('ALL')},[searchingSource])

  async function triggerCrossMonthSearch(){
    if(!canRunCrossMonthSearch(searchKey(query))){
      setMessage(`Ketik minimal ${MIN_CROSS_MONTH_SEARCH_CHARS} karakter sebelum mencari lintas bulan.`)
      return
    }
    if(!firestoreDb){setMessage('Firestore belum tersedia.');return}
    setCrossMonthMode(true)
    const cached=crossMonthCatalogCacheRef.entry
    if(cached&&isCatalogFresh(cached.loadedAtMs)){
      setSourceCatalog(cached.rows)
      setSourceSearchLoaded(true)
      return
    }
    if(sourceSearchLoaded&&sourceCatalog.length)return
    setSourceSearchBusy(true)
    try{
      const snap=await getDocs(collection(firestoreDb,'monthly_plans'))
      const all=snap.docs
        .filter(x=>(x.data() as Record<string,unknown>).deleted!==true)
        .map(x=>rowFromData(x.id,x.data() as Record<string,unknown>))
        .sort((a,b)=>b.monthKey.localeCompare(a.monthKey)||compareWeekCodes(b.week,a.week)||b.planLineId.localeCompare(a.planLineId,undefined,{numeric:true})||b.pid.localeCompare(a.pid,undefined,{numeric:true}))
      crossMonthCatalogCacheRef.entry={loadedAtMs:Date.now(),rows:all}
      setSourceCatalog(all)
      setSourceSearchLoaded(true)
    }catch(error){
      setMessage(error instanceof Error?error.message:'Pencarian lintas bulan Monthly Plan gagal.')
      setCrossMonthMode(false)
    }finally{
      setSourceSearchBusy(false)
    }
  }

  const rowSearchBlob=(row:PlanRow)=>searchKey([row.planLineId,row.woNumber,row.coaCode,row.operationCode,row.department,row.activityCode,row.plannedShift,row.pid,row.description,row.activity,row.variety,row.masterVariety,row.notes,row.cancelReason,row.monthKey,row.week,row.companyCode,row.farm,row.stage,row.type,row.activityCategory].join(' '))
  const sourceMatches=useMemo(()=>searchingSource?sourceCatalog.filter(row=>rowSearchBlob(row).includes(searchNeedle)):[],[sourceCatalog,searchNeedle,searchingSource])

  const effectiveRows=searchingSource?sourceMatches:rows,effectiveDaily=searchingSource?searchDaily:daily,effectiveActuals=searchingSource?searchActuals:actuals
  const viewRows=useMemo<ViewRow[]>(()=>effectiveRows.map(row=>{const scheduledAreaHa=effectiveDaily.filter(item=>samePlanIdentity(row,item,effectiveRows)).reduce((sum,item)=>sum+item.areaHa,0),linkedActualAreaHa=effectiveActuals.filter(item=>samePlanIdentity(row,item,effectiveRows)).reduce((sum,item)=>sum+item.actualAreaHa,0),systemActualAreaHa=linkedActualAreaHa+row.manualActualAreaHa,cancelled=isCancelled(row),finished=isFinished(row),closed=cancelled||finished,unallocatedAreaHa=closed?0:row.targetAreaHa-scheduledAreaHa,systemBalanceHa=closed?0:row.targetAreaHa-systemActualAreaHa,progressPct=cancelled?100:row.targetAreaHa>0?systemActualAreaHa/row.targetAreaHa*100:0;return{...row,scheduledAreaHa,unallocatedAreaHa,linkedActualAreaHa,systemActualAreaHa,systemBalanceHa,progressPct,systemStatus:autoStatus(row,systemActualAreaHa),isCancelled:cancelled,isFinished:finished}}),[effectiveRows,effectiveDaily,effectiveActuals])
  const months=useMemo(()=>[...new Set(viewRows.map(x=>x.monthKey).filter(Boolean))].sort().reverse(),[viewRows])
  const companies=useMemo(()=>[...new Set(viewRows.map(x=>x.companyCode).filter(Boolean))].sort(),[viewRows])
  const farms=useMemo(()=>[...new Set(viewRows.filter(x=>company==='ALL'||x.companyCode===company).map(x=>x.farm).filter(Boolean))].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true})),[viewRows,company])
  const statuses=['PLANNED','ON PROGRESS','DONE','OVER ACTUAL']
  const activeWeek=selectedWeek||week
  const statusCounts=useMemo(()=>{const scope=viewRows.filter(row=>(selectedMonth?row.monthKey===selectedMonth:(month==='ALL'||row.monthKey===month))&&(activeWeek==='ALL'||row.week===activeWeek)&&(company==='ALL'||row.companyCode===company)&&(farm==='ALL'||row.farm===farm));return Object.fromEntries(statuses.map(item=>[item,scope.filter(row=>row.systemStatus===item).length])) as Record<string,number>},[viewRows,selectedMonth,month,activeWeek,company,farm])
  function linkedDailyForRow(row:ViewRow){return effectiveDaily.filter(item=>samePlanIdentity(row,item,effectiveRows))}
  function actualSourceSummary(row:ViewRow){const linked=effectiveActuals.filter(item=>samePlanIdentity(row,item,effectiveRows)),groups=new Map<string,{label:string;area:number;count:number;dates:Set<string>;ids:string[]}>();for(const item of linked){const label=actualSourceLabel(item),current=groups.get(label)||{label,area:0,count:0,dates:new Set<string>(),ids:[]};current.area+=item.actualAreaHa;current.count++;current.ids.push(item.id);if(item.date)current.dates.add(item.date);groups.set(label,current)}const items=[...groups.values()].sort((a,b)=>b.area-a.area);if(row.manualActualAreaHa>0)items.push({label:'Progress Manual',area:row.manualActualAreaHa,count:1,dates:new Set<string>(),ids:[]});return items}
  const scopeRows=useMemo(()=>searchingSource?viewRows:viewRows.filter(row=>(selectedMonth?row.monthKey===selectedMonth:(month==='ALL'||row.monthKey===month))&&(activeWeek==='ALL'||row.week===activeWeek)&&(company==='ALL'||row.companyCode===company)&&(farm==='ALL'||row.farm===farm)&&(status==='ALL'||row.systemStatus===status)&&(!hasSearchText||rowSearchBlob(row).includes(searchNeedle))),[viewRows,searchingSource,selectedMonth,month,activeWeek,company,farm,status,hasSearchText,searchNeedle])
  const activitySummary=useMemo(()=>{const map=new Map<string,{activity:string;count:number;target:number;scheduled:number;actual:number;balance:number}>();for(const row of scopeRows){const activity=text(row.activity||row.description)||'Tanpa Activity',current=map.get(activity)||{activity,count:0,target:0,scheduled:0,actual:0,balance:0};current.count++;current.target+=row.targetAreaHa;current.scheduled+=row.scheduledAreaHa;current.actual+=row.systemActualAreaHa;current.balance+=row.systemBalanceHa;map.set(activity,current)}return[...map.values()].sort((a,b)=>b.target-a.target||a.activity.localeCompare(b.activity,undefined,{numeric:true}))},[scopeRows])
  const filtered=useMemo(()=>searchingSource?scopeRows:scopeRows.filter(row=>activityFilter==='ALL'||text(row.activity||row.description)===activityFilter),[scopeRows,searchingSource,activityFilter])
  const sortedFiltered=useMemo(()=>{
    if(!compact||periodSort==='recent')return filtered
    const list=[...filtered]
    if(periodSort==='paddock')return list.sort((a,b)=>a.pid.localeCompare(b.pid,undefined,{numeric:true})||(a.description||a.activity).localeCompare(b.description||b.activity,'id'))
    if(periodSort==='activity')return list.sort((a,b)=>(a.description||a.activity).localeCompare(b.description||b.activity,'id')||a.pid.localeCompare(b.pid,undefined,{numeric:true}))
    return list.sort((a,b)=>(a.woNumber||'ZZZ').localeCompare(b.woNumber||'ZZZ',undefined,{numeric:true})||a.pid.localeCompare(b.pid,undefined,{numeric:true}))
  },[filtered,compact,periodSort])
  const rowPager=useProgressiveRows(sortedFiltered,{getId:r=>r.id,resetKey:`${selectedMonth||month}|${activeWeek}|${company}|${farm}|${status}|${activityFilter}|${debouncedQuery}|${periodSort}|${crossMonthMode?'X':'L'}`})

  useEffect(()=>{
    if(!searchingSource||!sourceSearchLoaded||!firestoreDb)return
    const missingIds=selectHydrationPlanIds(rowPager.visibleRows,hydratedCrossIdsRef.current)
    if(!missingIds.length)return
    const db=firestoreDb
    let cancelled=false
    const timer=window.setTimeout(()=>{
      setSourceSearchBusy(true)
      void (async()=>{
        const dailyDocs:any[]=[],actualDocs:any[]=[]
        for(let i=0;i<missingIds.length;i+=30){
          const part=missingIds.slice(i,i+30)
          const[d,a]=await Promise.all([
            getDocs(fsQuery(collection(db,'daily_plans'),where('monthlyPlanLineId','in',part))),
            getDocs(fsQuery(collection(db,'daily_reports'),where('monthlyPlanLineId','in',part))),
          ])
          dailyDocs.push(...d.docs);actualDocs.push(...a.docs)
        }
        if(cancelled)return
        missingIds.forEach(id=>hydratedCrossIdsRef.current.add(id))
        const nextDaily=dailyDocs
          .filter(x=>(x.data() as Record<string,unknown>).deleted!==true)
          .map(x=>{const d=x.data() as Record<string,unknown>;return{id:x.id,dailyPlanId:text(d.dailyPlanId||x.id),monthlyPlanLineId:text(d.monthlyPlanLineId),date:text(d.date),shift:text(d.shift),foreman:text(d.foreman),pid:text(d.pid||d.paddockRaw).toUpperCase(),activity:text(d.activity),description:text(d.description||d.activity),areaHa:num(d.areaHa)}})
        const nextActual=actualDocs
          .filter(x=>(x.data() as Record<string,unknown>).deleted!==true)
          .map(x=>actualRefFromData(x.id,x.data() as Record<string,unknown>))
        setSearchDaily(prev=>{
          const merged=new Map(prev.map(item=>[item.id,item]))
          nextDaily.forEach(item=>merged.set(item.id,item))
          return[...merged.values()].sort((a,b)=>a.date.localeCompare(b.date)||a.shift.localeCompare(b.shift,undefined,{numeric:true})||a.dailyPlanId.localeCompare(b.dailyPlanId,undefined,{numeric:true}))
        })
        setSearchActuals(prev=>{
          const merged=new Map(prev.map(item=>[item.id,item]))
          nextActual.forEach(item=>merged.set(item.id,item))
          return[...merged.values()]
        })
      })().catch(error=>{if(!cancelled)setMessage(error instanceof Error?error.message:'Data Daily/Actual untuk hasil pencarian gagal dimuat.')}).finally(()=>{if(!cancelled)setSourceSearchBusy(false)})
    },120)
    return()=>{cancelled=true;window.clearTimeout(timer)}
  },[searchingSource,sourceSearchLoaded,rowPager.visibleRows])
  function toggleGlobalDetails(next:boolean){
    setShowAllDetails(next)
    setExpandedDetailIds([])
    try{localStorage.setItem('qc_monthly_period_show_details_v1',next?'1':'0')}catch{}
  }
  function toggleRowDetail(id:string){
    if(showAllDetails){
      const allOther=rowPager.visibleRows.map(r=>r.id).filter(rid=>rid!==id)
      setShowAllDetails(false)
      try{localStorage.setItem('qc_monthly_period_show_details_v1','0')}catch{}
      setExpandedDetailIds(allOther)
      return
    }
    setExpandedDetailIds(curr=>curr.includes(id)?curr.filter(x=>x!==id):[...curr,id])
  }
  const totals=useMemo(()=>filtered.reduce((acc,row)=>({target:acc.target+row.targetAreaHa,scheduled:acc.scheduled+row.scheduledAreaHa,unallocated:acc.unallocated+row.unallocatedAreaHa,actual:acc.actual+row.systemActualAreaHa,balance:acc.balance+row.systemBalanceHa}),{target:0,scheduled:0,unallocated:0,actual:0,balance:0}),[filtered])
  const scopeTotals=useMemo(()=>scopeRows.reduce((acc,row)=>({target:acc.target+row.targetAreaHa,scheduled:acc.scheduled+row.scheduledAreaHa,actual:acc.actual+row.systemActualAreaHa,balance:acc.balance+row.systemBalanceHa}),{target:0,scheduled:0,actual:0,balance:0}),[scopeRows])
  useEffect(()=>{if(compact)onSummaryChange?.({monthTotal:rows.length,filteredCount:filtered.length,busy})},[compact,onSummaryChange,rows.length,filtered.length,busy])
  const hasActiveFilter=month!=='ALL'||week!=='ALL'||company!=='ALL'||farm!=='ALL'||status!=='ALL'||activityFilter!=='ALL'||query.trim()!==''
  const editing=viewRows.find(row=>row.id===editingId)||null

  function draftMaterialsFromRow(row:ViewRow):EditMaterialDraft[]{
    if(row.componentsSnapshot.length){
      return row.componentsSnapshot.map(c=>({key:makeEditMaterialKey(),label:c.label||'',material:c.activeIngredient||c.material,dosePerHa:String(c.dosePerHa),unit:c.unit||''}))
    }
    if(row.materialsPreview.length){
      return row.materialsPreview.map(m=>({key:makeEditMaterialKey(),label:'',material:m.material,dosePerHa:String(m.dosePerHa),unit:m.unit||''}))
    }
    return []
  }

  function startDetails(row:ViewRow){
    setEditingId(row.id)
    setEditMode('details')
    setEditWo(row.woNumber)
    setApplyWoToSiblings(Boolean(normalizeMonthlyWo(row.woNumber)))
    setWoPreview(null)
    setEditTarget(String(row.targetAreaHa))
    setEditMonth(row.monthKey)
    setEditVariety(row.variety)
    setEditMasterVariety(row.masterVariety)
    setEditStage(row.stage)
    setEditFarm(row.farm)
    setEditWeek(row.week||'W1')
    setEditNotes(row.notes)
    setEditMasterActivityId(row.masterActivityId)
    setEditCatalogActivityId(row.catalogActivityId)
    setEditActivityCode(row.activityCode)
    setEditActivity(row.activity||row.description)
    setEditDescription(row.description||row.activity)
    setEditCoaCode(row.coaCode)
    setEditOperationCode(row.operationCode)
    setEditDepartment(row.department)
    setEditType(row.type)
    setEditActivityCategory(row.activityCategory)
    setEditMaterials(draftMaterialsFromRow(row))
    requestAnimationFrame(()=>document.getElementById('monthly-edit-panel')?.scrollIntoView({behavior:'smooth',block:'start'}))
  }
  function startProgress(row:ViewRow){setEditingId(row.id);setEditMode('progress');setProgressManual(String(row.manualActualAreaHa||0));setProgressNote(row.manualProgressNote);requestAnimationFrame(()=>document.getElementById('monthly-edit-panel')?.scrollIntoView({behavior:'smooth',block:'start'}))}
  function closeEdit(){
    setEditingId('');setEditMode('');setEditWo('');setApplyWoToSiblings(false);setWoPreview(null);setWoPreviewBusy(false)
    setEditMasterActivityId('');setEditCatalogActivityId('');setEditActivityCode('');setEditActivity('');setEditDescription('')
    setEditCoaCode('');setEditOperationCode('');setEditDepartment('');setEditType('');setEditActivityCategory('')
    setEditMaterials([])
  }

  useEffect(()=>{
    if(editMode!=='details'||editMastersLoaded||!firestoreDb)return
    const db=firestoreDb
    let cancelled=false
    setEditMastersBusy(true)
    void Promise.all([
      getCachedMasterCollection('master_activities',{db}),
      getCachedMasterCollection(ACTIVITY_COA_COLLECTION,{db}),
      getCachedMasterCollection('master_materials',{db}),
    ]).then(([actDocs,coaDocs,matDocs])=>{
      if(cancelled)return
      setEditMasterActivities(actDocs.map(x=>{
        const d=x.data
        return{
          id:x.id,
          activityCode:text(d.activityCode),
          description:text(d.description),
          activity:text(d.activity),
          coaCode:text(d.coaCode),
          catalogActivityId:text(d.catalogActivityId),
          type:text(d.type),
          activityCategory:text(d.activityCategory),
          companyScope:text(d.companyScope||'GLOBAL').toUpperCase(),
          active:d.active===true,
          components:normalizePlanComponents(Array.isArray(d.components)?d.components:[]),
        }
      }))
      setEditCoaCatalog(coaDocs.map(x=>parseCoaActivity(x.id,x.data)))
      setEditMasterMaterials(matDocs.map(x=>{
        const d=x.data
        return{
          materialName:text(d.materialName),
          activeIngredient:text(d.activeIngredient),
          unit:text(d.unit),
          active:d.active!==false,
        }
      }).filter(m=>m.active&&(m.materialName||m.activeIngredient)).sort((a,b)=>(a.activeIngredient||a.materialName).localeCompare(b.activeIngredient||b.materialName,'id')))
      setEditMastersLoaded(true)
    }).catch(()=>{
      // Keep manual Activity/Material editing usable even if masters fail to load
    }).finally(()=>{
      if(!cancelled)setEditMastersBusy(false)
    })
    return()=>{cancelled=true}
  },[editMode,editMastersLoaded])

  const editScopedActivities=useMemo(()=>{
    const comp=editing?.companyCode||''
    return editMasterActivities
      .filter(x=>x.active&&(!comp||x.companyScope==='GLOBAL'||x.companyScope===comp))
      .sort((a,b)=>(a.description||a.activity).localeCompare(b.description||b.activity,'id'))
  },[editMasterActivities,editing?.companyCode])

  const editActivityChoices=useMemo<MonthlyActivityChoice[]>(()=>editScopedActivities.map(item=>{
    const mapped=findCatalogForValidation(editCoaCatalog,{catalogActivityId:item.catalogActivityId,activity:item.activity,coaCode:item.coaCode})
    return{id:item.id,description:item.description,activity:item.activity,activityCode:item.activityCode,coaCode:mapped?.coaCode||item.coaCode||'',operationCode:mapped?.operationCode||'',department:mapped?.department||'',activityCategory:item.activityCategory}
  }),[editScopedActivities,editCoaCatalog])

  const selectedEditMasterActivity=useMemo(()=>{
    if(!editMasterActivityId)return null
    return editMasterActivities.find(x=>x.id===editMasterActivityId)||null
  },[editMasterActivities,editMasterActivityId])

  const editMaterialSuggestions=useMemo(()=>{
    const map=new Map<string,{label:string;unit:string;meta:string}>()
    for(const m of editMasterMaterials){
      const keyName=(m.activeIngredient||m.materialName).trim()
      if(!keyName)continue
      const k=keyName.toLowerCase()
      if(!map.has(k)){
        const meta=[m.materialName&&m.materialName!==keyName?m.materialName:'',m.unit].filter(Boolean).join(' · ')
        map.set(k,{label:keyName,unit:m.unit,meta})
      }
    }
    return[...map.values()]
  },[editMasterMaterials])

  function applyEditMasterActivity(activityId:string){
    setEditSearchActivityId(activityId)
    if(!activityId)return
    setEditMasterActivityId(activityId)
    const chosen=editMasterActivities.find(x=>x.id===activityId)
    if(!chosen)return
    const mapped=findCatalogForValidation(editCoaCatalog,{catalogActivityId:chosen.catalogActivityId,activity:chosen.activity,coaCode:chosen.coaCode})
    setEditActivity(chosen.activity||chosen.description)
    setEditDescription(chosen.description||chosen.activity)
    setEditActivityCode(chosen.activityCode)
    setEditCatalogActivityId(mapped?.id||chosen.catalogActivityId||'')
    setEditCoaCode(mapped?.coaCode||chosen.coaCode||'')
    setEditOperationCode(mapped?.operationCode||'')
    setEditDepartment(mapped?.department||'')
    setEditType(chosen.type)
    setEditActivityCategory(chosen.activityCategory)
    const hasFilledMaterial=editMaterials.some(m=>text(m.material)||decimalInputNum(m.dosePerHa)>0)
    if(!hasFilledMaterial&&chosen.components.length>0){
      setEditMaterials(chosen.components.map(c=>({key:makeEditMaterialKey(),label:c.label||'',material:c.activeIngredient||c.material,dosePerHa:String(c.dosePerHa),unit:c.unit||''})))
    }
  }

  function applyMasterActivityComponents(){
    if(!selectedEditMasterActivity||!selectedEditMasterActivity.components.length)return
    setEditMaterials(selectedEditMasterActivity.components.map(c=>({key:makeEditMaterialKey(),label:c.label||'',material:c.activeIngredient||c.material,dosePerHa:String(c.dosePerHa),unit:c.unit||''})))
  }

  function addEditMaterialRow(){
    setEditMaterials(curr=>[...curr,{key:makeEditMaterialKey(),label:'',material:'',dosePerHa:'',unit:''}])
  }

  function updateEditMaterialRow(key:string,patch:Partial<EditMaterialDraft>){
    setEditMaterials(curr=>curr.map(row=>{
      if(row.key!==key)return row
      const next={...row,...patch}
      if(patch.material!==undefined&&!text(next.unit)){
        const match=editMaterialSuggestions.find(s=>s.label.toLowerCase()===text(patch.material).toLowerCase())
        if(match?.unit)next.unit=match.unit
      }
      return next
    }))
  }

  function removeEditMaterialRow(key:string){
    setEditMaterials(curr=>curr.filter(row=>row.key!==key))
  }

  const editActivityPatchObj=useMemo(()=>buildMonthlyActivityPatch({
    activity:editActivity,
    description:editDescription,
    masterActivityId:editMasterActivityId,
    catalogActivityId:editCatalogActivityId,
    activityCode:editActivityCode,
    coaCode:editCoaCode,
    operationCode:editOperationCode,
    department:editDepartment,
    type:editType,
    activityCategory:editActivityCategory,
  }),[editActivity,editDescription,editMasterActivityId,editCatalogActivityId,editActivityCode,editCoaCode,editOperationCode,editDepartment,editType,editActivityCategory])

  const editNormalizedComponents=useMemo(()=>normalizePlanComponents(
    editMaterials.map((m,i)=>({
      sequence:i+1,
      label:m.label||`Bahan ${i+1}`,
      activeIngredient:text(m.material),
      material:text(m.material),
      dosePerHa:decimalInputNum(m.dosePerHa),
      unit:text(m.unit),
    })),
  ),[editMaterials])

  const editComponentsSig=useMemo(()=>editNormalizedComponents.map(c=>`${c.material.toLowerCase()}|${c.dosePerHa.toFixed(4)}|${c.unit.toLowerCase()}`).sort().join(';;'),[editNormalizedComponents])
  const editActivityChanged=Boolean(editing&&editMode==='details'&&hasMonthlyActivityChange(editing,editActivityPatchObj))
  const editMaterialsChanged=Boolean(editing&&editMode==='details'&&!arePlanComponentsEqual(editing.componentsSnapshot,editNormalizedComponents))

  useEffect(()=>{
    if(!editing||editMode!=='details'||!firestoreDb){setWoPreview(null);setWoPreviewBusy(false);return}
    const oldNorm=normalizeMonthlyWo(editing.woNumber),newNorm=normalizeMonthlyWo(editWo)
    const woChanged=newNorm!==oldNorm
    if(!woChanged&&!editActivityChanged&&!editMaterialsChanged){setWoPreview(null);setWoPreviewBusy(false);return}
    if(woChanged&&!isValidMonthlyWo(newNorm)){setWoPreview(null);setWoPreviewBusy(false);return}
    const db=firestoreDb
    let cancelled=false
    setWoPreviewBusy(true)
    const timer=window.setTimeout(()=>{
      void previewMonthlyWoCascade({
        db,
        user,
        editingPlan:editing,
        newWo:woChanged?newNorm:oldNorm,
        applyToSiblingPlans:applyWoToSiblings,
        activityChanged:editActivityChanged,
        activityPatch:editActivityPatchObj,
        materialsChanged:editMaterialsChanged,
        componentsSnapshot:editNormalizedComponents,
      }).then(res=>{
        if(!cancelled)setWoPreview(res)
      }).catch(()=>{
        if(!cancelled)setWoPreview(null)
      }).finally(()=>{
        if(!cancelled)setWoPreviewBusy(false)
      })
    },320)
    return()=>{cancelled=true;window.clearTimeout(timer)}
  },[editing?.id,editing?.woNumber,editMode,editWo,applyWoToSiblings,editActivityChanged,editActivityPatchObj,editMaterialsChanged,editComponentsSig])
  function focusActivity(activity:string){
    setActivityFilter(activity)
    setQuery('')
    window.setTimeout(()=>document.getElementById('monthly-period-results')?.scrollIntoView({behavior:'smooth',block:'start'}),60)
  }

  function openExportDialog(){
    const activeMonth=selectedMonth||new Date().toISOString().slice(0,7)
    setExportFrom(activeMonth);setExportTo(activeMonth)
    setExportWeeks(selectedWeek&&selectedWeek!=='ALL'&&availableFilterWeeks.includes(selectedWeek)?[selectedWeek]:[...availableFilterWeeks])
    setExportOpen(true)
  }
  function toggleExportWeek(value:string){setExportWeeks(current=>current.includes(value)?current.filter(item=>item!==value):[...current,value].sort(compareWeekCodes))}
  async function exportMonthlyExcel(){
    if(!firestoreDb){setMessage('Firestore belum tersedia.');return}
    if(!/^\d{4}-\d{2}$/.test(exportFrom)||!/^\d{4}-\d{2}$/.test(exportTo)){setMessage('Rentang bulan export tidak valid.');return}
    if(exportFrom>exportTo){setMessage('Bulan Mulai tidak boleh setelah Bulan Sampai.');return}
    if(!exportWeeks.length){setMessage('Pilih minimal satu Week untuk export.');return}
    setExporting(true);setMessage('Menyiapkan Excel Monthly Plan '+exportFrom+' s.d. '+exportTo+'…')
    try{
      const planSnap=await getDocs(fsQuery(collection(firestoreDb,'monthly_plans'),where('monthKey','>=',exportFrom),where('monthKey','<=',exportTo)))
      const selectedWeekSet=new Set(exportWeeks),planRows=planSnap.docs.filter(x=>(x.data() as Record<string,unknown>).deleted!==true).map(x=>rowFromData(x.id,x.data() as Record<string,unknown>)).filter(row=>selectedWeekSet.has(row.week.toUpperCase())).sort((a,b)=>a.monthKey.localeCompare(b.monthKey)||compareWeekCodes(a.week,b.week)||a.planLineId.localeCompare(b.planLineId,undefined,{numeric:true})||a.pid.localeCompare(b.pid,undefined,{numeric:true}))
      if(!planRows.length){setMessage('Tidak ada Monthly Plan pada rentang bulan dan Week yang dipilih.');setExportOpen(false);return}
      const ids=[...new Set(planRows.map(row=>row.planLineId).filter(Boolean))],dailyDocs:any[]=[],actualDocs:any[]=[]
      for(let i=0;i<ids.length;i+=30){const part=ids.slice(i,i+30),[d,a]=await Promise.all([getDocs(fsQuery(collection(firestoreDb,'daily_plans'),where('monthlyPlanLineId','in',part))),getDocs(fsQuery(collection(firestoreDb,'daily_reports'),where('monthlyPlanLineId','in',part)))]);dailyDocs.push(...d.docs);actualDocs.push(...a.docs)}
      const scheduled=new Map<string,number>(),linkedActual=new Map<string,number>()
      dailyDocs.filter(x=>(x.data() as Record<string,unknown>).deleted!==true).forEach(x=>{const d=x.data() as Record<string,unknown>,id=text(d.monthlyPlanLineId);if(id)scheduled.set(id,(scheduled.get(id)||0)+num(d.areaHa))})
      actualDocs.filter(x=>(x.data() as Record<string,unknown>).deleted!==true).forEach(x=>{const d=x.data() as Record<string,unknown>,id=text(d.monthlyPlanLineId);if(id)linkedActual.set(id,(linkedActual.get(id)||0)+resolveActualQuantity(d).areaHa)})
      const exportRows=planRows.map(row=>{const dailyHa=scheduled.get(row.planLineId)||0,linkedHa=linkedActual.get(row.planLineId)||0,totalActual=linkedHa+row.manualActualAreaHa,cancelled=isCancelled(row),finished=isFinished(row),closed=cancelled||finished,balance=closed?0:row.targetAreaHa-totalActual,progress=cancelled?100:row.targetAreaHa>0?totalActual/row.targetAreaHa*100:0,statusValue=autoStatus(row,totalActual);return[row.monthKey,row.week,row.planLineId,row.woNumber,row.operationCode,row.coaCode,row.department,row.plannedShift,row.plannedDate,row.activityCode,row.companyCode,row.farm,row.pid,row.description,row.activity,row.type,row.activityCategory,row.variety,row.masterVariety,row.stage,row.targetAreaHa,dailyHa,closed?0:row.targetAreaHa-dailyHa,linkedHa,row.manualActualAreaHa,totalActual,balance,Number(progress.toFixed(2)),statusValue,finished?'YA':'TIDAK',row.finishReason,cancelled?'YA':'TIDAK',row.cancelReason,row.startDate,row.endDate,row.notes]})
      const headers=['Bulan','Week','Plan Line ID','Work Order (WO)','Operation Code','COA','Departement','Shift Rencana','Tanggal Rencana','Activity Code','Company','Farm','Paddock','Description','Activity','Type','Activity Category','Variety','Master Variety','Stage','Target (Ha)','Daily (Ha)','Sisa Belum Dijadwalkan (Ha)','Actual Linked (Ha)','Progress Manual (Ha)','Actual Total (Ha)','Balance (Ha)','Progress (%)','Status','Finished','Alasan Finish','Cancelled','Alasan Cancel','Start Date','End Date','Notes']
      const XLSX=await import('xlsx'),sheet=XLSX.utils.aoa_to_sheet([headers,...exportRows]),workbook=XLSX.utils.book_new()
      sheet['!cols']=headers.map(header=>({wch:/Description|Activity|Variety|Notes|Alasan/i.test(header)?24:/Plan Line|Paddock|Company|Status/i.test(header)?18:Math.min(22,Math.max(11,header.length+2))}))
      sheet['!autofilter']={ref:'A1:'+XLSX.utils.encode_col(headers.length-1)+(exportRows.length+1)}
      XLSX.utils.book_append_sheet(workbook,sheet,'Monthly Plan')
      const weekLabel=exportWeeks.length===availableExportWeeks.length?'ALL_WEEK':exportWeeks.join('-')
      const fileName='Monthly_Plan_'+exportFrom+'_to_'+exportTo+'_'+weekLabel+'.xlsx'
      XLSX.writeFile(workbook,fileName)
      const workbookBytes=XLSX.write(workbook,{type:'array',bookType:'xlsx'}) as ArrayBuffer
      const archived=await archiveExcelToPrivateStorage({direction:'export',pageKey:'monthly_plan',formatVersion:'v1',fileName,bytes:workbookBytes})
      await logExcelExchangeAudit({user,modul:'monthly_plan',jenis:'ekspor',berkas:fileName,versiFormat:'v1',jumlahBaris:planRows.length,jumlahGagal:0,status:'BERHASIL',berkasStoragePath:archived?.objectPath,storageBucket:archived?.bucket})
      setExportOpen(false);setMessage('Export Excel selesai: '+planRows.length+' Plan Line · '+exportFrom+' s.d. '+exportTo+' · '+weekLabel+'.')
    }catch(error){setMessage(error instanceof Error?error.message:'Export Excel Monthly Plan gagal.')}finally{setExporting(false)}
  }

  async function saveDetails(e:FormEvent){
    e.preventDefault()
    if(!editing)return
    const target=num(editTarget)
    if(target<=0){setMessage('Target harus lebih dari 0 Ha.');return}
    if(!/^\d{4}-\d{2}$/.test(editMonth)){setMessage('Bulan Monthly Plan tidak valid.');return}
    const nextActivity=text(editActivity)||text(editDescription)
    if(!nextActivity){setMessage('Activity / Deskripsi wajib diisi.');return}
    const invalidMatIdx=editMaterials.findIndex(m=>{
      const hasName=Boolean(text(m.material)),hasDose=decimalInputNum(m.dosePerHa)>0
      return (hasName&&!hasDose)||(!hasName&&hasDose)
    })
    if(invalidMatIdx>=0){
      setMessage('Baris bahan #'+(invalidMatIdx+1)+' belum lengkap. Isi nama bahan dan dosis > 0 (atau hapus baris tersebut).')
      return
    }
    const oldWoNorm=normalizeMonthlyWo(editing.woNumber),newWoNorm=normalizeMonthlyWo(editWo),woChanged=newWoNorm!==oldWoNorm
    if(woChanged){
      if(!isValidMonthlyWo(newWoNorm)){setMessage('Format Nomor WO tidak valid. Gunakan huruf, angka, /, -, _ atau titik (maks. 80 karakter).');return}
      if(woPreview?.workOrderConflictCompany){setMessage('Nomor WO '+newWoNorm+' sudah digunakan oleh Company lain ('+woPreview.workOrderConflictCompany+').');return}
    }
    const activityPatch=buildMonthlyActivityPatch({
      activity:nextActivity,
      description:text(editDescription)||nextActivity,
      masterActivityId:editMasterActivityId,
      catalogActivityId:editCatalogActivityId,
      activityCode:editActivityCode,
      coaCode:editCoaCode,
      operationCode:editOperationCode,
      department:editDepartment,
      type:editType,
      activityCategory:editActivityCategory,
    })
    const activityChanged=hasMonthlyActivityChange(editing,activityPatch)
    const componentsSnapshot=editNormalizedComponents
    const materialsChanged=!arePlanComponentsEqual(editing.componentsSnapshot,componentsSnapshot)
    const hasCascadeChange=woChanged||activityChanged||materialsChanged

    if(target<editing.systemActualAreaHa-0.0001&&!window.confirm('Target baru lebih kecil dari total Actual saat ini ('+formatHa(editing.systemActualAreaHa)+'). Status akan menjadi OVER ACTUAL. Tetap simpan?'))return
    if(editMonth!==editing.monthKey&&editing.scheduledAreaHa>0&&!window.confirm('Monthly Plan ini sudah mempunyai Daily Plan '+formatHa(editing.scheduledAreaHa)+'. Memindahkan bulan tidak mengubah tanggal Daily yang sudah dibuat dan link tetap dipertahankan. Tetap pindahkan ke '+editMonth+'?'))return
    if(hasCascadeChange){
      const changedLabels:string[]=[]
      if(woChanged)changedLabels.push('Nomor WO "'+(editing.woNumber||'(kosong)')+'" → "'+newWoNorm+'"')
      if(activityChanged)changedLabels.push('Activity "'+(editing.activity||editing.description||'(kosong)')+'" → "'+(activityPatch.activity||activityPatch.description)+'"')
      if(materialsChanged)changedLabels.push('Bahan & Dosis ('+(componentsSnapshot.length?componentsSnapshot.length+' bahan':'dikosongkan')+')')
      const scopeLabel=applyWoToSiblings&&woPreview&&woPreview.siblingCount>0?' (beserta '+woPreview.siblingCount+' baris Monthly Plan lain dengan WO sama)':' (hanya baris '+editing.planLineId+')'
      const previewParts:string[]=[]
      if(woPreview){
        if(woPreview.dailyCount>0)previewParts.push(woPreview.dailyCount+' Daily Plan')
        if(woPreview.actualCount>0)previewParts.push(woPreview.actualCount+' Actual Plan')
        if(woPreview.withdrawalCount>0)previewParts.push(woPreview.withdrawalCount+' Pengambilan Material')
        if(woPreview.bkmCount>0)previewParts.push(woPreview.bkmCount+' Rekap BKM')
      }
      const previewLine=previewParts.length?'\nPerkiraan data tersambung yang ikut disesuaikan: '+previewParts.join(', ')+(woPreview&&woPreview.skippedQcCount>0?' ('+woPreview.skippedQcCount+' Actual QC terkunci)':'')+'.':''
      if(!window.confirm('Simpan perubahan '+changedLabels.join(', ')+scopeLabel+'?'+previewLine+'\n\nLanjutkan?'))return
    }
    setBusy(true)
    try{
      const{db,username}=await writerContext(user),dates=getWeekRange(editMonth,editWeek,editMonthWeeks),[nextYear,nextMonthNumber]=editMonth.split('-').map(Number),nextMonthLabel=new Date(nextYear,nextMonthNumber-1,1).toLocaleString('id-ID',{month:'short'})
      const patch:Record<string,unknown>={targetAreaHa:target,year:nextYear,monthNumber:nextMonthNumber,monthKey:editMonth,monthLabel:nextMonthLabel,variety:editVariety,masterVariety:editMasterVariety||editVariety,stage:editStage,farm:editFarm,week:editWeek,startDate:dates.start,endDate:dates.end,notes:editNotes,balanceHa:Math.max(target-editing.systemActualAreaHa,0),calculatedBalanceHa:target-editing.systemActualAreaHa}
      if(hasCascadeChange){
        const res=await executeMonthlyWoCascade({
          db,
          user,
          username,
          editingPlan:editing,
          monthlyPatch:patch,
          newWo:woChanged?newWoNorm:oldWoNorm,
          applyToSiblingPlans:applyWoToSiblings,
          activityChanged,
          activityPatch,
          materialsChanged,
          componentsSnapshot,
        })
        setMessage(formatMonthlyCascadeSummary(res))
      }else{
        if(editing.componentsSnapshot.length>0){
          patch.materialsPreview=buildMaterialsPreviewForArea(editing.componentsSnapshot,target)
        }
        await setDoc(doc(db,'monthly_plans',editing.id),{...patch,lastModifiedSource:'WEB',updatedAt:serverTimestamp(),updatedBy:username},{merge:true})
        setMessage('Monthly '+editing.planLineId+' berhasil diedit'+(editMonth!==editing.monthKey?' dan dipindahkan ke '+editMonth+' · '+editWeek:'')+'. Plan ID dan PID tetap agar link Daily dan Actual tidak putus.')
      }
      closeEdit();await load()
    }catch(error){setMessage(error instanceof Error?error.message:'Edit Monthly Plan gagal.')}finally{setBusy(false)}
  }

  async function saveProgress(e:FormEvent){e.preventDefault();if(!editing)return;const manual=num(progressManual);if(manual<0){setMessage('Progress manual tidak boleh negatif.');return}const total=editing.linkedActualAreaHa+manual;if(total>editing.targetAreaHa+0.0001&&!window.confirm('Total Actual setelah update menjadi '+formatHa(total)+', melebihi target '+formatHa(editing.targetAreaHa)+'. Tetap simpan?'))return
    setBusy(true)
    try{const{db,username}=await writerContext(user),nextStatus=total<=0?'PLANNED':total<editing.targetAreaHa-0.0001?'ON PROGRESS':Math.abs(total-editing.targetAreaHa)<=0.0001?'DONE':'OVER ACTUAL';await setDoc(doc(db,'monthly_plans',editing.id),{manualActualAreaHa:manual,manualProgressNote:progressNote,status:nextStatus,balanceHa:editing.targetAreaHa-total,calculatedBalanceHa:editing.targetAreaHa-total,lastModifiedSource:'WEB',manualProgressUpdatedAt:serverTimestamp(),manualProgressUpdatedBy:username,updatedAt:serverTimestamp(),updatedBy:username},{merge:true});setMessage('Progress manual '+editing.planLineId+' diperbarui menjadi '+formatHa(manual)+'. Total Actual sistem = '+formatHa(total)+'.');closeEdit();await load()}catch(error){setMessage(error instanceof Error?error.message:'Update progress manual gagal.')}finally{setBusy(false)}}

  async function finishPlan(row:ViewRow){
    const remaining=Math.max(row.targetAreaHa-row.systemActualAreaHa,0)
    if(row.systemActualAreaHa<=0){setMessage('Finish hanya dapat digunakan jika sudah ada Actual.');return}
    const reason=window.prompt('Finish '+row.planLineId+' / '+row.pid+'?\n\nTarget tetap '+formatHa(row.targetAreaHa)+' dan Actual tetap '+formatHa(row.systemActualAreaHa)+'. Sisa '+formatHa(remaining)+' akan ditutup tanpa mengubah target.\n\nMasukkan alasan finish.','')
    if(reason===null)return
    if(!reason.trim()){setMessage('Alasan finish wajib diisi.');return}
    setBusy(true)
    try{
      const{db,username}=await writerContext(user)
      await setDoc(doc(db,'monthly_plans',row.id),{finished:true,finishReason:reason.trim(),cancelled:false,cancelReason:'',sourceStatus:'FINISHED',status:'DONE',balanceHa:0,calculatedBalanceHa:0,lastModifiedSource:'WEB',finishedAt:serverTimestamp(),finishedBy:username,updatedAt:serverTimestamp(),updatedBy:username},{merge:true})
      setMessage(row.planLineId+' di-finish. Target tetap '+formatHa(row.targetAreaHa)+', Actual '+formatHa(row.systemActualAreaHa)+', Status DONE dan Balance ditutup menjadi 0.')
      await load()
    }catch(error){setMessage(error instanceof Error?error.message:'Finish Monthly Plan gagal.')}finally{setBusy(false)}
  }

  async function cancelPlan(row:ViewRow){const reason=window.prompt('Cancel '+row.planLineId+' / '+row.pid+'?\nMasukkan alasan cancel. Status sistem akan langsung DONE dan balance menjadi 0.','');if(reason===null)return;if(!reason.trim()){setMessage('Alasan cancel wajib diisi.');return}setBusy(true);try{const{db,username}=await writerContext(user);await setDoc(doc(db,'monthly_plans',row.id),{cancelled:true,cancelReason:reason.trim(),sourceStatus:'CANCELLED',status:'DONE',balanceHa:0,calculatedBalanceHa:0,lastModifiedSource:'WEB',cancelledAt:serverTimestamp(),cancelledBy:username,updatedAt:serverTimestamp(),updatedBy:username},{merge:true});setMessage(row.planLineId+' dibatalkan. Status menjadi DONE · CANCELLED dan tidak akan muncul sebagai Monthly aktif di Input Daily.');await load()}catch(error){setMessage(error instanceof Error?error.message:'Cancel Monthly Plan gagal.')}finally{setBusy(false)}}

  async function reopenPlan(row:ViewRow){if(!window.confirm('Aktifkan kembali '+row.planLineId+'? Plan ini akan kembali mengikuti progress Actual.'))return;setBusy(true);try{const{db,username}=await writerContext(user),actual=row.systemActualAreaHa,nextStatus=actual<=0?'PLANNED':actual<row.targetAreaHa-0.0001?'ON PROGRESS':Math.abs(actual-row.targetAreaHa)<=0.0001?'DONE':'OVER ACTUAL';await setDoc(doc(db,'monthly_plans',row.id),{cancelled:false,cancelReason:'',finished:false,finishReason:'',sourceStatus:'',status:nextStatus,balanceHa:row.targetAreaHa-actual,calculatedBalanceHa:row.targetAreaHa-actual,lastModifiedSource:'WEB',reopenedAt:serverTimestamp(),reopenedBy:username,updatedAt:serverTimestamp(),updatedBy:username},{merge:true});setMessage(row.planLineId+' diaktifkan kembali.');await load()}catch(error){setMessage(error instanceof Error?error.message:'Aktifkan kembali Monthly Plan gagal.')}finally{setBusy(false)}}

  async function deleteRows(targets:ViewRow[],label:string){
    if(!isOwner){setMessage('Hanya Owner yang boleh menghapus Monthly Plan.');return}
    if(!firestoreDb){setMessage('Firestore belum tersedia.');return}
    if(!targets.length){setMessage('Tidak ada Monthly Plan yang dipilih untuk dihapus.');return}
    const ids=new Set(targets.map(x=>x.planLineId)),linkedDaily=daily.filter(x=>ids.has(x.monthlyPlanLineId)).length,linkedActual=actuals.filter(x=>ids.has(x.monthlyPlanLineId)).length,webEdited=targets.filter(row=>row.lastModifiedSource.toUpperCase()==='WEB').length
    const dependency=linkedDaily||linkedActual?'\nPERHATIAN: terdapat '+linkedDaily+' Daily Plan dan '+linkedActual+' Actual yang masih mereferensikan Monthly Plan ini. Data downstream tidak ikut terhapus.':''
    const warning=webEdited?'\n'+webEdited+' record pernah diubah melalui Web.':''
    const reason=window.prompt('Akan menandai terhapus (soft-delete, dapat dipulihkan dari Activity Logs) '+targets.length+' Monthly Plan ('+label+').'+dependency+warning+'\n\nMasukkan alasan penghapusan (min. 3 karakter):','')
    if(reason===null)return
    if(reason.trim().length<3){setMessage('Alasan penghapusan wajib minimal 3 karakter.');return}
    setBusy(true);setMessage('Menandai '+targets.length+' Monthly Plan sebagai terhapus (soft-delete)…')
    try{
      const actor=user.username||user.fullName
      for(let start=0;start<targets.length;start+=450){
        const batch=writeBatch(firestoreDb)
        targets.slice(start,start+450).forEach(row=>batch.set(doc(firestoreDb!,'monthly_plans',row.id),{deleted:true,deletedAt:serverTimestamp(),deletedBy:actor,deletedReason:reason.trim(),updatedAt:serverTimestamp(),updatedBy:actor},{merge:true}))
        await batch.commit()
      }
      for(const row of targets){
        await recordSoftDelete(user,{tabel:'monthly_plans',idRekaman:row.id,alasan:reason.trim(),snapshot:{planLineId:row.planLineId,monthKey:row.monthKey,week:row.week,pid:row.pid,activity:row.activity,targetAreaHa:row.targetAreaHa}}).catch(()=>{})
      }
      const deletedIds=new Set(targets.map(row=>row.id))
      invalidateCrossMonthCatalogCache()
      setSourceCatalog(current=>current.filter(row=>!deletedIds.has(row.id)))
      setRows(current=>current.filter(row=>!deletedIds.has(row.id)))
      setMessage('Soft-delete selesai: '+targets.length+' Monthly Plan ditandai terhapus dan tercatat di Activity Logs (dapat dipulihkan). Daily/Actual downstream tidak terhapus.')
    }catch(error){setMessage(error instanceof Error?error.message:'Monthly Plan gagal dihapus.')}finally{setBusy(false)}
  }

  const mapMonthlyExport=(row:PlanRow)=>({
    planLineId:row.planLineId,monthKey:row.monthKey,week:row.week||'W1',pid:row.pid,description:row.description||row.activity,activity:row.activity,targetAreaHa:row.targetAreaHa,
    woNumber:row.woNumber,operationCode:row.operationCode,coaCode:row.coaCode,department:row.department,plannedShift:row.plannedShift||'ALL',plannedDate:row.plannedDate,
    variety:row.variety||row.masterVariety,stage:row.stage,farm:row.farm,notes:row.notes,
  })

  async function importMonthlyFromExcel(importedRows:Array<Record<string,unknown>>){
    const{db,username}=await writerContext(user)
    let applied=0,skipped=0
    const weekConfigsByMonth = new Map<string, Awaited<ReturnType<typeof loadMonthWeekConfig>>>()
    for(const item of importedRows){
      const planLineId=text(item.planLineId)
      const monthKey=text(item.monthKey)
      const weekVal=text(item.week||'W1').toUpperCase()
      const pidVal=text(item.pid).toUpperCase()
      const descriptionVal=text(item.description)
      const activityVal=text(item.activity)
      const targetVal=num(item.targetAreaHa)
      if(!planLineId||!/^\d{4}-\d{2}$/.test(monthKey)||!pidVal||!activityVal||targetVal<=0){skipped++;continue}
      if(!weekConfigsByMonth.has(monthKey)){
        weekConfigsByMonth.set(monthKey, await loadMonthWeekConfig(monthKey))
      }
      const docId=encodeURIComponent(planLineId.replaceAll('/','-')).slice(0,1400)
      const[y,m]=monthKey.split('-').map(Number)
      const dates=getWeekRange(monthKey,weekVal,weekConfigsByMonth.get(monthKey)?.weeks)
      const monthLabel=new Date(y,m-1,1).toLocaleString('id-ID',{month:'short'})
      await setDoc(doc(db,'monthly_plans',docId),{
        planLineId,year:y,monthNumber:m,monthKey,monthLabel,week:weekVal,startDate:dates.start,endDate:dates.end,
        pid:pidVal,description:descriptionVal||activityVal,activity:activityVal,targetAreaHa:targetVal,
        woNumber:text(item.woNumber),operationCode:text(item.operationCode),coaCode:text(item.coaCode),
        department:text(item.department),plannedShift:text(item.plannedShift||'ALL'),plannedDate:text(item.plannedDate),
        variety:text(item.variety),masterVariety:text(item.variety),stage:text(item.stage),farm:text(item.farm),
        notes:text(item.notes),deleted:false,lastModifiedSource:'EXCEL_ROUNDTRIP',
        updatedAt:serverTimestamp(),updatedBy:username,
      },{merge:true})
      applied++
    }
    await load()
    return {applied,skipped,message:`Impor Monthly Plan selesai: ${applied} baris diterapkan${skipped?`, ${skipped} dilewati`:''}.`}
  }

  const exportDialog=exportOpen?createPortal(<div className="monthly-export-backdrop" role="dialog" aria-modal="true" aria-label="Export Monthly Plan ke Excel" onMouseDown={event=>{if(event.target===event.currentTarget&&!exporting)setExportOpen(false)}}><div className="monthly-export-dialog" onMouseDown={event=>event.stopPropagation()}>
    <div className="monthly-export-title"><div className="monthly-export-logo"><ExcelIcon/></div><div><span className="eyebrow">EXPORT MONTHLY PLAN</span><h3>Export ke Excel</h3><p>Pilih rentang bulan dan Week. Data diambil langsung dari Firestore, termasuk Daily, Actual, Balance, dan Status.</p></div><button type="button" className="monthly-export-close" disabled={exporting} onClick={()=>setExportOpen(false)} aria-label="Tutup">×</button></div>
    <div className="monthly-export-range"><label><span>Bulan Mulai</span><input type="month" value={exportFrom} onChange={e=>setExportFrom(e.target.value)}/></label><label><span>Bulan Sampai</span><input type="month" value={exportTo} onChange={e=>setExportTo(e.target.value)}/></label></div>
    <fieldset className="monthly-export-week-box"><legend>Week yang diexport</legend><div className="monthly-export-weeks">{availableExportWeeks.map(item=><label className={exportWeeks.includes(item)?'selected':''} key={item}><input type="checkbox" checked={exportWeeks.includes(item)} onChange={()=>toggleExportWeek(item)}/><span>{item}</span></label>)}</div><div className="monthly-export-week-actions"><button type="button" onClick={()=>setExportWeeks([...availableExportWeeks])}>Semua Week</button><button type="button" onClick={()=>setExportWeeks([])}>Kosongkan</button></div></fieldset>
    <div className="monthly-export-note">Rentang bersifat inklusif. Contoh 2026-08 s.d. 2026-10 dengan W2 + W4 akan mengekspor W2 dan W4 dari ketiga bulan tersebut.</div>
    <div className="monthly-export-actions"><button type="button" className="secondary" disabled={exporting} onClick={()=>setExportOpen(false)}>Batal</button><button type="button" className="monthly-excel-confirm" disabled={exporting||!exportWeeks.length} onClick={()=>void exportMonthlyExcel()}><ExcelIcon/>{exporting?'Menyiapkan Excel…':'Export Excel'}</button></div>
  </div></div>,document.body):null

  const oldWoForUi=editing?normalizeMonthlyWo(editing.woNumber):''
  const newWoForUi=normalizeMonthlyWo(editWo)
  const isWoChangedUi=Boolean(editing&&editMode==='details'&&newWoForUi!==oldWoForUi)
  const hasAnyCascadeUi=Boolean(editing&&editMode==='details'&&(isWoChangedUi||editActivityChanged||editMaterialsChanged))
  const editTargetNumUi=num(editTarget)
  const editPanel=editing&&editMode?<form id="monthly-edit-panel" className="panel daily-single-form monthly-inline-edit-panel" onSubmit={editMode==='details'?saveDetails:saveProgress}>
    <div className="daily-form-toolbar"><div><div className="eyebrow">{editMode==='details'?'EDIT MONTHLY PLAN':'UPDATE PROGRESS MANUAL'}</div><h3>{editing.planLineId} · {editing.pid}</h3><p className="muted">{editMode==='details'?'Periode, Nomor WO, Activity, Bahan/Dosis, target dan atribut dapat diubah. Perubahan WO, Activity, atau Bahan dapat disinkronkan ke seluruh Monthly Plan lain yang terhubung (WO sama) beserta data turunannya.':'Progress manual adalah progress historis/eksternal yang belum memiliki Actual Plan.'}</p></div><button type="button" onClick={closeEdit}>Batal</button></div>
    {editMode==='details'?<>
      <div className="daily-form-group"><div className="daily-form-group-title"><span>01</span><div><strong>Periode, Nomor WO &amp; Target</strong><small>Ubah periode, target luas baris ini, atau Nomor WO tanpa memutus Plan ID dan PID.</small></div></div><div className="plan-grid monthly-edit-period-grid">
        <label><span>Bulan</span><input type="month" value={editMonth} onChange={e=>setEditMonth(e.target.value)}/></label>
        <label><span>Week</span><select value={editWeek} onChange={e=>setEditWeek(e.target.value)}>{availableEditWeeks.map(x=>{const cfg=editMonthWeeks.find(item=>item.code===x);return <option key={x} value={x}>{cfg?`${x} (${cfg.startDay}–${cfg.endDay})`:x}</option>})}</select></label>
        <label><span>Target Luas (Ha)</span><input type="number" min="0.0001" step="0.0001" value={editTarget} onChange={e=>setEditTarget(e.target.value)}/></label>
        <label><span>Nomor WO</span><input aria-label="Edit Nomor WO" value={editWo} onChange={e=>setEditWo(e.target.value.toUpperCase())} placeholder="Contoh: WO_931" maxLength={80} autoComplete="off"/></label>
      </div></div>

      <div className="daily-form-group"><div className="daily-form-group-title"><span>02</span><div><strong>Activity &amp; Klasifikasi</strong><small>Pilih dari Master Activity atau ubah nama Activity &amp; Deskripsi secara manual. CoA/Operation Code mengikuti Master Klasifikasi.{editMastersBusy?' (Memuat master…)':''}</small></div></div>
        <div className="monthly-edit-activity-picker">
          <MonthlyActivitySmartSearch options={editActivityChoices} value={editSearchActivityId} disabled={busy} onSelect={applyEditMasterActivity}/>
        </div>
        <div className="plan-grid monthly-edit-activity-grid">
          <label><span>Activity</span><input aria-label="Edit Activity" value={editActivity} onChange={e=>setEditActivity(e.target.value)} placeholder="Contoh: SPRAYING HERBISIDA" required/></label>
          <label><span>Deskripsi Activity</span><input aria-label="Edit Deskripsi Activity" value={editDescription} onChange={e=>setEditDescription(e.target.value)} placeholder="Deskripsi kegiatan pada laporan"/></label>
        </div>
        <div className="monthly-edit-activity-meta">
          <span>Operation: <b>{editOperationCode||'-'}</b></span>
          <span>CoA: <b>{editCoaCode||'-'}</b></span>
          <span>Dept: <b>{editDepartment||'-'}</b></span>
          <span>ACT: <b>{editActivityCode||'-'}</b></span>
        </div>
      </div>

      <div className="daily-form-group">
        <div className="monthly-edit-materials-head">
          <div className="daily-form-group-title"><span>03</span><div><strong>Bahan / Material &amp; Dosis</strong><small>Dosis per Ha akan disinkronkan ke Monthly Plan terhubung &amp; Daily Plan dengan total otomatis mengikuti luas masing-masing baris.</small></div></div>
          <div className="monthly-edit-materials-actions">
            <span className="monthly-count-badge">{editNormalizedComponents.length} bahan</span>
            {selectedEditMasterActivity&&selectedEditMasterActivity.components.length>0&&<button type="button" className="monthly-secondary-cta" disabled={busy} onClick={applyMasterActivityComponents}>↺ Pakai Bahan Master Activity</button>}
            <button type="button" className="monthly-secondary-cta" disabled={busy} onClick={addEditMaterialRow}>＋ Tambah Bahan</button>
          </div>
        </div>
        <datalist id="monthly-edit-material-options">
          {editMaterialSuggestions.map(item=><option key={item.label} value={item.label}>{item.meta}</option>)}
        </datalist>
        <datalist id="monthly-edit-unit-options">
          {['L','ml','Kg','Gram','Sak','Pcs','Botol','Zak'].map(u=><option key={u} value={u}/>)}
        </datalist>
        {editMaterials.length>0?<div className="monthly-edit-materials-list">
          {editMaterials.map((row,idx)=>{
            const doseVal=decimalInputNum(row.dosePerHa)
            const totalVal=doseVal>0&&editTargetNumUi>0?Number((doseVal*editTargetNumUi).toFixed(4)):0
            return <div className="monthly-edit-material-row" key={row.key}>
              <label><span>Nama Bahan #{idx+1}</span><input list="monthly-edit-material-options" value={row.material} onChange={e=>updateEditMaterialRow(row.key,{material:e.target.value})} placeholder="Pilih atau ketik nama bahan"/></label>
              <label><span>Dosis / Ha</span><input type="number" min="0" step="0.0001" value={row.dosePerHa} onChange={e=>updateEditMaterialRow(row.key,{dosePerHa:e.target.value})} placeholder="0"/></label>
              <label><span>Satuan</span><input list="monthly-edit-unit-options" value={row.unit} onChange={e=>updateEditMaterialRow(row.key,{unit:e.target.value})} placeholder="L / Kg / ml"/></label>
              <div className="monthly-edit-material-total"><span>Total ({formatHa(editTargetNumUi)})</span><strong>{totalVal>0?`${formatQty(totalVal)} ${row.unit||''}`.trim():'-'}</strong></div>
              <button type="button" className="monthly-edit-material-remove" aria-label="Hapus bahan" title="Hapus bahan" disabled={busy} onClick={()=>removeEditMaterialRow(row.key)}>×</button>
            </div>
          })}
        </div>:<p className="muted monthly-edit-materials-empty">Belum ada bahan pada Monthly Plan ini. Klik <strong>＋ Tambah Bahan</strong> untuk menambahkan bahan &amp; dosis.</p>}
      </div>

      {hasAnyCascadeUi&&<div className="monthly-wo-cascade-box" role="status" aria-live="polite">
        <div className="monthly-wo-cascade-head">
          <strong>Sinkronisasi Otomatis Perubahan Monthly Plan</strong>
          <div className="monthly-wo-cascade-routes">
            {isWoChangedUi&&<span className="monthly-wo-cascade-route">WO: {editing.woNumber||'(kosong)'} → {newWoForUi||'(kosong)'}</span>}
            {editActivityChanged&&<span className="monthly-wo-cascade-route">Activity: {editing.activity||editing.description||'(kosong)'} → {editActivity||editDescription||'(kosong)'}</span>}
            {editMaterialsChanged&&<span className="monthly-wo-cascade-route">Bahan: {editNormalizedComponents.length>0?editNormalizedComponents.length+' bahan':'dikosongkan'}</span>}
          </div>
        </div>
        {isWoChangedUi&&!isValidMonthlyWo(newWoForUi)?<div className="monthly-wo-conflict-note">Format Nomor WO tidak valid. Gunakan huruf, angka, /, -, _ atau titik (maks. 80 karakter).</div>
        :isWoChangedUi&&woPreview?.workOrderConflictCompany?<div className="monthly-wo-conflict-note">Nomor WO {newWoForUi} sudah digunakan oleh Company lain ({woPreview.workOrderConflictCompany}).</div>
        :woPreviewBusy?<p className="monthly-wo-cascade-note">Memeriksa data tersambung untuk perubahan ini…</p>
        :woPreview?<>
          <div className="monthly-wo-cascade-chips">
            <span className="monthly-wo-cascade-chip is-active">{woPreview.targetMonthlyCount} Monthly Plan</span>
            <span className={'monthly-wo-cascade-chip'+(woPreview.dailyCount>0?' is-active':'')}>{woPreview.dailyCount} Daily Plan</span>
            {(isWoChangedUi||editActivityChanged)&&<span className={'monthly-wo-cascade-chip'+(woPreview.actualCount>0?' is-active':'')}>{woPreview.actualCount} Actual Plan</span>}
            {(isWoChangedUi||editActivityChanged)&&<span className={'monthly-wo-cascade-chip'+(woPreview.withdrawalCount>0?' is-active':'')}>{woPreview.withdrawalCount} Pengambilan Material</span>}
            {(isWoChangedUi||editActivityChanged)&&<span className={'monthly-wo-cascade-chip'+(woPreview.bkmCount>0?' is-active':'')}>{woPreview.bkmCount} Rekap BKM</span>}
            {woPreview.skippedQcCount>0&&<span className="monthly-wo-cascade-chip is-warn">{woPreview.skippedQcCount} Actual QC terkunci</span>}
          </div>
          {woPreview.siblingCount>0&&<label className="monthly-wo-sibling-check">
            <input type="checkbox" checked={applyWoToSiblings} onChange={e=>setApplyWoToSiblings(e.target.checked)}/>
            <span>Terapkan perubahan ke <strong>{woPreview.siblingCount} baris Monthly Plan lain</strong> yang terhubung (WO &ldquo;{editing.woNumber}&rdquo;) beserta seluruh data terkaitnya</span>
          </label>}
        </>:null}
        <p className="monthly-wo-cascade-note">Plan ID dan PID tetap dikunci agar relasi Daily &amp; Actual tetap utuh. Total bahan setiap baris dihitung otomatis mengikuti luas masing-masing.</p>
      </div>}

      <div className="daily-form-group"><div className="daily-form-group-title"><span>04</span><div><strong>Detail Paddock</strong><small>Variety, stage, farm dan keterangan (khusus baris ini).</small></div></div><div className="plan-grid monthly-edit-detail-grid">
        <label><span>Variety</span><input value={editVariety} onChange={e=>setEditVariety(e.target.value)}/></label>
        <label><span>Master Variety</span><input value={editMasterVariety} onChange={e=>setEditMasterVariety(e.target.value)}/></label>
        <label><span>Stage</span><input value={editStage} onChange={e=>setEditStage(e.target.value)}/></label>
        <label><span>Farm</span><input value={editFarm} onChange={e=>setEditFarm(e.target.value)}/></label>
        <label className="plan-span-2"><span>Keterangan</span><input value={editNotes} onChange={e=>setEditNotes(e.target.value)}/></label>
      </div></div>
      <div className="daily-form-group monthly-edit-locked"><div className="daily-form-group-title"><span>05</span><div><strong>Identitas Terkunci</strong><small>Dipertahankan agar Daily dan Actual tetap terhubung.</small></div></div><div className="plan-grid">
        <label><span>Plan ID</span><input value={editing.planLineId} readOnly/></label><label><span>PID</span><input value={editing.pid} readOnly/></label>
      </div></div>
    </>:<div className="daily-form-group"><div className="daily-form-group-title"><span>01</span><div><strong>Progress Manual</strong><small>Ditambahkan ke Actual Plan terhubung.</small></div></div><div className="plan-grid">
      <label><span>Actual dari Actual Plan</span><input value={formatHa(editing.linkedActualAreaHa)} readOnly/></label>
      <label><span>Progress Manual / Historis (Ha)</span><input type="number" min="0" step="0.0001" value={progressManual} onChange={e=>setProgressManual(e.target.value)}/></label>
      <label><span>Total Actual setelah update</span><input value={formatHa(editing.linkedActualAreaHa+num(progressManual))} readOnly/></label>
      <label><span>Target</span><input value={formatHa(editing.targetAreaHa)} readOnly/></label>
      <label className="plan-span-2"><span>Catatan Progress</span><input value={progressNote} onChange={e=>setProgressNote(e.target.value)} placeholder="Contoh: progress sebelum penggunaan Actual Plan web"/></label>
    </div></div>}
    <div className="daily-single-form-actions"><button type="submit" className="primary" disabled={busy}>{busy?'Menyimpan…':editMode==='details'?'Simpan Perubahan Monthly':'Simpan Update Progress'}</button><button type="button" onClick={closeEdit}>Batal</button></div>
  </form>:null

  const showActionBanner=Boolean(message&&!message.startsWith('Monthly ')&&!message.startsWith('Memuat Monthly '))
  const searchScopeBar=hasSearchText?(searchingSource?<div className="monthly-source-search-bar">
      <span><b>Cari lintas bulan aktif</b> · filter periode/week/company/farm/status diabaikan · {sourceSearchBusy?'sedang membaca data…':sourceSearchLoaded?sourceCatalog.length+' plan line diperiksa · '+filtered.length+' hasil ditemukan':'menyiapkan pencarian…'}</span>
      <div className="monthly-source-search-actions">
        <button type="button" className="monthly-cross-month-btn" onClick={()=>setCrossMonthMode(false)}>Kembali ke bulan ini</button>
        <button type="button" className="monthly-source-reset-btn" onClick={()=>{setQuery('');setCrossMonthMode(false)}}>Reset</button>
      </div>
    </div>:<div className="monthly-search-scope-bar">
      <span><span className="monthly-cross-month-badge">Bulan aktif</span> {filtered.length} hasil cocok · 0 bacaan Firestore tambahan</span>
      <button
        type="button"
        className="monthly-cross-month-btn"
        disabled={!canCrossMonth||sourceSearchBusy}
        title={!canCrossMonth?`Ketik minimal ${MIN_CROSS_MONTH_SEARCH_CHARS} karakter untuk cari lintas bulan`:'Cari ke seluruh bulan di Firestore (cache sesi 10 menit)'}
        onClick={()=>void triggerCrossMonthSearch()}
      >
        {canCrossMonth?'Cari lintas bulan':`Cari lintas bulan (min. ${MIN_CROSS_MONTH_SEARCH_CHARS} karakter)`}
      </button>
    </div>):null

  if(compact)return <section className="monthly-period-list">
    <h2 className="prd-sr-only">MONTHLY PLAN · PLAN PER PERIODE — {selectedMonth||'-'} · {selectedWeek==='ALL'?'Semua Week':selectedWeek||'Semua Week'}</h2>
    {showActionBanner&&<div className="alert monthly-status-banner monthly-status-banner-closable">
      <span>{message}</span>
      <button type="button" className="monthly-status-close" aria-label="Tutup pesan" onClick={()=>setMessage('')}>×</button>
    </div>}
    <div className="monthly-kpi-panel">
      <div className="monthly-kpi-row">
        <div className="cards compact-period-cards monthly-active-totals monthly-kpi-strip">
          <div className="card monthly-kpi-card">
            <span>PLAN LINE</span>
            <strong>{filtered.length}</strong>
            <small>{rows.length?`/ ${rows.length} (${selectedWeek==='ALL'?'Semua W':selectedWeek||'Semua W'})`:(selectedWeek==='ALL'?'Semua Week':selectedWeek||'Semua Week')}</small>
          </div>
          <div className="card monthly-kpi-card">
            <span>TARGET</span>
            <strong>{formatHa(totals.target)}</strong>
            <small>Rencana luas</small>
          </div>
          <div className="card monthly-kpi-card">
            <span>DAILY</span>
            <strong>{formatHa(totals.scheduled)}</strong>
            <small>Sisa {formatHa(totals.unallocated)}</small>
          </div>
          <div className="card monthly-kpi-card is-actual">
            <span>ACTUAL</span>
            <strong>{formatHa(totals.actual)}</strong>
            <small>Bal {formatHa(totals.balance)}</small>
          </div>
        </div>
        <button
          type="button"
          className={'monthly-activity-toggle-btn'+(activityDrawerOpen?' is-open':'')}
          aria-expanded={activityDrawerOpen}
          onClick={()=>setActivityDrawerOpen(open=>!open)}
        >
          <span>Ringkasan Activity ({activitySummary.length})</span>
          {activityFilter!=='ALL'&&<span className="monthly-summary-active-pill">{activityFilter}</span>}
          <span className="monthly-activity-chevron" aria-hidden="true">{activityDrawerOpen?'▴':'▾'}</span>
        </button>
      </div>
      {activityDrawerOpen&&<div className="monthly-activity-drawer">
        <div className="monthly-activity-overview-head">
          <div>
            <span className="eyebrow">RINGKASAN ACTIVITY</span>
            <h4>{activityFilter==='ALL'?'Semua Activity':activityFilter}</h4>
            <p>{scopeRows.length} plan line · Target {formatHa(scopeTotals.target)} · Actual {formatHa(scopeTotals.actual)}</p>
          </div>
          {activityFilter!=='ALL'&&<button type="button" onClick={()=>focusActivity('ALL')}>Tampilkan Semua</button>}
        </div>
        <div className="monthly-activity-summary-grid">
          {activitySummary.length>1&&<button type="button" className={'monthly-activity-summary-card monthly-activity-all-card '+(activityFilter==='ALL'?'active':'')} onClick={()=>focusActivity('ALL')} aria-pressed={activityFilter==='ALL'}>
            <div className="monthly-activity-summary-title"><strong>Semua Activity</strong><span>{scopeRows.length} plan</span></div>
            <div className="monthly-activity-summary-values"><span>Target <b>{formatHa(scopeTotals.target)}</b></span><span>Daily <b>{formatHa(scopeTotals.scheduled)}</b></span><span>Actual <b>{formatHa(scopeTotals.actual)}</b></span><span>Balance <b>{formatHa(scopeTotals.balance)}</b></span></div>
            <div className="monthly-activity-progress"><span style={{width:Math.min(Math.max(scopeTotals.target>0?scopeTotals.actual/scopeTotals.target*100:0,0),100)+'%'}}></span></div>
            <small>{formatPct(scopeTotals.target>0?scopeTotals.actual/scopeTotals.target*100:0)} dari total target</small>
          </button>}
          {activitySummary.map(item=>{const active=activityFilter===item.activity,progress=item.target>0?item.actual/item.target*100:0;return <button type="button" key={item.activity} className={'monthly-activity-summary-card '+(active?'active':'')} onClick={()=>focusActivity(item.activity)} aria-pressed={active}>
            <div className="monthly-activity-summary-title"><strong>{item.activity}</strong><span>{item.count} plan</span></div>
            <div className="monthly-activity-summary-values"><span>Target <b>{formatHa(item.target)}</b></span><span>Daily <b>{formatHa(item.scheduled)}</b></span><span>Actual <b>{formatHa(item.actual)}</b></span><span>Balance <b>{formatHa(item.balance)}</b></span></div>
            <div className="monthly-activity-progress"><span style={{width:Math.min(Math.max(progress,0),100)+'%'}}></span></div><small>{formatPct(progress)} dari target</small>
          </button>})}
        </div>
      </div>}
    </div>
    <div className={'monthly-period-viewbar monthly-unified-toolbar '+(searchingSource?'source-search-active':'')} role="region" aria-label="Filter, urutan, dan detail Plan per Periode">
      <div className="monthly-unified-search">
        <Input aria-label="Cari Monthly Plan / Paddock" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Cari WO, PID, Activity, CoA…"/>
        {query&&<button type="button" className="monthly-unified-clear-btn" aria-label="Hapus pencarian" onClick={()=>setQuery('')}>×</button>}
      </div>
      <div className="monthly-unified-selects">
        <select aria-label="Filter Status" value={status} onChange={e=>setStatus(e.target.value)} disabled={searchingSource}>
          <option value="ALL">Semua Status ({Object.values(statusCounts).reduce((sum,count)=>sum+count,0)})</option>
          {statuses.map(item=><option key={item} value={item}>{item} ({statusCounts[item]||0})</option>)}
        </select>
        {companies.length>1&&<select aria-label="Filter Company" value={company} onChange={e=>{setCompany(e.target.value);setFarm('ALL')}} disabled={searchingSource}>
          <option value="ALL">Semua Company</option>
          {companies.map(item=><option key={item} value={item}>{item}</option>)}
        </select>}
        {farms.length>1&&<select aria-label="Filter Farm" value={farm} onChange={e=>setFarm(e.target.value)} disabled={searchingSource}>
          <option value="ALL">Semua Farm</option>
          {farms.map(item=><option key={item} value={item}>{item}</option>)}
        </select>}
      </div>
      <span className="monthly-toolbar-sep" aria-hidden="true"/>
      <div className="monthly-sort-group">
        <div className="monthly-sort-pills">
          {([
            ['paddock', 'Paddock'],
            ['activity', 'Activity'],
            ['wo', 'WO'],
            ['recent', 'Baru'],
          ] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={'monthly-sort-pill'+(periodSort===value?' is-active':'')}
              aria-pressed={periodSort===value}
              onClick={()=>setPeriodSort(value)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="monthly-detail-mode-toggle" role="group" aria-label="Mode tampilan detail kartu">
        <button
          type="button"
          className={!showAllDetails?'is-active':undefined}
          aria-pressed={!showAllDetails}
          title="Ringkas (Sembunyikan Detail)"
          aria-label="Ringkas (Sembunyikan Detail)"
          onClick={()=>toggleGlobalDetails(false)}
        >
          Ringkas
        </button>
        <button
          type="button"
          className={showAllDetails?'is-active':undefined}
          aria-pressed={showAllDetails}
          title="Lengkap (Tampilkan Detail)"
          aria-label="Lengkap (Tampilkan Detail)"
          onClick={()=>toggleGlobalDetails(true)}
        >
          Lengkap
        </button>
      </div>
    </div>
    {searchScopeBar}
    <div id="monthly-period-results" className="monthly-period-card-list">{rowPager.visibleRows.map(row=>{
      const linkedDaily=linkedDailyForRow(row)
      const dailyDates=[...new Set(linkedDaily.map(item=>item.date).filter(Boolean))].sort()
      const actualSources=actualSourceSummary(row)
      const isDetailOpen=showAllDetails||expandedDetailIds.includes(row.id)
      const tone=statusTone(row.systemStatus,row.isCancelled)
      return <article className={'monthly-period-card monthly-card-tone-'+tone+(isDetailOpen?' is-detail-open':' is-compact-row')} key={row.id}>
        <div className="monthly-card-summary-row">
          <div className="monthly-card-essential">
            <span className="monthly-card-pid-pill" title="Paddock">📍 {row.pid||'-'}</span>
            <h4 className="monthly-card-activity-title">{row.description||row.activity}</h4>
            <div className="monthly-card-essential-meta">
              <span className="monthly-card-wo-pill">WO <strong>{row.woNumber||'-'}</strong></span>
              <span className="monthly-card-wk-pill">{searchingSource?row.monthKey+' · ':''}{row.week||'-'} · {row.companyCode||'-'}</span>
              {row.outsidePaddock&&<span className="monthly-card-outside-pill">Luar Paddock</span>}
              <span className={'monthly-status-badge monthly-status-'+tone}>{row.systemStatus}{row.isCancelled?' · CANCELLED':row.isFinished?' · FINISHED':''}</span>
              {!isDetailOpen&&row.materialsPreview.length>0&&<span className="monthly-card-mat-count-pill">{row.materialsPreview.length} material</span>}
            </div>
          </div>
          <div className="row-actions monthly-card-actions">
            <button type="button" className={'monthly-detail-toggle-btn'+(isDetailOpen?' is-open':'')} aria-expanded={isDetailOpen} onClick={()=>toggleRowDetail(row.id)}>
              {isDetailOpen?'Sembunyikan ▴':'Detail ▾'}
            </button>
            <button type="button" className="monthly-daily-link-button" disabled={!linkedDaily.length} onClick={()=>setExpandedDailyPlanId(current=>current===row.planLineId?'':row.planLineId)}>
              {linkedDaily.length?(dailyDates.length+' Daily'):'0 Daily'}
            </button>
            <div className="monthly-card-icon-group">
              {canWrite&&<>
                <button type="button" className="monthly-icon-action" title="Edit Monthly Plan" aria-label="Edit Monthly Plan" disabled={busy} onClick={()=>startDetails(row)}><MonthlyActionIcon name="edit"/></button>
                <button type="button" className="monthly-icon-action" title="Update progress manual" aria-label="Update progress manual" disabled={busy||row.isCancelled||row.isFinished} onClick={()=>startProgress(row)}><MonthlyActionIcon name="update"/></button>
                {row.isCancelled||row.isFinished
                  ?<button type="button" className="monthly-icon-action reopen" title="Buka kembali plan" aria-label="Buka kembali plan" disabled={busy} onClick={()=>void reopenPlan(row)}><MonthlyActionIcon name="reopen"/></button>
                  :<>
                    <button type="button" className="monthly-icon-action finish" title="Finish plan" aria-label="Finish plan" disabled={busy||row.systemActualAreaHa<=0||row.systemActualAreaHa>=row.targetAreaHa-0.0001} onClick={()=>void finishPlan(row)}><MonthlyActionIcon name="finish"/></button>
                    <button type="button" className="monthly-icon-action cancel" title="Cancel plan" aria-label="Cancel plan" disabled={busy} onClick={()=>void cancelPlan(row)}><MonthlyActionIcon name="cancel"/></button>
                  </>}
              </>}
              {isOwner&&<button type="button" className="monthly-icon-action trash monthly-card-delete" title="Hapus Monthly Plan" aria-label="Hapus Monthly Plan" disabled={busy} onClick={()=>void deleteRows([row],'Plan ID '+row.planLineId)}><MonthlyActionIcon name="trash"/></button>}
            </div>
          </div>
        </div>
        {isDetailOpen&&<div className="monthly-card-detail-drawer">
          <div className="monthly-period-metrics">
            <span>Target <b>{formatHa(row.targetAreaHa)}</b></span>
            <span>Daily <b>{formatHa(row.scheduledAreaHa)}</b></span>
            <span className="monthly-actual-metric">Actual <b>{formatHa(row.systemActualAreaHa)}</b>{actualSources.length>0&&<small className="monthly-actual-source-inline">{actualSources.map(source=>source.label+' '+formatHa(source.area)).join(' · ')}</small>}</span>
            <span>Balance <b>{formatHa(row.systemBalanceHa)}</b></span>
            <span className="monthly-progress-metric">Progress <b>{formatPct(row.progressPct)}</b></span>
          </div>
          <div className="monthly-card-materials">
            <span className="monthly-card-materials-title">Material &amp; Dosis</span>
            {row.materialsPreview.length>0
              ?<div className="monthly-card-material-chips">
                {row.materialsPreview.map((m,idx)=><span className="monthly-card-material-chip" key={`${m.material}-${idx}`}>
                  <strong>{m.material}</strong> · Dosis {formatQty(m.dosePerHa)} {m.unit}/Ha · Total {formatQty(m.totalMaterial)} {m.unit}
                </span>)}
              </div>
              :<span className="muted">Belum ada rincian material/dosis pada plan ini.</span>}
          </div>
          {actualSources.length>0&&<div className="monthly-actual-source-strip"><span className="monthly-actual-source-title">Sumber Actual</span><div>{actualSources.map(source=><button type="button" className="monthly-actual-source-chip" key={source.label} disabled={source.label==='Progress Manual'||!source.ids.length} onClick={()=>source.ids.length&&onOpenActualSource?.({monthlyPlanLineId:row.planLineId,actualReportIds:source.ids,label:source.label})} title={source.label==='Progress Manual'?'Progress manual diedit dari Monthly Plan':'Buka data sumber '+source.label}><b>{source.label}</b><strong>{formatHa(source.area)}</strong><small>{source.label==='Progress Manual'?'input manual':source.count+' record'+(source.dates.size?' · '+source.dates.size+' tgl':'')+' · buka data →'}</small></button>)}</div></div>}
          <div className="monthly-card-extra-meta">
            <div className="monthly-card-eyebrow-row"><span className="monthly-card-planid">{row.planLineId}</span><span className="muted">{row.farm||'-'}{row.variety?' · '+row.variety:''}{row.stage?' · Stage '+row.stage:''}</span></div>
            <p className="muted monthly-card-wo">WO <strong>{row.woNumber}</strong> · Operation {row.operationCode||'-'} · CoA {row.coaCode||'-'} · Shift Rencana {row.plannedShift==='ALL'?'Semua Shift (1 & 2)':row.plannedShift||'-'}{row.plannedDate?' · '+row.plannedDate:''}</p>
            {row.notes&&<p className="muted">Catatan: {row.notes}</p>}
            {row.isCancelled&&<p className="monthly-cancelled-note">🚫 CANCELLED{row.cancelReason?' · '+row.cancelReason:''}</p>}
            {row.isFinished&&<p className="monthly-finished-note">✓ FINISHED{row.finishReason?' · '+row.finishReason:''}</p>}
            {row.manualActualAreaHa>0&&<p className="muted">📝 Progress manual {formatHa(row.manualActualAreaHa)}</p>}
          </div>
        </div>}
        {expandedDailyPlanId===row.planLineId&&<div className="monthly-linked-daily"><div><strong>Daily Plan terkait</strong><span>{linkedDaily.length} record · {dailyDates.length} tanggal</span></div><div className="monthly-linked-daily-list">{dailyDates.map(date=>{const dateRows=linkedDaily.filter(item=>item.date===date),area=dateRows.reduce((sum,item)=>sum+item.areaHa,0);return <button type="button" key={date} onClick={()=>onOpenDailyPlan?.({date,monthlyPlanLineId:row.planLineId,pid:row.pid})}><span>📅 {shortDate(date)}</span><strong>{formatHa(area)}</strong><small>{dateRows.map(item=>'Shift '+(item.shift||'-')+(item.foreman?' · '+item.foreman:'')).filter((value,index,array)=>array.indexOf(value)===index).join(' | ')}</small><b>Buka Daily →</b></button>})}</div></div>}
      </article>
    })}</div>
    {!filtered.length&&<div className="daily-draft-empty">Belum ada Monthly Plan pada periode ini.</div>}
    {filtered.length>0&&<TablePaginationFooter visibleCount={rowPager.visibleCount} totalCount={rowPager.totalCount} hasMore={rowPager.hasMore} loading={busy} itemLabel="plan line" onLoadMore={rowPager.loadMore}/>}
    {editPanel}
    <SoftDeleteRestorePanel user={user} table="monthly_plans" tableLabel="Monthly Plan" onRestored={()=>void load()}/>
  </section>

  return <section>
    <div className="section-head"><div><div className="eyebrow">MONTHLY PLAN</div><h2>Daftar & Progress</h2><p className="muted">Actual sistem = Actual Plan terhubung + progress manual/historis. Cancel menutup sisa pekerjaan dan mengubah status sistem menjadi DONE tanpa membuat Actual palsu.</p></div><div style={{display:'flex',gap:10,flexWrap:'wrap'}}><ExcelExportMenu schema={SCHEMA_MONTHLY_PLAN} allRows={rows.map(mapMonthlyExport)} filteredRows={filtered.map(mapMonthlyExport)} user={user} onStatus={setMessage} onImportRows={canWrite?importMonthlyFromExcel:undefined}/><button type="button" className="monthly-excel-trigger" disabled={exporting} onClick={openExportDialog}><ExcelIcon/><span>Export Excel</span></button><YinYangRefreshButton busy={busy} label="Refresh Progress" onClick={()=>void load()}/>{isOwner&&<button type="button" disabled={busy||!filtered.length} onClick={()=>void deleteRows(filtered,hasActiveFilter?'sesuai filter saat ini':'SEMUA Monthly Plan')} style={{borderColor:'#b91c1c',color:'#b91c1c'}}>{hasActiveFilter?'Hapus Sesuai Filter ('+filtered.length+')':'Hapus Semua Plan ('+filtered.length+')'}</button>}</div></div>
    {exportDialog}
    {message&&<div className="alert" style={{whiteSpace:'pre-line'}}>{message}</div>}
    <div className="panel premium-filter-panel compact-filter-panel" style={{marginTop:18}}><div className="premium-filter-grid filter-grid-auto">
      <label className="premium-filter-field"><span>Bulan</span><select value={month} onChange={e=>setMonth(e.target.value)}><option value="ALL">Semua Bulan</option>{months.map(x=><option key={x} value={x}>{x}</option>)}</select></label>
      <label className="premium-filter-field"><span>Week</span><select value={week} onChange={e=>setWeek(e.target.value)}><option value="ALL">Semua Week</option>{availableFilterWeeks.map(x=>{const cfg=activeMonthWeeks.find(item=>item.code===x);return <option key={x} value={x}>{cfg?`${x} (${cfg.startDay}–${cfg.endDay})`:x}</option>})}</select></label>
      <label className="premium-filter-field"><span>Company</span><select value={company} onChange={e=>{setCompany(e.target.value);setFarm('ALL')}}><option value="ALL">Semua Company</option>{companies.map(x=><option key={x}>{x}</option>)}</select></label>
      <label className="premium-filter-field"><span>Farm</span><select value={farm} onChange={e=>setFarm(e.target.value)}><option value="ALL">Semua Farm</option>{farms.map(x=><option key={x}>{x}</option>)}</select></label><label className="premium-filter-field"><span>Activity</span><select value={activityFilter} onChange={e=>setActivityFilter(e.target.value)}><option value="ALL">Semua Activity</option>{activitySummary.map(item=><option key={item.activity} value={item.activity}>{item.activity} ({item.count})</option>)}</select></label>
      <label className="premium-filter-field"><span>Status Sistem</span><select value={status} onChange={e=>setStatus(e.target.value)}><option value="ALL">Semua Status</option>{statuses.map(x=><option key={x}>{x}</option>)}</select></label>
      <label className="premium-filter-field"><span>Cari</span><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="WO / Operation / CoA / PID / Activity"/></label>
    </div></div>
    {searchScopeBar}
    <div className="cards" style={{marginTop:18}}><div className="card"><span>PLAN LINE</span><strong>{filtered.length}</strong></div><div className="card"><span>TARGET MONTHLY</span><strong>{formatHa(totals.target)}</strong></div><div className="card"><span>DAILY PLAN</span><strong>{formatHa(totals.scheduled)}</strong></div><div className="card"><span>BELUM DIJADWALKAN</span><strong style={{color:totals.unallocated<0?'#b91c1c':undefined}}>{formatHa(totals.unallocated)}</strong></div><div className="card"><span>ACTUAL</span><strong>{formatHa(totals.actual)}</strong></div><div className="card"><span>BALANCE ACTUAL</span><strong style={{color:totals.balance<0?'#b91c1c':undefined}}>{formatHa(totals.balance)}</strong></div></div>
    <div className="panel" style={{marginTop:18}}><div className="table-wrap"><table><thead><tr><th>Plan ID</th><th>WO / CoA / Shift</th><th>Bulan / Week</th><th>Company / Farm</th><th>PID</th><th>Activity</th><th>Variety</th><th>Target</th><th>Daily Plan</th><th>Actual Linked</th><th>Manual</th><th>Balance</th><th>Progress</th><th>Status</th><th>Keterangan</th><th>Aksi</th></tr></thead><tbody>{busy&&!rows.length?<TableSkeletonRows columns={16} label="Memuat Monthly Plan…"/>:rowPager.visibleRows.map(row=>{const actualSources=actualSourceSummary(row);return <tr key={row.id}><td><strong>{row.planLineId}</strong></td><td><strong>{row.woNumber||'-'}</strong><br/><small>Operation {row.operationCode||'-'} · CoA {row.coaCode||'-'} · Shift {row.plannedShift==='ALL'?'Semua Shift':row.plannedShift||'-'}{row.plannedDate?' · '+row.plannedDate:''}</small></td><td>{row.monthKey}<br/><span className="muted">{row.week}</span></td><td>{row.companyCode||'-'}<br/><span className="muted">{row.farm||'-'}</span></td><td>{row.pid}<br/><span className="muted">{row.stage||'-'}</span>{row.outsidePaddock&&<><br/><span className="monthly-card-outside-pill">Luar Paddock</span></>}</td><td>{row.description}<br/><span className="muted">{row.activity||'-'}</span></td><td>{row.variety||row.masterVariety||'-'}</td><td>{formatHa(row.targetAreaHa)}</td><td>{formatHa(row.scheduledAreaHa)}</td><td>{formatHa(row.linkedActualAreaHa)}{actualSources.filter(source=>source.label!=='Progress Manual').length>0&&<div className="monthly-table-actual-source">{actualSources.filter(source=>source.label!=='Progress Manual').map(source=><span key={source.label}>{source.label}: {formatHa(source.area)}</span>)}</div>}</td><td>{formatHa(row.manualActualAreaHa)}{row.manualActualAreaHa>0&&<div className="monthly-table-actual-source"><span>Progress Manual</span></div>}</td><td>{formatHa(row.systemBalanceHa)}</td><td>{formatPct(row.progressPct)}</td><td><span className={'monthly-status-badge monthly-status-'+statusTone(row.systemStatus,row.isCancelled)}>{row.systemStatus}{row.isCancelled?' · CANCELLED':''}</span></td><td>{row.notes||'-'}{row.cancelReason&&<><br/><span className="muted">Cancel: {row.cancelReason}</span></>}{row.finishReason&&<><br/><span className="monthly-finished-note">Finish: {row.finishReason}</span></>}</td><td><div className="row-actions monthly-table-actions">{canWrite&&<><button type="button" className="monthly-icon-action" title="Edit" aria-label="Edit" disabled={busy} onClick={()=>startDetails(row)}><MonthlyActionIcon name="edit"/></button><button type="button" className="monthly-icon-action" title="Update progress" aria-label="Update progress" disabled={busy||row.isCancelled||row.isFinished} onClick={()=>startProgress(row)}><MonthlyActionIcon name="update"/></button>{row.isCancelled||row.isFinished?<button type="button" className="monthly-icon-action reopen" title="Buka kembali" aria-label="Buka kembali" disabled={busy} onClick={()=>void reopenPlan(row)}><MonthlyActionIcon name="reopen"/></button>:<><button type="button" className="monthly-icon-action finish" title="Finish" aria-label="Finish" disabled={busy||row.systemActualAreaHa<=0||row.systemActualAreaHa>=row.targetAreaHa-0.0001} onClick={()=>void finishPlan(row)}><MonthlyActionIcon name="finish"/></button><button type="button" className="monthly-icon-action cancel" title="Cancel" aria-label="Cancel" disabled={busy} onClick={()=>void cancelPlan(row)}><MonthlyActionIcon name="cancel"/></button></>}</>}{isOwner&&<button type="button" className="monthly-icon-action trash" title="Hapus" aria-label="Hapus" disabled={busy} onClick={()=>void deleteRows([row],'Plan ID '+row.planLineId)}><MonthlyActionIcon name="trash"/></button>}</div></td></tr>})}</tbody></table></div>{!busy&&!filtered.length&&<p className="muted">Tidak ada record sesuai filter.</p>}<TablePaginationFooter visibleCount={rowPager.visibleCount} totalCount={rowPager.totalCount} hasMore={rowPager.hasMore} loading={busy} itemLabel="plan line" onLoadMore={rowPager.loadMore}/></div>
    {editPanel}
    <SoftDeleteRestorePanel user={user} table="monthly_plans" tableLabel="Monthly Plan" onRestored={()=>void load()}/>
    <div className="panel" style={{marginTop:18}}><h3>Riwayat Import Monthly Plan</h3><p className="muted">10 import terakhir.</p><div className="table-wrap"><table><thead><tr><th>Waktu</th><th>File</th><th>Total</th><th>C/U/N/P</th><th>Warning</th><th>Error</th><th>Oleh</th></tr></thead><tbody>{logs.map(log=><tr key={log.id}><td>{formatDateTime(log.importedAt)}</td><td>{log.sourceFileName}</td><td>{log.total}</td><td>{log.created}/{log.updated}/{log.unchanged}/{log.protected}</td><td>{log.warnings}</td><td>{log.errors}</td><td>{log.importedBy}</td></tr>)}</tbody></table></div>{!logs.length&&<p className="muted">Belum ada riwayat import Monthly Plan.</p>}</div>
  </section>
}
