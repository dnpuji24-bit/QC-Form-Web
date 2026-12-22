import { useEffect, useMemo, useState } from 'react'
import { getUserProfileDoc } from './userRepository'
import { collection, doc, getDocs, query as fsQuery, serverTimestamp, where, writeBatch } from 'firebase/firestore'
import { firebaseAuth, firebaseAuthPersistenceReady, firestoreDb } from './firebase'
import DailyActionIcon from './DailyPlanActionIcon'
import { actualPlansToWhatsApp } from './actualPlanActions'
import type { SavedActualRow } from './actualPlanWorkspaceTypes'
import type { PlanMaterialLine } from './planInputUtils'
import type { User } from './types'
import { canEditAccess } from './accessControl'
import YinYangRefreshButton from './YinYangRefreshButton'
import { getPlanDocsWithCache, planOfflineMessage } from './planOfflineReads'
import { DailyCancellationNote } from './DailyPlanCancellationDialog'
import { dailyPlanCancellation, type DailyPlanCancellation } from './dailyPlanCancellation'
import type { PlanShiftFilter, PlanStatusFilter } from './PlanInputScene'
import { isQcActual, isBkmActual } from './planActualStatus'
import ExcelExportMenu from './components/ExcelExportMenu'
import { SCHEMA_ACTUAL_PLAN } from './excelExchange'
import { canModifyFinalRecord, logFinalRecordChanges, recordSoftDelete } from './finalRecordGovernance'
import { TableSkeletonRows } from './components/TableSkeletonRows'
import { TablePaginationFooter } from './components/TablePaginationFooter'
import { SoftDeleteRestorePanel } from './components/SoftDeleteRestorePanel'
import { useDebouncedValue } from './hooks/useDebouncedValue'
import { useProgressiveRows } from './hooks/useProgressiveRows'
import { resolveActualQuantity } from './bkmActualSync.mjs'

type Props={
  user:User
  selectedDate?:string
  compact?:boolean
  refreshKey?:number
  onEditActual?:(row:SavedActualRow)=>void
  onDuplicateActual?:(row:SavedActualRow)=>void
  onChanged?:()=>void
  readOnly?:boolean
  shiftFilter?:PlanShiftFilter
  statusFilter?:PlanStatusFilter
  jumpRequest?:{monthlyPlanLineId:string;actualReportIds:string[];label:string}|null
}
type Row=SavedActualRow&{dailySourcePlanIdRaw:string;monthlyLegacyPlanId:string;paddockRaw:string;masterPending:boolean;fromQc:boolean;fromBkm:boolean}
type Log={id:string;sourceFileName:string;total:number;created:number;updated:number;unchanged:number;protected:number;dailyLinked:number;dailyPending:number;monthlyLinked:number;masterPending:number;warnings:number;errors:number;importedBy:string;importedAt:string}
type CancelledPlan={id:string;activity:string;shift:string;paddocks:string[];cancellation:DailyPlanCancellation}

function text(v:unknown){return v===null||v===undefined?'':String(v).trim()}
function num(v:unknown){const n=Number(v||0);return Number.isFinite(n)?n:0}
function dt(v:unknown){if(!v)return'';if(typeof v==='string')return v;if(typeof v==='object'&&v!==null&&'toDate'in v&&typeof(v as {toDate?:unknown}).toDate==='function'){try{return(v as {toDate:()=>Date}).toDate().toISOString()}catch{return''}}return''}
function materialsFromData(value:unknown):PlanMaterialLine[]{if(!Array.isArray(value))return[];return value.map(item=>{const x=(item&&typeof item==='object'?item:{}) as Record<string,unknown>;return{material:text(x.material),dosePerHa:num(x.dosePerHa),doseUnit:text(x.doseUnit),totalMaterial:num(x.totalMaterial),unit:text(x.unit)}}).filter(x=>x.material||x.dosePerHa||x.totalMaterial)}
function row(id:string,d:Record<string,unknown>):Row{const qty=resolveActualQuantity(d);return{id,fromQc:isQcActual(d),fromBkm:isBkmActual(d),actualReportId:text(d.actualReportId||id),workGroupId:text(d.workGroupId)||text(d.actualReportId||id),planningOrder:num(d.planningOrder)||999999,date:text(d.date),monthKey:text(d.monthKey),shift:text(d.shift),sourceType:text(d.sourceType),dailyLinkStatus:text(d.dailyLinkStatus),monthlyLinkStatus:text(d.monthlyLinkStatus),dailyPlanId:text(d.dailyPlanId),monthlyPlanLineId:text(d.monthlyPlanLineId),woNumber:text(d.woNumber),plannedShift:text(d.plannedShift),dailyShift:text(d.dailyShift),operationCode:text(d.operationCode),coaCode:text(d.coaCode),department:text(d.department),dailySourcePlanIdRaw:text(d.dailySourcePlanIdRaw),monthlyLegacyPlanId:text(d.monthlyLegacyPlanId),companyCode:text(d.companyCode),farm:text(d.farm),pid:text(d.pid),paddockRaw:text(d.paddockRaw),activity:text(d.activity),actualAreaHa:qty.areaHa,areaUnit:qty.outputUnit,actualOutputQty:qty.outputQty,actualOutputUnit:qty.outputUnit,isAreaUnit:qty.isArea,plannedDailyAreaHa:num(d.plannedDailyAreaHa),dailyVarianceHa:qty.isArea?num(d.dailyVarianceHa):0,manpower:num(d.manpower),unitName:text(d.unitName),unitReady:num(d.unitReady),unitStandby:num(d.unitStandby),unitBreakdown:num(d.unitBreakdown),foreman:text(d.foreman),assistant:text(d.assistant),notes:text(d.notes),materials:materialsFromData(d.materials),masterPending:d.masterPending===true}}
function log(id:string,d:Record<string,unknown>):Log{return{id,sourceFileName:text(d.sourceFileName),total:num(d.total),created:num(d.created),updated:num(d.updated),unchanged:num(d.unchanged),protected:num(d.protected),dailyLinked:num(d.dailyLinked),dailyPending:num(d.dailyPending),monthlyLinked:num(d.monthlyLinked),masterPending:num(d.masterPending),warnings:num(d.warnings),errors:num(d.errors),importedBy:text(d.importedBy),importedAt:dt(d.importedAt)}}
function ha(v:number){return new Intl.NumberFormat('id-ID',{minimumFractionDigits:2,maximumFractionDigits:2}).format(v)+' Ha'}
function actualQtyText(r:Row){if(r.isAreaUnit!==false)return ha(r.actualAreaHa);const q=r.actualOutputQty??0;return new Intl.NumberFormat('id-ID',{maximumFractionDigits:4}).format(q)+' '+(r.actualOutputUnit||r.areaUnit||'Unit')}
function date(v:string){if(!v)return'-';const d=new Date(v+'T00:00:00');return Number.isNaN(d.getTime())?v:d.toLocaleDateString('id-ID')}
function dateTime(v:string){if(!v)return'-';const d=new Date(v);return Number.isNaN(d.getTime())?v:d.toLocaleString('id-ID')}
async function writerContext(appUser:User){const db=firestoreDb,auth=firebaseAuth;if(!db||!auth)throw new Error('Firebase belum tersedia.');await firebaseAuthPersistenceReady;if(typeof auth.authStateReady==='function')await auth.authStateReady();const current=auth.currentUser;if(!current)throw new Error('Sesi Firebase belum aktif. Login ulang lalu coba lagi.');const snap=await getUserProfileDoc(current.uid,{db:db});if(!snap.exists())throw new Error('Profil user tidak ditemukan.');const p=snap.data() as Record<string,unknown>;if(p.active!==true||!canEditAccess(appUser,'data_plan_actual'))throw new Error('Hak akses Edit Actual Plan belum diberikan.');return{db,username:text(p.username)||appUser.username}}

export default function ActualPlanListPanel({user,selectedDate,compact=false,refreshKey=0,onEditActual,onDuplicateActual,onChanged,readOnly=false,jumpRequest=null,shiftFilter='all',statusFilter='all'}:Props){
  const[rows,setRows]=useState<Row[]>([]),[logs,setLogs]=useState<Log[]>([]),[busy,setBusy]=useState(false),[message,setMessage]=useState('')
  const[cancelledPlans,setCancelledPlans]=useState<CancelledPlan[]>([])
  const[cancellationReadError,setCancellationReadError]=useState(false)
  const[cancellationRefresh,setCancellationRefresh]=useState(0)
  const[selectedIds,setSelectedIds]=useState<string[]>([]),[copyDate,setCopyDate]=useState(new Date().toISOString().slice(0,10)),[copyRowId,setCopyRowId]=useState(''),[rowCopyDate,setRowCopyDate]=useState(new Date().toISOString().slice(0,10))
  const[month,setMonth]=useState('ALL'),[source,setSource]=useState('ALL'),[link,setLink]=useState('ALL'),[company,setCompany]=useState('ALL'),[farm,setFarm]=useState('ALL'),[activity,setActivity]=useState('ALL'),[query,setQuery]=useState('')
  const visibleCancelled=(statusFilter==='all'||statusFilter==='cancelled')?cancelledPlans.filter(plan=>shiftFilter==='all'||plan.shift===shiftFilter):[]

  async function load(){
    if(!firestoreDb){setMessage('Firestore belum tersedia.');return}
    const dateFilter=selectedDate||new Date().toISOString().slice(0,10)
    setBusy(true)
    try{
      const actualQuery=jumpRequest?.monthlyPlanLineId?fsQuery(collection(firestoreDb,'daily_reports'),where('monthlyPlanLineId','==',jumpRequest.monthlyPlanLineId)):fsQuery(collection(firestoreDb,'daily_reports'),where('date','==',dateFilter))
      const[a,b]=await Promise.all([getPlanDocsWithCache(actualQuery),compact?Promise.resolve(null):getDocs(collection(firestoreDb,'actual_plan_import_logs'))])
      const jumpIds=new Set(jumpRequest?.actualReportIds||[])
      const allRows=a.docs.filter(x=>x.data().deleted!==true).map(x=>row(x.id,x.data() as Record<string,unknown>))
      const rr=(jumpIds.size?allRows.filter(item=>jumpIds.has(item.id)||jumpIds.has(item.actualReportId)):allRows).sort((x,y)=>x.date.localeCompare(y.date)||x.shift.localeCompare(y.shift,undefined,{numeric:true})||(x.planningOrder||999999)-(y.planningOrder||999999)||x.pid.localeCompare(y.pid,undefined,{numeric:true}))
      const ll=b?b.docs.map(x=>log(x.id,x.data() as Record<string,unknown>)).sort((x,y)=>y.importedAt.localeCompare(x.importedAt)).slice(0,10):[]
      setRows(rr);setLogs(ll);setSelectedIds([]);setMessage(a.metadata.fromCache?planOfflineMessage(dateFilter,rr.length,'Actual'):'')
    }catch(e){setMessage(e instanceof Error?e.message:'Actual Plan gagal dimuat.')}finally{setBusy(false)}
  }
  useEffect(()=>{
    const db=firestoreDb
    setCancelledPlans([])
    setCancellationReadError(false)
    if(!compact||jumpRequest||!selectedDate||!db)return
    let active=true
    void getPlanDocsWithCache(fsQuery(collection(db,'daily_plans'),where('date','==',selectedDate)))
      .then(snap=>{
        if(!active)return
        const grouped=new Map<string,CancelledPlan>()
        for(const item of snap.docs){
          const data=item.data(),cancellation=dailyPlanCancellation(data)
          if(!cancellation)continue
          const id=text(data.workGroupId)||item.id, pid=text(data.pid), found=grouped.get(id)
          if(found){if(pid&&!found.paddocks.includes(pid))found.paddocks.push(pid);continue}
          grouped.set(id,{id,activity:text(data.activity||data.description),shift:text(data.shift),paddocks:pid?[pid]:[],cancellation})
        }
        setCancelledPlans([...grouped.values()])
      }).catch(()=>{if(active)setCancellationReadError(true)})
    return()=>{active=false}
  },[compact,Boolean(jumpRequest),selectedDate,refreshKey,cancellationRefresh])
  useEffect(()=>{void load()},[selectedDate,refreshKey,jumpRequest?.monthlyPlanLineId,jumpRequest?.actualReportIds.join('|'),jumpRequest?.label])
  useEffect(()=>{
    const onReconnect=()=>{void load();setCancellationRefresh(value=>value+1)}
    window.addEventListener('online',onReconnect)
    return()=>window.removeEventListener('online',onReconnect)
  },[selectedDate,refreshKey])


  const months=useMemo(()=>[...new Set(rows.map(x=>x.monthKey).filter(Boolean))].sort().reverse(),[rows])
  const companies=useMemo(()=>[...new Set(rows.map(x=>x.companyCode).filter(Boolean))].sort(),[rows])
  const farms=useMemo(()=>[...new Set(rows.filter(x=>company==='ALL'||x.companyCode===company).map(x=>x.farm).filter(Boolean))].sort(),[rows,company])
  const activities=useMemo(()=>[...new Set(rows.map(x=>x.activity).filter(Boolean))].sort(),[rows])
  const debouncedQuery=useDebouncedValue(query)
  const filtered=useMemo(()=>{const q=debouncedQuery.trim().toLowerCase();return rows.filter(r=>statusFilter!=='cancelled'&&(shiftFilter==='all'||r.shift===shiftFilter)&&(statusFilter==='all'||(statusFilter==='qc'?r.fromQc:statusFilter==='bkm'?r.fromBkm:(!r.fromQc&&!r.fromBkm)))&&(month==='ALL'||r.monthKey===month)&&(source==='ALL'||r.sourceType===source)&&(link==='ALL'||r.dailyLinkStatus===link)&&(company==='ALL'||r.companyCode===company)&&(farm==='ALL'||r.farm===farm)&&(activity==='ALL'||r.activity===activity)&&(!q||[r.actualReportId,r.woNumber,r.operationCode,r.coaCode,r.department,r.dailySourcePlanIdRaw,r.monthlyLegacyPlanId,r.dailyPlanId,r.monthlyPlanLineId,r.pid,r.paddockRaw,r.activity,r.foreman,r.unitName,r.notes].join(' ').toLowerCase().includes(q)))},[rows,month,source,link,company,farm,activity,debouncedQuery,shiftFilter,statusFilter])
  const rowPager=useProgressiveRows(filtered,{getId:r=>r.id,resetKey:`${selectedDate||''}|${month}|${source}|${link}|${company}|${farm}|${activity}|${debouncedQuery}|${shiftFilter}|${statusFilter}`})
  const selectedRows=useMemo(()=>{const ids=new Set(selectedIds);return filtered.filter(row=>ids.has(row.id))},[filtered,selectedIds])
  const shifts=useMemo(()=>[...new Set(filtered.map(row=>row.shift||'-'))].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true})),[filtered])
  const totals=useMemo(()=>filtered.reduce((a,r)=>({area:a.area+r.actualAreaHa,man:a.man+r.manpower,linked:a.linked+(r.dailyLinkStatus==='LINKED'?1:0),pending:a.pending+(r.dailyLinkStatus!=='LINKED'?1:0)}),{area:0,man:0,linked:0,pending:0}),[filtered])

  function toggleRow(id:string){setSelectedIds(current=>current.includes(id)?current.filter(x=>x!==id):[...current,id])}
  function toggleAll(){const ids=filtered.map(row=>row.id),all=ids.length>0&&ids.every(id=>selectedIds.includes(id));setSelectedIds(all?[]:ids)}
  async function copyWa(targets:Row[]){if(!targets.length){setMessage('Pilih minimal satu Actual untuk Copy WA.');return}const wa=actualPlansToWhatsApp(targets);try{await navigator.clipboard.writeText(wa);setMessage('Actual disalin ke clipboard. Tinggal paste ke WhatsApp.')}catch{window.prompt('Salin Actual berikut:',wa)}}

  async function moveRow(target:Row,direction:-1|1){
    const sameShift=filtered.filter(row=>(row.shift||'-')===(target.shift||'-')),index=sameShift.findIndex(row=>row.id===target.id),swap=sameShift[index+direction]
    if(!swap)return
    setBusy(true)
    try{
      const{db,username}=await writerContext(user),batch=writeBatch(db),targetOrder=target.planningOrder<999999?target.planningOrder:index+1,swapOrder=swap.planningOrder<999999?swap.planningOrder:index+direction+1
      batch.set(doc(db,'daily_reports',target.id),{planningOrder:swapOrder,lastModifiedSource:'WEB',updatedAt:serverTimestamp(),updatedBy:username},{merge:true})
      batch.set(doc(db,'daily_reports',swap.id),{planningOrder:targetOrder,lastModifiedSource:'WEB',updatedAt:serverTimestamp(),updatedBy:username},{merge:true})
      await batch.commit();setMessage('Urutan Actual diperbarui.');await load();onChanged?.()
    }catch(error){setMessage(error instanceof Error?error.message:'Urutan Actual gagal diperbarui.')}finally{setBusy(false)}
  }

  async function unfinalizeActual(target:Row){
    if(!canModifyFinalRecord(user)){setMessage('Membatalkan finalisasi membutuhkan izin Ubah Rekaman Final.');return}
    const reason=window.prompt('Alasan membatalkan finalisasi (kembali ke draft) untuk Actual '+target.actualReportId+' ('+target.pid+'):','')
    if(reason===null)return
    if(reason.trim().length<3){setMessage('Alasan pembatalan finalisasi wajib diisi minimal 3 karakter.');return}
    setBusy(true)
    try{
      const{db,username}=await writerContext(user),batch=writeBatch(db)
      batch.set(doc(db,'daily_reports',target.id),{status:'draft',finalized:false,lastModifiedSource:'WEB',updatedAt:serverTimestamp(),updatedBy:username},{merge:true})
      await batch.commit()
      await logFinalRecordChanges(user,{tabel:'daily_reports',idRekaman:target.id,diffs:[{kolom:'status',nilai_lama:'final',nilai_baru:'draft'}],alasan:reason.trim()})
      setMessage('Actual '+target.actualReportId+' dikembalikan ke draft dan tercatat di Activity Logs.');await load();onChanged?.()
    }catch(error){setMessage(error instanceof Error?error.message:'Pembatalan finalisasi Actual gagal.')}finally{setBusy(false)}
  }

  async function deleteActual(target:Row){
    if(!canModifyFinalRecord(user)){setMessage('Penghapusan rekaman final membutuhkan izin Ubah Rekaman Final (Owner atau peran berizin).');return}
    const reason=window.prompt('Hapus lembut Actual '+target.actualReportId+' untuk PID '+target.pid+' (dapat dipulihkan)?\nMasukkan alasan hapus (min. 3 karakter):','')
    if(reason===null)return
    if(reason.trim().length<3){setMessage('Alasan hapus wajib diisi minimal 3 karakter.');return}
    setBusy(true)
    try{
      const{db,username}=await writerContext(user),batch=writeBatch(db)
      batch.set(doc(db,'daily_reports',target.id),{deleted:true,deletedBy:username,deletedAt:serverTimestamp(),deleteReason:reason.trim(),updatedAt:serverTimestamp(),updatedBy:username},{merge:true})
      await batch.commit()
      await recordSoftDelete(user,{tabel:'daily_reports',idRekaman:target.id,alasan:reason.trim(),snapshot:{actualReportId:target.actualReportId,pid:target.pid,date:target.date,activity:target.activity,actualAreaHa:target.actualAreaHa}})
      setMessage('Actual '+target.actualReportId+' ditandai terhapus (dapat dipulihkan oleh Owner/berizin).');await load();onChanged?.()
    }catch(error){setMessage(error instanceof Error?error.message:'Hapus Actual gagal.')}finally{setBusy(false)}
  }

  async function copyRowsToDate(targets:Row[],targetDate:string){
    if(!targets.length){setMessage('Pilih minimal satu Actual yang akan disalin.');return}
    if(!targetDate){setMessage('Pilih tanggal tujuan.');return}
    if(!window.confirm('Salin '+targets.length+' Actual ke '+targetDate+'? Sistem akan mencoba menautkan ke Daily Plan pada tanggal tujuan.'))return
    setBusy(true)
    try{
      const{db,username}=await writerContext(user),[snap,dailySnap]=await Promise.all([
        getDocs(fsQuery(collection(db,'daily_reports'),where('date','==',targetDate))),
        getDocs(fsQuery(collection(db,'daily_plans'),where('date','==',targetDate))),
      ]),existing=snap.docs.map(x=>row(x.id,x.data() as Record<string,unknown>)),targetDaily=dailySnap.docs.filter(item=>!dailyPlanCancellation(item.data())).map(item=>{const data=item.data() as Record<string,unknown>;return{id:item.id,dailyPlanId:text(data.dailyPlanId||item.id),shift:text(data.shift),pid:text(data.pid),activity:text(data.activity),areaHa:num(data.areaHa),monthlyPlanLineId:text(data.monthlyPlanLineId),sourceType:text(data.sourceType),woNumber:text(data.woNumber),plannedShift:text(data.plannedShift),operationCode:text(data.operationCode),coaCode:text(data.coaCode),department:text(data.department)}}),prefix='AR-'+targetDate.replaceAll('-','')+'-'
      let seq=existing.map(x=>x.actualReportId.startsWith(prefix)?Number(x.actualReportId.slice(prefix.length)):0).filter(Number.isFinite).reduce((m,x)=>Math.max(m,x),0)
      const orderByShift=new Map<string,number>();existing.forEach(r=>orderByShift.set(r.shift,Math.max(orderByShift.get(r.shift)||0,r.planningOrder<999999?r.planningOrder:0)))
      const batch=writeBatch(db);let relinked=0,unlinked=0
      for(const sourceRow of targets){
        const matches=targetDaily.filter(d=>sourceRow.woNumber?(d.woNumber===sourceRow.woNumber&&d.pid===sourceRow.pid):(d.pid===sourceRow.pid&&d.activity===sourceRow.activity&&d.shift===sourceRow.shift)),target=matches.length===1?matches[0]:null
        const dailyLinkStatus=target?'LINKED':matches.length>1?'AMBIGUOUS':'NOT_FOUND',dailyPlanId=target?.dailyPlanId||'',plannedDailyAreaHa=target?.areaHa||0
        if(target)relinked++;else unlinked++
        seq++;const actualReportId=prefix+String(seq).padStart(4,'0'),planningOrder=(orderByShift.get(sourceRow.shift)||0)+1;orderByShift.set(sourceRow.shift,planningOrder)
        batch.set(doc(db,'daily_reports',actualReportId),{actualReportId,workGroupId:'AWG-'+targetDate.replaceAll('-','')+'-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,7),planningOrder,dailySourcePlanIdRaw:sourceRow.dailyPlanId,sourceType:target?.sourceType||sourceRow.sourceType,dailyPlanId,dailyLinkStatus,monthlyPlanLineId:target?.monthlyPlanLineId||sourceRow.monthlyPlanLineId,monthlyLinkStatus:(target?.monthlyPlanLineId||sourceRow.monthlyPlanLineId)?'LINKED':'NOT_APPLICABLE',date:targetDate,year:Number(targetDate.slice(0,4)),monthKey:targetDate.slice(0,7),shift:sourceRow.shift,dailyShift:target?.shift||sourceRow.dailyShift||'',woNumber:target?.woNumber||sourceRow.woNumber,plannedShift:target?.plannedShift||sourceRow.plannedShift,operationCode:target?.operationCode||sourceRow.operationCode,coaCode:target?.coaCode||sourceRow.coaCode,department:target?.department||sourceRow.department,activity:sourceRow.activity,paddockRaw:sourceRow.pid,pid:sourceRow.pid,actualAreaHa:sourceRow.actualAreaHa,areaUnit:sourceRow.areaUnit||'Ha',actualOutputQty:sourceRow.actualOutputQty??sourceRow.actualAreaHa,actualOutputUnit:sourceRow.actualOutputUnit||sourceRow.areaUnit||'Ha',manpower:sourceRow.manpower,unitName:sourceRow.unitName,unitReady:sourceRow.unitReady,unitStandby:sourceRow.unitStandby,unitBreakdown:sourceRow.unitBreakdown,foreman:sourceRow.foreman,assistant:sourceRow.assistant||'',notes:sourceRow.notes,materials:sourceRow.materials,plannedDailyAreaHa,dailyVarianceHa:sourceRow.isAreaUnit!==false?plannedDailyAreaHa-sourceRow.actualAreaHa:0,companyCode:sourceRow.companyCode,farm:sourceRow.farm,masterPending:false,copiedFromActualReportId:sourceRow.actualReportId,copiedFromDailyPlanId:sourceRow.dailyPlanId,sourceOrigin:'WEB',lastModifiedSource:'WEB',createdAt:serverTimestamp(),createdBy:username,updatedAt:serverTimestamp(),updatedBy:username})
      }
      await batch.commit();setMessage(targets.length+' Actual berhasil disalin ke '+targetDate+'. '+relinked+' tertaut ke Daily tanggal tujuan; '+unlinked+' belum memiliki pasangan Daily yang unik.');setCopyRowId('');onChanged?.()
    }catch(error){setMessage(error instanceof Error?error.message:'Copy Actual ke tanggal gagal.')}finally{setBusy(false)}
  }

  const mapActualExport=(r:Row)=>({
    actualReportId:r.actualReportId,dailyPlanId:r.dailyPlanId,date:r.date,shift:r.shift,
    companyCode:r.companyCode,farm:r.farm,pid:r.pid,woNumber:r.woNumber,activity:r.activity,
    actualAreaHa:r.actualAreaHa,plannedDailyAreaHa:r.plannedDailyAreaHa,dailyVarianceHa:r.dailyVarianceHa,
    manpower:r.manpower,unitName:r.unitName,foreman:r.foreman,
    sumber:r.fromBkm?'BKM':r.fromQc?'QC':(r.sourceType==='HISTORICAL'?'impor':'manual'),
    notes:r.notes,
  })
  const canUnfinalize=canModifyFinalRecord(user)
  const canImportActual=!readOnly&&canEditAccess(user,'data_plan_actual_import')

  async function importActualFromExcel(importedRows:Array<Record<string,unknown>>){
    if(!canImportActual)throw new Error('Hak akses Impor Actual Plan belum diberikan.')
    const{db,username}=await writerContext(user)
    let applied=0,skipped=0
    for(let i=0;i<importedRows.length;i+=400){
      const batch=writeBatch(db)
      let ops=0
      for(const item of importedRows.slice(i,i+400)){
        const rowDate=text(item.date),pid=text(item.pid).toUpperCase(),activity=text(item.activity)
        if(!rowDate||!pid||!activity){skipped++;continue}
        const actualReportId=text(item.actualReportId)||`AR-${rowDate.replaceAll('-','')}-RT-${Date.now().toString(36)}-${applied+1}`
        const planned=num(item.plannedDailyAreaHa),actualArea=num(item.actualAreaHa)
        const dailyPlanId=text(item.dailyPlanId)
        batch.set(doc(db,'daily_reports',actualReportId),{
          actualReportId,dailyPlanId,dailyLinkStatus:dailyPlanId?'LINKED':'NOT_FOUND',
          date:rowDate,monthKey:rowDate.slice(0,7),year:Number(rowDate.slice(0,4))||0,
          shift:text(item.shift)||'1',companyCode:text(item.companyCode).toUpperCase(),farm:text(item.farm),
          pid,paddockRaw:pid,woNumber:text(item.woNumber),activity,
          actualAreaHa:actualArea,areaUnit:'Ha',plannedDailyAreaHa:planned,dailyVarianceHa:planned-actualArea,
          manpower:num(item.manpower),unitName:text(item.unitName),foreman:text(item.foreman),notes:text(item.notes),
          deleted:false,sourceOrigin:'EXCEL_ROUNDTRIP',lastModifiedSource:'EXCEL_ROUNDTRIP',
          updatedAt:serverTimestamp(),updatedBy:username,
        },{merge:true})
        ops++;applied++
      }
      if(ops)await batch.commit()
    }
    await load();onChanged?.()
    return {applied,skipped,message:`Impor Actual Plan selesai: ${applied} diterapkan${skipped?`, ${skipped} dilewati`:''}.`}
  }

  if(compact)return <section className="actual-period-saved">
    {jumpRequest&&<div className="actual-jump-banner"><span>Sumber Actual</span><strong>{jumpRequest.label}</strong><small>{jumpRequest.monthlyPlanLineId} · {rows.length} record ditampilkan</small></div>}
    <div className="section-head compact-saved-head plan-list-header">
      <div className="plan-modern-heading">
        <div className="plan-eyebrow-row">
          <span className="plan-eyebrow-pill">{jumpRequest?'ACTUAL PLAN · SUMBER ACTUAL':'ACTUAL PLAN · ACTUAL PER TANGGAL'}</span>
          <span className="plan-count-badge">{filtered.length} record</span>
        </div>
        {jumpRequest&&<h3>Actual Sumber · {jumpRequest.label}</h3>}
      </div>
      <div className="row-actions"><YinYangRefreshButton busy={busy} label="Refresh" compact onClick={()=>{void load();setCancellationRefresh(value=>value+1)}}/></div>
    </div>
    {message&&<div className="alert">{message}</div>}
    <div className="plan-summary-grid daily-draft-summary actual-saved-kpi-grid">
      <div><span>Luas aktual</span><strong>{ha(totals.area)}</strong></div>
      <div><span>Tercatat</span><strong>{filtered.length}</strong></div>
      <div><span>Daily Linked</span><strong>{totals.linked}</strong></div>
      <div><span>Daily Pending</span><strong>{totals.pending}</strong></div>
      <div><span>Total HK</span><strong>{totals.man}</strong></div>
    </div>
    <details className="plan-scene-extra"><summary>Aksi beberapa hasil</summary>
    <div className="panel daily-bulk-actions compact-bulk-actions"><div><strong>{selectedRows.length} Actual dipilih</strong><span className="muted">{readOnly?'Mode hanya lihat':'Aksi massal untuk Actual tersimpan'}</span></div><div className="row-actions"><button type="button" onClick={toggleAll}>{filtered.length&&filtered.every(row=>selectedIds.includes(row.id))?'Batal Semua':'Pilih Semua'}</button><button type="button" onClick={()=>void copyWa(selectedRows)} disabled={!selectedRows.length}>Copy WA</button>{!readOnly&&<><label className="daily-copy-date"><span>Copy tanggal</span><input type="date" value={copyDate} onChange={e=>setCopyDate(e.target.value)}/></label><button type="button" onClick={()=>void copyRowsToDate(selectedRows,copyDate)} disabled={!selectedRows.length||busy}>Salin</button></>}</div></div></details>
    <div className="actual-saved-shifts">{shifts.map(shift=>{const shiftRows=filtered.filter(r=>(r.shift||'-')===shift);return <section key={shift} className="daily-draft-shift"><div className="daily-draft-shift-title"><strong>SHIFT {shift}</strong><span>{shiftRows.length} actual</span></div><div className="daily-draft-card-list">{shiftRows.map((r,index)=><article className={'daily-draft-card '+(selectedIds.includes(r.id)?'daily-saved-selected':'')} key={r.id}>
      <div className="daily-draft-card-head"><div className="daily-draft-title-row"><label className="daily-saved-select" title="Pilih Actual"><input type="checkbox" checked={selectedIds.includes(r.id)} onChange={()=>toggleRow(r.id)}/></label><div><span className="eyebrow">{r.pid||'—'}{r.woNumber?' · WO '+r.woNumber:''}</span><h4>{r.activity||'-'} <small>({actualQtyText(r)})</small></h4><span className={'plan-status '+(r.fromBkm?'plan-status--bkm':r.fromQc?'plan-status--qc':'plan-status--manual')}>{r.fromBkm?'Dari Rekap BKM':r.fromQc?'Dari QC':'Tercatat manual'}</span></div></div>
        <div className="daily-saved-group-actions" aria-label="Aksi Actual tersimpan">
          <button type="button" className="daily-icon-action" title="Naik" aria-label="Naik" disabled={index===0||busy} onClick={()=>void moveRow(r,-1)}><DailyActionIcon name="up"/></button>
          <button type="button" className="daily-icon-action" title="Turun" aria-label="Turun" disabled={index===shiftRows.length-1||busy} onClick={()=>void moveRow(r,1)}><DailyActionIcon name="down"/></button>
          <button type="button" className="daily-icon-action wa" title="Copy WA" aria-label="Copy WA" onClick={()=>void copyWa([r])}><DailyActionIcon name="wa"/></button>
          <button type="button" className="daily-icon-action" title="Salin ke tanggal" aria-label="Salin ke tanggal" onClick={()=>{setCopyRowId(current=>current===r.id?'':r.id);setRowCopyDate(selectedDate||new Date().toISOString().slice(0,10))}}><DailyActionIcon name="calendar"/></button>
          <button type="button" className="daily-icon-action" title="Duplikat ke form" aria-label="Duplikat" onClick={()=>onDuplicateActual?.(r)}><DailyActionIcon name="copy"/></button>
          <button type="button" className="daily-icon-action" title="Edit di form utama" aria-label="Edit" onClick={()=>onEditActual?.(r)}><DailyActionIcon name="edit"/></button>
          {canUnfinalize&&!r.fromQc&&<button type="button" className="daily-icon-action" title="Batalkan finalisasi (kembali ke draft)" aria-label="Batalkan finalisasi" disabled={busy} onClick={()=>void unfinalizeActual(r)}>↩</button>}
          <button type="button" className="daily-icon-action danger" title="Hapus Actual" aria-label="Hapus" disabled={busy} onClick={()=>void deleteActual(r)}><DailyActionIcon name="trash"/></button>
        </div>
      </div>
      {copyRowId===r.id&&<div className="daily-card-copy-date"><label><span>Salin ke tanggal</span><input type="date" value={rowCopyDate} onChange={e=>setRowCopyDate(e.target.value)}/></label><button type="button" onClick={()=>setCopyRowId('')}>Batal</button><button type="button" className="primary" onClick={()=>void copyRowsToDate([r],rowCopyDate)}>Salin</button></div>}
      <details className="plan-card-detail"><summary>Rincian hasil</summary>
      <div className="daily-draft-pids"><span>📍 {r.pid||'-'} <b>{actualQtyText(r)}</b></span>{r.woNumber&&<small>WO <b>{r.woNumber}</b> · Operation {r.operationCode||'-'} · CoA {r.coaCode||'-'} · WO Shift {r.plannedShift||'-'} → Aktual Shift {r.shift}</small>}</div>
      <div className="daily-draft-details"><span>👷 Mandor <b>{r.foreman||'-'}</b></span><span>HK <b>{r.manpower}</b></span><span>🚜 Alat <b>{r.unitName||'-'}</b></span><span>⚙️ 🟢{r.unitReady} · 🔴{r.unitBreakdown} · 🟡{r.unitStandby}</span><span>Plan <b>{r.plannedDailyAreaHa?ha(r.plannedDailyAreaHa):'-'}</b></span></div>
      {r.materials.length>0&&<div className="daily-draft-materials">{r.materials.map((m,index)=><span key={m.material+'|'+m.unit+'|'+index}><b>{m.material}</b> · Tot {m.totalMaterial.toLocaleString('id-ID',{maximumFractionDigits:4})} {m.unit}</span>)}</div>}
      {r.notes&&<div className="daily-draft-note">ℹ️ {r.notes}</div>}
      </details>
    </article>)}</div></section>})}</div>
    {!filtered.length&&<div className="daily-draft-empty">Belum ada Actual Plan pada tanggal ini.</div>}
    {cancellationReadError&&<div className="alert" role="status">Daftar kegiatan dibatalkan gagal dimuat. Gunakan Refresh untuk mencoba lagi.</div>}
    {visibleCancelled.length>0&&<section className="daily-cancelled-plans">
      <h4>Kegiatan dibatalkan</h4>
      <div className="daily-draft-card-list">{visibleCancelled.map(plan=><article key={plan.id} className="daily-draft-card">
        <strong>{plan.activity}</strong> <small>· Shift {plan.shift||'-'} · {plan.paddocks.join(', ')}</small>
        <DailyCancellationNote cancellation={plan.cancellation}/>
      </article>)}</div>
    </section>}
    <SoftDeleteRestorePanel user={user} table="daily_reports" tableLabel="Actual Plan" onRestored={()=>void load()}/>
  </section>

  return <section><div className="section-head"><div><div className="eyebrow">ACTUAL PLAN</div><h2>Daftar Actual / Daily Report</h2><p className="muted">Edit memakai form utama Actual agar perubahan Daily/PID mengganti record yang sama dan Actual ID tetap.</p></div><div className="row-actions"><ExcelExportMenu schema={SCHEMA_ACTUAL_PLAN} allRows={rows.map(mapActualExport)} filteredRows={filtered.map(mapActualExport)} user={user} onStatus={setMessage} onImportRows={canImportActual?importActualFromExcel:undefined}/><YinYangRefreshButton busy={busy} label="Refresh" onClick={()=>void load()}/></div></div>{message&&<div className="alert">{message}</div>}
    <div className="panel premium-filter-panel compact-filter-panel" style={{marginTop:18}}><div className="premium-filter-grid filter-grid-auto"><label className="premium-filter-field"><span>Bulan</span><select value={month} onChange={e=>setMonth(e.target.value)}><option value="ALL">Semua Bulan</option>{months.map(x=><option key={x}>{x}</option>)}</select></label><label className="premium-filter-field"><span>Sumber</span><select value={source} onChange={e=>setSource(e.target.value)}><option value="ALL">Semua Sumber</option><option value="MONTHLY">MONTHLY</option><option value="ADHOC">ADHOC</option><option value="SUPPORT">SUPPORT</option><option value="HISTORICAL">HISTORICAL</option></select></label><label className="premium-filter-field"><span>Daily Link</span><select value={link} onChange={e=>setLink(e.target.value)}><option value="ALL">Semua Status</option><option value="LINKED">LINKED</option><option value="NOT_FOUND">PENDING</option><option value="AMBIGUOUS">AMBIGUOUS</option></select></label><label className="premium-filter-field"><span>Company</span><select value={company} onChange={e=>{setCompany(e.target.value);setFarm('ALL')}}><option value="ALL">Semua Company</option>{companies.map(x=><option key={x}>{x}</option>)}</select></label><label className="premium-filter-field"><span>Farm</span><select value={farm} onChange={e=>setFarm(e.target.value)}><option value="ALL">Semua Farm</option>{farms.map(x=><option key={x}>{x}</option>)}</select></label><label className="premium-filter-field"><span>Kegiatan</span><select value={activity} onChange={e=>setActivity(e.target.value)}><option value="ALL">Semua Kegiatan</option>{activities.map(x=><option key={x}>{x}</option>)}</select></label><label className="premium-filter-field"><span>Cari</span><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Actual ID / Daily ID / Monthly ID / PID / mandor"/></label></div></div>
    <div className="cards" style={{marginTop:18}}><div className="card"><span>ACTUAL</span><strong>{filtered.length}</strong></div><div className="card"><span>LUAS ACTUAL</span><strong>{ha(totals.area)}</strong></div><div className="card"><span>TENAGA</span><strong>{totals.man}</strong></div><div className="card"><span>DAILY LINKED</span><strong>{totals.linked}</strong></div><div className="card"><span>DAILY PENDING</span><strong>{totals.pending}</strong></div></div>
    <div className="panel" style={{marginTop:18}}><div className="table-wrap"><table><thead><tr><th>Actual ID</th><th>Tanggal</th><th>Sumber</th><th>Daily</th><th>Monthly</th><th>Company / Farm</th><th>PID</th><th>Kegiatan</th><th>Actual</th><th>Plan Harian</th><th>Selisih</th><th>Mandor</th><th>Aksi</th></tr></thead><tbody>{busy&&!rows.length?<TableSkeletonRows columns={13} label="Memuat Actual Plan…"/>:rowPager.visibleRows.map(r=><tr key={r.id}><td><strong>{r.actualReportId}</strong></td><td>{date(r.date)}</td><td>{r.sourceType}</td><td>{r.dailyPlanId||'-'}</td><td>{r.monthlyPlanLineId||'-'}</td><td>{r.companyCode||'-'}<br/><span className="muted">{r.farm||'-'}</span></td><td>{r.pid}</td><td>{r.activity}</td><td>{actualQtyText(r)}</td><td>{r.plannedDailyAreaHa?ha(r.plannedDailyAreaHa):'-'}</td><td>{r.isAreaUnit!==false&&r.plannedDailyAreaHa?ha(r.dailyVarianceHa):'-'}</td><td>{r.foreman||'-'}</td><td>{!readOnly&&<div className="row-actions"><button type="button" onClick={()=>onEditActual?.(r)}>Edit</button>{canUnfinalize&&!r.fromQc&&<button type="button" onClick={()=>void unfinalizeActual(r)}>Batal Final</button>}</div>}</td></tr>)}</tbody></table></div>{!busy&&!filtered.length&&<p className="muted">Tidak ada Actual Plan sesuai filter.</p>}<TablePaginationFooter visibleCount={rowPager.visibleCount} totalCount={rowPager.totalCount} hasMore={rowPager.hasMore} loading={busy} itemLabel="actual" onLoadMore={rowPager.loadMore}/></div>
    <SoftDeleteRestorePanel user={user} table="daily_reports" tableLabel="Actual Plan" onRestored={()=>void load()}/>
    <div className="panel" style={{marginTop:18}}><h3>Riwayat Import Actual</h3><div className="table-wrap"><table><thead><tr><th>Waktu</th><th>File</th><th>Actual</th><th>C/U/N/P</th><th>Daily L/P</th><th>Monthly Linked</th><th>Master Pending</th><th>W/E</th><th>Oleh</th></tr></thead><tbody>{logs.map(x=><tr key={x.id}><td>{dateTime(x.importedAt)}</td><td>{x.sourceFileName}</td><td>{x.total}</td><td>{x.created}/{x.updated}/{x.unchanged}/{x.protected}</td><td>{x.dailyLinked}/{x.dailyPending}</td><td>{x.monthlyLinked}</td><td>{x.masterPending}</td><td>{x.warnings}/{x.errors}</td><td>{x.importedBy}</td></tr>)}</tbody></table></div></div>
  </section>
}
