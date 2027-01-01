import {lazy,Suspense,useContext,useEffect,useRef,useState,type CSSProperties} from 'react'
import {Button,Layout,Typography,Alert} from 'antd'
import {signOut} from 'firebase/auth'
import {firebaseAuth} from './firebase'
import {NativeOfflineContext} from './nativeOfflineRuntime'
import {OFFLINE_PROFILE_KEY,readOfflineLease} from './qcOfflineLease.mjs'
import {canViewAccess} from './accessControl'
import type {User} from './types'
import App,{type QcWorkspaceView,type RecordPreset} from './App'
import PlanWorkspace,{type PlanTab} from './PlanWorkspace'
import ReportsWorkspace,{type ReportTab} from './ReportsWorkspace'
import NativeUsersAccess from './NativeUsersAccess'
import CompanyMasterPanel from './CompanyMasterPanel'
import MasterActivityWorkspace from './MasterActivityWorkspace'
import UnitDispatchWorkspace from './UnitDispatchWorkspace'
import MasterEmployeeWorkspace from './MasterEmployeeWorkspace'
import NozzleCalculatorWorkspace from './NozzleCalculatorWorkspace'
import MasterPaddockWorkspace from './MasterPaddockWorkspace'
import BkmWorkspace from './BkmWorkspace'
import UnclearWorkWorkspace from './UnclearWorkWorkspace'
import BbmRequestWorkspace from './BbmRequestWorkspace'
import MaterialWithdrawalWorkspace from './MaterialWithdrawalWorkspace'
import VideoEducationWorkspace from './VideoEducationWorkspace'
import PortalHome from './PortalHome'
import type { DailyPlanJump } from './dailyPlanWorkspaceTypes'
import {
  ALL_NAV_DESTINATIONS,
  NAV_EDUCATION_ITEM,
  NAV_MASTER_ITEMS,
  NAV_OPERATIONS_ITEMS,
  NAV_PLAN_ITEMS,
  NAV_QC_ITEMS,
  NAV_REPORT_ITEM,
  getBreadcrumb,
  type NavDestination,
} from './navigationMap'
import { applyUserPreferences, hydrateUserPreferencesFromFirestore, loadUserPreferences, subscribeUserPreferences } from './userPreferences'
import { formatOfflineVerifiedAge, formatWitTimestamp } from './witTime'
import { revokeSessionBestEffort } from './qcSessionRevokeClient'
import { extractRequestedPortalRoute, resolvePortalRouteAccess } from './portalRouteGuard.mjs'
import { clearCachedActivityLogs } from './api'
import { SMARTPHONE_MEDIA_QUERY, isSmartphoneViewport } from './uiViewport'
import './native-sidebar.css'

const CultivatorForm=lazy(()=>import('./CultivatorForm'))

type DropdownId='qc'|'data'|'more'|null

function PillIcon({name}:{name:'home'|'qc'|'data'|'reports'|'menu'|'chevron'}){
 const props={viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:2,strokeLinecap:'round' as const,strokeLinejoin:'round' as const,'aria-hidden':true as const}
 switch(name){
  case 'home': return <svg {...props}><path d="M3 10.5 12 3l9 7.5"/><path d="M5.5 9.5V20h13V9.5"/></svg>
  case 'qc': return <svg {...props}><path d="M9 4h6l1 2h3v14H5V6h3l1-2Z"/><path d="m9 13 2 2 4-4"/></svg>
  case 'data': return <svg {...props}><ellipse cx="12" cy="5.5" rx="7.5" ry="2.8"/><path d="M4.5 5.5v6.5c0 1.55 3.36 2.8 7.5 2.8s7.5-1.25 7.5-2.8V5.5"/><path d="M4.5 12v6.5c0 1.55 3.36 2.8 7.5 2.8s7.5-1.25 7.5-2.8V12"/></svg>
  case 'reports': return <svg {...props}><path d="M4 20V10"/><path d="M10 20V4"/><path d="M16 20v-7"/><path d="M22 20H2"/></svg>
  case 'menu': return <svg {...props}><circle cx="6" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="18" cy="12" r="1.5"/></svg>
  case 'chevron': return <svg className="qc-pill-chevron" {...props}><path d="m6 15 6-6 6 6"/></svg>
 }
}

export default function NativeSidebarPortal({user}:{user:User}){
 const [selected,setSelected]=useState('home')
 const [history,setHistory]=useState<string[]>([])
 const [isSmartphone,setIsSmartphone]=useState<boolean>(()=>isSmartphoneViewport())
 // Desktop sidebar state
 const [opened,setOpened]=useState<string[]>(['data','plan'])
 const [collapsed,setCollapsed]=useState(false)
 // Mobile floating pill dropdown state
 const [openDropdown,setOpenDropdown]=useState<DropdownId>(null)
 const [mobileOpened,setMobileOpened]=useState<string[]>(['plan'])
 const [qcOpened,setQcOpened]=useState(false)
 const [cultivatorOpened,setCultivatorOpened]=useState(false)
 const [qcView,setQcView]=useState<QcWorkspaceView>('dashboard')
 const [planOpened,setPlanOpened]=useState(false)
 const [planView,setPlanView]=useState<PlanTab>('monthly')
 const [reportTab,setReportTab]=useState<ReportTab>('summary')
 const [logoutBusy,setLogoutBusy]=useState(false)
 const [error,setError]=useState('')
 const [routeNotice,setRouteNotice]=useState('')
 const [calendarAnchor,setCalendarAnchor]=useState<{date:string;monthView:boolean}>()
 const [calendarJump,setCalendarJump]=useState<DailyPlanJump|null>(null)
 const [offlineAgeLabel,setOfflineAgeLabel]=useState('')
 const [offlineVerifiedTitle,setOfflineVerifiedTitle]=useState('')
 const [qcRecordPreset,setQcRecordPreset]=useState<RecordPreset>({})
 const content=useRef<HTMLElement>(null)
 const mobileNavRef=useRef<HTMLElement>(null)
 const offline=useContext(NativeOfflineContext)

 useEffect(()=>{
  const syncViewport=()=>{
   const next=isSmartphoneViewport()
   setIsSmartphone(next)
   if(!next)setOpenDropdown(null)
  }
  syncViewport()
  const mql=typeof window.matchMedia==='function'?window.matchMedia(SMARTPHONE_MEDIA_QUERY):null
  if(mql?.addEventListener){
   mql.addEventListener('change',syncViewport)
   return()=>mql.removeEventListener('change',syncViewport)
  }
  window.addEventListener('resize',syncViewport)
  return()=>window.removeEventListener('resize',syncViewport)
 },[])

 const prefKey=user.firebaseUid||user.username
 useEffect(()=>{
  applyUserPreferences(loadUserPreferences(prefKey))
  if(user.firebaseUid&&navigator.onLine)void hydrateUserPreferencesFromFirestore(user.firebaseUid)
  return subscribeUserPreferences(prefKey,applyUserPreferences)
 },[prefKey,user.firebaseUid])

 useEffect(()=>{
  const updateVerifiedInfo=()=>{
   try{
    const identity=firebaseAuth?.currentUser
    if(!identity){setOfflineAgeLabel('');setOfflineVerifiedTitle('');return}
    const projectId=firebaseAuth?.app.options.projectId||''
    const lease=readOfflineLease(localStorage.getItem(OFFLINE_PROFILE_KEY),identity,projectId)
    setOfflineAgeLabel(lease?formatOfflineVerifiedAge(lease.verifiedAt):'')
    setOfflineVerifiedTitle(lease?`Terakhir diverifikasi ${formatWitTimestamp(lease.verifiedAt)} (akses offline tanpa batas jam)`:'')
   }catch{setOfflineAgeLabel('');setOfflineVerifiedTitle('')}
  }
  updateVerifiedInfo()
  const timer=window.setInterval(updateVerifiedInfo,60000)
  return()=>window.clearInterval(timer)
 },[offline,user.firebaseUid])

 // Close mobile floating dropdown when clicking outside or pressing Escape.
 useEffect(()=>{
  if(!isSmartphone||!openDropdown)return
  const onPointerDown=(event:PointerEvent)=>{
   if(mobileNavRef.current&&!mobileNavRef.current.contains(event.target as Node)){
    setOpenDropdown(null)
   }
  }
  const onKeyDown=(event:KeyboardEvent)=>{
   if(event.key==='Escape')setOpenDropdown(null)
  }
  document.addEventListener('pointerdown',onPointerDown)
  document.addEventListener('keydown',onKeyDown)
  return()=>{
   document.removeEventListener('pointerdown',onPointerDown)
   document.removeEventListener('keydown',onKeyDown)
  }
 },[isSmartphone,openDropdown])

 const allowed=(item:NavDestination)=>item.keys.length===0||item.keys.some(key=>canViewAccess(user,key))
 const destinations=ALL_NAV_DESTINATIONS.filter(allowed)
 const allowedKey=destinations.map(x=>x.id).join(',')
 const canUsers=user.role==='owner'&&!offline
 const current=selected==='home'||(selected==='users'&&canUsers)||destinations.some(x=>x.id===selected)?selected:'home'
 const cultivatorActive=current==='qc/cultivator'
 const qcActive=current.startsWith('qc/')&&!cultivatorActive
 const qcGroupActive=qcActive||cultivatorActive
 const planActive=current.startsWith('plan/')&&current!=='plan/bkm'&&current!=='plan/unclear'
 const dataGroupActive=planActive||current==='plan/bkm'||current==='plan/unclear'||NAV_MASTER_ITEMS.some(x=>x.id===current)||NAV_OPERATIONS_ITEMS.some(x=>x.id===current)
 const moreGroupActive=current===NAV_EDUCATION_ITEM.id||current==='users'

 useEffect(()=>{if(current!==selected)setSelected(current)},[current,selected])
 useEffect(()=>{
  const syncFromLocation=()=>{
   const requested=extractRequestedPortalRoute(window.location)
   if(!requested)return
   const allowedIds=allowedKey?allowedKey.split(','):[]
   const decision=resolvePortalRouteAccess(requested,{role:user.role,offline,allowedIds})
   if(!decision.allowed){
    setRouteNotice(decision.message)
    setSelected('home')
    try{window.history.replaceState(null,'',window.location.pathname+'#home')}catch{}
    return
   }
   setRouteNotice('')
   let target=decision.targetId
   if(target==='summary'){target='reports';setReportTab('summary')}
   else if(target==='calendar'){target='reports';setReportTab('calendar')}
   if(target==='qc/cultivator')setCultivatorOpened(true)
   else if(target.startsWith('qc/')){setQcView(target.slice(3) as QcWorkspaceView);setQcOpened(true)}
   if(target.startsWith('plan/')&&target!=='plan/bkm'&&target!=='plan/unclear'){setPlanView(target.slice(5) as PlanTab);setPlanOpened(true)}
   setSelected(target)
  }
  syncFromLocation()
  window.addEventListener('hashchange',syncFromLocation)
  window.addEventListener('popstate',syncFromLocation)
  return()=>{
   window.removeEventListener('hashchange',syncFromLocation)
   window.removeEventListener('popstate',syncFromLocation)
  }
 },[user.role,offline,allowedKey])
 useEffect(()=>{
  if(!window.matchMedia('(prefers-reduced-motion: reduce)').matches)
   content.current?.animate([{transform:'translateY(9px)',opacity:.82},{transform:'translateY(0)',opacity:1}],{duration:220,easing:'ease-out'})
 },[current])

 const toggle=(id:string)=>setOpened(old=>old.includes(id)?old.filter(x=>x!==id):[...old,id])
 const toggleMobile=(id:string)=>setMobileOpened(old=>old.includes(id)?old.filter(x=>x!==id):[...old,id])
 const toggleDropdown=(id:Exclude<DropdownId,null>)=>setOpenDropdown(old=>old===id?null:id)

 function navigate(rawId:string,recordHistory=true){
  let id=rawId
  if(rawId==='summary'){id='reports';setReportTab('summary')}
  else if(rawId==='calendar'){id='reports';setReportTab('calendar')}
  if(id!=='home'&&!(id==='users'&&canUsers)&&!destinations.some(x=>x.id===id)){
   if(id==='users'){
    setRouteNotice(offline?'Halaman Pengguna & Hak Akses memerlukan koneksi online untuk verifikasi server.':'Akses ditolak: halaman Pengguna & Hak Akses hanya dapat dibuka oleh Owner.')
   }
   return
  }
  setRouteNotice('')
  if(recordHistory&&id!==current){
   setHistory(prev=>[...prev.slice(-19),current])
  }
  if(id==='qc/records')setQcRecordPreset({})
  if(id==='qc/cultivator')setCultivatorOpened(true)
  else if(id.startsWith('qc/')){setQcView(id.slice(3) as QcWorkspaceView);setQcOpened(true)}
  if(id.startsWith('plan/')&&id!=='plan/bkm'&&id!=='plan/unclear'){setPlanView(id.slice(5) as PlanTab);setPlanOpened(true)}
  if(rawId!=='calendar')setCalendarAnchor(undefined)
  if(id==='plan/daily')setCalendarJump(null)
  setSelected(id)
  setOpenDropdown(null)
  try{window.history.replaceState(null,'',window.location.pathname+'#'+id)}catch{}
 }

 function openQcDrafts(){
  if(!destinations.some(x=>x.id==='qc/records'))return
  if(current!=='qc/records')setHistory(prev=>[...prev.slice(-19),current])
  setQcRecordPreset({saveType:'pending'})
  setQcView('records')
  setQcOpened(true)
  setSelected('qc/records')
  setOpenDropdown(null)
 }

 function goBack(){
  const prev=history.at(-1)
  if(prev){
   setHistory(old=>old.slice(0,-1))
   navigate(prev,false)
  }else if(current!=='home'){
   navigate('home',false)
  }
 }

 function openCalendar(date:string,monthView=false){
  setCalendarAnchor({date,monthView})
  setReportTab('calendar')
  navigate('reports')
 }

 function openDailyFromCalendar(request:DailyPlanJump){
  if(!canViewAccess(user,'data_plan_daily'))return
  navigate('plan/daily')
  setCalendarJump(request)
 }

 async function logout(){
  if(logoutBusy||!firebaseAuth||!window.confirm('Keluar? Antrean lokal yang sudah tersimpan tetap dipertahankan.'))return
  setLogoutBusy(true);setError('')
  try{
   // Server-side session revocation on logout (runs immediately when online; queues when offline).
   await revokeSessionBestEffort(firebaseAuth.currentUser)
   await signOut(firebaseAuth);try{localStorage.removeItem(OFFLINE_PROFILE_KEY)}catch{}
   clearCachedActivityLogs()
  }
  catch{setError('Keluar belum berhasil. Coba kembali.')}
  finally{setLogoutBusy(false)}
 }

 // Desktop classic sidebar render helpers
 const item=(d:NavDestination)=><button key={d.id} type="button" className={'qc-side-item'+(current===d.id?' active':'')} aria-current={current===d.id?'page':undefined} onClick={()=>navigate(d.id)}>{d.label}</button>
 const group=(id:string,label:string,items:NavDestination[])=>{
  const visible=items.filter(allowed)
  if(!visible.length)return null
  return <div className="qc-side-group"><button type="button" className="qc-side-group-title" aria-expanded={opened.includes(id)} onClick={()=>toggle(id)}><span>{label}</span><span aria-hidden>{opened.includes(id)?'▾':'▸'}</span></button>{opened.includes(id)&&<div className="qc-side-children">{visible.map(item)}</div>}</div>
 }

 // Mobile floating pill dropdown render helpers (dedicated .qc-pill-* classes)
 const pillDropdownItem=(d:NavDestination,index=0)=>(
  <button
   key={d.id}
   type="button"
   role="menuitem"
   className={'qc-pill-drop-item'+(current===d.id?' active':'')}
   style={{'--item-idx':index} as CSSProperties}
   aria-current={current===d.id?'page':undefined}
   onClick={()=>navigate(d.id)}
  >
   <span>{d.label}</span>
  </button>
 )

 const pillAccordionGroup=(id:string,label:string,items:NavDestination[])=>{
  const visible=items.filter(allowed)
  if(!visible.length)return null
  const isOpen=mobileOpened.includes(id)
  return (
   <div className="qc-pill-accordion-group">
    <button
     type="button"
     className={'qc-pill-accordion-trigger'+(isOpen?' is-open':'')}
     aria-expanded={isOpen}
     onClick={()=>toggleMobile(id)}
    >
     <span>{label}</span>
     <PillIcon name="chevron"/>
    </button>
    <div className={'qc-pill-accordion-panel'+(isOpen?' is-open':'')} aria-hidden={!isOpen}>
     <div className="qc-pill-accordion-inner">
      <div className="qc-pill-sub-list">{visible.map((entry,i)=>pillDropdownItem(entry,i))}</div>
     </div>
    </div>
   </div>
  )
 }

 const visibleQc=NAV_QC_ITEMS.filter(allowed)
 const visibleOps=NAV_OPERATIONS_ITEMS.filter(allowed)
 const hasData=[...NAV_PLAN_ITEMS,...NAV_MASTER_ITEMS,...NAV_OPERATIONS_ITEMS].some(allowed)
 const canReport=allowed(NAV_REPORT_ITEM)
 const crumb=current==='reports'
  ? {groupLabel:'Laporan',pageLabel:reportTab==='calendar'?'Calendar Rekap':'Summary'}
  : getBreadcrumb(current)

 const shellClass=isSmartphone
  ? 'qc-sidebar-shell is-mobile-pill-mode'
  : 'qc-sidebar-shell'+(collapsed?' sidebar-hidden':'')

 return <Layout className={shellClass}>
  {!isSmartphone&&(
   <aside className="qc-sidebar" aria-label="Menu utama">
    <div className="qc-sidebar-brand"><strong>MSG</strong><small>QC Form Lapangan</small><button className="qc-sidebar-close" aria-label="Tutup sidebar" type="button" onClick={()=>setCollapsed(true)}>×</button></div>
    <nav>
     <button type="button" className={'qc-side-item'+(current==='home'?' active':'')} onClick={()=>navigate('home')}>Beranda</button>
     {group('qc','Form QC',NAV_QC_ITEMS)}
     {hasData&&<div className="qc-side-group"><button type="button" className="qc-side-group-title" aria-expanded={opened.includes('data')} onClick={()=>toggle('data')}><span>Data UnM</span><span aria-hidden>{opened.includes('data')?'▾':'▸'}</span></button>{opened.includes('data')&&<div className="qc-side-children">{group('plan','Plan',NAV_PLAN_ITEMS)}{group('master','Master Data',NAV_MASTER_ITEMS)}{NAV_OPERATIONS_ITEMS.filter(allowed).map(item)}</div>}</div>}
     {canReport&&<button type="button" className={'qc-side-item'+(current==='reports'?' active':'')} aria-current={current==='reports'?'page':undefined} onClick={()=>navigate('reports')}>Laporan</button>}
     <button type="button" className={'qc-side-item'+(current===NAV_EDUCATION_ITEM.id?' active':'')} aria-current={current===NAV_EDUCATION_ITEM.id?'page':undefined} onClick={()=>navigate(NAV_EDUCATION_ITEM.id)}>{NAV_EDUCATION_ITEM.label}</button>
     {canUsers&&<button type="button" className={'qc-side-item'+(current==='users'?' active':'')} aria-current={current==='users'?'page':undefined} onClick={()=>navigate('users')}>Users &amp; Access</button>}
    </nav>
   </aside>
  )}
  <div className="qc-sidebar-main">
   <header className="qc-sidebar-header">
    <div className="prd-header-nav-group">
     {!isSmartphone&&<Button className="prd-header-icon-btn" onClick={()=>setCollapsed(v=>!v)} aria-expanded={!collapsed} aria-label={collapsed?'Tampilkan sidebar':'Sembunyikan sidebar'}>☰</Button>}
     {current!=='home'&&<Button className="prd-header-icon-btn" onClick={goBack} aria-label="Kembali ke halaman sebelumnya" title="Kembali">←</Button>}
     <div className="prd-breadcrumb-wrap">
      <span className="prd-breadcrumb-parent">{crumb.groupLabel}</span>
      <Typography.Title level={2} className="prd-breadcrumb-title">{crumb.pageLabel}</Typography.Title>
     </div>
    </div>
    <div className="prd-header-meta">
     <span className={'prd-conn-pill '+(offline?'is-offline':'is-online')} role="status" title={offlineVerifiedTitle||undefined}>
      <span className="prd-conn-shape" aria-hidden="true"/>
      <span>{offline?(offlineAgeLabel||'Offline'):'Online'}</span>
     </span>
     <span className="qc-sidebar-account"><strong>{user.fullName}</strong> · {user.role.replaceAll('_',' ')}</span>
     <Button className="prd-header-logout-btn" loading={logoutBusy} onClick={()=>void logout()}>Keluar</Button>
    </div>
   </header>
   <main className="qc-sidebar-content" ref={content}>
    {error&&<Alert type="error" title={error}/>}
    {routeNotice&&<Alert type="warning" showIcon closable onClose={()=>setRouteNotice('')} title={routeNotice} style={{marginBottom:12}}/>}
    {current==='home'&&<PortalHome user={user} offline={offline} groups={[
      {label:'Form QC',items:NAV_QC_ITEMS.filter(allowed)},
      {label:'Plan',items:NAV_PLAN_ITEMS.filter(allowed)},
      {label:'Master Data & Unit',items:[...NAV_MASTER_ITEMS,...NAV_OPERATIONS_ITEMS].filter(allowed)},
      {label:'Edukasi',items:[NAV_EDUCATION_ITEM]},
      {label:'Laporan & Akses',items:[
        ...(canReport?[{id:'reports',label:'Laporan (Summary & Calendar)'}]:[]),
        ...(canUsers?[{id:'users',label:'Users & Access'}]:[]),
      ]}
    ]} showPlan={canReport} showHabits={canViewAccess(user,'data_plan_summary')||canViewAccess(user,'data_plan_actual')}
      showHold={canViewAccess(user,'qc_records')} open={navigate} openCalendar={openCalendar} openQcDrafts={openQcDrafts}/>}
    {qcOpened&&<div hidden={!qcActive}><App user={user} requestedView={qcView} externalRecordPreset={qcRecordPreset} onViewChange={v=>{setQcView(v);if(qcActive&&destinations.some(d=>d.id==='qc/'+v))setSelected('qc/'+v)}}/></div>}
    {cultivatorOpened&&canViewAccess(user,'qc_cultivator')&&<div hidden={!cultivatorActive}><Suspense fallback={<p role="status">Memuat QC Cultivator…</p>}><CultivatorForm user={user}/></Suspense></div>}
    {planOpened&&<div hidden={!planActive}><PlanWorkspace embedded requestedTab={planView} user={user} calendarJump={calendarJump} onTabChange={v=>{setPlanView(v);if(planActive&&destinations.some(d=>d.id==='plan/'+v))setSelected('plan/'+v)}}/></div>}
    {current==='plan/bkm'&&<BkmWorkspace user={user}/>}
    {current==='plan/unclear'&&<UnclearWorkWorkspace user={user} onOpenDaily={openDailyFromCalendar} onOpenActual={()=>navigate('plan/actual')}/>}
    {current==='paddock'&&<MasterPaddockWorkspace user={user}/>}
    {current==='activity'&&<MasterActivityWorkspace user={user}/>}
    {current==='employees'&&<MasterEmployeeWorkspace user={user}/>}
    {current==='company'&&<CompanyMasterPanel user={user}/>}
    {current==='units'&&<UnitDispatchWorkspace user={user}/>}
    {current==='bbm'&&<BbmRequestWorkspace user={user}/>}
    {current==='material-withdrawal'&&<MaterialWithdrawalWorkspace user={user}/>}
    {current==='nozzle'&&<NozzleCalculatorWorkspace/>}
    {current===NAV_EDUCATION_ITEM.id&&<VideoEducationWorkspace offline={offline}/>}
    {current==='reports'&&canReport&&<ReportsWorkspace user={user} initialTab={reportTab} calendarAnchor={calendarAnchor} onTabChange={setReportTab} onOpenDaily={canViewAccess(user,'data_plan_daily')?openDailyFromCalendar:undefined}/>}
    {current==='users'&&canUsers&&<NativeUsersAccess/>}
   </main>
  </div>

  {isSmartphone&&openDropdown&&<div className="qc-pill-backdrop" aria-hidden="true" onClick={()=>setOpenDropdown(null)}/>}
  {isSmartphone&&(
   <nav className="qc-mobile-pill" aria-label="Menu utama" ref={mobileNavRef}>
    <div className="qc-pill-dock">
     <div className="qc-pill-nav">
      <button
       type="button"
       className={'qc-pill-item'+(current==='home'?' active':'')}
       aria-current={current==='home'?'page':undefined}
       onClick={()=>navigate('home')}
      >
       <PillIcon name="home"/>
       <span className="qc-pill-label">Beranda</span>
      </button>

      {visibleQc.length>0&&(
       <div className="qc-pill-slot">
        <button
         type="button"
         className={'qc-pill-item has-dropdown'+(qcGroupActive?' active':'')+(openDropdown==='qc'?' is-open':'')}
         aria-expanded={openDropdown==='qc'}
         aria-haspopup="menu"
         onClick={()=>toggleDropdown('qc')}
        >
         <PillIcon name="qc"/>
         <span className="qc-pill-label">Form QC</span>
         <PillIcon name="chevron"/>
        </button>
        {openDropdown==='qc'&&(
         <div className="qc-pill-dropdown" role="menu" aria-label="Menu Form QC">
          <div className="qc-pill-dropdown-head">
           <strong>Form QC</strong>
           <small>{visibleQc.length} menu</small>
          </div>
          <div className="qc-pill-drop-list">{visibleQc.map((d,i)=>pillDropdownItem(d,i))}</div>
         </div>
        )}
       </div>
      )}

      {hasData&&(
       <div className="qc-pill-slot">
        <button
         type="button"
         className={'qc-pill-item has-dropdown'+(dataGroupActive?' active':'')+(openDropdown==='data'?' is-open':'')}
         aria-expanded={openDropdown==='data'}
         aria-haspopup="menu"
         onClick={()=>toggleDropdown('data')}
        >
         <PillIcon name="data"/>
         <span className="qc-pill-label">Data UnM</span>
         <PillIcon name="chevron"/>
        </button>
        {openDropdown==='data'&&(
         <div className="qc-pill-dropdown is-grouped" role="menu" aria-label="Menu Data UnM">
          <div className="qc-pill-dropdown-head">
           <strong>Data UnM</strong>
           <small>Plan, Master &amp; Operasional</small>
          </div>
          <div className="qc-pill-dropdown-scroll">
           {pillAccordionGroup('plan','Plan',NAV_PLAN_ITEMS)}
           {pillAccordionGroup('master','Master Data',NAV_MASTER_ITEMS)}
           {visibleOps.length>0&&(
            <div className="qc-pill-ops-block">
             <span className="qc-pill-section-label">Operasional</span>
             <div className="qc-pill-drop-list">{visibleOps.map((d,i)=>pillDropdownItem(d,i))}</div>
            </div>
           )}
          </div>
         </div>
        )}
       </div>
      )}

      {canReport&&(
       <button
        type="button"
        className={'qc-pill-item'+(current==='reports'?' active':'')}
        aria-current={current==='reports'?'page':undefined}
        onClick={()=>navigate('reports')}
       >
        <PillIcon name="reports"/>
        <span className="qc-pill-label">Laporan</span>
       </button>
      )}

      <div className="qc-pill-slot">
       <button
        type="button"
        className={'qc-pill-item has-dropdown'+(moreGroupActive?' active':'')+(openDropdown==='more'?' is-open':'')}
        aria-expanded={openDropdown==='more'}
        aria-haspopup="menu"
        onClick={()=>toggleDropdown('more')}
       >
        <PillIcon name="menu"/>
        <span className="qc-pill-label">Menu</span>
        <PillIcon name="chevron"/>
       </button>
       {openDropdown==='more'&&(
        <div className="qc-pill-dropdown" role="menu" aria-label="Menu Lainnya">
         <div className="qc-pill-dropdown-head">
          <strong>{user.fullName}</strong>
          <small>{user.role.replaceAll('_',' ')}</small>
         </div>
         <div className="qc-pill-drop-list">
          {pillDropdownItem(NAV_EDUCATION_ITEM,0)}
          {canUsers&&(
           <button
            type="button"
            role="menuitem"
            className={'qc-pill-drop-item'+(current==='users'?' active':'')}
            style={{'--item-idx':1} as CSSProperties}
            aria-current={current==='users'?'page':undefined}
            onClick={()=>navigate('users')}
           >
            <span>Users &amp; Access</span>
           </button>
          )}
         </div>
        </div>
       )}
      </div>
     </div>
    </div>
   </nav>
  )}
 </Layout>
}
