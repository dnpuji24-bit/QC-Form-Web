import { useEffect, useMemo, useRef, useState } from 'react'
import { getUserProfileDoc } from './userRepository'
import { collection, doc, getDoc, getDocs, getDocsFromServer, query, serverTimestamp, setDoc, updateDoc, where, writeBatch } from 'firebase/firestore'
import { firebaseAuth, firebaseAuthPersistenceReady, firestoreDb } from './firebase'
import { getCachedMasterCollection } from './masterDataCache'
import { canEditAccess } from './accessControl'
import type { User } from './types'
import MasterResourceImportPanel from './MasterResourceImportPanel'
import UnitMasterGrid from './UnitMasterGrid'
import PageTabs from './components/PageTabs'
import PlanOfflineBanner from './PlanOfflineBanner'
import ExcelExportMenu from './components/ExcelExportMenu'
import { TableSkeletonRows } from './components/TableSkeletonRows'
import { TablePaginationFooter } from './components/TablePaginationFooter'
import { useDebouncedValue } from './hooks/useDebouncedValue'
import { useProgressiveRows } from './hooks/useProgressiveRows'
import { SCHEMA_UNIT_DISPATCH } from './excelExchange'
import { witNowParts } from './witTime'
import { supportUnitRows } from './dailyUnitSupport'
import { assignmentConflict, clean, conditionAt, count, dateMinute, normalizeAssignment, normalizeEvent, normalizeUnitNumber, overlaps, shiftWindow, slotCoverage, timeWindow, unitMatches, type UnitAssignment, type UnitCondition, type UnitEvent, type UnitEventType, type UnitNumber, type UnitRequirement } from './unitDispatchModel'

type Raw = Record<string,unknown>
type Kind={id:string;name:string}
type Props={user:User; initialDate?:string}
type Tab='dispatch'|'schedule'|'units'|'events'|'import'
type ScheduleKpiFilter='ALL'|'ASSIGNED'|'SHORTAGE'
type UnitStatusFilter='ALL'|'READY'|'STANDBY'|'BREAKDOWN'|'MAINTENANCE'|'OUT_OF_SERVICE'
const siteClock=()=>{
  const parts=witNowParts()
  return{date:parts.date,time:parts.time}
}
const dateToday=()=>siteClock().date
const idNew=()=>Math.random().toString(36).slice(2,11)+Date.now().toString(36)
const fmt=(n:number)=>n.toLocaleString('id-ID')
const isDispatchEditor=(user:User)=>canEditAccess(user,'data_unit_dispatch')&&(user.role==='owner'||user.role==='asisten')
const isReporter=(user:User)=>isDispatchEditor(user)||user.role==='mandor_spraying'||user.role==='mandor_fertilizer'
async function currentActor(){
  if(!firestoreDb||!firebaseAuth)throw Error('Firebase belum tersedia.')
  await firebaseAuthPersistenceReady
  if(typeof firebaseAuth.authStateReady==='function')await firebaseAuth.authStateReady()
  const current=firebaseAuth.currentUser
  if(!current)throw Error('Sesi Firebase tidak aktif. Silakan login ulang.')
  const profile=await getUserProfileDoc(current.uid,{db:firestoreDb})
  if(!profile.exists()||profile.data().active!==true)throw Error('Profil user tidak aktif.')
  return{db:firestoreDb,uid:current.uid,name:clean(profile.data().username)}
}
function buildRequirements(rows:Raw[],date:string):UnitRequirement[]{
  const groups=new Map<string,Raw[]>()
  rows.filter(r=>clean(r.date)===date).forEach(r=>{
    const id=clean(r.workGroupId||r.dailyPlanId)
    const groupKey=id+'|'+clean(r.shift)
    const existing=groups.get(groupKey)||[];existing.push(r);groups.set(groupKey,existing)
  })
  return[...groups.entries()].flatMap(([groupKey,groupRows])=>{
    const first=groupRows[0],name=clean(first.unitName)
    const common={date,shift:clean(first.shift)||'1',workGroupId:clean(first.workGroupId||first.dailyPlanId),activity:clean(first.activity),woNumber:clean(first.woNumber),pids:[...new Set(groupRows.map(r=>clean(r.pid)).filter(Boolean))]}
    const main:UnitRequirement={...common,id:groupKey+'|primary',requirementId:'primary',role:'MAIN',unitName:name,quantity:count(first.unitRequired),preferred:Array.isArray(first.unitPreferredCodes)?first.unitPreferredCodes.map(clean):[]}
    const additional=supportUnitRows(first.supportUnits).map(item=>({...common,
      id:groupKey+'|support:'+item.id,requirementId:'support:'+item.id,role:'SUPPORT' as const,
      unitName:item.unitName,quantity:item.unitRequired,preferred:item.unitPreferredCodes,notes:item.notes
    }))
    return[main,...additional].filter(r=>r.quantity>0||r.unitName.trim())
  }).sort((a,b)=>a.shift.localeCompare(b.shift)||a.activity.localeCompare(b.activity)||(a.role===b.role?0:a.role==='MAIN'?-1:1))
}
function eventConditionLabel(value:UnitCondition){return value==='OUT_OF_SERVICE'?'Out of Service':value[0]+value.slice(1).toLowerCase()}

export default function UnitDispatchWorkspace({user,initialDate}:Props){
  const[tab,setTab]=useState<Tab>('dispatch')
  const[date,setDate]=useState(initialDate||dateToday()),[shift,setShift]=useState('1')
  const[kinds,setKinds]=useState<Kind[]>([]),[units,setUnits]=useState<UnitNumber[]>([]),[events,setEvents]=useState<UnitEvent[]>([]),[assignments,setAssignments]=useState<UnitAssignment[]>([]),[requirements,setRequirements]=useState<UnitRequirement[]>([])
  const[loading,setLoading]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[search,setSearch]=useState(''),[implementFilter,setImplementFilter]=useState('ALL')
  const[unitStatusFilter,setUnitStatusFilter]=useState<UnitStatusFilter>('ALL')
  const[scheduleKpiFilter,setScheduleKpiFilter]=useState<ScheduleKpiFilter>('ALL')
  const[focusWork,setFocusWork]=useState(''),[slotUnit,setSlotUnit]=useState(''),[start,setStart]=useState('08:00'),[end,setEnd]=useState('10:00')
  const[dispatchSearch,setDispatchSearch]=useState(''),[assignmentNotes,setAssignmentNotes]=useState(''),[noteDrafts,setNoteDrafts]=useState<Record<string,string>>({})
  const[replacementOf,setReplacementOf]=useState('')
  const[focusUnit,setFocusUnit]=useState('')
  const[eventType,setEventType]=useState<UnitEventType>('BREAKDOWN'),[eventTime,setEventTime]=useState('10:30'),[eventNote,setEventNote]=useState('')
  const[maintenanceType,setMaintenanceType]=useState('PREVENTIVE'),[estimatedFinish,setEstimatedFinish]=useState(''),[hourMeter,setHourMeter]=useState(''),[maintenancePic,setMaintenancePic]=useState('')
  const[pulseTarget,setPulseTarget]=useState<'schedule'|'armada'|''>('')
  const scheduleCardRef=useRef<HTMLDivElement|null>(null)
  const armadaCardRef=useRef<HTMLDivElement|null>(null)
  const editor=isDispatchEditor(user),reporter=isReporter(user)
  const[reload,setReload]=useState(0)
  useEffect(()=>{let alive=true;setLoading(true);setMessage('')
    async function load(){
      if(!firestoreDb)throw Error('Firestore belum tersedia.')
      const[catDocs,numDocs,ev,as,dp]=await Promise.all([
        getCachedMasterCollection('master_units',{db:firestoreDb}),
        getCachedMasterCollection('master_unit_numbers',{db:firestoreDb}),
        getDocs(collection(firestoreDb,'unit_events')),getDocs(collection(firestoreDb,'unit_assignments')),
        getDocs(query(collection(firestoreDb,'daily_plans'),where('date','==',date)))
      ])
      if(!alive)return
      setKinds(catDocs.map(d=>({id:d.id,name:clean(d.data.name)})).filter(k=>k.name).sort((a,b)=>a.name.localeCompare(b.name)))
      setUnits(numDocs.map(d=>normalizeUnitNumber(d.id,d.data as Raw)).filter(u=>u.active).sort((a,b)=>a.code.localeCompare(b.code,undefined,{numeric:true})))
      setEvents(ev.docs.map(d=>normalizeEvent(d.id,d.data() as Raw)).sort((a,b)=>a.effectiveMinute-b.effectiveMinute))
      setAssignments(as.docs.map(d=>normalizeAssignment(d.id,d.data() as Raw)))
      setRequirements(buildRequirements(dp.docs.map(d=>d.data() as Raw),date))
    }
    void load().catch(e=>{if(alive)setMessage(e instanceof Error?e.message:'Unit Dispatch gagal dimuat.')}).finally(()=>{if(alive)setLoading(false)})
    return()=>{alive=false}
  },[date,reload])
  const refresh=()=>setReload(v=>v+1)
  const windowShift=shiftWindow(date,shift)
  const local=siteClock(),localMinute=dateMinute(local.date,local.time)
  const nowMinute=date<local.date?windowShift.endMinute:date>local.date?windowShift.startMinute:Math.min(windowShift.endMinute,Math.max(windowShift.startMinute,localMinute))
  const shiftAssignments=assignments.filter(a=>overlaps(a,windowShift)&&a.status!=='CANCELLED')
  const activeAtTime=(unitId:string)=>shiftAssignments.some(a=>a.unitId===unitId&&a.status!=='REPLACED'&&a.status!=='COMPLETED'&&a.startMinute<=nowMinute&&nowMinute<a.endMinute)
  const dayRequirements=requirements.filter(r=>r.shift===shift)
  const readyUnits=units.filter(u=>conditionAt(events,u.id,nowMinute)==='READY')
  const standbyUnits=readyUnits.filter(u=>!activeAtTime(u.id))
  const unavailable=units.filter(u=>conditionAt(events,u.id,nowMinute)!=='READY')
  const breakdownCount=unavailable.filter(u=>conditionAt(events,u.id,nowMinute)==='BREAKDOWN').length
  const maintenanceCount=unavailable.filter(u=>conditionAt(events,u.id,nowMinute)==='MAINTENANCE').length
  const outOfServiceCount=unavailable.filter(u=>conditionAt(events,u.id,nowMinute)==='OUT_OF_SERVICE').length

  const dispatchStats=useMemo(()=>{
    let requiredTotal=0,assignedTotal=0,shortageTotal=0
    dayRequirements.forEach(r=>{
      const covered=slotCoverage(r,assignments,events)
      requiredTotal+=r.quantity
      assignedTotal+=covered
      shortageTotal+=Math.max(0,r.quantity-covered)
    })
    return{requiredTotal,assignedTotal,shortageTotal}
  },[dayRequirements,assignments,events])

  const triggerPulse=(target:'schedule'|'armada')=>{
    setPulseTarget('')
    requestAnimationFrame(()=>{
      setPulseTarget(target)
      const ref=target==='schedule'?scheduleCardRef:armadaCardRef
      ref.current?.scrollIntoView({behavior:'smooth',block:'start'})
      window.setTimeout(()=>setPulseTarget(cur=>cur===target?'':cur),950)
    })
  }

  const jumpToSchedule=(filter:ScheduleKpiFilter)=>{
    setScheduleKpiFilter(filter)
    if(filter==='SHORTAGE'){
      const firstShort=dayRequirements.find(r=>r.quantity>slotCoverage(r,assignments,events))
      if(firstShort)setFocusWork(firstShort.id)
    }else if(filter==='ASSIGNED'){
      const firstAssigned=dayRequirements.find(r=>slotCoverage(r,assignments,events)>0)
      if(firstAssigned)setFocusWork(firstAssigned.id)
    }
    setTab('schedule')
    window.setTimeout(()=>triggerPulse('schedule'),60)
  }

  const jumpToArmada=(statusFilter:UnitStatusFilter)=>{
    setUnitStatusFilter(statusFilter)
    if(tab!=='dispatch')setTab('dispatch')
    window.setTimeout(()=>triggerPulse('armada'),60)
  }

  const availableFor=(r:UnitRequirement)=>{
    const window=timeWindow(date,shift,start,end)
    if(!window)return[]
    return units.filter(u=>unitMatches(u,r)&&conditionAt(events,u.id,window.startMinute)==='READY'&&
      !events.some(ev=>ev.unitId===u.id&&ev.effectiveMinute>window.startMinute&&ev.effectiveMinute<window.endMinute&&['BREAKDOWN','MAINTENANCE','OUT_OF_SERVICE'].includes(ev.type))&&
      !assignmentConflict(assignments,u.id,window,replacementOf))
  }
  const focused=dayRequirements.find(r=>r.id===focusWork)
  const sourceAssignment=assignments.find(a=>a.id===replacementOf)
  const assignmentFor= (r:UnitRequirement)=>assignments.filter(a=>a.workGroupId===r.workGroupId&&a.date===date&&a.shift===r.shift&&(a.requirementId||'primary')===(r.requirementId||'primary')&&a.status!=='CANCELLED')
  async function saveAssignment(){
    if(!editor||!focused)return
    setBusy(true);setMessage('')
    try{
      const window=timeWindow(date,shift,start,end)
      if(!window)throw Error('Jam mulai dan selesai tidak valid.')
      if(focused.quantity<1)throw Error('Isi jumlah unit Required pada Daily Plan terlebih dahulu.')
      const unit=units.find(u=>u.id===slotUnit)
      if(!unit||!unitMatches(unit,focused))throw Error('Pilih unit yang sesuai jenis kebutuhan.')
      if(!firestoreDb)throw Error('Firestore tidak tersedia.')
      const fresh=await Promise.all([getDocsFromServer(collection(firestoreDb,'unit_events')),getDocsFromServer(collection(firestoreDb,'unit_assignments'))])
      const latestEvents=fresh[0].docs.map(d=>normalizeEvent(d.id,d.data() as Raw))
      const latestAssignments=fresh[1].docs.map(d=>normalizeAssignment(d.id,d.data() as Raw))
      if(conditionAt(latestEvents,unit.id,window.startMinute)!=='READY')throw Error('Unit tidak berstatus Ready pada jadwal tersebut.')
      if(latestEvents.some(e=>e.unitId===unit.id&&e.effectiveMinute>window.startMinute&&e.effectiveMinute<window.endMinute&&['BREAKDOWN','MAINTENANCE','OUT_OF_SERVICE'].includes(e.type)))throw Error('Ada kejadian Breakdown/Maintenance dalam interval penugasan.')
      if(assignmentConflict(latestAssignments,unit.id,window,replacementOf))throw Error('Jadwal unit bertabrakan dengan pekerjaan lain.')
      const currentActive=latestAssignments.filter(a=>a.workGroupId===focused.workGroupId&&a.date===date&&a.shift===shift&&(a.requirementId||'primary')===(focused.requirementId||'primary')&&a.status!=='CANCELLED'&&a.status!=='REPLACED').length
      if(!sourceAssignment&&currentActive>=focused.quantity)throw Error('Semua slot kebutuhan sudah terisi. Batalkan penugasan lama atau gunakan Replacement.')
      if(sourceAssignment&&(sourceAssignment.workGroupId!==focused.workGroupId||sourceAssignment.date!==date||(sourceAssignment.requirementId||'primary')!==(focused.requirementId||'primary')))throw Error('Replacement tidak cocok dengan pekerjaan asal.')
      if(sourceAssignment&&unit.id===sourceAssignment.unitId)throw Error('Unit pengganti harus berbeda dari unit yang digantikan.')
      if(sourceAssignment&&window.startMinute<sourceAssignment.startMinute)throw Error('Replacement tidak boleh dimulai sebelum penugasan lama.')
      if(sourceAssignment){
        const affected=latestEvents.filter(e=>e.unitId===sourceAssignment.unitId&&e.type==='BREAKDOWN'&&e.effectiveMinute>=sourceAssignment.startMinute&&e.effectiveMinute<=sourceAssignment.endMinute).sort((a,b)=>a.effectiveMinute-b.effectiveMinute)[0]
        if(affected&&window.startMinute<affected.effectiveMinute)throw Error('Unit pengganti tidak boleh dimulai sebelum waktu Breakdown.')
      }
      if(sourceAssignment&&!latestAssignments.some(a=>a.id===sourceAssignment.id&&a.status!=='REPLACED'&&a.status!=='CANCELLED'))throw Error('Assignment lama sudah berubah. Refresh Dispatch terlebih dahulu.')
      const{db,uid,name}=await currentActor()
      const id='ua_'+idNew(),batch=writeBatch(db)
      if(sourceAssignment){
        const changed=latestEvents.filter(e=>e.unitId===sourceAssignment.unitId&&e.type==='BREAKDOWN'&&e.effectiveMinute>=sourceAssignment.startMinute&&e.effectiveMinute<=sourceAssignment.endMinute).sort((a,b)=>a.effectiveMinute-b.effectiveMinute)[0]
        const actualEnd=changed?Math.min(changed.effectiveMinute,sourceAssignment.endMinute):Math.min(window.startMinute,sourceAssignment.endMinute)
        batch.update(doc(db,'unit_assignments',sourceAssignment.id),{status:'REPLACED',endMinute:Math.max(sourceAssignment.startMinute+1,actualEnd),updatedByUid:uid,updatedAt:serverTimestamp()})
      }
      batch.set(doc(db,'unit_assignments',id),{unitId:unit.id,unitCode:unit.code,workGroupId:focused.workGroupId,date,shift,startTime:start,endTime:end,...window,activity:focused.activity,woNumber:focused.woNumber,pids:focused.pids,status:'ASSIGNED',notes:assignmentNotes.trim(),requirementId:focused.requirementId||'primary',unitName:focused.unitName,replacesAssignmentId:sourceAssignment?.id||'',createdByUid:uid,createdBy:name,createdAt:serverTimestamp(),updatedAt:serverTimestamp()})
      await batch.commit();setReplacementOf('');setSlotUnit('');setAssignmentNotes('');setMessage('Penugasan unit berhasil disimpan.');refresh()
    }catch(e){setMessage(e instanceof Error?e.message:'Penugasan gagal disimpan.')}finally{setBusy(false)}
  }
  async function markAssignment(a:UnitAssignment,status:'WORKING'|'COMPLETED'|'CANCELLED'){
    if(!editor)return
    setBusy(true);try{
      const{db,uid}=await currentActor()
      await updateDoc(doc(db,'unit_assignments',a.id),{status,updatedByUid:uid,updatedAt:serverTimestamp()})
      setMessage('Status penugasan diperbarui.');refresh()
    }catch(e){setMessage(e instanceof Error?e.message:'Perubahan gagal.')}finally{setBusy(false)}
  }
  async function saveAssignmentNote(a:UnitAssignment){
    if(!editor)return
    const note=(noteDrafts[a.id]??a.notes).trim()
    if(note.length>1500){setMessage('Keterangan maksimal 1.500 karakter.');return}
    setBusy(true);setMessage('')
    try{
      const{db,uid}=await currentActor()
      await updateDoc(doc(db,'unit_assignments',a.id),{
        notes:note,updatedByUid:uid,updatedAt:serverTimestamp()
      })
      setMessage('Keterangan penugasan '+a.unitCode+' tersimpan.')
      refresh()
    }catch(e){setMessage(e instanceof Error?e.message:'Keterangan gagal disimpan.')}finally{setBusy(false)}
  }
  async function saveEvent(){
    if(!reporter||!focusUnit)return
    if(!editor&&eventType!=='BREAKDOWN'){setMessage('Hanya Owner/Asisten yang dapat mengubah kondisi unit selain laporan Breakdown.');return}
    const unit=units.find(u=>u.id===focusUnit)
    if(!unit)return
    if(!eventNote.trim()&&['BREAKDOWN','MAINTENANCE'].includes(eventType)){setMessage('Keterangan Breakdown atau Maintenance wajib diisi.');return}
    let when=dateMinute(date,eventTime)
    if(!Number.isFinite(when)){setMessage('Waktu kejadian tidak valid.');return}
    if(shift==='2'&&when-dateMinute(date,'00:00')<720)when+=1440
    setBusy(true);setMessage('')
    try{
      const{db,uid,name}=await currentActor()
      const id='ue_'+unit.id.replace(/[^A-Za-z0-9_-]/g,'-')+'_'+date.replaceAll('-','')+'_'+shift+'_'+eventTime.replace(':','')+'_'+eventType
      const existing=await getDoc(doc(db,'unit_events',id))
      if(existing.exists())throw Error('Kejadian dengan unit, waktu, dan jenis yang sama sudah tercatat. Refresh untuk melihatnya.')
      const latest=await getDocsFromServer(collection(firestoreDb!,'unit_events'))
      const latestEvents=latest.docs.map(d=>normalizeEvent(d.id,d.data() as Raw))
      const previous=conditionAt(latestEvents,unit.id,when)
      if(eventType==='READY'&&previous==='READY')throw Error('Unit sudah Ready.')
      await setDoc(doc(db,'unit_events',id),{unitId:unit.id,unitCode:unit.code,type:eventType,effectiveMinute:when,date,shift,note:eventNote.trim()||'Kondisi unit diubah langsung melalui Unit Management',maintenanceType:eventType==='MAINTENANCE'?maintenanceType:'',estimatedFinish:eventType==='MAINTENANCE'?estimatedFinish:'',hourMeter:eventType==='MAINTENANCE'?hourMeter:'',maintenancePic:eventType==='MAINTENANCE'?maintenancePic:'',actorUid:uid,actorName:name,createdAt:serverTimestamp()})
      setEventNote('');setMessage('Kondisi unit tercatat. '+(eventType==='BREAKDOWN'?'Unit langsung tidak tersedia.':'Status berubah sesuai tahap pemeriksaan.'));refresh()
    }catch(e){setMessage(e instanceof Error?e.message:'Kejadian unit gagal dicatat.')}finally{setBusy(false)}
  }
  const implementOptions=useMemo(()=>[...new Set(units.map(u=>u.implement).filter(Boolean))].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true})),[units])
  async function importDispatchFromExcel(importedRows:Array<Record<string,unknown>>){
    if(!editor)throw Error('Hak akses Edit Unit Dispatch belum diberikan.')
    const{db,uid,name}=await currentActor()
    const fresh=await Promise.all([getDocsFromServer(collection(db,'unit_events')),getDocsFromServer(collection(db,'unit_assignments'))])
    const latestEvents=fresh[0].docs.map(d=>normalizeEvent(d.id,d.data() as Raw))
    const latestAssignments=fresh[1].docs.map(d=>normalizeAssignment(d.id,d.data() as Raw))
    const byCode=new Map(units.map(u=>[u.code.toUpperCase(),u]))
    let applied=0,skipped=0
    for(const item of importedRows){
      const rowDate=clean(item.date),rowShift=clean(item.shift),code=clean(item.unitCode).toUpperCase()
      const rowStart=clean(item.startTime)||'08:00',rowEnd=clean(item.endTime)||'10:00'
      const unit=byCode.get(code)
      const win=timeWindow(rowDate,rowShift,rowStart,rowEnd)
      if(!unit||!['1','2'].includes(rowShift)||!win){skipped++;continue}
      if(conditionAt(latestEvents,unit.id,win.startMinute)!=='READY'||assignmentConflict(latestAssignments,unit.id,win)){skipped++;continue}
      const pids=clean(item.pidsText).split(/[;,]+/).map(s=>s.trim().toUpperCase()).filter(Boolean)
      const activity=clean(item.activity),woNumber=clean(item.woNumber)
      const id='ua_'+idNew()
      const workGroupId='wg_imp_'+rowDate.replaceAll('-','')+'_'+rowShift+'_'+(woNumber||pids[0]||unit.code).replace(/[^A-Za-z0-9_-]/g,'-')
      await setDoc(doc(db,'unit_assignments',id),{
        unitId:unit.id,unitCode:unit.code,workGroupId,date:rowDate,shift:rowShift,
        startTime:rowStart,endTime:rowEnd,...win,activity,woNumber,pids,status:'ASSIGNED',
        notes:'Diimpor via Excel Unit Dispatch',requirementId:'primary',unitName:unit.implement||unit.kind,
        replacesAssignmentId:'',createdByUid:uid,createdBy:name,createdAt:serverTimestamp(),updatedAt:serverTimestamp(),
      })
      latestAssignments.push({id,unitId:unit.id,unitCode:unit.code,workGroupId,date:rowDate,shift:rowShift,startTime:rowStart,endTime:rowEnd,...win,activity,woNumber,pids,status:'ASSIGNED',notes:''})
      applied++
    }
    refresh()
    return {applied,skipped,message:`Impor Unit Dispatch selesai: ${applied} penugasan ditambahkan${skipped?`, ${skipped} dilewati (unit/jadwal tidak valid atau bentrok)`:''}.`}
  }
  const debouncedSearch=useDebouncedValue(search)
  const debouncedDispatchSearch=useDebouncedValue(dispatchSearch)
  const filterText=debouncedSearch.toLowerCase()
  const filteredUnits=useMemo(()=>units.filter(u=>{
    if(implementFilter!=='ALL'&&u.implement!==implementFilter)return false
    if(!(u.code+' '+u.kind+' '+u.implement).toLowerCase().includes(filterText))return false
    const st=conditionAt(events,u.id,nowMinute)
    if(unitStatusFilter==='READY')return st==='READY'
    if(unitStatusFilter==='STANDBY')return st==='READY'&&!activeAtTime(u.id)
    if(unitStatusFilter==='BREAKDOWN')return st==='BREAKDOWN'
    if(unitStatusFilter==='MAINTENANCE')return st==='MAINTENANCE'
    if(unitStatusFilter==='OUT_OF_SERVICE')return st==='OUT_OF_SERVICE'
    return true
  }),[units,implementFilter,filterText,unitStatusFilter,events,nowMinute,shiftAssignments])
  const filteredDayRequirements=useMemo(()=>dayRequirements.filter(r=>{
    const matchesQuery=[r.activity,r.woNumber,r.pids.join(' '),r.unitName].some(v=>v.toLowerCase().includes(debouncedDispatchSearch.toLowerCase()))
    if(!matchesQuery)return false
    const covered=slotCoverage(r,assignments,events)
    if(scheduleKpiFilter==='ASSIGNED')return covered>0
    if(scheduleKpiFilter==='SHORTAGE')return r.quantity>covered
    return true
  }),[dayRequirements,debouncedDispatchSearch,scheduleKpiFilter,assignments,events])
  const dispatchPager=useProgressiveRows(filteredDayRequirements,{getId:r=>r.id,resetKey:`${date}|${shift}|${debouncedDispatchSearch}|${scheduleKpiFilter}`})
  const standbyUnitPager=useProgressiveRows(filteredUnits,{getId:u=>u.id,resetKey:`${implementFilter}|${debouncedSearch}|${unitStatusFilter}`})
  const filteredEvents=useMemo(()=>[...events].filter(e=>!focusUnit||e.unitId===focusUnit).reverse(),[events,focusUnit])
  const eventPager=useProgressiveRows(filteredEvents,{getId:e=>e.id,resetKey:`${date}|${focusUnit}`})
  const unitFocus=units.find(u=>u.id===focusUnit)
  return <section className="unit-dispatch-workspace">
    <PlanOfflineBanner />
    <div className="section-head">
      <div>
        <div className="eyebrow">RESOURCE MANAGEMENT</div>
        <h2>Unit Management</h2>
        <p className="muted">Dispatch dan tabel Master Unit seperti Excel. Semua unit dapat dipakai di Shift 1 &amp; 2 selama jadwal tidak bentrok. Tanpa approval Ready.</p>
      </div>
      <div className="row-actions">
        <button type="button" className="ux-bounce-glass" disabled={loading} onClick={refresh}>↻ Refresh</button>
      </div>
    </div>
    {message&&<div role="status" className="alert">{message}</div>}
    <PageTabs<Tab>
      ariaLabel="Menu Unit Management"
      value={tab}
      onChange={setTab}
      options={[
        {value:'dispatch',label:'Unit Dispatch'},
        {value:'schedule',label:'Penjadwalan Harian',badge:dayRequirements.length},
        {value:'units',label:'Master Unit',badge:units.length},
        {value:'events',label:'Breakdown & Maintenance',badge:events.length},
        {value:'import',label:'Import Unit'},
      ]}
    />
    {(tab==='dispatch'||tab==='schedule'||tab==='events')&&<div className="panel ud-period-panel" style={{marginTop:12}}>
      <div className="form-grid">
        <label>Tanggal<input type="date" value={date} onChange={e=>{setDate(e.target.value);setFocusWork('')}}/></label>
        <label>Shift<select value={shift} onChange={e=>{setShift(e.target.value);setFocusWork('');setStart(e.target.value==='2'?'15:00':'08:00');setEnd(e.target.value==='2'?'17:00':'10:00')}}><option value="1">Shift 1</option><option value="2">Shift 2</option></select></label>
      </div>
      {loading&&<p role="status">Memuat unit, penugasan, dan kondisi terkini…</p>}
      {!loading&&<div className="ud-kpi-grid">
        <button type="button" className={`ud-kpi-card ux-bounce-glass${tab==='schedule'&&scheduleKpiFilter==='ALL'?' is-active':''}`} onClick={()=>jumpToSchedule('ALL')}>
          <span className="ud-kpi-arrow" aria-hidden="true">↗</span>
          <small>Total Plan Shift {shift}</small>
          <strong>{fmt(dayRequirements.length)}</strong>
          <span className="ud-kpi-meta">Klik buka Penjadwalan Harian</span>
        </button>
        <button type="button" className={`ud-kpi-card is-highlight ux-bounce-glass${tab==='schedule'&&scheduleKpiFilter==='ASSIGNED'?' is-active':''}`} onClick={()=>jumpToSchedule('ASSIGNED')}>
          <span className="ud-kpi-arrow" aria-hidden="true">↗</span>
          <small>Unit Ter-Assign</small>
          <strong>{fmt(dispatchStats.assignedTotal)} / {fmt(dispatchStats.requiredTotal)}</strong>
          <span className="ud-kpi-meta">Klik lihat plan ter-assign</span>
        </button>
        <button type="button" className={`ud-kpi-card ux-bounce-glass${tab==='schedule'&&scheduleKpiFilter==='SHORTAGE'?' is-active':''}`} onClick={()=>jumpToSchedule('SHORTAGE')}>
          <span className="ud-kpi-arrow" aria-hidden="true">↗</span>
          <small>Shortage Unit</small>
          <strong style={{color:dispatchStats.shortageTotal>0?'#b42318':'#046645'}}>{fmt(dispatchStats.shortageTotal)}</strong>
          <span className="ud-kpi-meta">{dispatchStats.shortageTotal>0?'Klik fokus plan shortage':'Semua kebutuhan terpenuhi'}</span>
        </button>
        <button type="button" className={`ud-kpi-card ux-bounce-glass${tab==='dispatch'&&unitStatusFilter==='READY'?' is-active':''}`} onClick={()=>jumpToArmada('READY')}>
          <span className="ud-kpi-arrow" aria-hidden="true">↗</span>
          <small>Armada Ready / Standby</small>
          <strong>{fmt(readyUnits.length)}</strong>
          <span className="ud-kpi-meta">Standby {fmt(standbyUnits.length)} · Total {fmt(units.length)} unit</span>
        </button>
        <button type="button" className={`ud-kpi-card ux-bounce-glass${tab==='dispatch'&&unitStatusFilter==='BREAKDOWN'?' is-active':''}`} onClick={()=>jumpToArmada('BREAKDOWN')}>
          <span className="ud-kpi-arrow" aria-hidden="true">↗</span>
          <small>Breakdown</small>
          <strong style={{color:breakdownCount>0?'#b42318':'#001f1f'}}>{fmt(breakdownCount)}</strong>
          <span className="ud-kpi-meta">Klik lihat unit breakdown</span>
        </button>
        <button type="button" className={`ud-kpi-card ux-bounce-glass${tab==='dispatch'&&(unitStatusFilter==='MAINTENANCE'||unitStatusFilter==='OUT_OF_SERVICE')?' is-active':''}`} onClick={()=>jumpToArmada('MAINTENANCE')}>
          <span className="ud-kpi-arrow" aria-hidden="true">↗</span>
          <small>Maintenance / OOS</small>
          <strong style={{color:(maintenanceCount+outOfServiceCount)>0?'#b54708':'#001f1f'}}>{fmt(maintenanceCount+outOfServiceCount)}</strong>
          <span className="ud-kpi-meta">Maint {fmt(maintenanceCount)} · OOS {fmt(outOfServiceCount)}</span>
        </button>
      </div>}
    </div>}

    {tab==='dispatch'&&<div style={{display:'grid',gap:12,marginTop:12}}>
      <div ref={armadaCardRef} className={`panel${pulseTarget==='armada'?' ud-target-pulse':''}`}>
        <div className="section-head" style={{marginBottom:10}}>
          <div>
            <div className="eyebrow">MONITORING ARMADA</div>
            <h3>Unit Fisik &amp; Standby Otomatis</h3>
            <p className="muted">Unit yang belum ter-assign pada shift terpilih otomatis ditandai <strong>Standby</strong>.</p>
          </div>
          <div className="ud-status-pills">
            {([
              {v:'ALL',l:'Semua'},
              {v:'READY',l:'Ready'},
              {v:'STANDBY',l:'Standby'},
              {v:'BREAKDOWN',l:'Breakdown'},
              {v:'MAINTENANCE',l:'Maintenance'},
              {v:'OUT_OF_SERVICE',l:'Out of Service'},
            ] as Array<{v:UnitStatusFilter;l:string}>).map(opt=>(
              <button key={opt.v} type="button" className={`ux-bounce-glass${unitStatusFilter===opt.v?' active':''}`} onClick={()=>setUnitStatusFilter(opt.v)}>{opt.l}</button>
            ))}
          </div>
        </div>
        <div style={{display:'flex',gap:8,flexWrap:'wrap',alignItems:'center'}}>
          <input style={{flex:'1 1 220px'}} aria-label="Cari unit" placeholder="Cari kode unit, equipment, implement…" value={search} onChange={e=>setSearch(e.target.value)}/>
          {implementOptions.length>0&&<select aria-label="Filter implement unit" value={implementFilter} onChange={e=>setImplementFilter(e.target.value)}>
            <option value="ALL">Semua Implement ({units.length})</option>
            {implementOptions.map(imp=><option key={imp} value={imp}>{imp}</option>)}
          </select>}
        </div>
        <div className="ud-unit-grid" style={{maxHeight:460,overflowY:'auto',marginTop:12}}>
          {standbyUnitPager.visibleRows.map(u=>{
            const state=conditionAt(events,u.id,nowMinute)
            const unitBusy=activeAtTime(u.id)
            const display=state==='READY'?(unitBusy?'Assigned / Working':'Standby'):eventConditionLabel(state)
            const tone=state==='READY'?(unitBusy?'busy':'ready'):state==='BREAKDOWN'?'breakdown':'maintenance'
            return <div key={u.id} className="ud-unit-tile">
              <div className="ud-unit-tile-top">
                <strong>{u.code}</strong>
                <span className={`ud-status-badge is-${tone}`}>{display}</span>
              </div>
              <small className="muted">{u.kind}{u.implement?' · '+u.implement:''}</small>
              <div className="ud-unit-tile-foot">
                <button type="button" className="ux-bounce-glass" onClick={()=>{setFocusUnit(u.id);setTab('events')}}>Ubah Kondisi</button>
              </div>
            </div>
          })}
          {!standbyUnitPager.visibleRows.length&&<p className="muted">Tidak ada unit yang cocok dengan filter status/pencarian.</p>}
        </div>
        <TablePaginationFooter
          visibleCount={standbyUnitPager.visibleCount}
          totalCount={standbyUnitPager.totalCount}
          hasMore={standbyUnitPager.hasMore}
          loading={loading&&!units.length}
          onLoadMore={standbyUnitPager.loadMore}
          itemLabel="unit fisik"
        />
      </div>
    </div>}

    {tab==='schedule'&&<div style={{display:'grid',gap:12,marginTop:12}}>
      <div ref={scheduleCardRef} className={`panel${pulseTarget==='schedule'?' ud-target-pulse':''}`}>
        <div className="section-head" style={{marginBottom:8}}>
          <div>
            <div className="eyebrow">PENJADWALAN HARIAN</div>
            <h3>Daily Plan — Unit Dispatch (Tabel)</h3>
            <p className="muted">Cari pekerjaan lalu pilih Atur Unit. Unit yang sama dapat digunakan pada kedua shift dan beberapa Activity secara berurutan, selama jadwal tidak bertabrakan.</p>
          </div>
          {scheduleKpiFilter!=='ALL'&&<div className="row-actions">
            <span className="badge">{scheduleKpiFilter==='SHORTAGE'?'Filter: Shortage Unit':'Filter: Sudah Ter-Assign'}</span>
            <button type="button" className="ux-bounce-glass" onClick={()=>setScheduleKpiFilter('ALL')}>Reset Filter</button>
          </div>}
        </div>
        <label>Cari WO, PID, Activity, atau jenis unit
          <input type="search" value={dispatchSearch} onChange={e=>setDispatchSearch(e.target.value)} placeholder="Cari pekerjaan atau unit…"/>
        </label>
        {!loading&&!dayRequirements.length&&<p className="muted">Belum ada Daily Plan pada tanggal ini.</p>}
        <div className="table-wrap" style={{maxHeight:600,overflow:'auto',marginTop:10}}>
          <table style={{width:'100%',minWidth:850,borderCollapse:'separate',borderSpacing:0,fontSize:13}}>
            <thead><tr>{['Shift','WO','PID','Activity','Jenis Unit','Required','Assigned','Shortage','Aksi'].map(title=><th key={title} style={{position:'sticky',top:0,zIndex:1}}>{title}</th>)}</tr></thead>
            <tbody>{loading&&!dayRequirements.length?<TableSkeletonRows columns={9} rows={5}/>:dispatchPager.visibleRows.map(r=>{
              const covered=slotCoverage(r,assignments,events)
              return <tr key={r.id}><td colSpan={9} style={{padding:0}}>
                <table style={{width:'100%',minWidth:850,borderCollapse:'collapse'}}><tbody>
                  <tr style={{background:focusWork===r.id?'#eef9f3':'#fff'}}>
                    <td style={{padding:9,width:'7%',borderBottom:'1px solid #ebe7e1'}}>{r.shift}</td>
                    <td style={{padding:9,width:'13%',borderBottom:'1px solid #ebe7e1'}}>{r.woNumber||'—'}</td>
                    <td style={{padding:9,width:'15%',borderBottom:'1px solid #ebe7e1'}}>{r.pids.join(', ')||'—'}</td>
                    <td style={{padding:9,width:'19%',borderBottom:'1px solid #ebe7e1'}}>{r.activity||'—'}</td>
                    <td style={{padding:9,width:'17%',borderBottom:'1px solid #ebe7e1'}}>{r.role==='SUPPORT'?'Support · ':'Utama · '}{r.unitName||'—'}</td>
                    <td style={{padding:9,width:'7%',borderBottom:'1px solid #ebe7e1'}}>{r.quantity}</td>
                    <td style={{padding:9,width:'7%',borderBottom:'1px solid #ebe7e1'}}>{covered}</td>
                    <td style={{padding:9,width:'7%',borderBottom:'1px solid #ebe7e1',fontWeight:700,color:r.quantity>covered?'#b42318':'#046645'}}>{Math.max(0,r.quantity-covered)}</td>
                    <td style={{padding:9,borderBottom:'1px solid #ebe7e1'}}><button type="button" className="ux-bounce-glass" onClick={()=>{setFocusWork(focusWork===r.id?'':r.id);setReplacementOf('');setSlotUnit('')}}>{focusWork===r.id?'Tutup':'Atur Unit'}</button></td>
                  </tr>
                  {focusWork===r.id&&<tr><td colSpan={9} style={{padding:12,background:'#f6faf8'}}>
                    {r.notes&&<p className="muted">Support: {r.notes}</p>}
                    {r.quantity===0&&<p className="muted">Isi Jumlah Unit Diperlukan pada Daily Plan. Data lama tidak otomatis diubah.</p>}
                    {r.preferred.length>0&&<p className="muted">Usulan kode unit: {r.preferred.join(', ')}</p>}
                    <div style={{overflowX:'auto'}}><table style={{minWidth:670,width:'100%',borderCollapse:'collapse'}}>
                      <thead><tr><th>Kode Unit</th><th>Mulai</th><th>Selesai</th><th>Status</th><th>Keterangan</th><th>Aksi</th></tr></thead>
                      <tbody>{assignmentFor(r).map(a=><tr key={a.id}>
                        <td><strong>{a.unitCode}</strong>{a.replacesAssignmentId&&<small style={{display:'block'}}>Pengganti</small>}</td>
                        <td>{a.startTime}</td><td>{a.endTime}</td><td>{a.status}</td>
                        <td><div style={{display:'flex',gap:5}}>
                          <input style={{minWidth:170,maxWidth:300}} aria-label={'Keterangan '+a.unitCode} value={noteDrafts[a.id]??a.notes} disabled={!editor||busy} onChange={e=>setNoteDrafts(d=>({...d,[a.id]:e.target.value}))} placeholder="Tambahkan keterangan…"/>
                          {editor&&<button type="button" className="ux-bounce-glass" disabled={busy||(noteDrafts[a.id]??a.notes)===a.notes} onClick={()=>void saveAssignmentNote(a)}>Simpan</button>}
                        </div></td>
                        <td><div style={{display:'flex',gap:5,flexWrap:'wrap'}}>
                          {editor&&a.status==='ASSIGNED'&&<button type="button" className="ux-bounce-glass" disabled={busy} onClick={()=>void markAssignment(a,'WORKING')}>Working</button>}
                          {editor&&a.status!=='COMPLETED'&&a.status!=='CANCELLED'&&a.status!=='REPLACED'&&<button type="button" className="ux-bounce-glass" disabled={busy} onClick={()=>void markAssignment(a,'COMPLETED')}>Selesai</button>}
                          {editor&&a.status!=='CANCELLED'&&a.status!=='REPLACED'&&<button type="button" className="ux-bounce-glass" disabled={busy} onClick={()=>{setReplacementOf(a.id);setSlotUnit('');setStart(a.endTime)}}>Replace</button>}
                          {editor&&a.status==='ASSIGNED'&&<button type="button" className="ux-bounce-glass" disabled={busy} onClick={()=>void markAssignment(a,'CANCELLED')}>Batalkan</button>}
                        </div></td>
                      </tr>)}</tbody>
                    </table></div>
                    {editor&&<div style={{display:'grid',gap:9,marginTop:12,padding:12,border:'1px solid #ebe7e1',borderRadius:12,background:'#fff'}}>
                      <strong>{replacementOf?'Unit pengganti':'Tambah penugasan unit'}</strong>
                      <div className="form-grid">
                        <label>Jam mulai<input type="time" value={start} onChange={e=>setStart(e.target.value)}/></label>
                        <label>Jam selesai<input type="time" value={end} onChange={e=>setEnd(e.target.value)}/></label>
                        <label>Kode unit<select value={slotUnit} onChange={e=>setSlotUnit(e.target.value)}><option value="">Pilih unit Ready…</option>{availableFor(r).map(u=><option key={u.id} value={u.id}>{u.code} · {u.kind}{u.implement?' · '+u.implement:''}</option>)}</select></label>
                      </div>
                      <label>Keterangan penugasan<input value={assignmentNotes} onChange={e=>setAssignmentNotes(e.target.value)} placeholder="Misalnya: alokasi water tank ke A-007"/></label>
                      {replacementOf&&<small className="muted">Menggantikan {sourceAssignment?.unitCode||replacementOf}. Histori penugasan lama tetap tersimpan.</small>}
                      <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
                        <button type="button" className="primary ux-bounce-glass" disabled={busy||!slotUnit} onClick={()=>void saveAssignment()}>{busy?'Menyimpan…':replacementOf?'Simpan Unit Pengganti':'Simpan Penugasan'}</button>
                        {replacementOf&&<button type="button" className="ux-bounce-glass" onClick={()=>setReplacementOf('')}>Batal Replacement</button>}
                      </div>
                    </div>}
                  </td></tr>}
                </tbody></table>
              </td></tr>
            })}</tbody>
          </table>
        </div>
        <TablePaginationFooter
          visibleCount={dispatchPager.visibleCount}
          totalCount={dispatchPager.totalCount}
          hasMore={dispatchPager.hasMore}
          loading={loading&&!dayRequirements.length}
          onLoadMore={dispatchPager.loadMore}
          itemLabel="kebutuhan unit"
        />
      </div>
    </div>}

    {tab==='import'&&<div style={{display:'grid',gap:12,marginTop:12}}>
      <div className="panel ud-import-header">
        <div className="section-head" style={{marginBottom:0}}>
          <div>
            <div className="eyebrow">EXPORT &amp; IMPORT EXCEL UNIT DISPATCH</div>
            <h3>Ekspor, Templat &amp; Impor Balik Penugasan Unit</h3>
            <p className="muted">Unduh data Unit Dispatch saat ini, ambil templat Excel, atau impor balik jadwal penugasan unit secara massal.</p>
          </div>
          <ExcelExportMenu
            schema={SCHEMA_UNIT_DISPATCH}
            allRows={assignments.map(a=>({date:a.date,shift:a.shift,unitCode:a.unitCode,pidsText:a.pids.join(', '),activity:a.activity,woNumber:a.woNumber,startTime:a.startTime,endTime:a.endTime,status:a.status}))}
            filteredRows={shiftAssignments.map(a=>({date:a.date,shift:a.shift,unitCode:a.unitCode,pidsText:a.pids.join(', '),activity:a.activity,woNumber:a.woNumber,startTime:a.startTime,endTime:a.endTime,status:a.status}))}
            user={user}
            onStatus={setMessage}
            onImportRows={editor?importDispatchFromExcel:undefined}
          />
        </div>
      </div>
      <MasterResourceImportPanel user={user} kind="unit" onImported={refresh}/>
    </div>}

    {tab==='units'&&<UnitMasterGrid user={user} units={units} kinds={kinds} events={events} onSaved={refresh}/>}
    {tab==='events'&&<div style={{display:'grid',gap:12,marginTop:12}}>
      <div className="panel"><h3>Perubahan Kondisi Unit (Tanpa Approval)</h3>
        <label>Kode Unit<select value={focusUnit} onChange={e=>setFocusUnit(e.target.value)}><option value="">Pilih unit…</option>{units.map(u=><option key={u.id} value={u.id}>{u.code} — {u.kind}</option>)}</select></label>
        {unitFocus&&<div style={{marginTop:10,display:'grid',gap:9}}>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}><strong>{unitFocus.code}</strong><span style={{fontWeight:600}}>{eventConditionLabel(conditionAt(events,unitFocus.id,nowMinute))}</span></div>
          {reporter&&<>
            <label>Jenis Kejadian<select value={eventType} onChange={e=>setEventType(e.target.value as UnitEventType)}><option value="BREAKDOWN">Breakdown — laporan Mandor</option>{editor&&<><option value="MAINTENANCE">Maintenance dimulai</option><option value="READY">Ready — langsung tersedia</option><option value="OUT_OF_SERVICE">Out of Service</option></>}</select></label>
            {eventType==='MAINTENANCE'&&<div style={{display:'grid',gap:8}}>
              <label>Jenis Maintenance<select value={maintenanceType} onChange={e=>setMaintenanceType(e.target.value)}><option value="PREVENTIVE">Preventive / Periodic Service</option><option value="CORRECTIVE">Corrective Repair</option><option value="INSPECTION">Inspection</option><option value="IMPLEMENT">Implement Maintenance</option></select></label>
              <div className="form-grid"><label>Estimasi selesai<input type="date" value={estimatedFinish} onChange={e=>setEstimatedFinish(e.target.value)}/></label><label>Hour Meter (opsional)<input type="number" min="0" step="0.1" value={hourMeter} onChange={e=>setHourMeter(e.target.value)}/></label></div>
              <label>PIC / Workshop<input value={maintenancePic} onChange={e=>setMaintenancePic(e.target.value)} placeholder="Penanggung jawab pemeliharaan"/></label>
            </div>}
            <label>Waktu kejadian<input type="time" value={eventTime} onChange={e=>setEventTime(e.target.value)}/></label>
            <label>Keterangan / dasar pemeriksaan<textarea rows={3} value={eventNote} onChange={e=>setEventNote(e.target.value)} placeholder="Tuliskan penyebab, tindakan, atau hasil pemeriksaan…"/></label>
            <button type="button" className="primary ux-bounce-glass" disabled={busy||!eventNote.trim()} onClick={()=>void saveEvent()}>{busy?'Menyimpan…':eventType==='READY'?'Set Ready Sekarang':'Simpan Kondisi'}</button>
          </>}
          {!reporter&&<p className="muted">Hak akses pelaporan Breakdown belum diberikan.</p>}
        </div>}
      </div>
      <div className="panel"><h3>Riwayat Kejadian</h3>
        {eventPager.visibleRows.map(e=><div key={e.id} style={{borderBottom:'1px solid #ebe7e1',padding:'9px 0'}}>
          <strong>{units.find(u=>u.id===e.unitId)?.code||e.unitId} · {e.type.replaceAll('_',' ')}</strong>
          <small style={{display:'block',color:'#455252'}}>{e.date} · Shift {e.shift} · {e.note}</small>
        </div>)}
        {!filteredEvents.length&&<p className="muted">Belum ada kejadian tercatat.</p>}
        <TablePaginationFooter
          visibleCount={eventPager.visibleCount}
          totalCount={eventPager.totalCount}
          hasMore={eventPager.hasMore}
          loading={loading&&!events.length}
          onLoadMore={eventPager.loadMore}
          itemLabel="kejadian unit"
        />
      </div>
    </div>}
  </section>
}