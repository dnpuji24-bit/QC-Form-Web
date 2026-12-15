import {lazy,Suspense,useEffect,useState} from 'react'
import {Alert,Button,Card,Tag,Typography} from 'antd'
import {firebaseAuth} from './firebase'
import {NativeOfflineContext} from './nativeOfflineRuntime'
import {operationalQueuedRecords} from './qcOperationalAdapters'
import type {OfflineLease} from './qcOfflineLease.mjs'
import {listOfflineMutations,type OfflineMutationEntry} from './offlineCacheAndQueue.mjs'
import BkmWorkspace from './BkmWorkspace'
import {canViewAccess} from './accessControl'
import {applyUserPreferences,loadUserPreferences} from './userPreferences'
import {formatOfflineVerifiedAge,formatWitTimestamp} from './witTime'

import type {QcWorkspaceView} from './App'
const App=lazy(()=>import('./App'))
const CultivatorForm=lazy(()=>import('./CultivatorForm'))
const PlanWorkspace=lazy(()=>import('./PlanWorkspace'))
const UnclearWorkWorkspace=lazy(()=>import('./UnclearWorkWorkspace'))
const ReportsWorkspace=lazy(()=>import('./ReportsWorkspace'))
const UnitDispatchWorkspace=lazy(()=>import('./UnitDispatchWorkspace'))
const BbmRequestWorkspace=lazy(()=>import('./BbmRequestWorkspace'))
const MaterialWithdrawalWorkspace=lazy(()=>import('./MaterialWithdrawalWorkspace'))
const NozzleCalculatorWorkspace=lazy(()=>import('./NozzleCalculatorWorkspace'))
const MasterPaddockWorkspace=lazy(()=>import('./MasterPaddockWorkspace'))
const MasterActivityWorkspace=lazy(()=>import('./MasterActivityWorkspace'))
const MasterEmployeeWorkspace=lazy(()=>import('./MasterEmployeeWorkspace'))
const CompanyMasterPanel=lazy(()=>import('./CompanyMasterPanel'))

type QueueRow={id:string;date:string;paddock:string;unit:string;form:string}
const entries=[
 {key:'qc',title:'Form QC (Spraying, Fertilizer & Data QC)',permissions:['qc_spraying','qc_fertilizer','qc_records','qc_dashboard']},
 {key:'cultivator',title:'QC Cultivator',permissions:['qc_cultivator']},
 {key:'monthly',title:'Monthly Plan',permissions:['data_plan_monthly','data_plan_monthly_import']},
 {key:'daily',title:'Daily Plan',permissions:['data_plan_daily','data_plan_daily_import']},
 {key:'actual',title:'Actual Plan',permissions:['data_plan_actual','data_plan_actual_import']},
 {key:'bkm',title:'Rekap BKM',permissions:['data_plan_actual']},
 {key:'reconciliation',title:'Rekonsiliasi',permissions:['data_plan_reconciliation']},
 {key:'unclear',title:'Pekerjaan Belum Jelas',permissions:['data_plan_reconciliation','data_plan_daily','data_plan_actual']},
 {key:'summary',title:'Laporan (Summary & Calendar)',permissions:['data_plan_summary','data_plan_daily','data_plan_actual']},
 {key:'units',title:'Unit Management',permissions:['data_unit_dispatch']},
 {key:'bbm',title:'Permintaan Pengisian BBM',permissions:['data_bbm_request']},
 {key:'material-withdrawal',title:'Pengambilan Material',permissions:['data_material_withdrawal']},
 {key:'nozzle',title:'Kalkulator Nozzle',permissions:['data_master_activity_resources','data_master_activity_manage','qc_spraying']},
 {key:'paddock',title:'Master Paddock',permissions:['data_master_paddock_list']},
 {key:'activity',title:'Master Activity',permissions:['data_master_activity_list','data_master_activity_manage','data_master_activity_resources']},
 {key:'employees',title:'Master Karyawan',permissions:['data_master_employees']},
 {key:'company',title:'Company & Prefix',permissions:['data_company']},
]

export default function OfflinePortal({lease,onRetry,onLogout}:{lease:OfflineLease;onRetry:()=>Promise<void>;onLogout:()=>Promise<void>}){
 const [selected,setSelected]=useState(''),[rows,setRows]=useState<QueueRow[]>([])
 const [qcView,setQcView]=useState<QcWorkspaceView>('spray')
 const [outbox,setOutbox]=useState<OfflineMutationEntry[]>([])
 const [error,setError]=useState(''),[busy,setBusy]=useState(false)
 const [checking,setChecking]=useState(false)
 const [verifiedAge,setVerifiedAge]=useState(()=>formatOfflineVerifiedAge(lease.verifiedAt))
 const user=lease.user
 const permits=(keys:string[])=>keys.some(key=>['view','edit'].includes(user.permissions?.[key]||'none'))
 const menus=entries.filter(item=>item.key==='cultivator'?canViewAccess(user,'qc_cultivator'):permits(item.permissions))
 const canSeeQueue=permits(['qc_records','qc_spraying','qc_fertilizer'])

 useEffect(()=>{
  applyUserPreferences(loadUserPreferences(user.firebaseUid||user.username))
  const timer=window.setInterval(()=>setVerifiedAge(formatOfflineVerifiedAge(lease.verifiedAt)),60000)
  return()=>window.clearInterval(timer)
 },[lease.verifiedAt,user.firebaseUid,user.username])

 async function loadQueue(){
  setBusy(true);setError('');setRows([])
  try{
   setOutbox(user.firebaseUid?listOfflineMutations(user.firebaseUid):[])
   if(!canSeeQueue||firebaseAuth?.currentUser?.uid!==user.firebaseUid)return
   const jobs=await operationalQueuedRecords()
   if(firebaseAuth?.currentUser?.uid!==user.firebaseUid)return
   setRows(jobs.filter(job=>job.uploaderUid===user.firebaseUid&&job.record.ownerUid===user.firebaseUid&&
    permits(job.record.formType==='spray'?['qc_spraying','qc_records']:['qc_fertilizer','qc_records']))
    .map(job=>({id:job.id,date:String(job.record.date||''),paddock:String(job.record.paddock||''),
      unit:String(job.record.noUnit||''),form:String(job.record.formType||'')})))
  }catch{setError('Antrean lokal belum dapat dibaca. Jangan hapus data situs.')}
  finally{setBusy(false)}
 }
 useEffect(()=>{void loadQueue()},[user.firebaseUid,selected])

 const chosen=menus.find(item=>item.key===selected)
 const totalQueued=rows.length+outbox.length

 function renderWorkspace(key:string){
  switch(key){
   case 'qc':
    return <>
     {canSeeQueue&&<div style={{marginBottom:16}}>
      <Alert type="info" message={`Antrean QC milik akun ini (${rows.length})`} description="Isian baru maupun finalisasi offline tetap masuk antrean lokal dan terkirim tepat satu kali begitu sinyal kembali."/>
      <div style={{display:'flex',gap:8,alignItems:'center',margin:'10px 0'}}>
       <Button loading={busy} onClick={()=>void loadQueue()}>Muat ulang antrean lokal</Button>
      </div>
      {error&&<Alert type="error" message={error}/>}
      {rows.length>0&&<div style={{display:'grid',gap:8,marginBottom:12}}>{rows.map(row=><Card size="small" key={row.id}><strong>{row.date} · {row.form}</strong><div>{row.paddock||'—'} / {row.unit||'—'}</div><Tag color="orange">Menunggu sinkronisasi</Tag></Card>)}</div>}
     </div>}
     <Suspense fallback={<p role="status">Memuat Form QC…</p>}><App user={user} requestedView={qcView} onViewChange={setQcView}/></Suspense>
    </>
   case 'cultivator':
    return <Suspense fallback={<p role="status">Memuat QC Cultivator…</p>}><CultivatorForm user={user}/></Suspense>
   case 'monthly':
    return <Suspense fallback={<p role="status">Memuat Monthly Plan…</p>}><PlanWorkspace embedded requestedTab="monthly" user={user}/></Suspense>
   case 'daily':
    return <Suspense fallback={<p role="status">Memuat Daily Plan…</p>}><PlanWorkspace embedded requestedTab="daily" user={user}/></Suspense>
   case 'actual':
    return <Suspense fallback={<p role="status">Memuat Actual Plan…</p>}><PlanWorkspace embedded requestedTab="actual" user={user}/></Suspense>
   case 'bkm':
    return <BkmWorkspace user={user} offlineOnly/>
   case 'reconciliation':
    return <Suspense fallback={<p role="status">Memuat Rekonsiliasi…</p>}><PlanWorkspace embedded requestedTab="reconciliation" user={user}/></Suspense>
   case 'unclear':
    return <Suspense fallback={<p role="status">Memuat Pekerjaan Belum Jelas…</p>}><UnclearWorkWorkspace user={user} onOpenActual={()=>setSelected('actual')}/></Suspense>
   case 'summary':
    return <Suspense fallback={<p role="status">Memuat Laporan…</p>}><ReportsWorkspace user={user}/></Suspense>
   case 'units':
    return <Suspense fallback={<p role="status">Memuat Unit Management…</p>}><UnitDispatchWorkspace user={user}/></Suspense>
   case 'bbm':
    return <Suspense fallback={<p role="status">Memuat Permintaan Pengisian BBM…</p>}><BbmRequestWorkspace user={user}/></Suspense>
   case 'material-withdrawal':
    return <Suspense fallback={<p role="status">Memuat Pengambilan Material…</p>}><MaterialWithdrawalWorkspace user={user}/></Suspense>
   case 'nozzle':
    return <Suspense fallback={<p role="status">Memuat Kalkulator Nozzle…</p>}><NozzleCalculatorWorkspace/></Suspense>
   case 'paddock':
    return <Suspense fallback={<p role="status">Memuat Master Paddock…</p>}><MasterPaddockWorkspace user={user}/></Suspense>
   case 'activity':
    return <Suspense fallback={<p role="status">Memuat Master Activity…</p>}><MasterActivityWorkspace user={user}/></Suspense>
   case 'employees':
    return <Suspense fallback={<p role="status">Memuat Master Karyawan…</p>}><MasterEmployeeWorkspace user={user}/></Suspense>
   case 'company':
    return <Suspense fallback={<p role="status">Memuat Company &amp; Prefix…</p>}><CompanyMasterPanel user={user}/></Suspense>
   default:
    return null
  }
 }

 return <NativeOfflineContext.Provider value={true}>
  <main style={{maxWidth:1180,margin:'0 auto',padding:'24px 16px',display:'grid',gap:16}}>
   <Card><div style={{display:'flex',justifyContent:'space-between',gap:12,flexWrap:'wrap'}}>
    <div><Typography.Title level={2} style={{margin:0}}>QC Form Lapangan</Typography.Title>
     <Typography.Text>{user.fullName} · {user.role.replaceAll('_',' ')}</Typography.Text>{' '}
     <span className="prd-conn-pill is-offline" title={`Terakhir diverifikasi ${formatWitTimestamp(lease.verifiedAt)}`}><span className="prd-conn-shape" aria-hidden="true"/><span>{verifiedAge}</span></span>
     {totalQueued>0&&<Tag color="orange" style={{marginLeft:8}}>{totalQueued} antrean lokal</Tag>}
    </div>
    <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
     <Button loading={checking} onClick={async()=>{setChecking(true);try{await onRetry()}finally{setChecking(false)}}}>Periksa koneksi</Button>
     <Button onClick={()=>void onLogout()}>Keluar</Button>
    </div>
   </div></Card>
   <Alert type="warning" showIcon message={`Mode offline · Terakhir diverifikasi ${formatWitTimestamp(lease.verifiedAt)}`}
    description="Tidak ada batas waktu offline — Anda dapat terus bekerja tanpa sinyal selama masih masuk. Data di perangkat terakhir disegarkan pada waktu tersebut; data yang belum pernah dimuat ditandai belum tersegarkan. Seluruh formulir, hitungan, draft, finalisasi (termasuk Permintaan Pengisian BBM memakai harga terakhir perangkat), dan ekspor tetap aktif. Akses hanya berakhir jika Anda keluar atau dinonaktifkan Owner. Hanya menu Users & Access yang memerlukan koneksi online."/>
   {chosen?<Card title={chosen.title} extra={<Button onClick={()=>setSelected('')}>← Menu Utama</Button>}>
     {renderWorkspace(chosen.key)}
    </Card>:<Card title="Pilih area kerja (Mode Offline Penuh)">
     <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(210px,1fr))',gap:12}}>
      {menus.map(item=><Button key={item.key} block size="large" onClick={()=>setSelected(item.key)}>{item.title}</Button>)}
     </div>
     {!menus.length&&<Typography.Paragraph>Tidak ada menu dalam izin terakhir yang diverifikasi.</Typography.Paragraph>}
     {outbox.length>0&&<div style={{marginTop:16,display:'grid',gap:8}}>
      <Typography.Text strong>Antrean kirim lokal ({outbox.length} BBM / Cultivator):</Typography.Text>
      {outbox.map(entry=><Card size="small" key={entry.key}>
       <strong>{entry.label}</strong> · <span>{entry.dateWit}</span>{' '}
       <Tag color={entry.lockedForCreator?'green':'orange'}>{entry.lockedForCreator?'Final (Terkunci) · Menunggu kirim':'Draft · Menunggu kirim'}</Tag>
      </Card>)}
     </div>}
     {user.role==='owner'&&<Typography.Paragraph style={{marginTop:16}}>Users &amp; Access adalah satu-satunya menu yang hanya tampil setelah verifikasi online.</Typography.Paragraph>}
    </Card>}
  </main>
 </NativeOfflineContext.Provider>
}
