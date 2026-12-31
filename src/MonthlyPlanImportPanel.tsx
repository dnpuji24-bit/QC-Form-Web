import { ChangeEvent, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { getUserProfileDoc } from './userRepository'
import * as XLSX from 'xlsx'
import { collection, doc, getDocs, query as fsQuery, serverTimestamp, setDoc, where, writeBatch } from 'firebase/firestore'
import { firebaseAuth, firebaseAuthPersistenceReady, firestoreDb } from './firebase'
import { FALLBACK_COMPANIES, type CompanyRecord } from './companyMaster'
import type { User } from './types'
import { canEditAccess } from './accessControl'
import { SCHEMA_MONTHLY_PLAN, logExcelExchangeAudit } from './excelExchange'
import ExcelExportMenu from './components/ExcelExportMenu'
import { archiveExcelToPrivateStorage } from './qcExcelStorageClient'
import YinYangRefreshButton from './YinYangRefreshButton'
import { resolveActualQuantity } from './bkmActualSync.mjs'
import { compareWeekCodes, getWeekRange, isValidWeekCode, mergeWeekCodesForMonth } from './planWeekCore.mjs'
import { loadMonthWeekConfig, useMonthWeekConfig } from './planWeekStore'

type Props={user:User;selectedMonth?:string;selectedWeek?:string;canUploadImport?:boolean;onImported?:()=>void}
type SheetRow=Record<string,unknown>
type ImportStatus='CREATE'|'UPDATE'|'NO_CHANGE'|'PROTECTED'
type IssueLevel='ERROR'|'WARNING'|'INFO'
type Issue={level:IssueLevel;item?:string;message:string}
type ActivityComponent={sequence:number;label:string;activeIngredient:string;dosePerHa:number;unit:string}
type MasterPaddock={pid:string;companyCode:string;farm:string;variety:string;stage:string;areaPaddockHa:number;active:boolean}
type MasterActivity={id:string;activityCode:string;description:string;activity:string;type:string;activityCategory:string;companyScope:string;active:boolean;components:ActivityComponent[]}
type MasterRefs={paddocks:Map<string,MasterPaddock>;activities:Map<string,MasterActivity[]>;companies:CompanyRecord[]}
type ParsedPlan={
  docId:string;planLineId:string;year:number;monthLabel:string;monthNumber:number;monthKey:string;inputDate:string;startDate:string;endDate:string;week:string
  description:string;pid:string;targetAreaHa:number;variety:string;sourceStatus:string;status:string;actualAreaHa:number;balanceHa:number;calculatedBalanceHa:number
  activity:string;notes:string;companyCode:string;farm:string;stage:string;areaPaddockHa:number;masterVariety:string
  masterActivityId:string;activityCode:string;type:string;activityCategory:string;componentsSnapshot:ActivityComponent[]
}
type PreviewPlan=ParsedPlan&{importStatus:ImportStatus;changes:string[];previous?:Record<string,unknown>}
type ParsedFile={fileName:string;plans:ParsedPlan[];issues:Issue[]}
type FirestoreProfile={active?:boolean;role?:string;username?:string}
type ExportPlanRow={
  id:string;planLineId:string;woNumber:string;coaCode:string;operationCode:string;department:string;activityCode:string
  plannedShift:string;plannedDate:string;year:number;monthKey:string;monthLabel:string;week:string;inputDate:string
  startDate:string;endDate:string;companyCode:string;farm:string;pid:string;description:string;activity:string
  targetAreaHa:number;manualActualAreaHa:number;variety:string;masterVariety:string;sourceStatus:string;stage:string
  notes:string;type:string;activityCategory:string;cancelled:boolean;cancelReason:string;finished:boolean;finishReason:string
}

const MONTHS:Record<string,number>={jan:1,januari:1,feb:2,februari:2,mar:3,maret:3,apr:4,april:4,mei:5,may:5,jun:6,juni:6,jul:7,juli:7,agt:8,ags:8,agu:8,agustus:8,aug:8,sep:9,sept:9,september:9,okt:10,oktober:10,oct:10,nov:11,november:11,des:12,desember:12,dec:12}
const REQUIRED_HEADERS=['Tahun','Bulan','Input Date','Start Date','End Date','Weekly','Plan ID Baru','Deskripsi','Paddock','Luas Target(Ha)','Variety','Activity','Keterangan']

function text(value:unknown){return value===null||value===undefined?'':String(value).trim()}
function normalized(value:unknown){return text(value).toLowerCase().replace(/\s+/g,' ')}
function num(value:unknown){if(typeof value==='number'&&Number.isFinite(value))return value;const raw=text(value);if(!raw)return 0;const cleaned=raw.includes(',')?raw.replace(/\./g,'').replace(',','.'):raw;const parsed=Number(cleaned);return Number.isFinite(parsed)?parsed:0}
function rowValue(row:SheetRow,...names:string[]){const lookup=new Map(Object.keys(row).map(key=>[normalized(key),row[key]]));for(const name of names){const value=lookup.get(normalized(name));if(value!==undefined)return value}return undefined}
function pad(value:number){return String(value).padStart(2,'0')}
function isoDate(year:number,month:number,day:number){if(!year||!month||day<1||day>31)return'';return`${year}-${pad(month)}-${pad(day)}`}
function dateFromValue(value:unknown,year:number,month:number){
  if(value instanceof Date&&!Number.isNaN(value.getTime()))return`${value.getFullYear()}-${pad(value.getMonth()+1)}-${pad(value.getDate())}`
  if(typeof value==='number'&&Number.isFinite(value)){
    if(value>30000){const parsed=XLSX.SSF.parse_date_code(value);if(parsed)return isoDate(parsed.y,parsed.m,parsed.d)}
    if(value>=1&&value<=31)return isoDate(year,month,Math.round(value))
  }
  const raw=text(value);if(!raw)return''
  if(/^\d{1,2}$/.test(raw))return isoDate(year,month,Number(raw))
  const parsed=new Date(raw);if(!Number.isNaN(parsed.getTime()))return`${parsed.getFullYear()}-${pad(parsed.getMonth()+1)}-${pad(parsed.getDate())}`
  return''
}
function componentFromData(value:unknown):ActivityComponent[]{if(!Array.isArray(value))return[];return value.map((item,index)=>{const row=(item&&typeof item==='object'?item:{}) as Record<string,unknown>;return{sequence:num(row.sequence)||index+1,label:text(row.label)||`Bahan ${index+1}`,activeIngredient:text(row.activeIngredient),dosePerHa:num(row.dosePerHa),unit:text(row.unit)}}).filter(x=>x.activeIngredient&&x.dosePerHa>0)}
function companyFromData(id:string,data:Record<string,unknown>):CompanyRecord{return{id,code:text(data.code||id).toUpperCase(),name:text(data.name),prefixes:Array.isArray(data.prefixes)?data.prefixes.map(x=>text(x).toUpperCase()).filter(Boolean):[],active:data.active!==false}}
function planDocId(planLineId:string){return encodeURIComponent(planLineId.replaceAll('/','-')).slice(0,1400)}
function pidPrefix(pid:string){return text(pid).split('-')[0].toUpperCase()}
function canonical(value:unknown):unknown{if(Array.isArray(value))return value.map(canonical);if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value as Record<string,unknown>).filter(([,v])=>v!==undefined).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>[k,canonical(v)]));return value}
function same(a:unknown,b:unknown){return JSON.stringify(canonical(a))===JSON.stringify(canonical(b))}
function formatHa(value:number,digits=2){return`${new Intl.NumberFormat('id-ID',{minimumFractionDigits:digits,maximumFractionDigits:digits}).format(value)} Ha`}
function exportRowFromData(id:string,data:Record<string,unknown>):ExportPlanRow{
  return{
    id,planLineId:text(data.planLineId||data.planCode||id),woNumber:text(data.woNumber),coaCode:text(data.coaCode),
    operationCode:text(data.operationCode),department:text(data.department),activityCode:text(data.activityCode),
    plannedShift:text(data.plannedShift),plannedDate:text(data.plannedDate),year:num(data.year),
    monthKey:text(data.monthKey||data.month),monthLabel:text(data.monthLabel),week:text(data.week).toUpperCase(),
    inputDate:text(data.inputDate),startDate:text(data.startDate),endDate:text(data.endDate),
    companyCode:text(data.companyCode).toUpperCase(),farm:text(data.farm),pid:text(data.pid).toUpperCase(),
    description:text(data.description),activity:text(data.activity),targetAreaHa:num(data.targetAreaHa),
    manualActualAreaHa:num(data.manualActualAreaHa),variety:text(data.variety),masterVariety:text(data.masterVariety),
    sourceStatus:text(data.sourceStatus),stage:text(data.stage),notes:text(data.notes),type:text(data.type),
    activityCategory:text(data.activityCategory),cancelled:data.cancelled===true,cancelReason:text(data.cancelReason),
    finished:data.finished===true||text(data.sourceStatus).toUpperCase()==='FINISHED',finishReason:text(data.finishReason),
  }
}
function isCancelledRow(row:ExportPlanRow){return row.cancelled||row.sourceStatus.toUpperCase().includes('CANCEL')}
function isFinishedRow(row:ExportPlanRow){return row.finished||row.sourceStatus.toUpperCase()==='FINISHED'}
function autoStatusRow(row:ExportPlanRow,actual:number){if(isCancelledRow(row)||isFinishedRow(row))return'DONE';if(actual<=0)return'PLANNED';if(actual<row.targetAreaHa-0.0001)return'ON PROGRESS';if(Math.abs(actual-row.targetAreaHa)<=0.0001)return'DONE';return'OVER ACTUAL'}
function ExcelIcon(){return <svg className="monthly-excel-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="5.5" y="3" width="14.5" height="18" rx="2.2" fill="currentColor" opacity=".18"/><path d="M11 6h7v2h-7zm0 4h7v2h-7zm0 4h7v2h-7z" fill="currentColor"/><rect x="2" y="5.5" width="10" height="13" rx="1.8" fill="currentColor"/><path d="m4.6 9 1.45 2.35L7.55 9h1.7l-2.3 3.48L9.4 16H7.62l-1.6-2.46L4.43 16H2.7l2.4-3.52L2.88 9z" fill="#fff"/></svg>}

async function writerContext(appUser:User){
  const db=firestoreDb,auth=firebaseAuth;if(!db||!auth)throw new Error('Firebase belum terkonfigurasi.')
  const current=auth.currentUser;if(!current)throw new Error('Firebase Auth belum terhubung. Login ulang terlebih dahulu.')
  const snap=await getUserProfileDoc(current.uid,{db:db});if(!snap.exists())throw new Error('Profil Firebase user tidak ditemukan.')
  const profile=snap.data() as FirestoreProfile;if(profile.active!==true)throw new Error('Profil Firebase tidak aktif.')
  if(!['owner','asisten'].includes(profile.role||'')||!['owner','asisten'].includes(appUser.role))throw new Error('Role tidak memiliki izin import Monthly Plan.')
  return{db,username:profile.username||appUser.username}
}

async function roundTripWriterContext(appUser:User){
  const db=firestoreDb,auth=firebaseAuth;if(!db||!auth)throw new Error('Firebase belum tersedia.')
  await firebaseAuthPersistenceReady;if(typeof auth.authStateReady==='function')await auth.authStateReady()
  const current=auth.currentUser;if(!current)throw new Error('Sesi Firebase belum aktif. Login ulang lalu coba lagi.')
  const snap=await getUserProfileDoc(current.uid,{db:db});if(!snap.exists())throw new Error('Profil user tidak ditemukan.')
  const p=snap.data() as Record<string,unknown>
  if(p.active!==true||!canEditAccess(appUser,'data_plan_monthly'))throw new Error('Hak akses Edit Monthly Plan belum diberikan.')
  return{db,username:text(p.username)||appUser.username}
}

async function loadMasterRefs():Promise<MasterRefs>{
  if(!firestoreDb)throw new Error('Firestore belum tersedia.')
  const[paddockSnap,activitySnap,companySnap]=await Promise.all([getDocs(collection(firestoreDb,'master_paddocks')),getDocs(collection(firestoreDb,'master_activities')),getDocs(collection(firestoreDb,'master_companies'))])
  const paddocks=new Map<string,MasterPaddock>()
  paddockSnap.docs.forEach(item=>{const data=item.data() as Record<string,unknown>,pid=text(data.pid||item.id).toUpperCase();paddocks.set(pid,{pid,companyCode:text(data.companyCode).toUpperCase(),farm:text(data.farm),variety:text(data.variety),stage:text(data.currentStage||'PC'),areaPaddockHa:num(data.areaPlantedHa),active:data.active!==false})})
  const activities=new Map<string,MasterActivity[]>()
  activitySnap.docs.forEach(item=>{const data=item.data() as Record<string,unknown>,description=text(data.description),row:MasterActivity={id:item.id,activityCode:text(data.activityCode),description,activity:text(data.activity),type:text(data.type).toUpperCase(),activityCategory:text(data.activityCategory).toUpperCase(),companyScope:text(data.companyScope||'GLOBAL').toUpperCase(),active:data.active===true,components:componentFromData(data.components)},key=normalized(description),list=activities.get(key)||[];list.push(row);activities.set(key,list)})
  const companies=companySnap.empty?FALLBACK_COMPANIES:companySnap.docs.map(item=>companyFromData(item.id,item.data() as Record<string,unknown>)).filter(x=>x.active)
  return{paddocks,activities,companies}
}

function parseWorkbook(buffer:ArrayBuffer,fileName:string,refs:MasterRefs):ParsedFile{
  const workbook=XLSX.read(buffer,{type:'array',cellDates:true}),sheetName=workbook.SheetNames[0],sheet=workbook.Sheets[sheetName]
  if(!sheet)throw new Error('Workbook tidak memiliki sheet yang bisa dibaca.')
  const rows=XLSX.utils.sheet_to_json<SheetRow>(sheet,{defval:null,raw:true})
  if(!rows.length)throw new Error('Sheet Monthly Plan kosong.')
  const keys=new Set(Object.keys(rows[0]).map(normalized))
  const isExportFormat=keys.has('plan line id')&&keys.has('bulan')&&keys.has('paddock')&&keys.has('activity')
  if(!isExportFormat){
    const missing=REQUIRED_HEADERS.filter(header=>!keys.has(normalized(header)))
    if(missing.length)throw new Error(`Header wajib belum lengkap: ${missing.join(', ')}.`)
  }
  const issues:Issue[]=[],plans:ParsedPlan[]=[],seenIds=new Map<string,number>()
  rows.forEach((row,index)=>{
    const sourceRow=index+2,rawBulan=text(rowValue(row,'Bulan')),ymMatch=/^(\d{4})-(\d{2})$/.exec(rawBulan)
    const year=Math.round(num(rowValue(row,'Tahun')))||(ymMatch?Number(ymMatch[1]):0)
    const monthLabel=ymMatch?rawBulan:rawBulan
    const monthNumber=ymMatch?Number(ymMatch[2]):(MONTHS[normalized(monthLabel)]||0)
    const week=text(rowValue(row,'Weekly','Week')).toUpperCase()
    const planLineId=text(rowValue(row,'Plan ID Baru','Plan Line ID'))
    const description=text(rowValue(row,'Deskripsi','Description'))
    const pid=text(rowValue(row,'Paddock')).toUpperCase()
    const targetAreaHa=num(rowValue(row,'Luas Target(Ha)','Luas Target (Ha)','Target (Ha)'))
    const variety=text(rowValue(row,'Variety','Master Variety')),sourceStatus='',actualAreaHa=0,balanceHa=0
    const activity=text(rowValue(row,'Activity'))
    const notes=text(rowValue(row,'Keterangan','Notes'))
    const completelyBlank=!year&&!monthLabel&&!week&&!planLineId&&!description&&!pid&&!targetAreaHa&&!activity;if(completelyBlank)return
    if(!year||!monthNumber||!week||!planLineId||!description||!pid||!activity){issues.push({level:'ERROR',item:planLineId||`Baris ${sourceRow}`,message:`Baris ${sourceRow}: Tahun, Bulan, Weekly, Plan ID Baru, Deskripsi, Paddock, dan Activity wajib terisi.`});return}
    if(!/^W[1-9]\d*$/.test(week))issues.push({level:'WARNING',item:planLineId,message:`Weekly ${week} di luar pola W1, W2, W3, dst. Nilai tetap disimpan sesuai file.`})
    const occurrence=(seenIds.get(planLineId)||0)+1;seenIds.set(planLineId,occurrence);if(occurrence>1){issues.push({level:'ERROR',item:planLineId,message:`Plan ID Baru duplikat: ${planLineId}. Satu Plan ID hanya boleh mewakili satu record.`});return}
    if(targetAreaHa<=0)issues.push({level:'WARNING',item:planLineId,message:`Luas Target ${formatHa(targetAreaHa)} tidak lebih dari 0. Data historis tetap boleh diimport untuk review.`})
    const monthKey=`${year}-${pad(monthNumber)}`,inputDate=dateFromValue(rowValue(row,'Input Date','Tanggal Rencana'),year,monthNumber),startDate=dateFromValue(rowValue(row,'Start Date'),year,monthNumber),endDate=dateFromValue(rowValue(row,'End Date'),year,monthNumber),calculatedBalanceHa=0
    const paddock=refs.paddocks.get(pid),prefix=pidPrefix(pid),prefixCompany=refs.companies.find(company=>company.prefixes.map(x=>x.toUpperCase()).includes(prefix)),companyCode=paddock?.companyCode||prefixCompany?.code||''
    if(!paddock)issues.push({level:'INFO',item:planLineId,message:`MASTER PENDING — PID ${pid} belum ditemukan di Master Paddock. Kondisi ini normal untuk paddock yang belum tertanam atau master belum diperbarui. Plan tetap dapat diimport; Farm/Stage/Area Paddock akan dilengkapi saat sinkronisasi master.`})
    if(!companyCode)issues.push({level:'WARNING',item:planLineId,message:`Company untuk PID ${pid} tidak dapat ditentukan dari Master Paddock/prefix.`})
    const candidates=refs.activities.get(normalized(description))||[],masterActivity=(candidates.find(x=>x.active&&(x.companyScope==='GLOBAL'||x.companyScope===companyCode))||candidates.find(x=>x.companyScope==='GLOBAL'||x.companyScope===companyCode)||candidates[0]||null)
    if(candidates.length>1)issues.push({level:'WARNING',item:planLineId,message:`Deskripsi ${description} memiliki ${candidates.length} record Master Activity. Import memilih ${masterActivity?.activityCode||masterActivity?.id||'record pertama'} untuk snapshot.`})
    if(!masterActivity)issues.push({level:'WARNING',item:planLineId,message:`Deskripsi ${description} belum ditemukan di Master Activity. Plan tetap diimport tanpa snapshot bahan/dosis.`})
    else{
      if(!masterActivity.active)issues.push({level:'INFO',item:planLineId,message:`Master Activity ${description} saat ini INACTIVE; data historis tetap diimport.`})
      if(activity&&normalized(activity)!==normalized(masterActivity.activity))issues.push({level:'WARNING',item:planLineId,message:`Activity file (${activity}) berbeda dengan Master Activity (${masterActivity.activity}). Nilai file tetap dipertahankan; metadata master disimpan terpisah.`})
    }
    plans.push({docId:planDocId(planLineId),planLineId,year,monthLabel,monthNumber,monthKey,inputDate,startDate,endDate,week,description,pid,targetAreaHa,variety,sourceStatus,status:'',actualAreaHa,balanceHa,calculatedBalanceHa,activity,notes,companyCode,farm:paddock?.farm||'',stage:paddock?.stage||'',areaPaddockHa:paddock?.areaPaddockHa||0,masterVariety:paddock?.variety||'',masterActivityId:masterActivity?.id||'',activityCode:masterActivity?.activityCode||'',type:masterActivity?.type||'',activityCategory:masterActivity?.activityCategory||'',componentsSnapshot:masterActivity?.components||[]})
  })
  return{fileName,plans,issues}
}

function importedShape(row:ParsedPlan){return{planLineId:row.planLineId,year:row.year,monthLabel:row.monthLabel,monthNumber:row.monthNumber,monthKey:row.monthKey,inputDate:row.inputDate,startDate:row.startDate,endDate:row.endDate,week:row.week,description:row.description,pid:row.pid,targetAreaHa:row.targetAreaHa,variety:row.variety,sourceStatus:row.sourceStatus,status:row.status,actualAreaHa:row.actualAreaHa,balanceHa:row.balanceHa,calculatedBalanceHa:row.calculatedBalanceHa,activity:row.activity,notes:row.notes,companyCode:row.companyCode,farm:row.farm,stage:row.stage,areaPaddockHa:row.areaPaddockHa,masterVariety:row.masterVariety}}
function existingShape(data:Record<string,unknown>){return{planLineId:text(data.planLineId||data.planCode),year:num(data.year),monthLabel:text(data.monthLabel),monthNumber:num(data.monthNumber),monthKey:text(data.monthKey||data.month),inputDate:text(data.inputDate),startDate:text(data.startDate),endDate:text(data.endDate),week:text(data.week),description:text(data.description),pid:text(data.pid),targetAreaHa:num(data.targetAreaHa),variety:text(data.variety),sourceStatus:text(data.sourceStatus),status:text(data.status),actualAreaHa:num(data.actualAreaHa),balanceHa:num(data.balanceHa),calculatedBalanceHa:num(data.calculatedBalanceHa),activity:text(data.activity),notes:text(data.notes),companyCode:text(data.companyCode),farm:text(data.farm),stage:text(data.stage),areaPaddockHa:num(data.areaPaddockHa),masterVariety:text(data.masterVariety)}}
function diffKeys(previous:Record<string,unknown>,row:ParsedPlan){const before=existingShape(previous),after=importedShape(row),changes:string[]=[];Object.keys(after).forEach(key=>{if(!same(before[key as keyof typeof before],after[key as keyof typeof after]))changes.push(key)});return changes}

async function compareFirestore(parsed:ParsedFile):Promise<PreviewPlan[]>{
  if(!firestoreDb)throw new Error('Firestore belum tersedia.')
  const snap=await getDocs(collection(firestoreDb,'monthly_plans')),existing=new Map(snap.docs.map(item=>[item.id,item.data() as Record<string,unknown>]))
  return parsed.plans.map(row=>{const previous=existing.get(row.docId);if(!previous)return{...row,importStatus:'CREATE' as ImportStatus,changes:[]};const changes=diffKeys(previous,row);if(!changes.length)return{...row,importStatus:'NO_CHANGE' as ImportStatus,changes:[],previous};if(text(previous.lastModifiedSource).toUpperCase()==='WEB')return{...row,importStatus:'PROTECTED' as ImportStatus,changes,previous};return{...row,importStatus:'UPDATE' as ImportStatus,changes,previous}})
}

export default function MonthlyPlanImportPanel({user,selectedMonth,selectedWeek,canUploadImport=true,onImported}:Props){
  const defaultMonth=selectedMonth||new Date().toISOString().slice(0,7)
  const[exchangeMonth,setExchangeMonth]=useState(defaultMonth)
  const[exchangeWeek,setExchangeWeek]=useState(selectedWeek||'ALL')
  const[exchangeRows,setExchangeRows]=useState<ExportPlanRow[]>([])
  const[exchangeBusy,setExchangeBusy]=useState(false)
  const[exchangeMessage,setExchangeMessage]=useState('')
  const[exportOpen,setExportOpen]=useState(false),[exporting,setExporting]=useState(false)
  const[exportFrom,setExportFrom]=useState(defaultMonth),[exportTo,setExportTo]=useState(defaultMonth),[exportWeeks,setExportWeeks]=useState<string[]>([])
  const { weeks: exchangeMonthWeeks } = useMonthWeekConfig(exchangeMonth)
  const availableWeeks=useMemo(()=>mergeWeekCodesForMonth(exchangeMonthWeeks,exchangeRows.map(r=>r.week).filter(isValidWeekCode)),[exchangeMonthWeeks,exchangeRows])

  const[parsed,setParsed]=useState<ParsedFile|null>(null),[preview,setPreview]=useState<PreviewPlan[]>([]),[busy,setBusy]=useState(false),[message,setMessage]=useState('')
  const canWriteMonthly=canEditAccess(user,'data_plan_monthly')
  const counts=useMemo(()=>({total:preview.length,create:preview.filter(x=>x.importStatus==='CREATE').length,update:preview.filter(x=>x.importStatus==='UPDATE').length,unchanged:preview.filter(x=>x.importStatus==='NO_CHANGE').length,protected:preview.filter(x=>x.importStatus==='PROTECTED').length,warnings:parsed?.issues.filter(x=>x.level==='WARNING').length||0,errors:parsed?.issues.filter(x=>x.level==='ERROR').length||0}),[preview,parsed])

  useEffect(()=>{if(selectedMonth&&/^\d{4}-\d{2}$/.test(selectedMonth))setExchangeMonth(selectedMonth)},[selectedMonth])
  useEffect(()=>{if(selectedWeek)setExchangeWeek(selectedWeek)},[selectedWeek])

  async function loadExchangeRows(targetMonth=exchangeMonth){
    if(!firestoreDb||!/^\d{4}-\d{2}$/.test(targetMonth))return
    setExchangeBusy(true)
    try{
      const snap=await getDocs(fsQuery(collection(firestoreDb,'monthly_plans'),where('monthKey','==',targetMonth)))
      const next=snap.docs
        .filter(x=>(x.data() as Record<string,unknown>).deleted!==true)
        .map(x=>exportRowFromData(x.id,x.data() as Record<string,unknown>))
        .sort((a,b)=>a.week.localeCompare(b.week,undefined,{numeric:true})||a.planLineId.localeCompare(b.planLineId,undefined,{numeric:true})||a.pid.localeCompare(b.pid,undefined,{numeric:true}))
      setExchangeRows(next)
    }catch(error){
      setExchangeMessage(error instanceof Error?error.message:'Gagal memuat data Monthly Plan untuk ekspor Excel.')
    }finally{
      setExchangeBusy(false)
    }
  }
  useEffect(()=>{void loadExchangeRows(exchangeMonth)},[exchangeMonth])

  useEffect(()=>{
    if(!exportOpen)return
    const previousOverflow=document.body.style.overflow
    document.body.style.overflow='hidden'
    const handleKey=(event:KeyboardEvent)=>{if(event.key==='Escape'&&!exporting)setExportOpen(false)}
    document.addEventListener('keydown',handleKey)
    return()=>{document.body.style.overflow=previousOverflow;document.removeEventListener('keydown',handleKey)}
  },[exportOpen,exporting])

  const filteredExchangeRows=useMemo(
    ()=>exchangeWeek==='ALL'?exchangeRows:exchangeRows.filter(row=>row.week===exchangeWeek),
    [exchangeRows,exchangeWeek],
  )

  const mapMonthlyExport=(row:ExportPlanRow)=>({
    planLineId:row.planLineId,monthKey:row.monthKey,week:row.week||'W1',pid:row.pid,description:row.description||row.activity,activity:row.activity,targetAreaHa:row.targetAreaHa,
    woNumber:row.woNumber,operationCode:row.operationCode,coaCode:row.coaCode,department:row.department,plannedShift:row.plannedShift||'ALL',plannedDate:row.plannedDate,
    variety:row.variety||row.masterVariety,stage:row.stage,farm:row.farm,notes:row.notes,
  })

  async function importMonthlyFromExcel(importedRows:Array<Record<string,unknown>>){
    const{db,username}=await roundTripWriterContext(user)
    const weekConfigsByMonth = new Map<string, Awaited<ReturnType<typeof loadMonthWeekConfig>>>()
    let applied=0,skipped=0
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
      const docId=planDocId(planLineId)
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
    await loadExchangeRows(exchangeMonth)
    onImported?.()
    return {applied,skipped,message:`Impor Monthly Plan selesai: ${applied} baris diterapkan${skipped?`, ${skipped} dilewati`:''}.`}
  }

  function openExportDialog(){
    setExportFrom(exchangeMonth);setExportTo(exchangeMonth)
    setExportWeeks(exchangeWeek&&exchangeWeek!=='ALL'&&availableWeeks.includes(exchangeWeek)?[exchangeWeek]:[...availableWeeks])
    setExportOpen(true)
  }
  function toggleExportWeek(value:string){setExportWeeks(current=>current.includes(value)?current.filter(item=>item!==value):[...current,value].sort(compareWeekCodes))}

  async function exportMonthlyExcel(){
    if(!firestoreDb){setExchangeMessage('Firestore belum tersedia.');return}
    if(!/^\d{4}-\d{2}$/.test(exportFrom)||!/^\d{4}-\d{2}$/.test(exportTo)){setExchangeMessage('Rentang bulan export tidak valid.');return}
    if(exportFrom>exportTo){setExchangeMessage('Bulan Mulai tidak boleh setelah Bulan Sampai.');return}
    if(!exportWeeks.length){setExchangeMessage('Pilih minimal satu Week untuk export.');return}
    setExporting(true);setExchangeMessage('Menyiapkan Excel Monthly Plan '+exportFrom+' s.d. '+exportTo+'…')
    try{
      const planSnap=await getDocs(fsQuery(collection(firestoreDb,'monthly_plans'),where('monthKey','>=',exportFrom),where('monthKey','<=',exportTo)))
      const selectedWeekSet=new Set(exportWeeks),planRows=planSnap.docs.filter(x=>(x.data() as Record<string,unknown>).deleted!==true).map(x=>exportRowFromData(x.id,x.data() as Record<string,unknown>)).filter(row=>selectedWeekSet.has(row.week.toUpperCase())).sort((a,b)=>a.monthKey.localeCompare(b.monthKey)||compareWeekCodes(a.week,b.week)||a.planLineId.localeCompare(b.planLineId,undefined,{numeric:true})||a.pid.localeCompare(b.pid,undefined,{numeric:true}))
      if(!planRows.length){setExchangeMessage('Tidak ada Monthly Plan pada rentang bulan dan Week yang dipilih.');setExportOpen(false);return}
      const ids=[...new Set(planRows.map(row=>row.planLineId).filter(Boolean))],dailyDocs:any[]=[],actualDocs:any[]=[]
      for(let i=0;i<ids.length;i+=30){const part=ids.slice(i,i+30),[d,a]=await Promise.all([getDocs(fsQuery(collection(firestoreDb,'daily_plans'),where('monthlyPlanLineId','in',part))),getDocs(fsQuery(collection(firestoreDb,'daily_reports'),where('monthlyPlanLineId','in',part)))]);dailyDocs.push(...d.docs);actualDocs.push(...a.docs)}
      const scheduled=new Map<string,number>(),linkedActual=new Map<string,number>()
      dailyDocs.filter(x=>(x.data() as Record<string,unknown>).deleted!==true).forEach(x=>{const d=x.data() as Record<string,unknown>,id=text(d.monthlyPlanLineId);if(id)scheduled.set(id,(scheduled.get(id)||0)+num(d.areaHa))})
      actualDocs.filter(x=>(x.data() as Record<string,unknown>).deleted!==true).forEach(x=>{const d=x.data() as Record<string,unknown>,id=text(d.monthlyPlanLineId);if(id)linkedActual.set(id,(linkedActual.get(id)||0)+resolveActualQuantity(d).areaHa)})
      const exportRows=planRows.map(row=>{const dailyHa=scheduled.get(row.planLineId)||0,linkedHa=linkedActual.get(row.planLineId)||0,totalActual=linkedHa+row.manualActualAreaHa,cancelled=isCancelledRow(row),finished=isFinishedRow(row),closed=cancelled||finished,balance=closed?0:row.targetAreaHa-totalActual,progress=cancelled?100:row.targetAreaHa>0?totalActual/row.targetAreaHa*100:0,statusValue=autoStatusRow(row,totalActual);return[row.monthKey,row.week,row.planLineId,row.woNumber,row.operationCode,row.coaCode,row.department,row.plannedShift,row.plannedDate,row.activityCode,row.companyCode,row.farm,row.pid,row.description,row.activity,row.type,row.activityCategory,row.variety,row.masterVariety,row.stage,row.targetAreaHa,dailyHa,closed?0:row.targetAreaHa-dailyHa,linkedHa,row.manualActualAreaHa,totalActual,balance,Number(progress.toFixed(2)),statusValue,finished?'YA':'TIDAK',row.finishReason,cancelled?'YA':'TIDAK',row.cancelReason,row.startDate,row.endDate,row.notes]})
      const headers=['Bulan','Week','Plan Line ID','Work Order (WO)','Operation Code','COA','Departement','Shift Rencana','Tanggal Rencana','Activity Code','Company','Farm','Paddock','Description','Activity','Type','Activity Category','Variety','Master Variety','Stage','Target (Ha)','Daily (Ha)','Sisa Belum Dijadwalkan (Ha)','Actual Linked (Ha)','Progress Manual (Ha)','Actual Total (Ha)','Balance (Ha)','Progress (%)','Status','Finished','Alasan Finish','Cancelled','Alasan Cancel','Start Date','End Date','Notes']
      const sheet=XLSX.utils.aoa_to_sheet([headers,...exportRows]),workbook=XLSX.utils.book_new()
      sheet['!cols']=headers.map(header=>({wch:/Description|Activity|Variety|Notes|Alasan/i.test(header)?24:/Plan Line|Paddock|Company|Status/i.test(header)?18:Math.min(22,Math.max(11,header.length+2))}))
      sheet['!autofilter']={ref:'A1:'+XLSX.utils.encode_col(headers.length-1)+(exportRows.length+1)}
      XLSX.utils.book_append_sheet(workbook,sheet,'Monthly Plan')
      const weekLabel=exportWeeks.length===availableWeeks.length?'ALL_WEEK':exportWeeks.join('-')
      const fileName='Monthly_Plan_'+exportFrom+'_to_'+exportTo+'_'+weekLabel+'.xlsx'
      XLSX.writeFile(workbook,fileName)
      const workbookBytes=XLSX.write(workbook,{type:'array',bookType:'xlsx'}) as ArrayBuffer
      const archived=await archiveExcelToPrivateStorage({direction:'export',pageKey:'monthly_plan',formatVersion:'v1',fileName,bytes:workbookBytes})
      await logExcelExchangeAudit({user,modul:'monthly_plan',jenis:'ekspor',berkas:fileName,versiFormat:'v1',jumlahBaris:planRows.length,jumlahGagal:0,status:'BERHASIL',berkasStoragePath:archived?.objectPath,storageBucket:archived?.bucket})
      setExportOpen(false);setExchangeMessage('Export Excel selesai: '+planRows.length+' Plan Line · '+exportFrom+' s.d. '+exportTo+' · '+weekLabel+'.')
    }catch(error){setExchangeMessage(error instanceof Error?error.message:'Export Excel Monthly Plan gagal.')}finally{setExporting(false)}
  }

  async function onFile(event:ChangeEvent<HTMLInputElement>){const file=event.target.files?.[0];if(!file)return;setBusy(true);setMessage('Membaca Monthly Plan dan Master Data…');try{const refs=await loadMasterRefs(),next=parseWorkbook(await file.arrayBuffer(),file.name,refs),nextPreview=await compareFirestore(next);setParsed(next);setPreview(nextPreview);setMessage(`Preview siap: ${next.plans.length} Plan Line; ${nextPreview.filter(x=>x.importStatus==='CREATE').length} CREATE / ${nextPreview.filter(x=>x.importStatus==='UPDATE').length} UPDATE / ${nextPreview.filter(x=>x.importStatus==='NO_CHANGE').length} NO CHANGE / ${nextPreview.filter(x=>x.importStatus==='PROTECTED').length} PROTECTED.`)}catch(error){setParsed(null);setPreview([]);setMessage(error instanceof Error?error.message:'File Monthly Plan gagal dibaca.')}finally{setBusy(false)}}
  async function refreshComparison(){if(!parsed)return;setBusy(true);setMessage('Membandingkan ulang dengan Firestore…');try{const next=await compareFirestore(parsed);setPreview(next);setMessage(`Perbandingan selesai: ${next.filter(x=>x.importStatus==='CREATE').length} CREATE / ${next.filter(x=>x.importStatus==='UPDATE').length} UPDATE / ${next.filter(x=>x.importStatus==='NO_CHANGE').length} NO CHANGE / ${next.filter(x=>x.importStatus==='PROTECTED').length} PROTECTED.`)}catch(error){setMessage(error instanceof Error?error.message:'Perbandingan gagal.')}finally{setBusy(false)}}

  async function confirmImport(){
    if(!parsed||!preview.length)return;if(counts.errors){setMessage(`Import diblokir karena masih ada ${counts.errors} ERROR.`);return}
    const writable=preview.filter(x=>x.importStatus==='CREATE'||x.importStatus==='UPDATE');if(!writable.length){setMessage(counts.protected?`Tidak ada data yang dapat ditulis. ${counts.protected} record dilindungi karena pernah diubah melalui Web.`:'Semua data sudah NO CHANGE. Firestore tidak diubah.');return}
    const confirmText=window.prompt(`Akan menulis ${writable.length} Monthly Plan ke Firestore. Record PROTECTED tidak akan ditimpa. Ketik IMPORT untuk lanjut.`,'');if(confirmText!=='IMPORT')return
    setBusy(true);setMessage('Mengimport Monthly Plan…')
    try{
      const{db,username}=await writerContext(user),batchId=`MP-${Date.now()}`,batch=writeBatch(db)
      writable.forEach(row=>{
        const existing=row.previous||{},refreshMaster=!existing.planLineId||row.changes.includes('description')
        const payload:Record<string,unknown>={...importedShape(row),sourceOrigin:text(existing.sourceOrigin)||'EXCEL',lastModifiedSource:'EXCEL',sourceFileName:parsed.fileName,lastImportBatchId:batchId,importedAt:serverTimestamp(),updatedAt:serverTimestamp(),updatedBy:username}
        if(row.importStatus==='CREATE'){payload.createdAt=serverTimestamp();payload.createdBy=username}
        if(refreshMaster||row.importStatus==='CREATE'){payload.masterActivityId=row.masterActivityId;payload.activityCode=row.activityCode;payload.type=row.type;payload.activityCategory=row.activityCategory;payload.componentsSnapshot=row.componentsSnapshot}else{payload.masterActivityId=existing.masterActivityId||row.masterActivityId;payload.activityCode=existing.activityCode||row.activityCode;payload.type=existing.type||row.type;payload.activityCategory=existing.activityCategory||row.activityCategory;payload.componentsSnapshot=existing.componentsSnapshot||row.componentsSnapshot}
        batch.set(doc(db,'monthly_plans',row.docId),payload,{merge:true})
      })
      batch.set(doc(db,'monthly_plan_import_logs',batchId),{batchId,sourceFileName:parsed.fileName,total:preview.length,created:counts.create,updated:counts.update,unchanged:counts.unchanged,protected:counts.protected,warnings:counts.warnings,errors:counts.errors,monthKeys:[...new Set(parsed.plans.map(x=>x.monthKey))].sort(),importedBy:username,importedAt:serverTimestamp()})
      await batch.commit()
      await logExcelExchangeAudit({user,modul:'monthly_plan',jenis:'impor',berkas:parsed.fileName,versiFormat:'v1',jumlahBaris:preview.length,jumlahGagal:counts.errors,status:counts.errors?'SEBAGIAN':'BERHASIL'})
      const next=await compareFirestore(parsed);setPreview(next)
      await loadExchangeRows(exchangeMonth)
      onImported?.()
      const remaining=next.filter(x=>x.importStatus==='CREATE'||x.importStatus==='UPDATE').length
      setMessage(`Import selesai. Ditulis ${writable.length} record (${counts.create} CREATE / ${counts.update} UPDATE). Verifikasi: ${next.filter(x=>x.importStatus==='NO_CHANGE').length} NO CHANGE, ${next.filter(x=>x.importStatus==='PROTECTED').length} PROTECTED${remaining?`, ${remaining} masih berbeda`:'. Firestore sinkron dengan file untuk record yang tidak dilindungi.'}`)
    }catch(error){setMessage(error instanceof Error?error.message:'Import Monthly Plan gagal.')}finally{setBusy(false)}
  }

  const exportDialog=exportOpen?createPortal(<div className="monthly-export-backdrop" role="dialog" aria-modal="true" aria-label="Export Monthly Plan ke Excel" onMouseDown={event=>{if(event.target===event.currentTarget&&!exporting)setExportOpen(false)}}><div className="monthly-export-dialog" onMouseDown={event=>event.stopPropagation()}>
    <div className="monthly-export-title"><div className="monthly-export-logo"><ExcelIcon/></div><div><span className="eyebrow">EXPORT MONTHLY PLAN</span><h3>Export ke Excel</h3><p>Pilih rentang bulan dan Week. Data diambil langsung dari Firestore, termasuk Daily, Actual, Balance, dan Status.</p></div><button type="button" className="monthly-export-close" disabled={exporting} onClick={()=>setExportOpen(false)} aria-label="Tutup">×</button></div>
    <div className="monthly-export-range"><label><span>Bulan Mulai</span><input type="month" value={exportFrom} onChange={e=>setExportFrom(e.target.value)}/></label><label><span>Bulan Sampai</span><input type="month" value={exportTo} onChange={e=>setExportTo(e.target.value)}/></label></div>
    <fieldset className="monthly-export-week-box"><legend>Week yang diexport</legend><div className="monthly-export-weeks">{availableWeeks.map(item=><label className={exportWeeks.includes(item)?'selected':''} key={item}><input type="checkbox" checked={exportWeeks.includes(item)} onChange={()=>toggleExportWeek(item)}/><span>{item}</span></label>)}</div><div className="monthly-export-week-actions"><button type="button" onClick={()=>setExportWeeks([...availableWeeks])}>Semua Week</button><button type="button" onClick={()=>setExportWeeks([])}>Kosongkan</button></div></fieldset>
    <div className="monthly-export-note">Rentang bersifat inklusif. Contoh 2026-08 s.d. 2026-10 dengan W2 + W4 akan mengekspor W2 dan W4 dari ketiga bulan tersebut.</div>
    <div className="monthly-export-actions"><button type="button" className="secondary" disabled={exporting} onClick={()=>setExportOpen(false)}>Batal</button><button type="button" className="monthly-excel-confirm" disabled={exporting||!exportWeeks.length} onClick={()=>void exportMonthlyExcel()}><ExcelIcon/>{exporting?'Menyiapkan Excel…':'Export Excel'}</button></div>
  </div></div>,document.body):null

  return <section className="monthly-import-panel">
    {exportDialog}
    <div className="section-head monthly-subpanel-header"><div className="monthly-heading-main"><div className="monthly-eyebrow-row"><span className="monthly-eyebrow-pill">MONTHLY PLAN · EXCEL EXCHANGE &amp; IMPORT</span></div><h2>Update / Import &amp; Ekspor Excel</h2><p className="muted">Kelola ekspor Excel per periode, unduh templat, impor balik bolak-balik, atau unggah berkas Monthly Plan final di satu tempat.</p></div></div>

    <div className="panel monthly-import-exchange-card">
      <div className="plan-section-title">
        <div>
          <span className="eyebrow">EKSPOR &amp; IMPOR BALIK EXCEL</span>
          <h3>Ekspor, Templat &amp; Impor Balik — {exchangeMonth} · {exchangeWeek==='ALL'?'Semua Week':exchangeWeek}</h3>
        </div>
        <YinYangRefreshButton busy={exchangeBusy} label="Refresh" compact onClick={()=>void loadExchangeRows(exchangeMonth)}/>
      </div>
      <div className="monthly-period-bar monthly-import-period-bar">
        <label className="monthly-period-field">
          <span>Periode Bulan</span>
          <input type="month" aria-label="Periode Bulan Ekspor" value={exchangeMonth} onChange={e=>{if(/^\d{4}-\d{2}$/.test(e.target.value))setExchangeMonth(e.target.value)}}/>
        </label>
        <label className="monthly-period-field">
          <span>Week Tersaring</span>
          <select aria-label="Week Tersaring" value={exchangeWeek} onChange={e=>setExchangeWeek(e.target.value)}>
            <option value="ALL">Semua Week ({availableWeeks.length}W)</option>
            {availableWeeks.map(w=>{const cfg=exchangeMonthWeeks.find(x=>x.code===w);return <option key={w} value={w}>{cfg?`${w} (${cfg.startDay}–${cfg.endDay})`:w}</option>})}
          </select>
        </label>
        <div className="monthly-period-badge">
          <span>DATA TERMUAT</span>
          <strong>{exchangeRows.length} bulan ini · {filteredExchangeRows.length} tersaring</strong>
        </div>
      </div>
      <div className="monthly-import-exchange-actions">
        <ExcelExportMenu
          schema={SCHEMA_MONTHLY_PLAN}
          allRows={exchangeRows.map(mapMonthlyExport)}
          filteredRows={filteredExchangeRows.map(mapMonthlyExport)}
          user={user}
          onStatus={setExchangeMessage}
          onImportRows={canWriteMonthly?importMonthlyFromExcel:undefined}
        />
        <button type="button" className="monthly-excel-trigger" disabled={exporting} onClick={openExportDialog}><ExcelIcon/><span>Export Excel</span></button>
      </div>
      {exchangeMessage&&<div className="alert monthly-status-banner" style={{marginTop:12,whiteSpace:'pre-line'}}>{exchangeMessage}</div>}
    </div>

    {canUploadImport?<div className="panel monthly-import-upload-card">
      <div className="plan-section-title">
        <div>
          <span className="eyebrow">IMPORT FORMAT FINAL</span>
          <h3>Upload Berkas Monthly Plan (.xlsx / .xls)</h3>
          <p className="muted">Plan ID Baru menjadi identitas record. Kolom Status, Luas Dikerjakan, dan Balance pada Excel dihitung dari Actual Plan yang terhubung. Record yang pernah diedit dari Web otomatis dilindungi (PROTECTED).</p>
        </div>
      </div>
      <label className="monthly-file-label"><span>File Monthly Plan (.xlsx / .xls)</span><input type="file" accept=".xlsx,.xls" onChange={onFile} disabled={busy}/></label>
      <div className="row-actions" style={{marginTop:14}}><button type="button" className="monthly-secondary-cta" onClick={()=>void refreshComparison()} disabled={busy||!parsed}>Bandingkan Firestore</button><button type="button" className="primary monthly-primary-cta" onClick={()=>void confirmImport()} disabled={busy||!parsed||!preview.length}>Confirm Import Firestore</button></div>
      {message&&<div className="alert monthly-status-banner" style={{marginTop:14,whiteSpace:'pre-line'}}>{message}</div>}
    </div>:<div className="panel"><div className="alert">Mode Hanya Lihat: unggah Update / Import Excel dinonaktifkan, namun ekspor Excel tetap dapat digunakan di atas.</div></div>}

    {parsed&&<>
      <div className="cards monthly-import-kpi-strip" style={{marginTop:16}}>
        <button type="button" className="card monthly-kpi-card"><span>PLAN LINE</span><strong>{counts.total}</strong></button><button type="button" className="card monthly-kpi-card"><span>CREATE</span><strong>{counts.create}</strong></button><button type="button" className="card monthly-kpi-card"><span>UPDATE</span><strong>{counts.update}</strong></button><button type="button" className="card monthly-kpi-card"><span>NO CHANGE</span><strong>{counts.unchanged}</strong></button><button type="button" className="card monthly-kpi-card"><span>PROTECTED</span><strong>{counts.protected}</strong></button><button type="button" className="card monthly-kpi-card"><span>WARNING</span><strong>{counts.warnings}</strong></button><button type="button" className="card monthly-kpi-card"><span>ERROR</span><strong>{counts.errors}</strong></button>
      </div>
      {parsed.issues.length>0&&<div className="panel" style={{marginTop:16}}><h3>Data Quality</h3><div className="table-wrap"><table><thead><tr><th>Level</th><th>Item</th><th>Keterangan</th></tr></thead><tbody>{parsed.issues.slice(0,200).map((issue,index)=><tr key={`${issue.level}-${index}`}><td><strong>{issue.level}</strong></td><td>{issue.item||'-'}</td><td>{issue.message}</td></tr>)}</tbody></table></div>{parsed.issues.length>200&&<p className="muted">Menampilkan 200 dari {parsed.issues.length} issue.</p>}</div>}
      <div className="panel" style={{marginTop:16}}><div className="section-head"><div><h3>Preview Import</h3><p className="muted">PROTECTED = record pernah diubah dari Web dan tidak akan ditimpa otomatis.</p></div></div><div className="table-wrap"><table><thead><tr><th>Status</th><th>Plan ID Baru</th><th>Bulan/Week</th><th>Company</th><th>PID</th><th>Deskripsi</th><th>Target</th><th>Luas Dikerjakan</th><th>Balance</th><th>Perubahan</th></tr></thead><tbody>{preview.slice(0,250).map(row=><tr key={row.docId}><td><strong>{row.importStatus}</strong></td><td>{row.planLineId}</td><td>{row.monthKey} / {row.week}</td><td>{row.companyCode||'-'}</td><td>{row.pid}</td><td>{row.description}</td><td>{formatHa(row.targetAreaHa)}</td><td><span className="muted">Dari Actual Plan</span></td><td><span className="muted">Dari Actual Plan</span></td><td>{row.changes.join(', ')||'-'}</td></tr>)}</tbody></table></div>{preview.length>250&&<p className="muted">Menampilkan 250 dari {preview.length} record.</p>}</div>
    </>}
  </section>
}
