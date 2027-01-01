import { Button, Input, Typography } from 'antd'
import type { TableColumnsType } from 'antd'
import {NativeAccountSettings} from './NativeAccountSettings'
import {NativeHistoricalQcCorrection,canCorrectHistoricalQc} from './NativeHistoricalQcCorrection'
import {NativeQcArchive,canArchiveQc,archiveQcFromPortal,canCorrectOperationalQc} from './NativeQcArchive'
import { useOperationalReportPhotos } from './useOperationalReportPhotos'
import { getPhotoRetentionBadge } from './qcPhotoRetentionBadge.mjs'
import { printQcReportA4 } from './qcNativeReportPrint'
import { isOperationalQcId, queueOperationalFinalize } from './qcOperationalFormBridge'
import {sameQcRevision,preserveConfirmedRecord} from './qcPendingReconciliation'
import { operationalSaveEnabled } from './qcOperationalAdapters'
import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { onAuthStateChanged } from 'firebase/auth'
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore'
import { qcApi } from './api'
import { queuedRecords, retryQueuedRecord, verifyQueuedQcOnServer } from './offline'
import { firebaseAuth, firestoreDb } from './firebase'
import { subscribeQcRecords } from './firestoreRealtime'
import SprayForm from './SprayForm'
import FertilizerForm from './FertilizerForm'
import { ActivityLogs } from './AdminPages'
import { canActOnQcReport, canEditAccess, canViewAccess } from './accessControl'
import { canModifyFinalRecord, diffRecordFields, logFinalRecordChanges } from './finalRecordGovernance'
import { UploadStatusPill, uploadStatusInfo } from './UploadStatus'
import type { MasterData, QcRecord, User } from './types'
import YinYangRefreshButton from './YinYangRefreshButton'
import QcSupabasePhotoViewer from './QcSupabasePhotoViewer'
import { useDebouncedValue } from './hooks/useDebouncedValue'
import { useProgressiveRows } from './hooks/useProgressiveRows'
import { TableSkeletonRows } from './components/TableSkeletonRows'
import { TablePaginationFooter } from './components/TablePaginationFooter'
import { witToday } from './witTime.mjs'
import {
  formatQcScopeLabel,
  isDateOutsideQcRange,
  qcScopeKey,
  resolveQcDateRange,
  type QcDateRange,
  type QcRecordsScope,
} from './qcWindowCore.mjs'

const OperationalDashboard = lazy(() => import('./OperationalDashboard'))
const QcRecordsTable = lazy(() => import('antd/es/table').then(({ default: Table }) => ({ default: Table<QcRecord> })))

export type QcWorkspaceView='dashboard'|'spray'|'fertilizer'|'records'|'logs'|'settings'
type View=QcWorkspaceView
export type RecordPreset={type?:'all'|'spray'|'fertilizer';query?:string;saveType?:string;date?:string;mandor?:string}
const FINAL_QC_AUDIT_KEYS=['date','shift','name','assistant','paddock','variety','area','unit','noUnit','activity','description','waterRate','waterQuality','actualUsage','windSpeed','temperature','humidity','weather','noted','catatan','dosisAktual','actualDosage','totalKg','hasilKerja','startTime','endTime','saveType']
function errorText(error:unknown){return error instanceof Error?error.message:String(error||'')}
function networkFailure(error:unknown){return !navigator.onLine||/failed to fetch|networkerror|network request failed|load failed|jaringan gagal|fetch/i.test(errorText(error))}
function canSpray(user:User){return canViewAccess(user,'qc_spraying')}function canFertilizer(user:User){return canViewAccess(user,'qc_fertilizer')}function canLogs(user:User){return canViewAccess(user,'qc_logs')}
function canEditOwnQcForm(user:User,record:QcRecord,formType:QcRecord['formType']){
  if(record.formType!==formType||record.saveType==='upload_queued')return false
  // PRD: Finalized records are locked for their creator unless Owner or explicitly granted `ubah_rekaman_final`.
  if(record.saveType==='uploaded'&&!canModifyFinalRecord(user))return false
  if(!canEditAccess(user,formType==='spray'?'qc_spraying':'qc_fertilizer'))return false
  if(!isOperationalQcId(record.id))return false
  return operationalSaveEnabled&&Boolean(firebaseAuth?.currentUser)
    &&record.ownerUid===firebaseAuth?.currentUser?.uid&&record.firestoreSaveState!=='queued'
    &&!String(record.saveType).includes('queued')&&typeof record.clientRevision==='string'
    &&canActOnQcReport(user,record,'edit')
}
function canEditSpray(user:User,record:QcRecord){return canEditOwnQcForm(user,record,'spray')}
function canEditFertilizer(user:User,record:QcRecord){return canEditOwnQcForm(user,record,'fertilizer')}
function canFinalize(user:User,record:QcRecord){if(!isOperationalQcId(record.id))return false;if(!operationalSaveEnabled||!firebaseAuth?.currentUser||record.ownerUid!==firebaseAuth.currentUser.uid)return false;if(record.saveType!=='ready'||record.firestoreSaveState==='queued')return false;if(record.formType==='spray')return canEditAccess(user,'qc_spraying')&&(user.role!=='mandor_spraying'||record.inputtedBy===user.username);return canEditAccess(user,'qc_fertilizer')&&(user.role!=='mandor_fertilizer'||record.inputtedBy===user.username)}
function sameFertilizerSession(a:QcRecord,b:QcRecord){if(a.formType!=='fertilizer'||b.formType!=='fertilizer')return false;const x=String(a.sessionId||''),y=String(b.sessionId||'');return x&&y?x===y:a.id===b.id}
function sameSpraySession(a:QcRecord,b:QcRecord){if(a.formType!=='spray'||b.formType!=='spray')return false;const x=String(a.sessionId||''),y=String(b.sessionId||'');return x&&y?x===y:a.id===b.id}
function mergeRecordLists(existing:QcRecord[],incoming:QcRecord[]){
  const map=new Map<string,QcRecord>()
  for(const record of existing)if(record?.id)map.set(record.id,record)
  for(const record of incoming)if(record?.id){
    const previous=map.get(record.id)
    map.set(record.id,preserveConfirmedRecord(previous,{...previous,...record}))
  }
  return[...map.values()].sort((a,b)=>String(b.updatedAt||b.createdAt||b.date||'').localeCompare(String(a.updatedAt||a.createdAt||a.date||'')))
}
function mergeRealtimeRecords(existing:QcRecord[],incoming:QcRecord[]){const map=new Map<string,QcRecord>();for(const record of incoming)if(record?.id)map.set(record.id,record);for(const record of existing){if(!record?.id)continue;const fresh=map.get(record.id),revision=String(record.clientRevision||''),freshUploaded=Boolean(fresh&&(fresh.saveType==='uploaded'||fresh.uploadState==='uploaded'));if(fresh&&fresh.firestoreSaveState==='confirmed'&&sameQcRevision(record,fresh))continue;if(isOperationalQcId(record.id)){if(fresh&&fresh.clientRevision===record.clientRevision&&fresh.firestoreSaveState==='confirmed')continue;if(record.firestoreSaveState==='queued'||String(record.saveType||'').includes('queued'))map.set(record.id,record);continue}if(!freshUploaded&&(String(record.saveType||'').includes('queued')||(revision&&(!fresh||String(fresh.clientRevision||'')!==revision))))map.set(record.id,record)}return[...map.values()].sort((a,b)=>String(b.updatedAt||b.createdAt||b.date||'').localeCompare(String(a.updatedAt||a.createdAt||a.date||'')))}
export default function App({user,requestedView,onViewChange,externalRecordPreset}:{user:User;requestedView:QcWorkspaceView;onViewChange:(view:QcWorkspaceView)=>void;externalRecordPreset?:RecordPreset}){
 const [records,setRecords]=useState<QcRecord[]>([])
 const [master,setMaster]=useState<MasterData>({})
 const [view,setView]=useState<View>(requestedView)
 const [editingSprayRecords,setEditingSprayRecords]=useState<QcRecord[]>([])
 const [editingFertilizerRecords,setEditingFertilizerRecords]=useState<QcRecord[]>([])
 const [finalEditReason,setFinalEditReason]=useState('')
 const [recordPreset,setRecordPreset]=useState<RecordPreset>(()=>(externalRecordPreset?{...externalRecordPreset}:{}))
 const [recordsScope,setRecordsScope]=useState<QcRecordsScope>({mode:'30d'})
 const [busy,setBusy]=useState(false)
 const [message,setMessage]=useState('')
 const todayWit=witToday()
 const activeRange=useMemo(()=>resolveQcDateRange(recordsScope,todayWit),[recordsScope,todayWit])
 const scopeKey=qcScopeKey(recordsScope)
 useEffect(()=>setView(requestedView),[requestedView])
 useEffect(()=>{
  if(!externalRecordPreset)return
  setRecordPreset({...externalRecordPreset})
  if(externalRecordPreset.date&&isDateOutsideQcRange(externalRecordPreset.date,activeRange)){
   setRecordsScope({mode:'month',monthKey:externalRecordPreset.date.slice(0,7)})
  }
 },[externalRecordPreset])
 useEffect(()=>onViewChange(view),[view])
 useEffect(()=>{
  if(navigator.onLine)void refreshMaster()
  const onReconnect=()=>void refreshMaster()
  window.addEventListener('online',onReconnect)
  return()=>window.removeEventListener('online',onReconnect)
 },[user.firebaseUid])
 useEffect(()=>{
  if(!firebaseAuth)return
  let stopRecords:()=>void=()=>{}
  setBusy(true)
  const stopAuth=onAuthStateChanged(firebaseAuth,fbUser=>{
   stopRecords();stopRecords=()=>{}
   if(fbUser?.uid!==user.firebaseUid){setBusy(false);return}
   stopRecords=subscribeQcRecords(
    next=>{setRecords(oldRecords=>mergeRealtimeRecords(oldRecords,next));setBusy(false)},
    state=>{if(!state.connected&&navigator.onLine)void refreshRecords()},
    {scope:recordsScope,todayWit},
   )
  })
  return()=>{stopRecords();stopAuth()}
 },[user.firebaseUid,scopeKey])
 useEffect(()=>{
  let mounted=true
  const hydrateQueue=async()=>{const pending=await queuedRecords();if(mounted&&pending.length)setRecords(old=>mergeRecordLists(old,pending))}
  const onUploadState=(event:Event)=>{const next=(event as CustomEvent<QcRecord>).detail;if(next?.id)setRecords(old=>mergeRecordLists(old,[next]))}
  window.addEventListener('qc:upload-state',onUploadState as EventListener)
  void hydrateQueue()
  return()=>{mounted=false;window.removeEventListener('qc:upload-state',onUploadState as EventListener)}
 },[user.firebaseUid])
 async function refreshMaster(){
  try{
   const result=await qcApi.masterData()
   if(result.data)setMaster(result.data)
  }catch(error){
   setMessage(networkFailure(error)?'Koneksi terputus. Master data akan dimuat saat koneksi kembali.':errorText(error)||'Master data gagal dimuat.')
  }
 }
 async function refreshRecords(){
  setBusy(true);setMessage('')
  try{
   const result=await qcApi.records({scope:recordsScope,todayWit})
   setRecords(result.records||(Array.isArray(result.data)?result.data:[]))
  }catch(error){setMessage(errorText(error)||'Gagal memuat data')}
  finally{setBusy(false)}
 }
 function auditFinalQcChanges(previousList:QcRecord[],nextRecords:QcRecord[]){
  const byId=new Map<string,QcRecord>()
  for(const r of records)if(r?.id)byId.set(r.id,r)
  for(const r of previousList)if(r?.id)byId.set(r.id,r)
  for(const next of nextRecords){
   const prev=byId.get(next.id)
   if(!prev||prev.saveType!=='uploaded')continue
   const diffs=diffRecordFields(prev as Record<string,unknown>,next as Record<string,unknown>,FINAL_QC_AUDIT_KEYS)
   if(diffs.length){
    void logFinalRecordChanges(user,{tabel:'qc_records',idRekaman:next.id,diffs,alasan:finalEditReason||'Perubahan rekaman QC final oleh yang berwenang'}).catch(()=>{})
   }
  }
 }
 function handleSpraySaved(nextRecords:QcRecord[]){auditFinalQcChanges(editingSprayRecords,nextRecords);setRecords(old=>[...nextRecords,...old.filter(existing=>!nextRecords.some(record=>record.id===existing.id))]);setEditingSprayRecords([]);setFinalEditReason('')}
 function handleFertilizerSaved(nextRecords:QcRecord[],options?:{keepEditing:boolean}){auditFinalQcChanges(editingFertilizerRecords,nextRecords);setRecords(old=>[...nextRecords,...old.filter(existing=>!nextRecords.some(record=>record.id===existing.id))]);if(!options?.keepEditing){setEditingFertilizerRecords([]);setFinalEditReason('')}}
 function startEdit(record:QcRecord){
  setMessage('')
  let reason=''
  if(record.saveType==='uploaded'){
   if(!canModifyFinalRecord(user)){setMessage('Rekaman final terkunci. Diperlukan izin Ubah Rekaman Final.');return}
   const input=window.prompt('Alasan menyunting rekaman QC final '+record.paddock+' ('+record.date+') (wajib diisi, min. 3 karakter):','')
   if(input===null)return
   if(input.trim().length<3){setMessage('Alasan perubahan rekaman final wajib diisi minimal 3 karakter.');return}
   reason=input.trim()
  }
  setFinalEditReason(reason)
  if(record.formType==='spray'){if(!canEditSpray(user,record))return;const group=records.filter(item=>sameSpraySession(record,item)&&isOperationalQcId(record.id)===isOperationalQcId(item.id)&&canEditSpray(user,item));setEditingSprayRecords(group.length?group:[record]);setEditingFertilizerRecords([]);setView('spray');return}
  if(!canEditFertilizer(user,record))return;const group=records.filter(item=>sameFertilizerSession(record,item)&&isOperationalQcId(record.id)===isOperationalQcId(item.id)&&canEditFertilizer(user,item));setEditingSprayRecords([]);setEditingFertilizerRecords(group.length?group:[record]);setView('fertilizer')
 }
 function openRecords(preset:RecordPreset={}){setRecordPreset({...preset});setView('records')}
 async function finalize(record:QcRecord){
  const sameSession=record.formType==='fertilizer'?sameFertilizerSession:sameSpraySession
  const targets=records.filter(item=>sameSession(record,item)&&canFinalize(user,item))
  if(!targets.length)return
  setBusy(true);setMessage('')
  let queued=0,failed=0,lastError=''
  try{
   for(const target of targets){
    try{
     const {clientRevision}=await queueOperationalFinalize({...target,saveType:'ready'})
     const next:QcRecord={...target,clientRevision,firestoreSaveState:'queued',saveType:'upload_queued',
       uploadState:'queued',uploadStateUpdatedAt:new Date().toISOString()}
     setRecords(old=>old.map(item=>item.id===target.id?preserveConfirmedRecord(item,next):item))
     queued++
    }catch(error){
     failed++;lastError=errorText(error)||'Upload unit gagal'
     if(/sesi|login|izin|auth/i.test(lastError))break
    }
   }
   const status=[queued+' dari '+targets.length+' unit masuk antrean']
   if(failed)status.push(failed+' gagal'+(lastError?' · '+lastError:''))
   setMessage(status.join('. ')+'.')
  }finally{setBusy(false)}
 }
 async function retryUpload(record:QcRecord){
  if(!navigator.onLine){setMessage('Sinkronisasi membutuhkan internet. Data di antrean tetap tersimpan.');return}
  setBusy(true);setMessage('Memeriksa antrean dan konfirmasi Firestore…')
  try{
   const found=await retryQueuedRecord(record)
   const verified=await verifyQueuedQcOnServer(record)
   setMessage(verified?'QC '+record.id+' telah dikonfirmasi oleh server Firestore.':
     'QC '+record.id+' belum mendapat konfirmasi server. Antrean '+(found?'masih diperiksa.':'tidak ditemukan pada browser ini; periksa record sebelum input ulang.'))
  }catch(error){setMessage(errorText(error)||'Percobaan sinkronisasi belum berhasil.')}
  finally{setBusy(false)}
 }
 async function retryFirestoreSave(record:QcRecord){
  if(isOperationalQcId(record.id)){await retryUpload(record);return}
  if(!navigator.onLine){setMessage('Pemeriksaan Firestore membutuhkan internet. Data lokal tetap tersimpan.');return}
  setBusy(true);setMessage('Memeriksa record QC lama di server Firestore…')
  try{
   const verified=await verifyQueuedQcOnServer(record)
   setMessage(verified?'Record '+record.id+' sudah tersimpan di server Firestore. Data lokal dipertahankan.':
     'Record '+record.id+' belum bisa dikonfirmasi di Firestore. Periksa sumber, pemilik, dan antrean historis sebelum memasukkan data kembali.')
  }catch(error){setMessage(errorText(error)||'Pemeriksaan Firestore gagal. Data lokal tetap tersimpan.')}
  finally{setBusy(false)}
 }
 async function unfinalizeRecord(record:QcRecord){
    if(!canModifyFinalRecord(user)){setMessage('Membatalkan finalisasi membutuhkan izin Ubah Rekaman Final.');return}
    if(!isOperationalQcId(record.id)||record.saveType!=='uploaded'){setMessage('Hanya rekaman QC final operasional yang dapat dikembalikan ke draft.');return}
    if(!navigator.onLine||!firestoreDb){setMessage('Pembatalan finalisasi QC membutuhkan koneksi internet.');return}
    const reason=window.prompt('Alasan membatalkan finalisasi QC '+record.paddock+' ('+record.date+') agar kembali ke draft (min. 3 karakter):','')
    if(reason===null)return
    if(reason.trim().length<3){setMessage('Alasan pembatalan finalisasi wajib diisi minimal 3 karakter.');return}
    setBusy(true);setMessage('')
    try{
      const actor=user.username||user.fullName
      const nowIso=new Date().toISOString()
      await updateDoc(doc(firestoreDb,'qc_records',record.id),{
        saveType:'ready',uploadState:'ready',uploadStateUpdatedAt:nowIso,
        unfinalizedBy:actor,unfinalizedReason:reason.trim(),
        updatedAt:serverTimestamp(),updatedBy:actor,
      })
      await logFinalRecordChanges(user,{
        tabel:'qc_records',idRekaman:record.id,
        diffs:[{kolom:'saveType',nilai_lama:'uploaded',nilai_baru:'ready'}],
        alasan:reason.trim(),
      })
      setRecords(old=>old.map(item=>item.id===record.id?{...item,saveType:'ready',uploadState:'ready',uploadStateUpdatedAt:nowIso}:item))
      setMessage('Finalisasi QC dibatalkan (kembali ke draft) dan tercatat di Activity Logs.')
    }catch(error){setMessage(error instanceof Error?error.message:'Pembatalan finalisasi QC gagal.')}finally{setBusy(false)}
 }
 async function remove(record:QcRecord){
    if(!canArchiveQc(user,record)){setMessage('Pengarsipan belum tersedia untuk record ini.');return}
    if(!navigator.onLine){setMessage('Pengarsipan membutuhkan koneksi internet.');return}
    const reason=window.prompt('Alasan pengarsipan QC '+record.paddock+' ('+record.date+')')
    if(reason===null)return
    if(reason.trim().length<5||reason.length>300){setMessage('Alasan harus 5–300 karakter.');return}
    if(!window.confirm((record as {actualSyncMode?:string}).actualSyncMode==='BKM_ONLY'?'Hapus laporan ini dari Data QC aktif? Laporan akan dipindahkan ke arsip.':'Hapus laporan ini dari Data QC aktif? Laporan (dan Actual Plan historis jika ada) akan masuk arsip.'))return
    setBusy(true);setMessage('')
    try{await archiveQcFromPortal(user,record,reason.trim());setRecords(old=>old.filter(item=>item.id!==record.id));setEditingSprayRecords(old=>old.filter(item=>item.id!==record.id));setEditingFertilizerRecords(old=>old.filter(item=>item.id!==record.id));setMessage('Laporan QC dipindahkan ke arsip.')}
    catch(error){setMessage(error instanceof Error?error.message:'Pengarsipan gagal. Periksa status sebelum mencoba lagi.')}finally{setBusy(false)}
 }
 return <div className="app-shell qc-embedded-workspace">
  <main className="content">
   <div key={view} className="ui-view-transition qc-view-transition">
    {message&&<div className="alert">{message}</div>}
    {view==='dashboard'&&canViewAccess(user,'qc_dashboard')&&
      <Suspense fallback={<p role="status">Memuat Dashboard QC…</p>}>
        <OperationalDashboard records={records} master={master} loading={busy}
          recordsScope={recordsScope} onChangeScope={setRecordsScope}
          onRefresh={()=>void Promise.all([refreshRecords(),refreshMaster()])} onOpenRecords={openRecords}/>
      </Suspense>}
    {view==='spray'&&canSpray(user)&&(canEditAccess(user,'qc_spraying')?
      <SprayForm key={String(editingSprayRecords[0]?.sessionId||editingSprayRecords[0]?.id||'new-spray')}
        user={user} master={master} initialRecords={editingSprayRecords}
        onCancelEdit={()=>{setEditingSprayRecords([]);setView('records')}} onSaved={handleSpraySaved}/>
      :<ReadOnlyNotice title="Input Spraying"/>)}
    {view==='fertilizer'&&canFertilizer(user)&&(canEditAccess(user,'qc_fertilizer')?
      <FertilizerForm key={String(editingFertilizerRecords[0]?.sessionId||editingFertilizerRecords[0]?.id||'new-fert')}
        user={user} master={master} initialRecords={editingFertilizerRecords}
        onCancelEdit={()=>{setEditingFertilizerRecords([]);setView('records')}} onSaved={handleFertilizerSaved}/>
      :<ReadOnlyNotice title="Input Fertilizer"/>)}
    {view==='records'&&user.role==='owner'&&<NativeQcArchive/>}
    {view==='records'&&canViewAccess(user,'qc_records')&&<Records records={records} user={user} loading={busy}
      preset={recordPreset} recordsScope={recordsScope} activeRange={activeRange} todayWit={todayWit} onChangeScope={setRecordsScope}
      onRefresh={()=>{if(firebaseAuth?.currentUser)setMessage('Data QC realtime aktif ('+formatQcScopeLabel(recordsScope,activeRange)+'); data diperbarui otomatis dari Firestore.');else void refreshRecords()}}
      onEdit={startEdit} onDelete={r=>void remove(r)} onFinalize={r=>void finalize(r)} onUnfinalize={r=>void unfinalizeRecord(r)}
      onRetry={r=>void retryUpload(r)} onRetrySave={r=>void retryFirestoreSave(r)}/>}
    {view==='logs'&&canLogs(user)&&<ActivityLogs user={user}/>}
    {view==='settings'&&canViewAccess(user,'qc_settings')&&<NativeAccountSettings user={user}/>}
   </div>
  </main>
 </div>
}

type ExportCell=string|number|boolean
const SPRAY_EXPORT_HEADERS=['Date','Start Time','End Time','Shift','Status','Name','Name of Assistan','Paddock','Variety','Area (Ha)','Unit','No. Unit','Dropper','Droplet Size','Nozzle','Height (m)','Row Spacing (m)','Speed (Km/Jam)','Type','Activity','Deskripsi','Pesticide 1','Dosage','Pesticide 2','Dosage','Pesticide 3','Dosage','Pesticide 4','Dosage','Adjuvant','Adjuvant Dosage (mL/L)','Estimated Usage Pesticide 1','Estimated Usage Pesticide 2','Estimated Usage Pesticide 3','Estimated Usage Pesticide 4','Estimated Usage Adjuvant','Actual Usage Pesticide 1','Actual Usage Pesticide 2','Actual Usage Pesticide 3','Actual Usage Pesticide 4','Actual Usage Adjuvant','Water Rate','Water Quality','Actual Usage','Wind Speed (Km/jam)','Temperature (°C)','Humidity (NRC)','Delta T (°C)','Weather Condition','Noted*','Foto QC (Link Drive)','Record ID (Sistem)','Daily Plan ID (Sumber)','Monthly Plan ID (Sumber)','Target Daily Plan (Ha)','Working (menit)','HOLD (menit)','Working Efektif (menit)','Produktivitas (Ha/Jam)'] as const
const FERTILIZER_EXPORT_HEADERS=['Tanggal','Shift','Name','Name of Assistan','Status','Start Time ','End Time','Paddock','Unit','No. Unit','Type','Activity','Jenis Pupuk','Dosis (Kg/Ha)','Status Hose','Pengisian Ke -','Jumlah (Kg)','Hasil Kerja (Ha)','Dosis Aktual (Kg/ha)','Perataan Pupuk','Catatan','Foto QC (Link Drive)','Record ID (Sistem)','Daily Plan ID (Sumber)','Monthly Plan ID (Sumber)','Target Daily Plan (Ha)','Working (menit)','HOLD (menit)','Working Efektif (menit)','Produktivitas Aplikasi (Ha/Jam)'] as const
function exportCell(input:unknown):ExportCell{if(input===undefined||input===null)return'';if(typeof input==='number'||typeof input==='boolean')return input;return String(input)}
function exportNumber(input:unknown){const value=Number(String(input??'').replace(',','.'));return Number.isFinite(value)?value:0}
function buildSprayExportRows(records:QcRecord[]):ExportCell[][]{return records.filter(record=>record.formType==='spray').map(record=>[
  exportCell(record.date),exportCell(record.startTime),exportCell(record.endTime),exportCell(record.shift),exportCell(record.status||'Working'),exportCell(record.name),exportCell(record.nameOfAssistan),exportCell(record.multiPaddockMode?'MULTI ('+(record.paddockWorks?.length||0)+' PID)':record.paddock),exportCell(record.variety),exportCell(record.area||record.resultArea),exportCell(record.unit),exportCell(record.noUnit),exportCell(record.dropper),exportCell(record.dropletSize),exportCell(record.nozzle),exportCell(record.height),exportCell(record.rowSpacing),exportCell(record.speed),exportCell(record.type),exportCell(record.activity),exportCell(record.deskripsi),
  exportCell(record.pesticide1),exportCell(record.dosage1),exportCell(record.pesticide2),exportCell(record.dosage2),exportCell(record.pesticide3),exportCell(record.dosage3),exportCell(record.pesticide4),exportCell(record.dosage4),exportCell(record.adjuvant),exportCell(record.adjuvantDosage),
  exportCell(record.estUsagePesticide1),exportCell(record.estUsagePesticide2),exportCell(record.estUsagePesticide3),exportCell(record.estUsagePesticide4),exportCell(record.estUsageAdjuvant),exportCell(record.actUsagePesticide1),exportCell(record.actUsagePesticide2),exportCell(record.actUsagePesticide3),exportCell(record.actUsagePesticide4),exportCell(record.actUsageAdjuvant),exportCell(record.waterRate),exportCell(record.waterQuality),exportCell(record.actualUsage),exportCell(record.windSpeed),exportCell(record.temperature),exportCell(record.humidity),exportCell(record.deltaT),exportCell(record.weatherCondition),exportCell(record.noted||record.catatan),exportCell(record.photoDriveUrl),exportCell(record.id),exportCell(record.dailyPlanId),exportCell(record.monthlyPlanLineId),exportCell(record.plannedDailyAreaHa),exportCell(record.workingDurationMinutes),exportCell(record.holdTotalMinutes),exportCell(record.effectiveWorkingMinutes),exportCell(record.productivityHaPerHour)
])}
function buildFertilizerExportRows(records:QcRecord[]):ExportCell[][]{return records.filter(record=>record.formType==='fertilizer').flatMap(record=>{const fills=Array.isArray(record.pengisianList)&&record.pengisianList.length?record.pengisianList as Array<Record<string,unknown>>:[record as unknown as Record<string,unknown>];return fills.map((fill,index)=>{const jumlah=fill.jumlah??record.jumlah,hasil=fill.hasilKerja??record.hasilKerja,actual=fill.dosisAktual??record.dosisAktual??(exportNumber(hasil)>0?exportNumber(jumlah)/exportNumber(hasil):'');return[
  exportCell(record.date),exportCell(record.shift),exportCell(record.name),exportCell(record.nameOfAssistan),exportCell(record.status||'Working'),exportCell(record.startTime),exportCell(record.endTime),exportCell(record.multiPaddockMode?'MULTI ('+(record.paddockWorks?.length||0)+' PID)':record.paddock),exportCell(record.unit),exportCell(record.noUnit),exportCell(record.type),exportCell(record.activity),exportCell(fill.jenisPupuk??record.jenisPupuk),exportCell(fill.dosis??record.dosis),exportCell(fill.statusHose??record.statusHose),exportCell(fill.pengisianKe??record.pengisianKe??index+1),exportCell(jumlah),exportCell(hasil),exportCell(actual),exportCell(fill.pemerataanPupuk??fill.perataanPupuk??record.pemerataanPupuk??record.perataanPupuk),exportCell(record.catatan||record.noted),exportCell(record.photoDriveUrl),exportCell(record.id),exportCell(record.dailyPlanId),exportCell(record.monthlyPlanLineId),exportCell(record.plannedDailyAreaHa),exportCell(record.workingDurationMinutes),exportCell(record.holdTotalMinutes),exportCell(record.effectiveWorkingMinutes),exportCell(record.productivityHaPerHour)
]})})}
const MULTI_PADDOCK_EXPORT_HEADERS=['Tanggal','Jenis QC','QC Unit ID','Shift Aktual','Mandor',
 'Unit','No. Unit','Jumlah Paddock','WO','Daily Plan ID','Monthly Plan ID','Paddock (PID)',
 'Activity','Operation Code','CoA','Shift WO','Shift Daily','Work ID',
 'Luas Actual (Ha, tidak berulang)','Hitung Unit Fisik (1/0)',
 'Filling ID','Material','Jumlah Fisik Filling (tidak berulang)','Alokasi Paddock','Satuan'] as const

function buildMultiPaddockExportRows(records:QcRecord[]):ExportCell[][]{
 return records.filter(r=>r.multiPaddockMode&&r.paddockWorks?.length).flatMap(record=>{
  const works=record.paddockWorks||[],sources=record.multiMaterialSources||[]
  const seenSource=new Set<string>()
  return works.flatMap((work,workIndex)=>{
   const allocations=Object.entries(work.materialAllocations||{})
    .filter(([,qty])=>Number(qty)>0)
   const materialRows=allocations.length?allocations:[['',0] as [string,number]]
   return materialRows.map(([sourceId,quantity],sourceIndex)=>{
    const item=sources.find(source=>source.id===sourceId)
    const firstSource=!seenSource.has(sourceId)&&Boolean(sourceId)
    if(firstSource)seenSource.add(sourceId)
    return [
      exportCell(record.date),exportCell(record.formType),exportCell(record.id),
      exportCell(record.shift),exportCell(record.name),exportCell(record.unit),
      exportCell(record.noUnit),works.length,exportCell(work.woNumber),
      exportCell(work.dailyPlanId),exportCell(work.monthlyPlanLineId),exportCell(work.pid),
      exportCell(work.description||work.activity),exportCell(work.operationCode),
      exportCell(work.coaCode),exportCell(work.plannedShift),exportCell(work.dailyShift),
      exportCell(work.workId),sourceIndex===0?work.areaHa:0,
      workIndex===0&&sourceIndex===0?1:0,
      exportCell(sourceId),exportCell(item?.material),
      firstSource?item?.quantity||0:0,exportNumber(quantity),exportCell(item?.unit)
    ]
   })
  })
 })
}

function recordSearchText(record:QcRecord){const direct=Object.entries(record).filter(([key,value])=>!/photo|base64/i.test(key)&&(typeof value==='string'||typeof value==='number'||typeof value==='boolean')).map(([,value])=>String(value));const nested=[...(Array.isArray(record.pengisianList)?record.pengisianList:[]),...(Array.isArray(record.holdIntervals)?record.holdIntervals:[]),...(Array.isArray(record.paddockWorks)?record.paddockWorks:[]),...(Array.isArray(record.multiMaterialSources)?record.multiMaterialSources:[])].flatMap(item=>Object.entries(item as Record<string,unknown>).filter(([key,value])=>!/photo|base64/i.test(key)&&(typeof value==='string'||typeof value==='number'||typeof value==='boolean')).map(([,value])=>String(value)));return[...direct,...nested].join(' ').toLowerCase()}

function Records({records,user,loading,preset,recordsScope,activeRange,todayWit,onChangeScope,onRefresh,onFinalize,onUnfinalize,onRetry,onRetrySave,onEdit,onDelete}:{records:QcRecord[];user:User;loading:boolean;preset:RecordPreset;recordsScope:QcRecordsScope;activeRange:QcDateRange;todayWit:string;onChangeScope:(next:QcRecordsScope)=>void;onRefresh:()=>void;onFinalize:(record:QcRecord)=>void;onUnfinalize:(record:QcRecord)=>void;onRetry:(record:QcRecord)=>void;onRetrySave:(record:QcRecord)=>void;onEdit:(record:QcRecord)=>void;onDelete:(record:QcRecord)=>void}){const[query,setQuery]=useState(''),debouncedQuery=useDebouncedValue(query),[type,setType]=useState<'all'|'spray'|'fertilizer'>('all'),[date,setDate]=useState(''),[mandor,setMandor]=useState(''),[saveType,setSaveType]=useState('all'),[reportRecord,setReportRecord]=useState<QcRecord|null>(null),[historicalRecord,setHistoricalRecord]=useState<QcRecord|null>(null),[exporting,setExporting]=useState(false);useEffect(()=>{setQuery(preset.query||'');setType(preset.type||'all');setDate(preset.date||'');setMandor(preset.mandor||'');setSaveType(preset.saveType||'all')},[preset]);const mandors=useMemo(()=>[...new Set(records.map(r=>String(r.name||'')).filter(Boolean))].sort(),[records]),searchable=useMemo(()=>records.map(record=>({record,text:recordSearchText(record)})),[records]),filtered=useMemo(()=>{const needle=debouncedQuery.trim().toLowerCase();return searchable.filter(({record,text})=>{if(type!=='all'&&record.formType!==type)return false;if(date&&record.date!==date)return false;if(mandor&&String(record.name||'')!==mandor)return false;if(saveType==='uploaded'&&record.saveType!=='uploaded')return false;if(saveType==='pending'&&record.saveType==='uploaded')return false;return!needle||text.includes(needle)}).map(({record})=>record)},[searchable,debouncedQuery,type,date,mandor,saveType]);const pager=useProgressiveRows(filtered,{sortComparator:(a,b)=>String(b.createdAt||b.date||'').localeCompare(String(a.createdAt||a.date||'')),sortDirection:'desc',getId:r=>r.id,resetKey:`${debouncedQuery}|${type}|${date}|${mandor}|${saveType}`});const visibleRecords=pager.visibleRows;async function exportExcel(){setExporting(true);try{const XLSX=await import('xlsx'),sprayRows=buildSprayExportRows(filtered),fertRows=buildFertilizerExportRows(filtered),spraySheet=XLSX.utils.aoa_to_sheet([Array.from(SPRAY_EXPORT_HEADERS),...sprayRows]),fertSheet=XLSX.utils.aoa_to_sheet([Array.from(FERTILIZER_EXPORT_HEADERS),...fertRows]),multiRows=buildMultiPaddockExportRows(filtered),workbook=XLSX.utils.book_new();const widths=(headers:readonly string[])=>headers.map(header=>({wch:/Catatan|Noted|Foto QC|Record ID/i.test(header)?34:/Name|Paddock|Activity|Deskripsi|Pesticide|Jenis Pupuk/i.test(header)?22:Math.min(18,Math.max(10,header.length+2))}));spraySheet['!cols']=widths(SPRAY_EXPORT_HEADERS);fertSheet['!cols']=widths(FERTILIZER_EXPORT_HEADERS);spraySheet['!autofilter']={ref:`A1:${XLSX.utils.encode_col(SPRAY_EXPORT_HEADERS.length-1)}${Math.max(1,sprayRows.length+1)}`};fertSheet['!autofilter']={ref:`A1:${XLSX.utils.encode_col(FERTILIZER_EXPORT_HEADERS.length-1)}${Math.max(1,fertRows.length+1)}`};XLSX.utils.book_append_sheet(workbook,spraySheet,'Form QC Spray');XLSX.utils.book_append_sheet(workbook,fertSheet,'Form QC Fertilizer');if(multiRows.length){const sheet=XLSX.utils.aoa_to_sheet([Array.from(MULTI_PADDOCK_EXPORT_HEADERS),...multiRows]);sheet['!cols']=widths(MULTI_PADDOCK_EXPORT_HEADERS);XLSX.utils.book_append_sheet(workbook,sheet,'QC Multi-Paddock')}const fileName=`Application_QC_Form_${new Date().toISOString().slice(0,10)}.xlsx`;XLSX.writeFile(workbook,fileName);const workbookBytes=XLSX.write(workbook,{type:'array',bookType:'xlsx'}) as ArrayBuffer;const[{logExcelExchangeAudit},{archiveExcelToPrivateStorage}]=await Promise.all([import('./excelExchange'),import('./qcExcelStorageClient')]);const archived=await archiveExcelToPrivateStorage({direction:'export',pageKey:'data_qc',formatVersion:'v1',fileName,bytes:workbookBytes});await logExcelExchangeAudit({user,modul:'data_qc',jenis:'ekspor',berkas:fileName,versiFormat:'v1',jumlahBaris:sprayRows.length+fertRows.length,jumlahGagal:0,status:'BERHASIL',berkasStoragePath:archived?.objectPath,storageBucket:archived?.bucket})}finally{setExporting(false)}}function sessionSize(record:QcRecord){return records.filter(item=>(record.formType==='fertilizer'?sameFertilizerSession(record,item):sameSpraySession(record,item))).length}function pendingSessionSize(record:QcRecord){return records.filter(item=>(record.formType==='fertilizer'?sameFertilizerSession(record,item):sameSpraySession(record,item))&&canFinalize(user,item)).length}

  const columns: TableColumnsType<QcRecord> = [
    { key: 'date', title: 'Tanggal', dataIndex: 'date', width: 108 },
    { key: 'kind', title: 'Jenis', width: 148, render: (_, record) => {
      const size = sessionSize(record)
      const isSpray = record.formType === 'spray'
      return <>
        <span className={`qc-type-pill ${isSpray ? 'is-spray' : 'is-fertilizer'}`}>
          {isSpray ? 'Spraying' : 'Fertilizer'}
        </span>
        {size > 1 && <span className="qc-type-unit-chip">{size} unit</span>}
      </>
    } },
    { key: 'paddock', title: 'Paddock / Unit', render: (_, record) => {
      const paddock = record.multiPaddockMode
        ? record.paddockWorks?.map(work => work.pid).join(', ') || 'Multi-Paddock'
        : record.paddock
      return <>{paddock}{record.noUnit ? ` / ${String(record.noUnit)}` : ''}</>
    } },
    { key: 'activity', title: 'Activity', render: (_, record) => String(record.activity || '-') },
    { key: 'mandor', title: 'Mandor', render: (_, record) => record.name || '-' },
    { key: 'status', title: 'Simpan', render: (_, record) => <div className="status-stack">
      <UploadStatusPill record={record} />
      <small>{uploadStatusInfo(record).detail}</small>
    </div> },
    { key: 'actions', title: 'Aksi', width: 235, render: (_, record) => {
      const editable = record.formType === 'spray' ? canEditSpray(user, record) : canEditFertilizer(user, record)
      const canUpload = canFinalize(user, record)
      const pendingSize = canUpload ? pendingSessionSize(record) : 0
      const uploadInfo = uploadStatusInfo(record)
      const historicalFirestoreCheck = !isOperationalQcId(record.id)
      const canRevertFinal = record.saveType === 'uploaded' && isOperationalQcId(record.id) && canModifyFinalRecord(user)
      return <div className="row-actions">
        {editable && <Button size="small" onClick={() => onEdit(record)}>{record.saveType === 'uploaded' ? 'Koreksi' : 'Edit Session'}</Button>}
        {(!editable || user.role==='owner'&&record.multiPaddockMode) && canCorrectOperationalQc(user, record) && <Button size="small" disabled={loading}
          onClick={() => setHistoricalRecord(record)}>{record.multiPaddockMode ? 'Edit per Paddock' : 'Edit Laporan'}</Button>}
        {canCorrectHistoricalQc(user, record) && <Button size="small" disabled={loading || historicalRecord !== null}
          onClick={() => setHistoricalRecord(record)}>Koreksi Historis</Button>}
        <Button size="small" onClick={() => setReportRecord(record)}>Laporan</Button>
        {canUpload && <Button size="small" type="primary" disabled={loading} onClick={() => onFinalize(record)}>
          {pendingSize > 1 ? `Upload ${pendingSize} Unit` : 'Upload'}
        </Button>}
        {canRevertFinal && <Button size="small" disabled={loading} onClick={() => onUnfinalize(record)}>Batal Final</Button>}
        {record.firestoreSaveState === 'queued' && <Button size="small" disabled={loading}
          title={historicalFirestoreCheck ? 'Pemeriksaan hanya membaca Firestore; migrasi QC lama memerlukan verifikasi riwayat.' : 'Ulang sinkronisasi dan periksa konfirmasi Firestore'}
          onClick={() => onRetrySave(record)}>{historicalFirestoreCheck ? 'Periksa Firestore' : 'Sinkronisasi QC'}</Button>}
        {(uploadInfo.state === 'failed' || uploadInfo.state === 'queued') && record.firestoreSaveState !== 'queued' &&
          <Button size="small" disabled={loading} onClick={() => historicalFirestoreCheck ? onRetrySave(record) : onRetry(record)}>{historicalFirestoreCheck ? 'Periksa Firestore' : 'Coba Lagi'}</Button>}
        {canArchiveQc(user, record) &&
          <Button size="small" danger disabled={loading} onClick={() => onDelete(record)}>Hapus</Button>}
      </div>
    } },
  ]
  const labeledColumns = columns.map(column => ({
    ...column,
    onCell: () => ({ className: 'qc-record-cell', 'data-label': column.title }),
  }))
  const kpiUploaded = records.filter(r => r.saveType === 'uploaded').length
  const kpiPending = records.length - kpiUploaded
  const kpiSpray = records.filter(r => r.formType === 'spray').length
  const kpiFert = records.filter(r => r.formType === 'fertilizer').length

  return <section className="qc-records-page">
    <div className="section-head qc-records-head">
      <div className="qc-entry-heading-main">
        <div className="qc-entry-eyebrow-row">
          <span className="qc-entry-eyebrow">Form QC · Monitoring</span>
        </div>
        <Typography.Title level={2}>Data QC</Typography.Title>
      </div>
      <YinYangRefreshButton busy={loading} label="Refresh" className="qc-refresh-button" onClick={onRefresh}/>
    </div>
    <div className="qc-records-kpi-strip" role="region" aria-label="Ringkasan cepat Data QC">
      <button type="button" className={`qc-records-kpi-card${type === 'all' && saveType === 'all' ? ' is-active' : ''}`}
        onClick={() => { setType('all'); setSaveType('all') }}>
        <small>Total Data QC</small>
        <strong>{records.length.toLocaleString('id-ID')}</strong>
        <span>Tampilkan semua →</span>
      </button>
      <button type="button" className={`qc-records-kpi-card${saveType === 'uploaded' ? ' is-active' : ''}`}
        onClick={() => setSaveType(prev => prev === 'uploaded' ? 'all' : 'uploaded')}>
        <small>Final / Uploaded</small>
        <strong>{kpiUploaded.toLocaleString('id-ID')}</strong>
        <span>Filter data final →</span>
      </button>
      <button type="button" className={`qc-records-kpi-card${saveType === 'pending' ? ' is-active' : ''}`}
        onClick={() => setSaveType(prev => prev === 'pending' ? 'all' : 'pending')}>
        <small>Draft / Antrean</small>
        <strong>{kpiPending.toLocaleString('id-ID')}</strong>
        <span>Filter belum final →</span>
      </button>
      <button type="button" className={`qc-records-kpi-card${type !== 'all' ? ' is-active' : ''}`}
        onClick={() => setType(prev => prev === 'all' ? 'spray' : prev === 'spray' ? 'fertilizer' : 'all')}>
        <small>Spraying / Fertilizer</small>
        <strong>{kpiSpray} / {kpiFert}</strong>
        <span>{type === 'all' ? 'Klik untuk filter jenis →' : `Aktif: ${type === 'spray' ? 'Spraying' : 'Fertilizer'}`}</span>
      </button>
    </div>
    {historicalRecord&&(canCorrectHistoricalQc(user,historicalRecord)||canCorrectOperationalQc(user,historicalRecord))&&<NativeHistoricalQcCorrection
      key={user.firebaseUid+'|'+historicalRecord.id} record={historicalRecord} user={user}
      operational={canCorrectOperationalQc(user,historicalRecord)} onClose={()=>setHistoricalRecord(null)} onSaved={onRefresh}/>}
    <div className="qc-records-scope-bar" role="region" aria-label="Rentang waktu data Form QC">
      <div className="qc-scope-info">
        <span className="qc-scope-badge">Rentang data</span>
        <strong>{formatQcScopeLabel(recordsScope, activeRange)}</strong>
        {recordsScope.mode !== 'all' && <small>· hemat kuota baca Firestore</small>}
      </div>
      <div className="qc-scope-controls">
        <button
          type="button"
          className={`qc-scope-pill-btn${recordsScope.mode === '30d' ? ' is-active' : ''}`}
          aria-pressed={recordsScope.mode === '30d'}
          onClick={() => onChangeScope({ mode: '30d' })}
        >
          30 Hari
        </button>
        <input
          type="month"
          aria-label="Pilih bulan data QC"
          className={`qc-scope-month-input${recordsScope.mode === 'month' ? ' is-active' : ''}`}
          value={recordsScope.mode === 'month' ? recordsScope.monthKey : todayWit.slice(0, 7)}
          onChange={e => {
            const val = e.target.value
            if (/^\d{4}-\d{2}$/.test(val)) onChangeScope({ mode: 'month', monthKey: val })
          }}
        />
        <button
          type="button"
          className={`qc-scope-pill-btn${recordsScope.mode === 'all' ? ' is-active' : ''}`}
          aria-pressed={recordsScope.mode === 'all'}
          title="Memuat seluruh riwayat QC dari Firestore (menggunakan lebih banyak kuota baca)"
          onClick={() => onChangeScope({ mode: 'all' })}
        >
          Semua Riwayat
        </button>
      </div>
      {date && isDateOutsideQcRange(date, activeRange) && (
        <button
          type="button"
          className="qc-scope-jump-btn"
          onClick={() => onChangeScope({ mode: 'month', monthKey: date.slice(0, 7) })}
        >
          Tanggal {date} di luar rentang aktif · Muat bulan {date.slice(0, 7)}
        </button>
      )}
    </div>
    <div role="group" aria-label="Filter Data QC" className="record-filters qc-record-filters">
      <Input aria-label="Cari Data QC" placeholder="Cari seluruh data: paddock, unit, activity, bahan, catatan…" value={query} onChange={e=>setQuery(e.target.value)}/>
      <select aria-label="Jenis form" value={type} onChange={e=>setType(e.target.value as typeof type)}>
        <option value="all">Semua jenis</option><option value="spray">Spraying</option><option value="fertilizer">Fertilizer</option>
      </select>
      <Input type="date" aria-label="Tanggal" value={date} onChange={e=>setDate(e.target.value)}/>
      <select aria-label="Mandor" value={mandor} onChange={e=>setMandor(e.target.value)}>
        <option value="">Semua mandor</option>{mandors.map(x=><option key={x}>{x}</option>)}
      </select>
      <select aria-label="Status simpan" value={saveType} onChange={e=>setSaveType(e.target.value)}>
        <option value="all">Semua status simpan</option><option value="uploaded">Uploaded</option><option value="pending">Draft / queue</option>
      </select>
      <Button onClick={()=>{setQuery('');setType('all');setDate('');setMandor('');setSaveType('all')}}>Reset Filter</Button>
    </div>
    <div className="record-list-toolbar">
      <div aria-live="polite">
        <strong>{filtered.length.toLocaleString('id-ID')} data cocok</strong>
        {pager.hasMore && <span>Menampilkan {visibleRecords.length} terbaru</span>}
      </div>
      <div className="row-actions">
        <Button type="primary" disabled={exporting||!filtered.length} onClick={()=>void exportExcel()}>
          {exporting?'Membuat Excel…':'Export Excel QC'}
        </Button>
      </div>
    </div>
    <div className="qc-records-table">
      {loading && !records.length ? (
        <div className="table-wrap"><table><thead><tr><th>Tanggal</th><th>Jenis</th><th>Paddock / Unit</th><th>Activity</th><th>Mandor</th><th>Simpan</th><th>Aksi</th></tr></thead><tbody><TableSkeletonRows columns={7} label="Memuat Data QC…" /></tbody></table></div>
      ) : (
        <Suspense fallback={<div className="table-wrap"><table><tbody><TableSkeletonRows columns={7} label="Memuat tabel Data QC…" /></tbody></table></div>}>
          <QcRecordsTable columns={labeledColumns} dataSource={visibleRecords} rowKey="id" size="small"
            pagination={false} locale={{ emptyText: 'Belum ada data yang cocok.' }} />
        </Suspense>
      )}
    </div>
    <TablePaginationFooter
      visibleCount={pager.visibleCount}
      totalCount={pager.totalCount}
      hasMore={pager.hasMore}
      loading={loading}
      itemLabel="rekaman QC"
      onLoadMore={pager.loadMore}
    />
    {reportRecord&&<RecordReport record={reportRecord} onClose={()=>setReportRecord(null)}/>}
  </section>
}
const value=(v:unknown,unit='')=>v===undefined||v===null||v===''?'-':`${String(v)}${unit}`
function driveImageUrl(url:string){if(!url)return'';if(url.startsWith('data:image/'))return url;const match=url.match(/\/d\/([a-zA-Z0-9_-]+)/)||url.match(/[?&]id=([a-zA-Z0-9_-]+)/);return match?`https://drive.google.com/thumbnail?id=${match[1]}&sz=w1200`:url}
function RecordReport({record,onClose}:{record:QcRecord;onClose:()=>void}){const[busy,setBusy]=useState(false),safeName=`QC_${record.formType}_${record.date}_${record.paddock}`.replace(/[^a-z0-9_-]/gi,'_'),holds=Array.isArray(record.holdIntervals)?record.holdIntervals:[],fills=Array.isArray(record.pengisianList)&&record.pengisianList.length?record.pengisianList as Array<Record<string,unknown>>:record.formType==='fertilizer'&&(record.jenisPupuk||record.jumlah||record.hasilKerja)?[record as unknown as Record<string,unknown>]:[],downtime=Array.isArray(record.downtimeList)?record.downtimeList as Array<Record<string,unknown>>:[],fertDoses=fills.map(f=>Number(f.dosisAktual)||((Number(f.hasilKerja)||0)>0?(Number(f.jumlah)||0)/(Number(f.hasilKerja)||0):0)).filter(v=>v>0),fertAvg=Number(record.averageActualDosage)||(fertDoses.length?fertDoses.reduce((s,v)=>s+v,0)/fertDoses.length:0),fertKg=fills.reduce((s,f)=>s+(Number(f.jumlah)||0),0),fertHa=fills.reduce((s,f)=>s+(Number(f.hasilKerja)||0),0),fertWeighted=Number(record.weightedActualDosage)||(fertHa>0?fertKg/fertHa:0)
 const common:Array<[string,string]>=[['Tanggal',value(record.date)],['Shift',value(record.shift)],['Status Simpan',uploadStatusInfo(record).label],['Mandor',value(record.name)],['Asisten',value(record.nameOfAssistan)],['Paddock',record.multiPaddockMode?'Multi-Paddock ('+(record.paddockWorks?.length||0)+' PID)':value(record.paddock)],...(record.multiPaddockMode?[['Total Luas Fisik',value(record.actualAreaHa,' Ha')] as [string,string]]:[]),['Activity',value(record.activity)],['Type',value(record.type)],['Unit',value(record.unit)],['No. Unit',value(record.noUnit)],['Record ID',record.id]]
 const spray:Array<[string,string]>=[['Daily Plan ID (Sumber)',value(record.dailyPlanId)],['Monthly Plan ID (Sumber)',value(record.monthlyPlanLineId)],['Target Daily Plan',value(record.plannedDailyAreaHa,' Ha')],['Jam Mulai',value(record.startTime)],['Jam Selesai',value(record.endTime)],['Variety',value(record.variety)],['Luas Aktual',value(record.area,' Ha')],['Dropper',value(record.dropper)],['Nozzle',value(record.nozzle)],['Droplet Size',value(record.dropletSize,' µm')],['Height',value(record.height,' m')],['Row Spacing',value(record.rowSpacing,' m')],['Speed',value(record.speed,' km/jam')],['Deskripsi',value(record.deskripsi)],['Water Rate',value(record.waterRate,' L/Ha')],['Water Quality',value(record.waterQuality)],['Actual Usage Air',value(record.actualUsage,' L')],['Wind Speed',value(record.windSpeed,' km/jam')],['Temperature',value(record.temperature,' °C')],['Humidity',value(record.humidity,' %')],['Delta T',value(record.deltaT,' °C')],['Weather',value(record.weatherCondition)],['Working',value(record.workingDurationMinutes,' menit')],['Total HOLD',value(record.holdTotalMinutes,' menit')],['Working Efektif',value(record.effectiveWorkingMinutes,' menit')],['Produktivitas Efektif',value(record.productivityHaPerHour,' Ha/Jam')],['Adjuvant',value(record.adjuvant)],['Dosis Adjuvant',value(record.adjuvantDosage,' mL/L')],['Estimasi Adjuvant',value(record.estUsageAdjuvant,' L')],['Aktual Adjuvant',value(record.actUsageAdjuvant,' L')],['Catatan',value(record.noted)]]
 for(let i=1;i<=4;i++){spray.push([`Pesticide ${i}`,value(record[`pesticide${i}`])],[`Dosis Pesticide ${i}`,value(record[`dosage${i}`])],[`Estimasi Pesticide ${i}`,value(record[`estUsagePesticide${i}`])],[`Aktual Pesticide ${i}`,value(record[`actUsagePesticide${i}`])])}
 const fert:Array<[string,string]>=[['Daily Plan ID (Sumber)',value(record.dailyPlanId)],['Monthly Plan ID (Sumber)',value(record.monthlyPlanLineId)],['Target Daily Plan',value(record.plannedDailyAreaHa,' Ha')],['Jumlah Aplikasi',fills.length?`${Number(fertHa.toFixed(2))} Ha`:'-'],['Total Pupuk',fills.length?`${Number(fertKg.toFixed(2))} Kg`:'-'],['Status',value(record.status)],['Jam Mulai',value(record.startTime)],['Jam Selesai',value(record.endTime)],['Total Working',value(record.workingDurationMinutes,' menit')],['Total HOLD',value(record.holdTotalMinutes,' menit')],['Working Efektif',value(record.effectiveWorkingMinutes,' menit')],['Produktivitas Aplikasi',value(record.productivityHaPerHour,' Ha/Jam')],['Rata-rata Dosis Aktual',fertAvg?`${fertAvg.toFixed(2)} Kg/Ha`:'-'],['Dosis Total/Ha (aplikasi)',fertWeighted?`${fertWeighted.toFixed(2)} Kg/Ha`:'-'],['Catatan',value(record.catatan||record.noted)]];const rows=[...common,...(record.formType==='spray'?spray:fert)]
 const privatePhotos=useOperationalReportPhotos(record),[exportError,setExportError]=useState(''),operational=record.id.startsWith('qc-v2-')
 const mainPhoto=privatePhotos.photos.main||(!operational?driveImageUrl(String(record.photoBase64||record.photoDriveUrl||'')):'')
 const scanPhoto=privatePhotos.photos.scan||(!operational?driveImageUrl(String(record.scanReportPhotoBase64||record.scanReportDriveUrl||'')):'')
 const holdPhoto=(h:{holdId?:unknown;photoBase64?:unknown;photoDriveUrl?:unknown})=>privatePhotos.photos['hold_'+String(h.holdId||'')]||(!operational?driveImageUrl(String(h.photoBase64||h.photoDriveUrl||'')):'')
 const renderRetentionBadge=(slot:string)=>{const b=getPhotoRetentionBadge(record,slot);return b?<div className={`prd-photo-retention-badge prd-photo-retention-badge--${b.state}`}>{b.label}</div>:null}
 useEffect(()=>{const previous=document.body.style.overflow;document.body.style.overflow='hidden';const handleKey=(event:KeyboardEvent)=>{if(event.key==='Escape')onClose()};document.addEventListener('keydown',handleKey);return()=>{document.body.style.overflow=previous;document.removeEventListener('keydown',handleKey)}},[onClose])

 // Export from the stable desktop report geometry, even when previewing on mobile.
 // The visible report is never mutated beyond the temporary capture class.
 async function canvas(){
  const el=document.getElementById('record-report-sheet')
  if(!el)throw new Error('Laporan tidak ditemukan')
  if(privatePhotos.status!=='ready')throw Error('Tunggu seluruh foto selesai dimuat.')
  await Promise.all(Array.from(el.querySelectorAll('img')).map(async img=>{
   await img.decode()
   if(!img.naturalWidth)throw Error('Foto laporan gagal dimuat.')
  }))
  const mod=await import('html2canvas')
  el.classList.add('report-export-capture')
  try{
   await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())))
   const root=el.getBoundingClientRect()
   if(root.height<=0)throw new Error('Layout laporan tidak valid.')
   // Protection uses actual capture-layout coordinates. Each transparent field
   // frame and complete photo section must stay on ONE PDF page.
   const blocks:Array<{top:number;bottom:number}>=[]
   const protect=(element:Element|null)=>{
    if(!element)return
    const bounds=element.getBoundingClientRect()
    if(bounds.height>0)blocks.push({top:bounds.top-root.top,bottom:bounds.bottom-root.top})
   }
   protect(el.querySelector('.report-title'))
   const fields=Array.from(el.querySelectorAll('.report-grid > div'))
   for(let i=0;i<fields.length;i+=2){
    const first=fields[i]?.getBoundingClientRect()
    const second=fields[i+1]?.getBoundingClientRect()
    if(!first)continue
    blocks.push({top:Math.min(first.top,second?.top??first.top)-root.top,
     bottom:Math.max(first.bottom,second?.bottom??first.bottom)-root.top})
   }
   for(const section of el.querySelectorAll('.report-section')){
    // A normal-height section moves in its entirety to the next page.
    // If an exceptionally long section exceeds one A4 page, its rows,
    // paragraphs and individual HOLD/photo frames still get protection.
    protect(section)
    for(const item of section.querySelectorAll('h3,p,.report-hold-item,.report-table tr,img.report-photo'))protect(item)
   }
   protect(el.querySelector('.report-footer'))
   const image=await mod.default(el,{scale:2,backgroundColor:'#ffffff',useCORS:true,allowTaint:false,logging:false})
   const scale=image.height/root.height
   const protectedRanges=blocks.map(range=>({
    top:Math.max(0,Math.floor(range.top*scale)-3),
    bottom:Math.min(image.height,Math.ceil(range.bottom*scale)+3)
   }))
   return {image,protectedRanges}
  }finally{el.classList.remove('report-export-capture')}
 }
 async function jpg(){
  setBusy(true);setExportError('')
  try{
   const {image}=await canvas(),a=document.createElement('a')
   a.href=image.toDataURL('image/jpeg',.92)
   a.download=`${safeName}.jpg`
   a.click()
  }catch(e){setExportError(e instanceof Error?e.message:'Ekspor laporan gagal.')}
  finally{setBusy(false)}
 }

 async function pdf(){
  setBusy(true);setExportError('')
  try{
   if(privatePhotos.status!=='ready')throw Error('Tunggu seluruh foto selesai dimuat.')
   const sheet=document.getElementById('record-report-sheet')
   if(!sheet)throw Error('Laporan QC tidak ditemukan.')
   await printQcReportA4(sheet,`${safeName}.pdf`)
  }catch(e){setExportError(e instanceof Error?e.message:'Pratinjau cetak PDF gagal.')}
  finally{setBusy(false)}
 }
 const modal=<div className="report-backdrop" role="dialog" aria-modal="true" onMouseDown={event=>{if(event.target===event.currentTarget)onClose()}}><div className="report-dialog" onMouseDown={event=>event.stopPropagation()}><div className="report-toolbar"><strong>Preview Laporan QC Lengkap</strong><div className="row-actions report-toolbar-actions"><button className="report-action-button" disabled={busy||privatePhotos.status!=='ready'} onClick={()=>void jpg()}>JPG</button><button className="primary report-action-button" disabled={busy||privatePhotos.status!=='ready'} title="Buka dialog cetak A4 lalu pilih Simpan sebagai PDF" onClick={()=>void pdf()}>Cetak / PDF</button><button className="report-close-button" onClick={onClose}>Tutup</button></div></div>{exportError&&<p role="alert">{exportError}</p>}{privatePhotos.status==='loading'&&<p>Memuat dan memverifikasi foto private…</p>}{privatePhotos.status==='error'&&<p role="alert">{privatePhotos.message} Tutup dan buka kembali laporan untuk mencoba ulang.</p>}<article id="record-report-sheet" className="report-sheet"><div className="report-title"><div><small>PT. GLOBAL PAPUA ABADI</small><h2>Laporan Quality Control</h2><p>{record.date} • {record.multiPaddockMode?'Multi-Paddock ('+(record.paddockWorks?.length||0)+' PID)':record.paddock}</p></div><strong>{record.formType==='spray'?'SPRAYING':'FERTILIZER'}</strong></div><div className="report-grid">{rows.map(([k,v])=><div key={k}><span>{k}</span><strong>{v}</strong></div>)}</div>{record.multiPaddockMode&&Boolean(record.paddockWorks?.length)&&<div className="report-section">
 <h3>Rincian Multi-Paddock · {record.paddockWorks?.length} WO/PID</h3>
 <p className="muted">Satu QC induk untuk unit, waktu kerja, HOLD dan foto. Actual disimpan per WO/Daily ID. Luas tidak dihitung berulang ketika material berbeda.</p>
 <div className="report-table"><table>
   <thead><tr><th>#</th><th>WO / Daily ID</th><th>PID</th><th>Operation / CoA</th><th>Luas Actual</th><th>Alokasi Material</th></tr></thead>
   <tbody>{record.paddockWorks?.map((work,i)=><tr key={work.workId}>
    <td>{i+1}</td><td>{work.woNumber}<small>{work.dailyPlanId}</small></td>
    <td>{work.pid}</td><td>{work.operationCode||'-'}<small>{work.coaCode||'-'}</small></td>
    <td>{Number(work.areaHa).toLocaleString('id-ID')} Ha</td>
    <td>{Object.entries(work.materialAllocations||{}).filter(([,q])=>Number(q)>0)
      .map(([sourceId,q])=>{const material=record.multiMaterialSources?.find(m=>m.id===sourceId)
        return (material?.material||sourceId)+': '+Number(q).toLocaleString('id-ID')+' '+(material?.unit||'')
      }).join(' · ')||'-'}</td>
   </tr>)}</tbody>
 </table></div>
 </div>}{record.formType==='fertilizer'&&<div className="report-section"><h3>Detail Pengisian</h3><p className="muted">Jumlah aplikasi adalah penjumlahan luas pengisian per pupuk, bukan luas fisik lahan atau progress Daily Plan.</p><div className="report-table"><table><thead><tr><th>#</th><th>Pupuk</th><th>Dosis Target</th><th>Hose</th><th>Jumlah</th><th>Hasil</th><th>Dosis Aktual</th><th>Perataan</th></tr></thead><tbody>{fills.map((f,i)=><tr key={i}><td>{String(f.pengisianKe||i+1)}</td><td>{value(f.jenisPupuk)}</td><td>{value(f.dosis,' Kg/Ha')}</td><td>{value(f.statusHose)}</td><td>{value(f.jumlah,' Kg')}</td><td>{value(f.hasilKerja,' Ha')}</td><td>{value(f.dosisAktual,' Kg/Ha')}</td><td>{value(f.pemerataanPupuk)}</td></tr>)}</tbody></table></div></div>}{record.formType==='fertilizer'&&downtime.length>0&&<div className="report-section report-issue"><h3>Issue / Downtime</h3>{downtime.map((d,i)=><p key={i}><strong>Issue {i+1}</strong> • {value(d.start)}–{value(d.end)} • {value(d.issue)}{d.note?` • ${String(d.note)}`:''}</p>)}</div>}{record.formType==='fertilizer'&&holds.some(h=>Boolean(holdPhoto(h)))&&<div className="report-section report-issue"><h3>Foto HOLD / Downtime</h3>{holds.map((h,i)=>holdPhoto(h)?<div className="report-hold-item" key={h.holdId||i}><p><strong>HOLD {i+1}</strong> • {h.start||'-'}–{h.end||'-'} • {h.reason||'-'}</p><img className="report-photo hold-photo" crossOrigin="anonymous" src={holdPhoto(h)} alt={`Foto HOLD ${i+1}`}/>{renderRetentionBadge('hold_'+String(h.holdId||''))}</div>:null)}</div>}{record.formType==='spray'&&holds.length>0&&<div className="report-section report-issue"><h3>HOLD / Issue</h3>{holds.map((h,i)=><div className="report-hold-item" key={i}><p><strong>HOLD {i+1}</strong> • {h.start||'-'}–{h.end||'-'} • {h.reason||'-'} {h.note?`• ${h.note}`:''} {h.windSpeed?`• Angin ${h.windSpeed} km/jam`:''}</p>{holdPhoto(h)&&<><img className="report-photo hold-photo" crossOrigin="anonymous" src={holdPhoto(h)} alt={`Foto HOLD ${i+1}`}/>{renderRetentionBadge('hold_'+String(h.holdId||''))}</>}</div>)}</div>}<div className="report-section"><h3>Lampiran Foto QC</h3>{mainPhoto?<><img className="report-photo" crossOrigin="anonymous" src={mainPhoto} alt="Foto QC"/>{renderRetentionBadge('main')}</>:<p className="muted">{operational&&privatePhotos.status==='loading'?'Memuat foto utama dari Supabase…':operational&&privatePhotos.status==='error'?'Foto utama belum dapat ditampilkan.':'Tidak ada foto utama pada record ini.'}</p>}</div>{scanPhoto&&<div className="report-section"><h3>Scan Report (Historis)</h3><img className="report-photo" crossOrigin="anonymous" src={scanPhoto} alt="Scan Report"/>{renderRetentionBadge('scan')}</div>}{operational&&Object.entries(privatePhotos.photos).filter(([slot])=>slot.startsWith('hold_')&&!holds.some(h=>'hold_'+h.holdId===slot)).map(([slot,src])=><div key={slot} className="report-section"><h3>Foto HOLD / Downtime</h3><img className="report-photo" src={src} alt="Foto HOLD"/>{renderRetentionBadge(slot)}</div>)}{!operational&&<QcSupabasePhotoViewer recordId={record.id}/>}<div className="report-footer">Dibuat dari QC Form Web • {new Date().toLocaleString('id-ID')}</div></article></div></div>;return createPortal(modal,document.body)}
function ReadOnlyNotice({title}:{title:string}){return <section className="panel"><div className="eyebrow">HAK AKSES</div><h2>{title}</h2><p className="muted">Akun ini memiliki akses hanya lihat. Owner dapat mengubahnya menjadi Edit dari Home → Users & Access.</p></section>}
