import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { getUserProfileDoc } from './userRepository'
import { collection, doc, getDoc, getDocs, query as fsQuery, serverTimestamp, where, writeBatch } from 'firebase/firestore'
import { firebaseAuth, firestoreDb } from './firebase'
import DailyActionIcon from './DailyPlanActionIcon'
import { dailyPlansToWhatsApp, type DailyPlanTransfer, type DispatchUnitForWA } from './dailyPlanActions'
import { buildLongWhatsAppNotice, buildSafeWhatsAppShare } from './whatsappShare.mjs'
import {supportUnitRows} from './dailyUnitSupport'
import { groupSavedDailyRows, type DailyComposerRequest, type SavedDailyGroup, type SavedDailyRow } from './dailyPlanWorkspaceTypes'
import type { User } from './types'
import { canEditAccess, canViewAccess } from './accessControl'
import YinYangRefreshButton from './YinYangRefreshButton'
import { getPlanDocsWithCache, planOfflineMessage } from './planOfflineReads'
import DailyPlanCancellationDialog, { DailyCancellationNote } from './DailyPlanCancellationDialog'
import { dailyPlanCancellation, type DailyCancellationTarget } from './dailyPlanCancellation'
import type { PlanShiftFilter, PlanStatusFilter } from './PlanInputScene'
import { isQcActual, isBkmActual } from './planActualStatus'
import { SoftDeleteRestorePanel } from './components/SoftDeleteRestorePanel'
import { canModifyFinalRecord, logFinalRecordChanges, recordSoftDelete } from './finalRecordGovernance'

type Props={
  user:User
  onCopyToActual?:(dailyPlanIds:string[],groupKey?:string)=>void
  renderActualEditor?:(groupKey:string)=>ReactNode
  selectedDate?:string
  compact?:boolean
  refreshKey?:number
  onEditGroup?:(group:SavedDailyGroup)=>void
  onDuplicateGroup?:(group:SavedDailyGroup)=>void
  onChanged?:()=>void
  focusMonthlyPlanLineId?:string
  focusDailyPlanId?:string
  shiftFilter?:PlanShiftFilter
  statusFilter?:PlanStatusFilter
  focusPid?:string
  onClearMonthlyFocus?:()=>void
  readOnly?:boolean
}
type DailyRow=SavedDailyRow
type LinkedActualRef={id:string;actualReportId:string;date:string;dailyPlanId:string;dailyLinkStatus:string}

function text(value:unknown){return value===null||value===undefined?'':String(value).trim()}
function num(value:unknown){const n=Number(value||0);return Number.isFinite(n)?n:0}
function materialsFromData(value:unknown):DailyRow['materials']{if(!Array.isArray(value))return[];return value.map(item=>{const x=(item&&typeof item==='object'?item:{}) as Record<string,unknown>;return{material:text(x.material),dosePerHa:num(x.dosePerHa),doseUnit:text(x.doseUnit),totalMaterial:num(x.totalMaterial),unit:text(x.unit)}}).filter(x=>x.material||x.dosePerHa||x.totalMaterial)}
function rowFromData(id:string,data:Record<string,unknown>):DailyRow{return{id,dailyPlanId:text(data.dailyPlanId||id),workGroupId:text(data.workGroupId),workGroupPidCount:num(data.workGroupPidCount),planningOrder:num(data.planningOrder),sourcePlanIdRaw:text(data.sourcePlanIdRaw),sourceType:text(data.sourceType),monthlyLinkStatus:text(data.monthlyLinkStatus),monthlyPlanLineId:text(data.monthlyPlanLineId),woNumber:text(data.woNumber),plannedShift:text(data.plannedShift),coaCode:text(data.coaCode),operationCode:text(data.operationCode),department:text(data.department),catalogActivityId:text(data.catalogActivityId),activityCode:text(data.activityCode),date:text(data.date),monthKey:text(data.monthKey),shift:text(data.shift),activity:text(data.activity),description:text(data.description),paddockRaw:text(data.paddockRaw),pid:text(data.pid),areaHa:num(data.areaHa),areaUnit:text(data.areaUnit)||'Ha',manpower:num(data.manpower),unitName:text(data.unitName),unitRequired:num(data.unitRequired),unitPreferredCodes:Array.isArray(data.unitPreferredCodes)?data.unitPreferredCodes.map(text):[],supportUnits:supportUnitRows(data.supportUnits),unitReady:num(data.unitReady),unitStandby:num(data.unitStandby),unitBreakdown:num(data.unitBreakdown),foreman:text(data.foreman),assistant:text(data.assistant),notes:text(data.notes),pidNotes:text(data.pidNotes),companyCode:text(data.companyCode).toUpperCase(),farm:text(data.farm),stage:text(data.stage),masterVariety:text(data.masterVariety),masterPending:data.masterPending===true,materials:materialsFromData(data.materials),lastModifiedSource:text(data.lastModifiedSource)}}
function formatHa(value:number,digits=2){return new Intl.NumberFormat('id-ID',{minimumFractionDigits:digits,maximumFractionDigits:digits}).format(value)+' Ha'}
function groupArea(group:SavedDailyGroup){return group.rows.reduce((sum,row)=>sum+row.areaHa,0)}
function groupKeySet(groups:SavedDailyGroup[]){return new Set(groups.map(group=>group.groupKey))}
async function writerContext(appUser:User){const db=firestoreDb,auth=firebaseAuth;if(!db||!auth)throw new Error('Firebase belum tersedia.');const current=auth.currentUser;if(!current)throw new Error('Login Firebase tidak tersedia.');const snap=await getUserProfileDoc(current.uid,{db:db});if(!snap.exists())throw new Error('Profil user tidak ditemukan.');const p=snap.data() as Record<string,unknown>;if(p.active!==true||!canEditAccess(appUser,'data_plan_daily'))throw new Error('Hak akses Edit Daily Plan belum diberikan.');return{db,username:text(p.username)||appUser.username}}
function asTransfer(row:DailyRow,dispatchUnits:DispatchUnitForWA[]=[]):DailyPlanTransfer{return{dailyPlanId:row.dailyPlanId,workGroupId:row.workGroupId,planningOrder:row.planningOrder,date:row.date,shift:row.shift,sourceType:row.sourceType,monthlyPlanLineId:row.monthlyPlanLineId,woNumber:row.woNumber,plannedShift:row.plannedShift,coaCode:row.coaCode,operationCode:row.operationCode,department:row.department,companyCode:row.companyCode,farm:row.farm,pid:row.pid,activity:row.activity,description:row.description,areaHa:row.areaHa,manpower:row.manpower,unitName:row.unitName,unitRequired:row.unitRequired,unitPreferredCodes:row.unitPreferredCodes,supportUnits:row.supportUnits,dispatchUnits,unitReady:row.unitReady,unitStandby:row.unitStandby,unitBreakdown:row.unitBreakdown,foreman:row.foreman,notes:row.notes,pidNotes:row.pidNotes,materials:row.materials}}

export default function DailyPlanListPanel({user,onCopyToActual,renderActualEditor,selectedDate,compact=true,refreshKey=0,onEditGroup,onDuplicateGroup,onChanged,focusMonthlyPlanLineId='',focusDailyPlanId='',focusPid='',readOnly=false,onClearMonthlyFocus,shiftFilter='all',statusFilter='all'}:Props){
  const[rows,setRows]=useState<DailyRow[]>([]),[busy,setBusy]=useState(false),[message,setMessage]=useState('')
  const[selectedGroupKeys,setSelectedGroupKeys]=useState<string[]>([])
  const[copyDate,setCopyDate]=useState(selectedDate||new Date().toISOString().slice(0,10))
  const[moveDate,setMoveDate]=useState(selectedDate||new Date().toISOString().slice(0,10)),[moveShift,setMoveShift]=useState('KEEP')
  const[copyGroupKey,setCopyGroupKey]=useState(''),[groupCopyDate,setGroupCopyDate]=useState(new Date().toISOString().slice(0,10))
  const [cancelTarget, setCancelTarget] = useState<DailyCancellationTarget | null>(null)
  const [realizations,setRealizations]=useState<Map<string,{area:number;qc:boolean;bkm:boolean;manual:boolean}>|null>(null)
  const [dispatchMap,setDispatchMap]=useState<Map<string,DispatchUnitForWA[]>>(()=>new Map())
  const [waPreviewText,setWaPreviewText]=useState('')
  const [waPreviewTitle,setWaPreviewTitle]=useState('Preview & Share Daily Plan ke WhatsApp')
  const [waPreviewNote,setWaPreviewNote]=useState('')
  const [waCopiedHint,setWaCopiedHint]=useState('')
  const [actualReadFailed,setActualReadFailed]=useState(false)
  const showActual=canViewAccess(user,'data_plan_actual')||canViewAccess(user,'data_plan_summary')

  async function load(){
    if(!firestoreDb){setMessage('Firestore belum tersedia.');return}
    const dateFilter=selectedDate||new Date().toISOString().slice(0,10)
    setBusy(true);setMessage('Memuat Daily Plan '+dateFilter+'…')
    setRealizations(null);setActualReadFailed(false)
    try{
      const [planSnap,actualSnap,dispatchSnap]=await Promise.all([
        getPlanDocsWithCache(fsQuery(collection(firestoreDb,'daily_plans'),where('date','==',dateFilter))),
        showActual?getPlanDocsWithCache(fsQuery(collection(firestoreDb,'daily_reports'),where('date','==',dateFilter))).catch(()=>null):Promise.resolve(null),
        getPlanDocsWithCache(fsQuery(collection(firestoreDb,'unit_assignments'),where('date','==',dateFilter))).catch(()=>null),
      ])
      if(actualSnap){
        const map=new Map<string,{area:number;qc:boolean;bkm:boolean;manual:boolean}>()
        for(const item of actualSnap.docs){
          const row=item.data(),id=text(row.dailyPlanId)
          if(row.deleted===true||!id)continue
          const previous=map.get(id)??{area:0,qc:false,bkm:false,manual:false}
          const qc=isQcActual(row),bkm=isBkmActual(row)
          map.set(id,{area:previous.area+num(row.actualAreaHa),qc:previous.qc||qc,bkm:previous.bkm||bkm,manual:previous.manual||(!qc&&!bkm)})
        }
        setRealizations(map)
      }else if(showActual)setActualReadFailed(true)
      const nextDispatch=new Map<string,DispatchUnitForWA[]>()
      if(dispatchSnap){
        for(const item of dispatchSnap.docs){
          const d=item.data(),status=text(d.status)
          if(status==='CANCELLED'||status==='REPLACED')continue
          const groupKey=text(d.date)+'|'+text(d.shift)+'|'+text(d.workGroupId)
          const codes=nextDispatch.get(groupKey)||[]
          if(d.unitCode)codes.push({requirementId:text(d.requirementId)||'primary',unitCode:text(d.unitCode),unitName:text(d.unitName)})
          nextDispatch.set(groupKey,codes)
        }
      }
      setDispatchMap(nextDispatch)
      const next=planSnap.docs.filter(x=>x.data().deleted!==true).map(x=>({...rowFromData(x.id,x.data()),cancellation:dailyPlanCancellation(x.data())})).sort((a,b)=>a.shift.localeCompare(b.shift,undefined,{numeric:true})||(a.planningOrder||999999)-(b.planningOrder||999999)||a.pid.localeCompare(b.pid,undefined,{numeric:true}))
      setRows(next);setSelectedGroupKeys([]);setMessage(planSnap.metadata.fromCache?planOfflineMessage(dateFilter,next.length,'Daily'):'')
    }catch(error){setMessage(error instanceof Error?error.message:'Daily Plan gagal dimuat.')}finally{setBusy(false)}
  }
  useEffect(()=>{void load()},[selectedDate,refreshKey])
  useEffect(()=>{
    const onReconnect=()=>{void load()}
    window.addEventListener('online',onReconnect)
    return()=>window.removeEventListener('online',onReconnect)
  },[selectedDate,refreshKey,showActual])

  useEffect(()=>{if(!selectedDate)return;setCopyDate(selectedDate);setMoveDate(selectedDate)},[selectedDate])

  const groups=useMemo(()=>groupSavedDailyRows(rows),[rows])
  const visibleGroups=useMemo(()=>groups.filter(group=>{
    if(shiftFilter!=='all'&&group.shift!==shiftFilter)return false
    if(statusFilter==='cancelled')return group.rows.some(row=>row.cancellation)
      &&group.rows.some(row=>(!focusMonthlyPlanLineId||row.monthlyPlanLineId===focusMonthlyPlanLineId)&&(!focusDailyPlanId||row.dailyPlanId===focusDailyPlanId))
    return group.rows.some(row=>{
      if((focusMonthlyPlanLineId&&row.monthlyPlanLineId!==focusMonthlyPlanLineId)||(focusDailyPlanId&&row.dailyPlanId!==focusDailyPlanId))return false
      if(statusFilter==='all')return true
      if(!realizations||row.cancellation)return false
      const actual=realizations.get(row.dailyPlanId)
      return statusFilter==='empty'?!actual:Boolean(actual?.[statusFilter])
    })
  }),[groups,focusMonthlyPlanLineId,focusDailyPlanId,shiftFilter,statusFilter,realizations])
  const activeGroups=useMemo(()=>visibleGroups.filter(group=>!group.rows.some(row=>row.cancellation)),[visibleGroups])
  const selectedGroups=useMemo(()=>{const keys=new Set(selectedGroupKeys);return activeGroups.filter(group=>keys.has(group.groupKey))},[activeGroups,selectedGroupKeys])
  const shifts=useMemo(()=>[...new Set(visibleGroups.map(group=>group.shift||'-'))].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true})),[visibleGroups])
  const moveShiftOptions=useMemo(()=>[...new Set([...shifts,'1','2'].filter(Boolean))].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true})),[shifts])

  function toggleGroup(groupKey:string){setSelectedGroupKeys(current=>current.includes(groupKey)?current.filter(x=>x!==groupKey):[...current,groupKey])}
  function toggleAll(){const keys=activeGroups.map(group=>group.groupKey),all=keys.length>0&&keys.every(key=>selectedGroupKeys.includes(key));setSelectedGroupKeys(all?[]:keys)}

  function buildWaTextSync(targets:SavedDailyGroup[],overrideDispatch?:Map<string,DispatchUnitForWA[]>){
    const map=overrideDispatch||dispatchMap
    const transfers=targets.flatMap(group=>group.rows.map(row=>
      asTransfer(row,map.get(row.date+'|'+row.shift+'|'+row.workGroupId)||[])))
    return dailyPlansToWhatsApp(transfers)
  }

  function shareWaGroups(targets:SavedDailyGroup[],label?:string){
    const activeTargets=targets.filter(group=>!group.rows.some(row=>row.cancellation))
    if(!activeTargets.length){setMessage('Belum ada kegiatan aktif untuk dibagikan ke WhatsApp.');return}
    const wa=buildWaTextSync(activeTargets)
    if(!wa){setMessage('Teks WhatsApp kosong.');return}
    const share=buildSafeWhatsAppShare(wa)
    void navigator.clipboard?.writeText(wa).catch(()=>{})
    if(share.isLong){
      setWaPreviewTitle(label?'Share ke WhatsApp · '+label:'Share Daily Plan ke WhatsApp')
      setWaPreviewNote(buildLongWhatsAppNotice('Daily Plan',share.charCount))
      setWaCopiedHint('✓ Tersalin utuh ke clipboard — siap Paste (Ctrl+V) di WhatsApp')
      setWaPreviewText(wa)
      setMessage('Teks Daily Plan disalin utuh ke clipboard. Klik "Salin & Buka WhatsApp ↗" lalu Paste di chat tujuan.')
      return
    }
    const opened=window.open(share.url,'_blank','noopener,noreferrer')
    if(!opened){
      setWaPreviewTitle(label?'Share ke WhatsApp · '+label:'Share Daily Plan ke WhatsApp')
      setWaPreviewNote('Browser menahan pembukaan tab otomatis. Klik tombol Buka WhatsApp ↗ di bawah untuk langsung menuju WhatsApp.')
      setWaCopiedHint('✓ Tersalin ke clipboard')
      setWaPreviewText(wa)
      setMessage('Klik Buka WhatsApp ↗ pada jendela preview untuk langsung membagikan Daily Plan.')
      return
    }
    setMessage('WhatsApp dibuka untuk '+(label||activeTargets.length+' kegiatan')+'. Teks Daily Plan juga disalin ke clipboard.')
  }

  function openWaPreviewModal(targets:SavedDailyGroup[],label?:string){
    const activeTargets=targets.filter(group=>!group.rows.some(row=>row.cancellation))
    if(!activeTargets.length){setMessage('Pilih minimal satu kegiatan aktif untuk Preview WA.');return}
    const wa=buildWaTextSync(activeTargets)
    const share=buildSafeWhatsAppShare(wa)
    setWaPreviewTitle(label?'Preview & Share WA · '+label:'Preview & Share Daily Plan ke WhatsApp')
    setWaPreviewNote(share.isLong?buildLongWhatsAppNotice('Daily Plan',share.charCount):'')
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
      setMessage(forOpenWa?'Teks Daily Plan tersalin. Silakan Paste (Ctrl+V) di chat tujuan WhatsApp.':'Teks Daily Plan disalin ke clipboard. Tinggal paste ke WhatsApp.')
    }catch{
      const el=document.getElementById('daily-saved-wa-preview-box') as HTMLTextAreaElement|null
      if(el){el.focus();el.select();document.execCommand('copy');setWaCopiedHint(hint);setMessage('Teks Daily Plan disalin ke clipboard.')}
      else window.prompt('Salin Daily Plan berikut:',waPreviewText)
    }
  }

  async function copyWaGroups(targets:SavedDailyGroup[]){
    if(!targets.length){setMessage('Pilih minimal satu kegiatan untuk Copy WA.');return}
    // Include physical codes confirmed by Unit Dispatch. If Dispatch cannot
    // be queried, fall back to labelled Daily Plan code proposals.
    const dispatchByGroup=new Map<string,DispatchUnitForWA[]>()
    if(firestoreDb){
      try{
        const dates=[...new Set(targets.map(g=>g.date))]
        const snapshots=await Promise.all(dates.map(date=>getDocs(fsQuery(collection(firestoreDb!,'unit_assignments'),where('date','==',date)))))
        for(const snap of snapshots)for(const row of snap.docs){
          const d=row.data(),status=text(d.status)
          if(status==='CANCELLED'||status==='REPLACED')continue
          const groupKey=text(d.date)+'|'+text(d.shift)+'|'+text(d.workGroupId)
          const codes=dispatchByGroup.get(groupKey)||[]
          if(d.unitCode)codes.push({requirementId:text(d.requirementId)||'primary',unitCode:text(d.unitCode),unitName:text(d.unitName)})
          dispatchByGroup.set(groupKey,codes)
        }
      }catch(e){setMessage('Daftar Dispatch tidak dapat dimuat; Copy WA menggunakan kode unit usulan dari Daily Plan.')}
    }
    const transfers=targets.flatMap(group=>group.rows.map(row=>
      asTransfer(row,dispatchByGroup.get(row.date+'|'+row.shift+'|'+row.workGroupId)||[])))
    const wa=dailyPlansToWhatsApp(transfers)
    try{await navigator.clipboard.writeText(wa);setMessage('Daily Plan beserta jenis dan kode unit disalin ke clipboard.')}catch{window.prompt('Salin Daily Plan berikut:',wa)}
  }

  function copyToActual(){
    if(!selectedGroups.length){setMessage('Pilih minimal satu kegiatan untuk Copy to Actual.');return}
    onCopyToActual?.(selectedGroups.flatMap(group=>group.rows.map(row=>row.dailyPlanId)))
  }

  async function moveGroup(group:SavedDailyGroup,direction:-1|1){
    const sameShift=groups.filter(x=>x.shift===group.shift&&!x.rows.some(row=>row.cancellation)),index=sameShift.findIndex(x=>x.groupKey===group.groupKey),target=sameShift[index+direction]
    if(!target)return
    setBusy(true)
    try{
      const{db,username}=await writerContext(user),batch=writeBatch(db)
      const sourceOrder=group.planningOrder<999999?group.planningOrder:index+1,targetIndex=index+direction,targetOrder=target.planningOrder<999999?target.planningOrder:targetIndex+1
      group.rows.forEach(row=>batch.set(doc(db,'daily_plans',row.id),{planningOrder:targetOrder,lastModifiedSource:'WEB',updatedAt:serverTimestamp(),updatedBy:username},{merge:true}))
      target.rows.forEach(row=>batch.set(doc(db,'daily_plans',row.id),{planningOrder:sourceOrder,lastModifiedSource:'WEB',updatedAt:serverTimestamp(),updatedBy:username},{merge:true}))
      await batch.commit();setMessage('Urutan kegiatan diperbarui.');await load();onChanged?.()
    }catch(error){setMessage(error instanceof Error?error.message:'Urutan Daily Plan gagal diperbarui.')}finally{setBusy(false)}
  }

  async function findLinkedActuals(group:SavedDailyGroup):Promise<LinkedActualRef[]>{
    if(!firestoreDb)return[]
    const ids=group.rows.map(row=>row.dailyPlanId).filter(Boolean),found=new Map<string,LinkedActualRef>()
    for(let i=0;i<ids.length;i+=30){
      const snap=await getDocs(fsQuery(collection(firestoreDb,'daily_reports'),where('dailyPlanId','in',ids.slice(i,i+30))))
      snap.docs.forEach(item=>{const data=item.data() as Record<string,unknown>;found.set(item.id,{id:item.id,actualReportId:text(data.actualReportId||item.id),date:text(data.date),dailyPlanId:text(data.dailyPlanId),dailyLinkStatus:text(data.dailyLinkStatus)})})
    }
    return[...found.values()]
  }

  function splitActualLinks(group:SavedDailyGroup,links:LinkedActualRef[]){
    const sourceDate=group.rows[0]?.date||selectedDate||''
    return{sourceDate,sameDate:links.filter(link=>!link.date||link.date===sourceDate),crossDate:links.filter(link=>Boolean(link.date)&&link.date!==sourceDate)}
  }

  function linkedActualSummary(links:LinkedActualRef[]){
    const dates=[...new Set(links.map(link=>link.date||'tanggal tidak diketahui'))]
    return dates.join(', ')
  }

  async function detachCrossDateActuals(db:NonNullable<typeof firestoreDb>,username:string,links:LinkedActualRef[],sourceDateByDailyId:Map<string,string>){
    for(let i=0;i<links.length;i+=400){
      const batch=writeBatch(db)
      links.slice(i,i+400).forEach(link=>batch.set(doc(db,'daily_reports',link.id),{
        dailyPlanId:'',
        dailyLinkStatus:'NOT_FOUND',
        detachedFromDailyPlanId:link.dailyPlanId,
        detachedFromDailyDate:sourceDateByDailyId.get(link.dailyPlanId)||'',
        detachedReason:'DAILY_DELETED',
        lastModifiedSource:'WEB',
        updatedAt:serverTimestamp(),
        updatedBy:username,
      },{merge:true}))
      await batch.commit()
    }
  }

  async function unfinalizeGroup(group:SavedDailyGroup){
    if(!canModifyFinalRecord(user)){setMessage('Membatalkan finalisasi membutuhkan izin Ubah Rekaman Final.');return}
    const reason=window.prompt('Alasan membatalkan finalisasi (kembali ke draft) untuk '+(group.description||group.activity)+':','')
    if(reason===null)return
    if(reason.trim().length<3){setMessage('Alasan pembatalan finalisasi wajib diisi minimal 3 karakter.');return}
    setBusy(true)
    try{
      const{db,username}=await writerContext(user),batch=writeBatch(db)
      group.rows.forEach(row=>batch.set(doc(db,'daily_plans',row.id),{status:'draft',finalized:false,lastModifiedSource:'WEB',updatedAt:serverTimestamp(),updatedBy:username},{merge:true}))
      await batch.commit()
      for(const row of group.rows){
        await logFinalRecordChanges(user,{tabel:'daily_plans',idRekaman:row.id,diffs:[{kolom:'status',nilai_lama:'final',nilai_baru:'draft'}],alasan:reason.trim()})
      }
      setMessage('Status Daily Plan dikembalikan ke draft dan tercatat di Activity Logs.');await load();onChanged?.()
    }catch(error){setMessage(error instanceof Error?error.message:'Pembatalan finalisasi Daily Plan gagal.')}finally{setBusy(false)}
  }

  async function deleteGroup(group:SavedDailyGroup){
    if(!canModifyFinalRecord(user)){setMessage('Penghapusan rekaman final membutuhkan izin Ubah Rekaman Final (Owner atau peran berizin).');return}
    setBusy(true)
    try{
      const links=await findLinkedActuals(group),{sourceDate,sameDate,crossDate}=splitActualLinks(group,links)
      if(sameDate.length){setMessage('Tidak dapat menghapus '+(group.description||group.activity)+'. Ada '+sameDate.length+' Actual Plan pada tanggal Daily yang sama ('+sourceDate+'): '+sameDate.map(link=>link.actualReportId).join(', ')+'. Hapus Actual tersebut terlebih dahulu.');return}
      const note=crossDate.length?'\n\nCatatan: '+crossDate.length+' Actual di tanggal lain ('+linkedActualSummary(crossDate)+') masih menunjuk Daily ini. Link Daily pada Actual tersebut akan dilepas; data Actual tetap dipertahankan.':''
      const reason=window.prompt('Hapus lembut (dapat dipulihkan) kegiatan '+(group.description||group.activity)+' beserta '+group.rows.length+' PID?'+note+'\nMasukkan alasan hapus (min. 3 karakter):','')
      if(reason===null)return
      if(reason.trim().length<3){setMessage('Alasan hapus wajib diisi minimal 3 karakter.');return}
      const{db,username}=await writerContext(user),sourceDateByDailyId=new Map(group.rows.map(row=>[row.dailyPlanId,row.date]))
      if(crossDate.length)await detachCrossDateActuals(db,username,crossDate,sourceDateByDailyId)
      const batch=writeBatch(db)
      group.rows.forEach(row=>batch.set(doc(db,'daily_plans',row.id),{deleted:true,deletedBy:username,deletedAt:serverTimestamp(),deleteReason:reason.trim(),updatedAt:serverTimestamp(),updatedBy:username},{merge:true}))
      await batch.commit()
      for(const row of group.rows){
        await recordSoftDelete(user,{tabel:'daily_plans',idRekaman:row.id,alasan:reason.trim(),snapshot:{dailyPlanId:row.dailyPlanId,pid:row.pid,date:row.date,activity:row.activity,areaHa:row.areaHa}})
      }
      setMessage('Kegiatan ditandai terhapus (dapat dipulihkan oleh Owner/berizin).'+(crossDate.length?' '+crossDate.length+' link Actual lintas tanggal dilepas tanpa menghapus data Actual.':''));await load();onChanged?.()
    }catch(error){setMessage(error instanceof Error?error.message:'Hapus Daily Plan gagal.')}finally{setBusy(false)}
  }

  async function groupsWithLinkedActual(targets:SavedDailyGroup[]){
    const blocked:{group:SavedDailyGroup;actuals:LinkedActualRef[]}[]=[]
    for(const group of targets){const actuals=await findLinkedActuals(group);if(actuals.length)blocked.push({group,actuals})}
    return blocked
  }

  async function deleteSelectedGroups(){
    const targets=selectedGroups
    if(!targets.length){setMessage('Pilih minimal satu kegiatan yang akan dihapus.');return}
    if(!canModifyFinalRecord(user)){setMessage('Penghapusan rekaman final membutuhkan izin Ubah Rekaman Final.');return}
    setBusy(true)
    try{
      const sameDateBlocked:{group:SavedDailyGroup;actuals:LinkedActualRef[]}[]=[],crossDateLinks:LinkedActualRef[]=[]
      for(const group of targets){
        const links=await findLinkedActuals(group),split=splitActualLinks(group,links)
        if(split.sameDate.length)sameDateBlocked.push({group,actuals:split.sameDate})
        crossDateLinks.push(...split.crossDate)
      }
      if(sameDateBlocked.length){setMessage('Tidak dapat menghapus. '+sameDateBlocked.length+' kegiatan memiliki Actual pada tanggal Daily yang sama: '+sameDateBlocked.map(item=>(item.group.description||item.group.activity||'-')+' ['+linkedActualSummary(item.actuals)+']').join('; ')+'. Hapus Actual tersebut terlebih dahulu.');return}
      const uniqueCross=[...new Map(crossDateLinks.map(link=>[link.id,link])).values()],pidCount=targets.reduce((sum,group)=>sum+group.rows.length,0)
      const note=uniqueCross.length?'\n\n'+uniqueCross.length+' Actual di tanggal lain ('+linkedActualSummary(uniqueCross)+') akan tetap dipertahankan tetapi link ke Daily yang dihapus akan dilepas.':''
      const reason=window.prompt('Hapus lembut '+targets.length+' kegiatan terpilih ('+pidCount+' PID)? Dapat dipulihkan.'+note+'\nAlasan hapus (min. 3 karakter):','')
      if(reason===null)return
      if(reason.trim().length<3){setMessage('Alasan hapus wajib diisi minimal 3 karakter.');return}
      const{db,username}=await writerContext(user),allRows=targets.flatMap(group=>group.rows),sourceDateByDailyId=new Map(allRows.map(row=>[row.dailyPlanId,row.date]))
      if(uniqueCross.length)await detachCrossDateActuals(db,username,uniqueCross,sourceDateByDailyId)
      for(let i=0;i<allRows.length;i+=450){
        const batch=writeBatch(db)
        allRows.slice(i,i+450).forEach(row=>batch.set(doc(db,'daily_plans',row.id),{deleted:true,deletedBy:username,deletedAt:serverTimestamp(),deleteReason:reason.trim(),updatedAt:serverTimestamp(),updatedBy:username},{merge:true}))
        await batch.commit()
      }
      for(const row of allRows){
        await recordSoftDelete(user,{tabel:'daily_plans',idRekaman:row.id,alasan:reason.trim(),snapshot:{dailyPlanId:row.dailyPlanId,pid:row.pid,date:row.date,activity:row.activity,areaHa:row.areaHa}})
      }
      setMessage(targets.length+' kegiatan terpilih ditandai terhapus (dapat dipulihkan).'+(uniqueCross.length?' '+uniqueCross.length+' link Actual lintas tanggal dilepas.':''));setSelectedGroupKeys([]);await load();onChanged?.()
    }catch(error){setMessage(error instanceof Error?error.message:'Hapus kegiatan terpilih gagal.')}finally{setBusy(false)}
  }

  async function moveSelectedGroups(){
    const targets=selectedGroups,targetDate=moveDate,targetShift=moveShift
    if(!targets.length){setMessage('Pilih minimal satu kegiatan yang akan dipindahkan.');return}
    if(!targetDate){setMessage('Pilih tanggal tujuan untuk pindahkan kegiatan.');return}
    const sourceDate=selectedDate||targets[0]?.rows[0]?.date||''
    if(targetDate===sourceDate&&targetShift==='KEEP'){setMessage('Tanggal dan shift tujuan masih sama dengan asal. Pilih tujuan yang berbeda.');return}
    setBusy(true)
    try{
      const blocked=await groupsWithLinkedActual(targets)
      if(blocked.length){setMessage('Tidak dapat memindahkan. '+blocked.length+' kegiatan masih memiliki link Actual: '+blocked.map(item=>(item.group.description||item.group.activity||'-')+' ['+linkedActualSummary(item.actuals)+']').join('; ')+'. Hapus atau relink Actual terlebih dahulu.');return}
      const shiftText=targetShift==='KEEP'?'shift asal':'Shift '+targetShift
      if(!window.confirm('Pindahkan '+targets.length+' kegiatan terpilih ke '+targetDate+' · '+shiftText+'?'))return
      const{db,username}=await writerContext(user)
      const existingSnap=await getDocs(fsQuery(collection(db,'daily_plans'),where('date','==',targetDate)))
      const existing=existingSnap.docs.map(x=>rowFromData(x.id,x.data() as Record<string,unknown>))
      const movedIds=new Set(targets.flatMap(group=>group.rows.map(row=>row.id)))
      const orderByShift=new Map<string,number>()
      for(const row of existing){
        if(targetDate===sourceDate&&movedIds.has(row.id))continue
        orderByShift.set(row.shift,Math.max(orderByShift.get(row.shift)||0,row.planningOrder||0))
      }

      if(targetDate===sourceDate){
        const allRows=targets.flatMap(group=>{const shift=targetShift==='KEEP'?group.shift:targetShift;const planningOrder=(orderByShift.get(shift)||0)+1;orderByShift.set(shift,planningOrder);return group.rows.map(row=>({row,shift,planningOrder}))})
        for(let i=0;i<allRows.length;i+=450){
          const batch=writeBatch(db)
          allRows.slice(i,i+450).forEach(({row,shift,planningOrder})=>batch.set(doc(db,'daily_plans',row.id),{shift,planningOrder,lastModifiedSource:'WEB',updatedAt:serverTimestamp(),updatedBy:username},{merge:true}))
          await batch.commit()
        }
      }else{
        const prefix='DP-'+targetDate.replaceAll('-','')+'-'
        let seq=existing.map(x=>x.dailyPlanId.startsWith(prefix)?Number(x.dailyPlanId.slice(prefix.length)):0).filter(Number.isFinite).reduce((m,x)=>Math.max(m,x),0)
        const operations:{source:DailyRow;sourceData:Record<string,unknown>;dailyPlanId:string;workGroupId:string;shift:string;planningOrder:number}[]=[]
        for(const group of targets){
          const shift=targetShift==='KEEP'?group.shift:targetShift,planningOrder=(orderByShift.get(shift)||0)+1;orderByShift.set(shift,planningOrder)
          const workGroupId='WG-'+targetDate.replaceAll('-','')+'-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,7)
          for(const source of group.rows){
            const snap=await getDoc(doc(db,'daily_plans',source.id))
            if(!snap.exists())throw new Error('Daily Plan '+source.dailyPlanId+' tidak ditemukan saat akan dipindahkan.')
            seq++;operations.push({source,sourceData:snap.data() as Record<string,unknown>,dailyPlanId:prefix+String(seq).padStart(4,'0'),workGroupId,shift,planningOrder})
          }
        }
        for(let i=0;i<operations.length;i+=220){
          const batch=writeBatch(db)
          for(const op of operations.slice(i,i+220)){
            const payload:Record<string,unknown>={...op.sourceData,dailyPlanId:op.dailyPlanId,workGroupId:op.workGroupId,workGroupPidCount:targets.find(group=>group.rows.some(row=>row.id===op.source.id))?.rows.length||1,date:targetDate,monthKey:targetDate.slice(0,7),shift:op.shift,planningOrder:op.planningOrder,movedFromDailyPlanId:op.source.dailyPlanId,movedFromDate:op.source.date,sourceOrigin:'WEB',lastModifiedSource:'WEB',createdAt:serverTimestamp(),createdBy:username,updatedAt:serverTimestamp(),updatedBy:username}
            batch.set(doc(db,'daily_plans',op.dailyPlanId),payload)
            batch.delete(doc(db,'daily_plans',op.source.id))
          }
          await batch.commit()
        }
      }
      setMessage(targets.length+' activity berhasil dipindahkan ke '+targetDate+(targetShift==='KEEP'?' dengan shift asal':' · Shift '+targetShift)+'.')
      setSelectedGroupKeys([]);await load();onChanged?.()
    }catch(error){setMessage(error instanceof Error?error.message:'Pindahkan kegiatan terpilih gagal.')}finally{setBusy(false)}
  }

  async function copyGroupsToDate(targets:SavedDailyGroup[],targetDate:string){
    if(!targets.length){setMessage('Pilih minimal satu kegiatan yang akan disalin.');return}
    if(!targetDate){setMessage('Pilih tanggal tujuan.');return}
    if(!window.confirm('Salin '+targets.length+' kegiatan ke tanggal '+targetDate+'?'))return
    setBusy(true)
    try{
      const{db,username}=await writerContext(user),existingSnap=await getDocs(fsQuery(collection(db,'daily_plans'),where('date','==',targetDate))),existing=existingSnap.docs.map(x=>rowFromData(x.id,x.data() as Record<string,unknown>))
      const prefix='DP-'+targetDate.replaceAll('-','')+'-'
      let seq=existing.map(x=>x.dailyPlanId.startsWith(prefix)?Number(x.dailyPlanId.slice(prefix.length)):0).filter(Number.isFinite).reduce((m,x)=>Math.max(m,x),0)
      const orderByShift=new Map<string,number>()
      for(const row of existing)orderByShift.set(row.shift,Math.max(orderByShift.get(row.shift)||0,row.planningOrder||0))
      const batch=writeBatch(db)
      for(const group of targets){
        const workGroupId='WG-'+targetDate.replaceAll('-','')+'-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,7)
        const planningOrder=(orderByShift.get(group.shift)||0)+1;orderByShift.set(group.shift,planningOrder)
        for(const sourceRow of group.rows){
          seq++;const dailyPlanId=prefix+String(seq).padStart(4,'0'),payload:Record<string,unknown>={...sourceRow,dailyPlanId,workGroupId,workGroupPidCount:group.rows.length,planningOrder,date:targetDate,monthKey:targetDate.slice(0,7),copiedFromDailyPlanId:sourceRow.dailyPlanId,copiedFromWorkGroupId:group.workGroupId,sourceOrigin:'WEB',lastModifiedSource:'WEB',createdAt:serverTimestamp(),createdBy:username,updatedAt:serverTimestamp(),updatedBy:username}
          delete payload.id
          delete payload.cancellation
          batch.set(doc(db,'daily_plans',dailyPlanId),payload)
        }
      }
      await batch.commit();setMessage(targets.length+' activity berhasil disalin ke '+targetDate+'.');setCopyGroupKey('');onChanged?.()
    }catch(error){setMessage(error instanceof Error?error.message:'Copy to Date gagal.')}finally{setBusy(false)}
  }

  const scopedRows=visibleGroups.flatMap(group=>group.rows.filter(row=>(!focusMonthlyPlanLineId||row.monthlyPlanLineId===focusMonthlyPlanLineId)&&(!focusDailyPlanId||row.dailyPlanId===focusDailyPlanId)))
  const plannedArea=scopedRows.reduce((sum,row)=>sum+row.areaHa,0)
  const actualArea=scopedRows.reduce((sum,row)=>sum+(realizations?.get(row.dailyPlanId)?.area||0),0)
  const pending=scopedRows.filter(row=>!row.cancellation&&!realizations?.has(row.dailyPlanId)).length

  const canUnfinalize=canModifyFinalRecord(user)

  return <section className="daily-period-saved">
    {cancelTarget&&<DailyPlanCancellationDialog user={user} target={cancelTarget} onClose={()=>setCancelTarget(null)}
      onSaved={()=>{void load()}}/>}
    <div className="section-head compact-saved-head plan-list-header">
      <div className="plan-modern-heading">
        <div className="plan-eyebrow-row">
          <span className="plan-eyebrow-pill">DAILY PLAN · DAILY PER TANGGAL</span>
          <span className="plan-count-badge">{visibleGroups.length} kegiatan · {scopedRows.length} PID</span>
        </div>
      </div>
      <div className="row-actions">
        <button
          type="button"
          className="daily-wa-share-btn ux-bounce-glass"
          disabled={!activeGroups.length || busy}
          title={selectedGroups.length ? `Share ${selectedGroups.length} kegiatan terpilih langsung ke WhatsApp` : 'Share semua Daily Plan aktif tanggal ini langsung ke WhatsApp'}
          onClick={()=>shareWaGroups(
            selectedGroups.length ? selectedGroups : activeGroups,
            selectedGroups.length ? `${selectedGroups.length} kegiatan terpilih` : `Daily Plan ${selectedDate||''}`.trim(),
          )}
        >
          <DailyActionIcon name="wa"/>
          <span>{selectedGroups.length ? `Share ke WA (${selectedGroups.length})` : 'Share ke WA'}</span>
        </button>
        <YinYangRefreshButton busy={busy} label="Refresh" compact onClick={()=>void load()}/>
      </div>
    </div>
    {message&&<div className="alert">{message}</div>}
    {(focusMonthlyPlanLineId||focusDailyPlanId)&&<div className="alert daily-monthly-focus"><div><strong>{focusDailyPlanId?'Dibuka dari Kalender Rekap':'Dibuka dari Monthly Plan'}</strong><span>{focusPid||'-'} · {focusDailyPlanId||focusMonthlyPlanLineId} · tanggal {selectedDate||'-'}</span></div><button type="button" onClick={onClearMonthlyFocus}>Tampilkan Semua Daily</button></div>}
    {actualReadFailed&&<div className="alert" role="status">Status aktual belum dapat dimuat.</div>}
    <div className="plan-summary-grid daily-draft-summary"><div><span>Luas rencana</span><strong>{formatHa(plannedArea)}</strong></div>
      {showActual?<><div><span>Luas aktual</span><strong>{realizations?formatHa(actualArea):'—'}</strong></div><div><span>PID belum diisi</span><strong>{realizations?pending:'—'}</strong></div></>
        :<><div><span>PID</span><strong>{scopedRows.length}</strong></div><div><span>Kebutuhan HK</span><strong>{visibleGroups.reduce((sum,group)=>sum+group.manpower,0)}</strong></div></>}
    </div>
    <details className="plan-scene-extra"><summary>Aksi beberapa kegiatan</summary><div className="panel daily-bulk-actions compact-bulk-actions">
      <div><strong>{selectedGroups.length} activity dipilih</strong><span className="muted">{readOnly?'Mode hanya lihat':'Aksi massal berdasarkan group kegiatan'}</span></div>
      <div className="daily-bulk-action-stack">
        <div className="row-actions daily-bulk-primary-actions"><button type="button" onClick={toggleAll}>{activeGroups.length&&activeGroups.every(group=>selectedGroupKeys.includes(group.groupKey))?'Batal Semua':'Pilih Semua'}</button>{onCopyToActual&&<button type="button" onClick={copyToActual} disabled={!selectedGroups.length}>Input Aktual</button>}<button type="button" className="daily-wa-share-btn" onClick={()=>shareWaGroups(selectedGroups,`${selectedGroups.length} kegiatan terpilih`)} disabled={!selectedGroups.length}>Share ke WA</button><button type="button" onClick={()=>openWaPreviewModal(selectedGroups,`${selectedGroups.length} kegiatan terpilih`)} disabled={!selectedGroups.length}>Preview WA</button><button type="button" onClick={()=>void copyWaGroups(selectedGroups)} disabled={!selectedGroups.length}>Copy WA</button>{!readOnly&&<><label className="daily-copy-date"><span>Salin tanggal</span><input type="date" value={copyDate} onChange={e=>setCopyDate(e.target.value)}/></label><button type="button" onClick={()=>void copyGroupsToDate(selectedGroups,copyDate)} disabled={!selectedGroups.length||busy}>Salin</button></>}</div>
        {!readOnly&&<div className="daily-bulk-selected-actions"><label><span>Pindah tanggal</span><input type="date" value={moveDate} onChange={e=>setMoveDate(e.target.value)}/></label><label><span>Shift tujuan</span><select value={moveShift} onChange={e=>setMoveShift(e.target.value)}><option value="KEEP">Tetap seperti asal</option>{moveShiftOptions.map(shift=><option key={shift} value={shift}>Shift {shift}</option>)}</select></label><button type="button" className="daily-bulk-move-button" onClick={()=>void moveSelectedGroups()} disabled={!selectedGroups.length||busy}>Pindahkan Dipilih</button><button type="button" className="daily-bulk-delete-button" onClick={()=>void deleteSelectedGroups()} disabled={!selectedGroups.length||busy}>Hapus Dipilih</button></div>}
      </div>
    </div></details>

    <div className="daily-saved-shifts">{shifts.map(shift=>{const shiftGroups=visibleGroups.filter(group=>(group.shift||'-')===shift);const shiftActiveGroups=shiftGroups.filter(group=>!group.rows.some(row=>row.cancellation));return <section key={shift} className="daily-draft-shift"><div className="daily-draft-shift-title"><strong>SHIFT {shift}</strong><div className="daily-shift-title-actions"><span>{shiftGroups.length} kegiatan</span>{shiftActiveGroups.length>0&&<button type="button" className="daily-shift-wa-btn ux-bounce-glass" title={`Share semua kegiatan Shift ${shift} langsung ke WhatsApp`} onClick={()=>shareWaGroups(shiftActiveGroups,`Shift ${shift} (${selectedDate||''})`)}><DailyActionIcon name="wa"/><span>Share Shift {shift}</span></button>}</div></div><div className="daily-draft-card-list">{shiftGroups.map((group,index)=>{const cancellation=group.rows.find(row=>row.cancellation)?.cancellation;const activeShift=groups.filter(item=>item.shift===group.shift&&!item.rows.some(row=>row.cancellation));const activeIndex=activeShift.indexOf(group);return <article className={'daily-draft-card '+(selectedGroupKeys.includes(group.groupKey)?'daily-saved-selected':'')} key={group.groupKey}>
      <div className="daily-draft-card-head">
        <div className="daily-draft-title-row"><label className="daily-saved-select" title="Pilih kegiatan"><input type="checkbox" disabled={Boolean(cancellation)} checked={selectedGroupKeys.includes(group.groupKey)} onChange={()=>toggleGroup(group.groupKey)}/></label><div><span className="eyebrow"># {index+1} · {group.sourceType}</span><h4>{group.activity||group.description||'-'} <small>({formatHa(groupArea(group))})</small></h4></div></div>
        {!cancellation&&<div className="daily-saved-group-actions" aria-label="Aksi Daily Plan tersimpan">
          {!readOnly&&<button type="button" className="daily-icon-action" title="Naik" aria-label="Naik" disabled={activeIndex<=0||busy} onClick={()=>void moveGroup(group,-1)}><DailyActionIcon name="up"/></button>}
          {!readOnly&&<button type="button" className="daily-icon-action" title="Turun" aria-label="Turun" disabled={activeIndex>=activeShift.length-1||busy} onClick={()=>void moveGroup(group,1)}><DailyActionIcon name="down"/></button>}
          <button type="button" className="daily-icon-action wa" title="Share langsung ke WhatsApp" aria-label="Share ke WhatsApp" onClick={()=>shareWaGroups([group],group.activity||group.description)}><DailyActionIcon name="wa"/></button>
          {onCopyToActual&&<button type="button" className="daily-quick-actual-btn" title="Input aktual langsung masuk ke Actual Plan" aria-label="Input Aktual"
            disabled={busy} onClick={()=>onCopyToActual(group.rows.map(row=>row.dailyPlanId),group.groupKey)}>{realizations&&group.rows.some(row=>realizations.has(row.dailyPlanId))?'✓ Update Actual':'⚡ Input Actual'}</button>}
          {!readOnly&&<>
          <button type="button" className="daily-icon-action" title="Salin ke tanggal" aria-label="Salin ke tanggal" onClick={()=>{setCopyGroupKey(current=>current===group.groupKey?'':group.groupKey);setGroupCopyDate(selectedDate||new Date().toISOString().slice(0,10))}}><DailyActionIcon name="calendar"/></button>
          <button type="button" className="daily-icon-action" title="Duplikat ke form" aria-label="Duplikat" onClick={()=>onDuplicateGroup?.(group)}><DailyActionIcon name="copy"/></button>
          <button type="button" className="daily-icon-action" title="Edit di form utama" aria-label="Edit" onClick={()=>onEditGroup?.(group)}><DailyActionIcon name="edit"/></button>
          {canUnfinalize&&<button type="button" className="daily-icon-action" title="Batalkan finalisasi (kembali ke draft)" aria-label="Batalkan finalisasi" disabled={busy} onClick={()=>void unfinalizeGroup(group)}>↩</button>}
          <button type="button" className="daily-icon-action danger" title="Batalkan kegiatan" aria-label="Batalkan kegiatan"
            disabled={busy} onClick={()=>setCancelTarget({id:group.rows[0].id,workGroupId:group.rows[0].workGroupId,date:group.date,activity:group.activity||group.description})}><DailyActionIcon name="cancel"/></button>
          <button type="button" className="daily-icon-action danger" title="Hapus kegiatan" aria-label="Hapus" disabled={busy} onClick={()=>void deleteGroup(group)}><DailyActionIcon name="trash"/></button>
          </>}
        </div>}
      </div>
      <div className="plan-status"><span>{group.rows.map(row=>row.pid+(row.woNumber?' · WO '+row.woNumber:'')).join(' / ')}</span>
        {!cancellation&&realizations&&<strong>{group.rows.some(row=>realizations.has(row.dailyPlanId))?
          'Aktual '+formatHa(group.rows.reduce((sum,row)=>sum+(realizations.get(row.dailyPlanId)?.area||0),0))+
          (group.rows.some(row=>realizations.get(row.dailyPlanId)?.bkm)?' · Dari Rekap BKM':group.rows.some(row=>realizations.get(row.dailyPlanId)?.qc)?' · Dari QC':' · Tercatat manual'):'Belum diisi'}</strong>}
      </div>
      {cancellation&&<DailyCancellationNote cancellation={cancellation}/>}
      {!readOnly&&copyGroupKey===group.groupKey&&<div className="daily-card-copy-date"><label><span>Salin ke tanggal</span><input type="date" value={groupCopyDate} onChange={e=>setGroupCopyDate(e.target.value)}/></label><button type="button" onClick={()=>setCopyGroupKey('')}>Batal</button><button type="button" className="primary" onClick={()=>void copyGroupsToDate([group],groupCopyDate)}>Salin</button></div>}
      <details className="plan-card-detail"><summary>Rincian paddock dan sumber daya</summary>
      <div className="daily-draft-pids daily-saved-pid-details">{group.rows.map(row=><div key={row.id} className={'daily-saved-pid-card '+(focusMonthlyPlanLineId&&row.monthlyPlanLineId===focusMonthlyPlanLineId?'daily-linked-pid-match':'')}><div className="daily-saved-pid-title">📍 <b>{row.pid||'-'}</b><strong>{formatHa(row.areaHa)}</strong></div>{row.woNumber&&<small>WO <b>{row.woNumber}</b> · Operation {row.operationCode||'-'} · CoA {row.coaCode||'-'} · Shift Rencana {row.plannedShift||'-'} / Aktual {row.shift}</small>}<div className="daily-saved-pid-task"><span>Kegiatan</span><b>{row.description||row.activity||'-'}</b></div>{row.materials.length>0?<div className="daily-saved-pid-materials">{row.materials.map(m=><span key={m.material+'|'+m.unit}><b>{m.material}</b><small>Dosis {m.dosePerHa} {m.doseUnit||m.unit}/Ha · Total {m.totalMaterial.toLocaleString('id-ID',{maximumFractionDigits:4})} {m.unit||m.doseUnit}</small></span>)}</div>:<small className="daily-saved-pid-no-material">Bahan/dosis belum tersedia</small>}{row.pidNotes&&<small className="daily-saved-pid-note">ℹ️ {row.pidNotes}</small>}{focusMonthlyPlanLineId&&row.monthlyPlanLineId===focusMonthlyPlanLineId&&<small>Monthly match</small>}</div>)}</div><div className="daily-draft-details"><span>👷 Mandor <b>{group.foreman||'-'}</b></span><span>HK <b>{group.manpower}</b></span><span>🚜 Alat <b>{group.unitName||'-'}</b></span><span>📋 Required <b>{group.unitRequired}</b> unit</span><span>⚙️ 🟢{group.unitReady} · 🔴{group.unitBreakdown} · 🟡{group.unitStandby}</span></div>
      
      {group.notes&&<div className="daily-draft-note">ℹ️ {group.notes}</div>}
      </details>
      {renderActualEditor?.(group.groupKey)}
    </article>})}</div></section>})}</div>
    {!visibleGroups.length&&<div className="daily-draft-empty">{focusMonthlyPlanLineId?'Daily Plan terkait Monthly ini tidak ditemukan pada tanggal '+(selectedDate||'-')+'.':'Belum ada Daily Plan pada tanggal ini.'}</div>}
    {waPreviewText&&(()=>{const waShare=buildSafeWhatsAppShare(waPreviewText);const closeWa=()=>{setWaPreviewText('');setWaCopiedHint('');setWaPreviewNote('')};const notice=waPreviewNote||(waShare.isLong?buildLongWhatsAppNotice('Daily Plan',waShare.charCount):'');return <div className="plan-glass-modal-backdrop" role="dialog" aria-modal="true" aria-label={waPreviewTitle} onClick={closeWa}>
      <div className="plan-glass-modal-card" onClick={e=>e.stopPropagation()}>
        <div className="plan-glass-modal-head">
          <div><span className="eyebrow">FORMAT SIAP KIRIM WHATSAPP</span><h4>{waPreviewTitle}</h4></div>
          <button type="button" className="daily-icon-action" aria-label="Tutup" onClick={closeWa}>×</button>
        </div>
        {notice&&<div className="alert" style={{marginBottom:10}}>{notice}</div>}
        {waCopiedHint&&<div className="plan-wa-copied-hint" role="status">{waCopiedHint}</div>}
        <textarea id="daily-saved-wa-preview-box" className="plan-glass-wa-textarea" rows={18} value={waPreviewText} onChange={e=>{setWaPreviewText(e.target.value);setWaCopiedHint('')}}/>
        <div className="plan-glass-modal-foot">
          <a href={waShare.url} target="_blank" rel="noopener noreferrer" className="daily-wa-share-btn ux-bounce-glass" onClick={waShare.isLong?()=>void copyWaFromModal(true):undefined}>
            <DailyActionIcon name="wa"/>
            <span>{waShare.isLong?'Salin & Buka WhatsApp ↗':'Buka WhatsApp ↗'}</span>
          </a>
          <div className="row-actions">
            <button type="button" className="plan-secondary-cta" onClick={closeWa}>Tutup</button>
            <button type="button" className="plan-primary-cta" onClick={()=>void copyWaFromModal(false)}>Salin Teks WA</button>
          </div>
        </div>
      </div>
    </div>})()}
    <SoftDeleteRestorePanel user={user} table="daily_plans" tableLabel="Daily Plan" onRestored={()=>void load()}/>
  </section>
}