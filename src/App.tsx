import { Button, Input, Layout, Menu, Tag, Typography } from 'antd'
import type { TableColumnsType } from 'antd'
import {NativeAccountSettings} from './NativeAccountSettings'
import {QcReleaseInfo} from './qcReleaseInfo'
import {NativeHistoricalQcCorrection,canCorrectHistoricalQc} from './NativeHistoricalQcCorrection'
import {NativeQcArchive,canArchiveQc,archiveQcFromPortal,canManageFertilizerQc} from './NativeQcArchive'
import {nativePortalEnabled} from './qcNativePortalConfig'
import {qcMasterFirestoreEnabled} from './qcMasterDataFirestore'
import {qcFirestoreOnly} from './qcCutover'
import { useOperationalReportPhotos } from './useOperationalReportPhotos'
import { printQcReportA4 } from './qcNativeReportPrint'
import { isOperationalQcId } from './qcOperationalFormBridge'
import {sameQcRevision,preserveConfirmedRecord} from './qcPendingReconciliation'
import { operationalSaveEnabled } from './qcOperationalAdapters'
import { FormEvent, lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { onAuthStateChanged } from 'firebase/auth'
import { getApiUrl, qcApi, setApiUrl } from './api'
import { discardQueuedRecord, queuedRecords, retryQueuedRecord, saveRecordFirestoreFirst, sendOrQueue, verifyQueuedQcOnServer } from './offline'
import { signInFirebaseBridge, signOutFirebaseBridge } from './firebaseAuthBridge'
import { firebaseAuth } from './firebase'
import { subscribeQcRecords } from './firestoreRealtime'
import { removeQcActualFromFirestore } from './firestoreStore'
import SprayForm from './SprayForm'
import FertilizerForm from './FertilizerForm'
import { ActivityLogs } from './AdminPages'
import { canEditAccess, canViewAccess } from './accessControl'
import { hydrateUserAccess } from './userAccess'
import { saveRegistrationRoleIntent } from './registrationRoleIntent'
import { UploadStatusPill, uploadStatusInfo } from './UploadStatus'
import type { MasterData, QcRecord, User } from './types'
import YinYangRefreshButton from './YinYangRefreshButton'
import QcSupabasePhotoViewer from './QcSupabasePhotoViewer'

const OperationalDashboard = lazy(() => import('./OperationalDashboard'))
const QcRecordsTable = lazy(() => import('antd/es/table').then(({ default: Table }) => ({ default: Table<QcRecord> })))

export type QcWorkspaceView='dashboard'|'spray'|'fertilizer'|'records'|'logs'|'settings'
type View=QcWorkspaceView
type RecordPreset={type?:'all'|'spray'|'fertilizer';query?:string;saveType?:string;date?:string;mandor?:string}
const TOKEN_KEY='qc_token',USER_KEY='qc_user',MASTER_KEY='qc_master_react'
function storedValue(key:string){return sessionStorage.getItem(key)||localStorage.getItem(key)||''}
function readToken(){return storedValue(TOKEN_KEY)}
function readUser():User|null{try{return JSON.parse(storedValue(USER_KEY)||'null')as User|null}catch{return null}}
function persistSession(token:string,user:User){sessionStorage.setItem(TOKEN_KEY,token);sessionStorage.setItem(USER_KEY,JSON.stringify(user));localStorage.setItem(TOKEN_KEY,token);localStorage.setItem(USER_KEY,JSON.stringify(user))}
function clearPersistedSession(){sessionStorage.removeItem(TOKEN_KEY);sessionStorage.removeItem(USER_KEY);localStorage.removeItem(TOKEN_KEY);localStorage.removeItem(USER_KEY)}
function errorText(error:unknown){return error instanceof Error?error.message:String(error||'')}
function networkFailure(error:unknown){return !navigator.onLine||/failed to fetch|networkerror|network request failed|load failed|jaringan gagal|fetch/i.test(errorText(error))}
function authSessionFailure(error:unknown){return /AUTH_REQUIRED|AUTH_EXPIRED|sesi.*(berakhir|kedaluwarsa|tidak valid)|login kembali|autentikasi.*(gagal|berakhir)/i.test(errorText(error))}
function readMaster():MasterData{if(qcMasterFirestoreEnabled)return {};try{return JSON.parse(localStorage.getItem(MASTER_KEY)||'{}')as MasterData}catch{return{}}}
function canSpray(user:User){return canViewAccess(user,'qc_spraying')}function canFertilizer(user:User){return canViewAccess(user,'qc_fertilizer')}function canDelete(user:User){return canEditAccess(user,'qc_records')}function canLogs(user:User){return canViewAccess(user,'qc_logs')}
function canEditSpray(user:User,record:QcRecord){if(qcFirestoreOnly&&!isOperationalQcId(record.id))return false;if(isOperationalQcId(record.id)&&(!operationalSaveEnabled||!firebaseAuth?.currentUser||record.ownerUid!==firebaseAuth.currentUser.uid||record.firestoreSaveState==='queued'||String(record.saveType).includes('queued')||typeof record.clientRevision!=='string'))return false;if(!canEditAccess(user,'qc_spraying')||record.formType!=='spray'||record.saveType==='upload_queued')return false;return user.role!=='mandor_spraying'||record.inputtedBy===user.username}function canEditFertilizer(user:User,record:QcRecord){if(qcFirestoreOnly&&!isOperationalQcId(record.id))return false;if(isOperationalQcId(record.id)&&(!operationalSaveEnabled||!firebaseAuth?.currentUser||record.ownerUid!==firebaseAuth.currentUser.uid||record.firestoreSaveState==='queued'||String(record.saveType).includes('queued')||typeof record.clientRevision!=='string'))return false;if(!canEditAccess(user,'qc_fertilizer')||record.formType!=='fertilizer'||record.saveType==='upload_queued')return false;return user.role!=='mandor_fertilizer'||record.inputtedBy===user.username}function canFinalize(user:User,record:QcRecord){if(qcFirestoreOnly&&!isOperationalQcId(record.id))return false;if(isOperationalQcId(record.id)&&(!operationalSaveEnabled||!firebaseAuth?.currentUser||record.ownerUid!==firebaseAuth.currentUser.uid))return false;if(record.saveType!=='ready'||record.firestoreSaveState==='queued')return false;if(record.formType==='spray')return canEditAccess(user,'qc_spraying')&&(user.role!=='mandor_spraying'||record.inputtedBy===user.username);return canEditAccess(user,'qc_fertilizer')&&(user.role!=='mandor_fertilizer'||record.inputtedBy===user.username)}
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
export default function App({embedded=false,requestedView,onViewChange}:{embedded?:boolean;requestedView?:QcWorkspaceView;onViewChange?:(view:QcWorkspaceView)=>void}={}){
 const[token,setToken]=useState(()=>readToken()),[user,setUser]=useState<User|null>(()=>readUser()),[records,setRecords]=useState<QcRecord[]>([]),[master,setMaster]=useState<MasterData>(()=>readMaster()),[view,setView]=useState<View>(requestedView||'dashboard'),[editingSprayRecords,setEditingSprayRecords]=useState<QcRecord[]>([]),[editingFertilizerRecords,setEditingFertilizerRecords]=useState<QcRecord[]>([]),[recordPreset,setRecordPreset]=useState<RecordPreset>({}),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[sessionNeedsVerification,setSessionNeedsVerification]=useState(false),[reloginOpen,setReloginOpen]=useState(false),[reloginBusy,setReloginBusy]=useState(false),[firebaseReady,setFirebaseReady]=useState(false),[firebaseConnected,setFirebaseConnected]=useState(Boolean(firebaseAuth?.currentUser)),[firebaseReloginOpen,setFirebaseReloginOpen]=useState(false),[firebaseReloginBusy,setFirebaseReloginBusy]=useState(false)
 useEffect(()=>{if(requestedView)setView(requestedView)},[requestedView])
 useEffect(()=>{if(embedded)onViewChange?.(view)},[view])
 useEffect(()=>{if(token&&user)void refreshSession()},[])
 useEffect(()=>{
  if(!token||!user)return
  // Re-check an interrupted Apps Script session only after the network returns.
  const onReconnect=()=>{void refreshSession()}
  window.addEventListener('online',onReconnect)
  return()=>window.removeEventListener('online',onReconnect)
 },[token,user?.username])
 useEffect(()=>{
  if(!token||!user||!firebaseAuth)return
  let stopRecords:()=>void=()=>{}
  const stopAuth=onAuthStateChanged(firebaseAuth,fbUser=>{
    setFirebaseReady(true);setFirebaseConnected(Boolean(fbUser))
   stopRecords();stopRecords=()=>{}
   if(!fbUser){if(navigator.onLine)void refreshRecords();return}
   stopRecords=subscribeQcRecords(next=>{setRecords(oldRecords=>mergeRealtimeRecords(oldRecords,next));setBusy(false)},state=>{if(!state.connected)void refreshRecords()})
  })
  return()=>{stopRecords();stopAuth()}
 },[token,user?.username])
 useEffect(()=>{
  if(!token||!user)return
  let mounted=true
  const hydrateQueue=async()=>{const pending=await queuedRecords();if(mounted&&pending.length)setRecords(old=>mergeRecordLists(old,pending))}
  const onUploadState=(event:Event)=>{const next=(event as CustomEvent<QcRecord>).detail;if(next?.id)setRecords(old=>mergeRecordLists(old,[next]))}
  window.addEventListener('qc:upload-state',onUploadState as EventListener)
  void hydrateQueue()
  return()=>{mounted=false;window.removeEventListener('qc:upload-state',onUploadState as EventListener)}
 },[token,user?.username])
 async function refreshSession(){
  if(!token||!user)return
  if(!navigator.onLine){
    setMessage('Koneksi terputus. Sesi lokal dipertahankan; Plan yang sudah dicache dan Draft lokal tetap dapat diakses.')
    return
  }
  try{
    const result=await qcApi.me(token)
    if(result.user){
      const hydrated=nativePortalEnabled?result.user:await hydrateUserAccess(result.user)
      setUser(hydrated)
      persistSession(token,hydrated)
    }
    setSessionNeedsVerification(false)
    setReloginOpen(false)
    await refreshMaster()
    if(!firebaseAuth?.currentUser)await refreshRecords()
  }catch(error){
    if(networkFailure(error)){
      setMessage('Jaringan tidak stabil. Sesi tidak dihapus; tunggu koneksi pulih untuk sinkronisasi.')
      return
    }
    if(nativePortalEnabled){
      setMessage('Sesi Firebase belum dapat diverifikasi. Periksa koneksi atau masuk kembali. Antrean lokal tidak dihapus.');return
    }
    if(authSessionFailure(error)){
      // Apps Script tokens expire independently of the persisted Firebase Auth session.
      // Preserve local drafts. Backend/Firestore rules still enforce authorization.
      setSessionNeedsVerification(true)
      setMessage('Sesi Apps Script kedaluwarsa. Data QC dapat tetap dicatat di antrean perangkat; verifikasi ulang hanya diperlukan untuk sinkronisasi Spreadsheet.')
      return
    }
    setMessage(errorText(error)||'Verifikasi sesi belum berhasil. Sesi lokal tetap dipertahankan.')
  }
 }
 async function renewScriptSession(event:FormEvent<HTMLFormElement>){
    event.preventDefault()
    if(!user||!navigator.onLine){setMessage('Koneksi internet diperlukan untuk memperbarui sesi Apps Script.');return}
    const form=event.currentTarget
    const password=String(new FormData(form).get('password')||'')
    setReloginBusy(true)
    try{
      const result=await qcApi.login(user.username,password)
      if(!result.token||!result.user)throw new Error('Respons verifikasi sesi tidak lengkap.')
      if(result.user.username.trim().toLowerCase()!==user.username.trim().toLowerCase())throw new Error('Akun berbeda. Silakan masukkan kata sandi akun yang sedang digunakan.')
      const expectedEmail=String(result.user.email||'').toLowerCase()
      const currentEmail=String(firebaseAuth?.currentUser?.email||'').toLowerCase()
      if(expectedEmail&&currentEmail&&expectedEmail!==currentEmail)throw new Error('Firebase terhubung ke akun lain. Silakan keluar secara normal sebelum berpindah akun.')
      let firebaseWarning=''
      if(expectedEmail&&!firebaseAuth?.currentUser){
        const signed=await signInFirebaseBridge(expectedEmail,password)
        if(!signed)firebaseWarning=' Login Firebase belum berhasil; periksa email dan password Firebase pada akun ini.'
      }
      form.reset()
      saveSession(result.token,{...user,...result.user})
      setReloginOpen(false)
      setMessage('Sesi Apps Script diperbarui. Antrean QC akan mencoba sinkronisasi kembali.'+firebaseWarning)
    }catch(error){setMessage(errorText(error)||'Gagal memperbarui sesi Apps Script.')}finally{setReloginBusy(false)}
  }
  async function recoverFirebase(event:FormEvent<HTMLFormElement>){
    event.preventDefault()
    if(!user?.email){setMessage('Akun QC belum memiliki email Firebase. Minta Owner memeriksa akun Firebase mandor.');return}
    const form=event.currentTarget
    const password=String(new FormData(form).get('password')||'')
    setFirebaseReloginBusy(true)
    try{
      const ok=await signInFirebaseBridge(user.email,password)
      if(!ok)throw new Error('Firebase belum berhasil login. Periksa bahwa akun Firebase aktif dan password sesuai.')
      form.reset()
      setFirebaseReloginOpen(false)
      setMessage('Firebase terhubung kembali. Data QC dalam antrean akan dicoba simpan ke Firestore.')
    }catch(error){setMessage(errorText(error)||'Firebase tidak dapat diverifikasi.')}finally{setFirebaseReloginBusy(false)}
  }
  async function refreshMaster(){if(!token)return;try{const result=await qcApi.masterData(token);if(result.data){setMaster(result.data);if(!qcMasterFirestoreEnabled)localStorage.setItem(MASTER_KEY,JSON.stringify(result.data))}}catch(error){if(qcMasterFirestoreEnabled||!Object.keys(master).length)setMessage(error instanceof Error?error.message:'Master data gagal dimuat')}}
 async function refreshRecords(){if(!token)return;setBusy(true);setMessage('');try{const result=await qcApi.records(token);setRecords((result.records||(Array.isArray(result.data)?result.data:[]))as QcRecord[])}catch(error){setMessage(error instanceof Error?error.message:'Gagal memuat data')}finally{setBusy(false)}}
 function saveSession(nextToken:string,nextUser:User){setToken(nextToken);setUser(nextUser);setSessionNeedsVerification(false);setReloginOpen(false);persistSession(nextToken,nextUser);void hydrateUserAccess(nextUser).then(hydrated=>{setUser(hydrated);persistSession(nextToken,hydrated)});queueMicrotask(()=>{void refreshAfterLogin(nextToken)})}
 async function refreshAfterLogin(nextToken:string){try{const masterResult=await qcApi.masterData(nextToken);if(masterResult.data){setMaster(masterResult.data);if(!qcMasterFirestoreEnabled)localStorage.setItem(MASTER_KEY,JSON.stringify(masterResult.data))}}catch(error){setMessage(error instanceof Error?error.message:'Master data awal gagal dimuat')}}
 function clearSession(){setSessionNeedsVerification(false);setToken('');setUser(null);setRecords([]);setEditingSprayRecords([]);setEditingFertilizerRecords([]);clearPersistedSession()}async function logout(){try{if(token&&!nativePortalEnabled)await qcApi.logout(token)}catch{}await signOutFirebaseBridge();clearSession()}
 function handleSpraySaved(nextRecords:QcRecord[]){setRecords(old=>[...nextRecords,...old.filter(existing=>!nextRecords.some(record=>record.id===existing.id))]);setEditingSprayRecords([])}function handleFertilizerSaved(nextRecords:QcRecord[],options?:{keepEditing:boolean}){setRecords(old=>[...nextRecords,...old.filter(existing=>!nextRecords.some(record=>record.id===existing.id))]);if(!options?.keepEditing)setEditingFertilizerRecords([])}
 function startEdit(record:QcRecord){if(!user)return;setMessage('');if(record.formType==='spray'){if(!canEditSpray(user,record))return;const group=records.filter(item=>sameSpraySession(record,item)&&isOperationalQcId(record.id)===isOperationalQcId(item.id)&&canEditSpray(user,item));setEditingSprayRecords(group.length?group:[record]);setEditingFertilizerRecords([]);setView('spray');return}if(!canEditFertilizer(user,record))return;const group=records.filter(item=>sameFertilizerSession(record,item)&&isOperationalQcId(record.id)===isOperationalQcId(item.id)&&canEditFertilizer(user,item));setEditingSprayRecords([]);setEditingFertilizerRecords(group.length?group:[record]);setView('fertilizer')}
 function openRecords(preset:RecordPreset={}){setRecordPreset({...preset});setView('records')}
 async function finalize(record:QcRecord){const targets=record.formType==='fertilizer'?records.filter(item=>sameFertilizerSession(record,item)&&canFinalize(user!,item)):records.filter(item=>sameSpraySession(record,item)&&canFinalize(user!,item));if(!targets.length)return;setBusy(true);setMessage('');let queued=0,retrying=0,completed=0,failed=0,lastError='';for(const target of targets){try{const result=await sendOrQueue(token,'finalizeRecord',{...target,saveType:'ready'});const state=String(result.uploadState||(result.queued?'queued':'uploaded'));if(result.queued){queued++;if(state==='failed')retrying++}const next:QcRecord={...target,...(result.clientRevision?{clientRevision:result.clientRevision,firestoreSaveState:'queued'}:{}),saveType:state==='uploaded'?'uploaded':'upload_queued',uploadState:state,uploadStateUpdatedAt:new Date().toISOString()};setRecords(old=>old.map(item=>item.id===target.id?next:item));completed++}catch(error){failed++;lastError=error instanceof Error?error.message:'Upload unit gagal';if(/sesi|login|izin|auth/i.test(lastError))break}}const parts=[`${completed} dari ${targets.length} unit diproses`];if(queued-retrying>0)parts.push(`${queued-retrying} dalam antrean`);if(retrying)parts.push(`${retrying} akan dicoba ulang otomatis`);if(failed)parts.push(`${failed} gagal${lastError?`: ${lastError}`:''}`);setMessage(parts.join('; ')+'.');setBusy(false)}
 async function retryUpload(record:QcRecord){
  if(!navigator.onLine){setMessage('Sinkronisasi membutuhkan internet. Data di antrean tidak dihapus.');return}
  setBusy(true);setMessage('Memeriksa antrean dan konfirmasi Firestore…')
  try{
    const found=await retryQueuedRecord(record,token)
    if(isOperationalQcId(record.id)){
      const verified=await verifyQueuedQcOnServer(record)
      setMessage(verified?'QC '+record.id+' telah dikonfirmasi oleh server Firestore.':'QC '+record.id+' belum mendapat konfirmasi server. Antrean '+(found?'masih diperiksa.':'tidak ditemukan pada browser ini; jangan input ulang sebelum pemeriksaan.') )
    }else setMessage(found?'Percobaan ulang dimulai; pastikan server mengonfirmasi record.':'Antrean upload tidak ditemukan. Jangan input ulang sebelum memeriksa record.')
  }catch(error){setMessage(error instanceof Error?error.message:'Percobaan sinkronisasi belum berhasil.')}
  finally{setBusy(false)}
 }
 async function retryFirestoreSave(record:QcRecord){
   if(isOperationalQcId(record.id)){await retryUpload(record);return}
   if(!navigator.onLine){setMessage('Pemeriksaan Firestore membutuhkan internet. Data lokal tidak dihapus.');return}
   if(qcFirestoreOnly){
     setBusy(true);setMessage('Memeriksa record QC lama di server Firestore (tanpa menulis data)…')
     try{
       const verified=await verifyQueuedQcOnServer(record)
       setMessage(verified?'Record '+record.id+' sudah tersimpan di server Firestore. Data lokal dipertahankan.':
         'Record '+record.id+' belum bisa dikonfirmasi di Firestore. Jalur sinkronisasi QC lama ditahan selama cutover agar tidak menimpa atau menggandakan data; diperlukan pemeriksaan sumber, pemilik dan antrean historis. Jangan hapus data browser atau input ulang.')
     }catch(error){setMessage(error instanceof Error?error.message:'Pemeriksaan Firestore gagal. Data lokal tetap tersimpan.')}
     finally{setBusy(false)}
     return
   }
   try{
     await saveRecordFirestoreFirst(token,{...record,saveType:record.saveType==='draft_queued'?'draft':record.saveType})
     setMessage('Record QC diantrekan ulang. Konfirmasi akhir harus datang dari Firestore.')
   }catch(error){setMessage(error instanceof Error?error.message:'Penyimpanan QC belum berhasil.')}
 }
 async function remove(record:QcRecord){if(nativePortalEnabled&&qcFirestoreOnly){
    if(!user||!canArchiveQc(user,record)){setMessage('Pengarsipan belum tersedia untuk record ini.');return}
    if(!navigator.onLine){setMessage('Pengarsipan membutuhkan koneksi internet.');return}
    const reason=window.prompt('Alasan pengarsipan QC '+record.paddock+' ('+record.date+')')
    if(reason===null)return
    if(reason.trim().length<5||reason.length>300){setMessage('Alasan harus 5–300 karakter.');return}
    if(!window.confirm('Hapus laporan ini dari Data QC aktif? Laporan dan Actual Plan terkait akan masuk arsip.'))return
    setBusy(true);setMessage('')
    try{await archiveQcFromPortal(user,record,reason.trim());setRecords(old=>old.filter(item=>item.id!==record.id));setEditingSprayRecords(old=>old.filter(item=>item.id!==record.id));setEditingFertilizerRecords(old=>old.filter(item=>item.id!==record.id));setMessage('Laporan QC dipindahkan ke arsip.')}
    catch(error){setMessage(error instanceof Error?error.message:'Pengarsipan gagal. Periksa status sebelum mencoba lagi.')}finally{setBusy(false)}
    return
  }if(qcFirestoreOnly){setMessage('Penghapusan ditahan selama cutover Firestore; tidak ada data yang dihapus.');return}if(isOperationalQcId(record.id)){setMessage('Penghapusan QC baru belum diaktifkan.');return}if(!user||!canDelete(user))return;if(!window.confirm(`Hapus record ${record.paddock} (${record.date})?`))return;if(!navigator.onLine){setMessage('Penghapusan membutuhkan koneksi internet agar konsisten dengan Spreadsheet.');return}setBusy(true);setMessage('');try{await qcApi.deleteRecord(token,record.id);await removeQcActualFromFirestore(record.id).catch(error=>console.info('Actual turunan QC belum terhapus dari Firestore.',error));discardQueuedRecord(record.id);setRecords(old=>old.filter(item=>item.id!==record.id));setEditingSprayRecords(old=>old.filter(item=>item.id!==record.id));setEditingFertilizerRecords(old=>old.filter(item=>item.id!==record.id));setMessage('Record berhasil dihapus.')}catch(error){setMessage(error instanceof Error?error.message:'Hapus record gagal')}finally{setBusy(false)}}
 if(!token||!user)return <AuthScreen onLogin={saveSession}/>
 return <div className={embedded?"app-shell qc-embedded-workspace":"app-shell"}>
   {!nativePortalEnabled&&sessionNeedsVerification&&<div className="alert qc-session-verification" role="alert"><strong>Sesi Apps Script perlu diperbarui.</strong> Login Firebase dan draft QC tidak dihapus. Input QC dapat masuk antrean lokal, lalu disinkronkan setelah akses pulih. <button type="button" onClick={()=>void refreshSession()}>Coba verifikasi</button><button type="button" onClick={()=>setReloginOpen(open=>!open)}>Perbarui sesi tanpa keluar</button>{reloginOpen&&<form className="qc-session-renew-form" onSubmit={event=>void renewScriptSession(event)}><label>Kata sandi akun {user.username}<input name="password" type="password" autoComplete="current-password" required/></label><button type="submit" disabled={reloginBusy}>{reloginBusy?'Memverifikasi…':'Masuk kembali'}</button></form>}</div>}
   {!nativePortalEnabled&&firebaseReady&&!firebaseConnected&&<div className="alert qc-session-verification" role="alert"><strong>Firestore belum terhubung ke akun Firebase.</strong> QC masih bisa disimpan ke antrean lokal, tetapi belum dapat dikonfirmasi di Firestore. <button type="button" onClick={()=>setFirebaseReloginOpen(open=>!open)}>Sambungkan Firebase</button>{firebaseReloginOpen&&<form className="qc-session-renew-form" onSubmit={event=>void recoverFirebase(event)}><label>Password Firebase untuk {user.email||'akun QC'}<input name="password" type="password" autoComplete="current-password" required/></label><button type="submit" disabled={firebaseReloginBusy}>{firebaseReloginBusy?'Menghubungkan…':'Verifikasi Firebase'}</button></form>}</div>}
    {!embedded&&<><Layout.Header className="qc-topbar qc-chooser-header">
      <Typography.Title level={1}>Quality Control</Typography.Title>
      <div className="qc-chooser-account">
        <Typography.Text strong>{user.fullName}</Typography.Text>
        <Tag>{user.role.replaceAll('_',' ')}</Tag>
        <Button onClick={()=>void logout()}>Keluar</Button>
      </div>
    </Layout.Header>
    <nav className="qc-antd-nav" aria-label="Navigasi utama">
    <Menu mode="horizontal" selectedKeys={[view]} items={[
      ...(canViewAccess(user,'qc_dashboard') ? [{ key: 'dashboard', label: 'Dashboard', onClick: () => setView('dashboard') }] : []),
      ...(canSpray(user) ? [{ key: 'spray', label: 'Input Spraying', onClick: () => {
        setEditingSprayRecords([]);setEditingFertilizerRecords([]);setMessage('');setView('spray')
      } }] : []),
      ...(canFertilizer(user) ? [{ key: 'fertilizer', label: 'Input Fertilizer', onClick: () => {
        setEditingFertilizerRecords([]);setEditingSprayRecords([]);setMessage('');setView('fertilizer')
      } }] : []),
      ...(canViewAccess(user,'qc_records') ? [{ key: 'records', label: 'Data QC', onClick: () => openRecords({}) }] : []),
      ...(canLogs(user) ? [{ key: 'logs', label: 'Activity Logs', onClick: () => setView('logs') }] : []),
      ...(canViewAccess(user,'qc_settings') ? [{ key: 'settings', label: 'Pengaturan', onClick: () => setView('settings') }] : []),
    ]} />
  </nav></>}<main className="content"><div key={view} className="ui-view-transition qc-view-transition">{message&&<div className="alert">{message}</div>}{view==='dashboard'&&canViewAccess(user,'qc_dashboard')&&<Suspense fallback={<p role="status">Memuat Dashboard QC…</p>}><OperationalDashboard records={records} master={master} loading={busy} onRefresh={()=>void Promise.all([refreshRecords(),refreshMaster()])} onOpenRecords={openRecords}/></Suspense>} {view==='spray'&&canSpray(user)&&(canEditAccess(user,'qc_spraying')?<SprayForm key={String(editingSprayRecords[0]?.sessionId||editingSprayRecords[0]?.id||'new-spray')} token={token} user={user} master={master} initialRecords={editingSprayRecords} onCancelEdit={()=>{setEditingSprayRecords([]);setView('records')}} onSaved={handleSpraySaved}/>:<ReadOnlyNotice title="Input Spraying"/>)} {view==='fertilizer'&&canFertilizer(user)&&(canEditAccess(user,'qc_fertilizer')?<FertilizerForm key={String(editingFertilizerRecords[0]?.sessionId||editingFertilizerRecords[0]?.id||'new-fert')} token={token} user={user} master={master} initialRecords={editingFertilizerRecords} onCancelEdit={()=>{setEditingFertilizerRecords([]);setView('records')}} onSaved={handleFertilizerSaved}/>:<ReadOnlyNotice title="Input Fertilizer"/>)} {view==='records'&&nativePortalEnabled&&user.role==='owner'&&<NativeQcArchive/>} {view==='records'&&canViewAccess(user,'qc_records')&&<Records records={records} user={user} loading={busy} preset={recordPreset} onRefresh={()=>{if(firebaseAuth?.currentUser)setMessage('Data QC realtime aktif; data diperbarui otomatis dari Firestore.');else void refreshRecords()}} onEdit={startEdit} onDelete={r=>void remove(r)} onFinalize={r=>void finalize(r)} onRetry={r=>void retryUpload(r)} onRetrySave={r=>void retryFirestoreSave(r)}/>} {view==='logs'&&canLogs(user)&&<ActivityLogs token={token}/>} {view==='settings'&&canViewAccess(user,'qc_settings')&&(nativePortalEnabled?<NativeAccountSettings user={user}/>:<Settings readOnly={!canEditAccess(user,'qc_settings')}/>)}</div></main></div>
}
function AuthScreen({onLogin}:{onLogin:(token:string,user:User)=>void}){const[mode,setMode]=useState<'login'|'register'>('login'),[busy,setBusy]=useState(false),[message,setMessage]=useState('');async function login(event:FormEvent<HTMLFormElement>){event.preventDefault();const data=new FormData(event.currentTarget),loginName=String(data.get('username')||''),password=String(data.get('password')||'');setBusy(true);setMessage('');try{const result=await qcApi.login(loginName,password);if(!result.token||!result.user)throw new Error('Respons login tidak lengkap');if(result.user.email){
      const bridgeOk=await signInFirebaseBridge(result.user.email,password)
      const currentEmail=String(firebaseAuth?.currentUser?.email||'').toLowerCase()
      if(!bridgeOk&&currentEmail&&currentEmail!==result.user.email.trim().toLowerCase()){
        throw new Error('Firebase masih terhubung ke akun lain. Pastikan internet stabil sebelum login dengan akun berbeda.')
      }
    }
    onLogin(result.token,result.user)}catch(error){setMessage(error instanceof Error?error.message:'Login gagal')}finally{setBusy(false)}}async function register(event:FormEvent<HTMLFormElement>){event.preventDefault();const form=event.currentTarget,data=Object.fromEntries(new FormData(form)),email=String(data.email||''),password=String(data.password||''),username=String(data.username||''),requestedRole=String(data.role||'pengunjung');setBusy(true);setMessage('');try{const result=await qcApi.register(data);const roleIntentSaved=await saveRegistrationRoleIntent(email,password,username,requestedRole);setMessage((result.message||'Pendaftaran terkirim.')+(roleIntentSaved?' Role yang dipilih juga dicatat untuk approval Owner.':' Owner tetap dapat memilih role saat approval.'));form.reset();setMode('login')}catch(error){setMessage(error instanceof Error?error.message:'Pendaftaran gagal')}finally{setBusy(false)}}return <main className="auth-page"><section className="auth-card"><div className="brand-mark">QC</div><div className="eyebrow">PT. GLOBAL PAPUA ABADI</div><h1>QC Form Web</h1><p className="muted">Quality Control operasional lapangan.</p><div className="segmented"><button className={mode==='login'?'active':''} onClick={()=>setMode('login')}>Masuk</button><button className={mode==='register'?'active':''} onClick={()=>setMode('register')}>Daftar</button></div>{message&&<div className="alert">{message}</div>}{mode==='login'?<form className="form-stack" onSubmit={event=>void login(event)}><label>Username atau email<input name="username" autoComplete="username" required/></label><label>Kata sandi<input name="password" type="password" autoComplete="current-password" minLength={4} required/></label><button className="primary" disabled={busy}>{busy?'Memeriksa…':'Masuk'}</button></form>:<form className="form-stack" onSubmit={event=>void register(event)}><label>Nama lengkap<input name="fullName" minLength={3} required/></label><label>Username<input name="username" minLength={3} required/></label><label>Email<input name="email" type="email" required/></label><label>Role<select name="role" defaultValue="mandor_spraying"><option value="owner">Owner</option><option value="manager">Manager</option><option value="admin">Admin</option><option value="asisten">Asisten</option><option value="mandor_spraying">Mandor Spraying</option><option value="mandor_fertilizer">Mandor Fertilizer</option><option value="pengunjung">Pengunjung</option></select></label><label>Kata sandi<input name="password" type="password" minLength={8} required/></label><button className="primary" disabled={busy}>{busy?'Mengirim…':'Kirim pendaftaran'}</button></form>}</section></main>}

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

function Records({records,user,loading,preset,onRefresh,onFinalize,onRetry,onRetrySave,onEdit,onDelete}:{records:QcRecord[];user:User;loading:boolean;preset:RecordPreset;onRefresh:()=>void;onFinalize:(record:QcRecord)=>void;onRetry:(record:QcRecord)=>void;onRetrySave:(record:QcRecord)=>void;onEdit:(record:QcRecord)=>void;onDelete:(record:QcRecord)=>void}){const[query,setQuery]=useState(''),[type,setType]=useState<'all'|'spray'|'fertilizer'>('all'),[date,setDate]=useState(''),[mandor,setMandor]=useState(''),[saveType,setSaveType]=useState('all'),[reportRecord,setReportRecord]=useState<QcRecord|null>(null),[historicalRecord,setHistoricalRecord]=useState<QcRecord|null>(null),[showAll,setShowAll]=useState(false),[exporting,setExporting]=useState(false);useEffect(()=>{setQuery(preset.query||'');setType(preset.type||'all');setDate(preset.date||'');setMandor(preset.mandor||'');setSaveType(preset.saveType||'all')},[preset]);const mandors=useMemo(()=>[...new Set(records.map(r=>String(r.name||'')).filter(Boolean))].sort(),[records]),searchable=useMemo(()=>records.map(record=>({record,text:recordSearchText(record)})),[records]),filtered=useMemo(()=>{const needle=query.trim().toLowerCase();return searchable.filter(({record,text})=>{if(type!=='all'&&record.formType!==type)return false;if(date&&record.date!==date)return false;if(mandor&&String(record.name||'')!==mandor)return false;if(saveType==='uploaded'&&record.saveType!=='uploaded')return false;if(saveType==='pending'&&record.saveType==='uploaded')return false;return!needle||text.includes(needle)}).map(({record})=>record)},[searchable,query,type,date,mandor,saveType]);const visibleRecords=useMemo(()=>showAll?filtered:filtered.slice(0,100),[filtered,showAll]);useEffect(()=>{setShowAll(false)},[query,type,date,mandor,saveType]);async function exportExcel(){setExporting(true);try{const XLSX=await import('xlsx'),sprayRows=buildSprayExportRows(filtered),fertRows=buildFertilizerExportRows(filtered),spraySheet=XLSX.utils.aoa_to_sheet([Array.from(SPRAY_EXPORT_HEADERS),...sprayRows]),fertSheet=XLSX.utils.aoa_to_sheet([Array.from(FERTILIZER_EXPORT_HEADERS),...fertRows]),multiRows=buildMultiPaddockExportRows(filtered),workbook=XLSX.utils.book_new();const widths=(headers:readonly string[])=>headers.map(header=>({wch:/Catatan|Noted|Foto QC|Record ID/i.test(header)?34:/Name|Paddock|Activity|Deskripsi|Pesticide|Jenis Pupuk/i.test(header)?22:Math.min(18,Math.max(10,header.length+2))}));spraySheet['!cols']=widths(SPRAY_EXPORT_HEADERS);fertSheet['!cols']=widths(FERTILIZER_EXPORT_HEADERS);spraySheet['!autofilter']={ref:`A1:${XLSX.utils.encode_col(SPRAY_EXPORT_HEADERS.length-1)}${Math.max(1,sprayRows.length+1)}`};fertSheet['!autofilter']={ref:`A1:${XLSX.utils.encode_col(FERTILIZER_EXPORT_HEADERS.length-1)}${Math.max(1,fertRows.length+1)}`};XLSX.utils.book_append_sheet(workbook,spraySheet,'Form QC Spray');XLSX.utils.book_append_sheet(workbook,fertSheet,'Form QC Fertilizer');if(multiRows.length){const sheet=XLSX.utils.aoa_to_sheet([Array.from(MULTI_PADDOCK_EXPORT_HEADERS),...multiRows]);sheet['!cols']=widths(MULTI_PADDOCK_EXPORT_HEADERS);XLSX.utils.book_append_sheet(workbook,sheet,'QC Multi-Paddock')}XLSX.writeFile(workbook,`Application_QC_Form_${new Date().toISOString().slice(0,10)}.xlsx`)}finally{setExporting(false)}}function sessionSize(record:QcRecord){return records.filter(item=>(record.formType==='fertilizer'?sameFertilizerSession(record,item):sameSpraySession(record,item))).length}function pendingSessionSize(record:QcRecord){return records.filter(item=>(record.formType==='fertilizer'?sameFertilizerSession(record,item):sameSpraySession(record,item))&&canFinalize(user,item)).length}

  const columns: TableColumnsType<QcRecord> = [
    { key: 'date', title: 'Tanggal', dataIndex: 'date', width: 108 },
    { key: 'kind', title: 'Jenis', width: 118, render: (_, record) => {
      const size = sessionSize(record)
      return <>{record.formType}{size > 1 ? ` • ${size} unit` : ''}</>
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
      const historicalFirestoreCheck = !isOperationalQcId(record.id) && qcFirestoreOnly
      return <div className="row-actions">
        {editable && <Button size="small" onClick={() => onEdit(record)}>{record.saveType === 'uploaded' ? 'Koreksi' : 'Edit Session'}</Button>}
        {(!editable || record.multiPaddockMode) && canManageFertilizerQc(user, record) && <Button size="small" disabled={loading}
          onClick={() => setHistoricalRecord(record)}>{record.multiPaddockMode ? 'Edit per Paddock' : 'Edit Laporan'}</Button>}
        {canCorrectHistoricalQc(user, record) && <Button size="small" disabled={loading || historicalRecord !== null}
          onClick={() => setHistoricalRecord(record)}>Koreksi Historis</Button>}
        <Button size="small" onClick={() => setReportRecord(record)}>Laporan</Button>
        {canUpload && <Button size="small" type="primary" disabled={loading} onClick={() => onFinalize(record)}>
          {pendingSize > 1 ? `Upload ${pendingSize} Unit` : 'Upload'}
        </Button>}
        {record.firestoreSaveState === 'queued' && <Button size="small" disabled={loading}
          title={historicalFirestoreCheck ? 'Pemeriksaan hanya membaca Firestore; migrasi QC lama memerlukan verifikasi riwayat.' : 'Ulang sinkronisasi dan periksa konfirmasi Firestore'}
          onClick={() => onRetrySave(record)}>{historicalFirestoreCheck ? 'Periksa Firestore' : 'Sinkronisasi QC'}</Button>}
        {(uploadInfo.state === 'failed' || uploadInfo.state === 'queued') && record.firestoreSaveState !== 'queued' &&
          <Button size="small" disabled={loading} onClick={() => onRetry(record)}>Coba Lagi</Button>}
        {(qcFirestoreOnly ? canArchiveQc(user, record) : canDelete(user)) &&
          <Button size="small" danger disabled={loading} onClick={() => onDelete(record)}>{qcFirestoreOnly && !canManageFertilizerQc(user, record) ? 'Arsipkan' : 'Hapus'}</Button>}
      </div>
    } },
  ]
  const labeledColumns = columns.map(column => ({
    ...column,
    onCell: () => ({ className: 'qc-record-cell', 'data-label': column.title }),
  }))

  return <section className="qc-records-page">
    <div className="section-head qc-records-head">
      <div><div className="eyebrow">MONITORING</div><Typography.Title level={2}>Data QC</Typography.Title></div>
      <YinYangRefreshButton busy={loading} label="Refresh" className="qc-refresh-button" onClick={onRefresh}/>
    </div>
    {historicalRecord&&(canCorrectHistoricalQc(user,historicalRecord)||canManageFertilizerQc(user,historicalRecord))&&<NativeHistoricalQcCorrection
      key={user.firebaseUid+'|'+historicalRecord.id} record={historicalRecord} user={user}
      operational={canManageFertilizerQc(user,historicalRecord)} onClose={()=>setHistoricalRecord(null)} onSaved={onRefresh}/>}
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
        {!showAll && filtered.length > visibleRecords.length && <span>Menampilkan {visibleRecords.length} terbaru</span>}
      </div>
      <div className="row-actions">
        <Button onClick={()=>setShowAll(v=>!v)}>{showAll?'Tampilkan 100 terbaru':'Lihat Semua'}</Button>
        <Button type="primary" disabled={exporting||!filtered.length} onClick={()=>void exportExcel()}>
          {exporting?'Membuat Excel…':'Export Excel QC'}
        </Button>
      </div>
    </div>
    <div className="qc-records-table">
      <Suspense fallback={<p role="status">Memuat tabel Data QC…</p>}>
        <QcRecordsTable columns={labeledColumns} dataSource={visibleRecords} rowKey="id" size="small"
          pagination={false} locale={{ emptyText: 'Belum ada data yang cocok.' }} />
      </Suspense>
    </div>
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
 </div>}{record.formType==='fertilizer'&&<div className="report-section"><h3>Detail Pengisian</h3><p className="muted">Jumlah aplikasi adalah penjumlahan luas pengisian per pupuk, bukan luas fisik lahan atau progress Daily Plan.</p><div className="report-table"><table><thead><tr><th>#</th><th>Pupuk</th><th>Dosis Target</th><th>Hose</th><th>Jumlah</th><th>Hasil</th><th>Dosis Aktual</th><th>Perataan</th></tr></thead><tbody>{fills.map((f,i)=><tr key={i}><td>{String(f.pengisianKe||i+1)}</td><td>{value(f.jenisPupuk)}</td><td>{value(f.dosis,' Kg/Ha')}</td><td>{value(f.statusHose)}</td><td>{value(f.jumlah,' Kg')}</td><td>{value(f.hasilKerja,' Ha')}</td><td>{value(f.dosisAktual,' Kg/Ha')}</td><td>{value(f.pemerataanPupuk)}</td></tr>)}</tbody></table></div></div>}{record.formType==='fertilizer'&&downtime.length>0&&<div className="report-section report-issue"><h3>Issue / Downtime</h3>{downtime.map((d,i)=><p key={i}><strong>Issue {i+1}</strong> • {value(d.start)}–{value(d.end)} • {value(d.issue)}{d.note?` • ${String(d.note)}`:''}</p>)}</div>}{record.formType==='fertilizer'&&holds.some(h=>Boolean(holdPhoto(h)))&&<div className="report-section report-issue"><h3>Foto HOLD / Downtime</h3>{holds.map((h,i)=>holdPhoto(h)?<div className="report-hold-item" key={h.holdId||i}><p><strong>HOLD {i+1}</strong> • {h.start||'-'}–{h.end||'-'} • {h.reason||'-'}</p><img className="report-photo hold-photo" crossOrigin="anonymous" src={holdPhoto(h)} alt={`Foto HOLD ${i+1}`}/></div>:null)}</div>}{record.formType==='spray'&&holds.length>0&&<div className="report-section report-issue"><h3>HOLD / Issue</h3>{holds.map((h,i)=><div className="report-hold-item" key={i}><p><strong>HOLD {i+1}</strong> • {h.start||'-'}–{h.end||'-'} • {h.reason||'-'} {h.note?`• ${h.note}`:''} {h.windSpeed?`• Angin ${h.windSpeed} km/jam`:''}</p>{holdPhoto(h)&&<img className="report-photo hold-photo" crossOrigin="anonymous" src={holdPhoto(h)} alt={`Foto HOLD ${i+1}`}/>}</div>)}</div>}<div className="report-section"><h3>Lampiran Foto QC</h3>{mainPhoto?<img className="report-photo" crossOrigin="anonymous" src={mainPhoto} alt="Foto QC"/>:<p className="muted">{operational&&privatePhotos.status==='loading'?'Memuat foto utama dari Supabase…':operational&&privatePhotos.status==='error'?'Foto utama belum dapat ditampilkan.':'Tidak ada foto utama pada record ini.'}</p>}</div>{scanPhoto&&<div className="report-section"><h3>Scan Report (Historis)</h3><img className="report-photo" crossOrigin="anonymous" src={scanPhoto} alt="Scan Report"/></div>}{operational&&Object.entries(privatePhotos.photos).filter(([slot])=>slot.startsWith('hold_')&&!holds.some(h=>'hold_'+h.holdId===slot)).map(([slot,src])=><div key={slot} className="report-section"><h3>Foto HOLD / Downtime</h3><img className="report-photo" src={src} alt="Foto HOLD"/></div>)}{!operational&&<QcSupabasePhotoViewer recordId={record.id}/>}<div className="report-footer">Dibuat dari QC Form Web • {new Date().toLocaleString('id-ID')}</div></article></div></div>;return createPortal(modal,document.body)}
function ReadOnlyNotice({title}:{title:string}){return <section className="panel"><div className="eyebrow">HAK AKSES</div><h2>{title}</h2><p className="muted">Akun ini memiliki akses hanya lihat. Owner dapat mengubahnya menjadi Edit dari Home → Users & Access.</p></section>}
function Settings({readOnly=false}:{readOnly?:boolean}){const[url,setUrl]=useState(()=>nativePortalEnabled?'':getApiUrl()),[message,setMessage]=useState('');function save(event:FormEvent){event.preventDefault();if(readOnly)return;try{setApiUrl(url.trim());setMessage('URL Apps Script tersimpan di perangkat ini.')}catch(error){setMessage(error instanceof Error?error.message:'URL tidak valid')}}if(nativePortalEnabled)return <section data-testid="firebase-native-settings"><div className="section-head"><div><div className="eyebrow">KONFIGURASI</div><h2>Pengaturan</h2></div></div><QcReleaseInfo/><div className="panel"><p>Mode Firebase-only aktif: login melalui Firebase Authentication dan data operasional melalui Firestore.</p><p>URL Apps Script lama dinonaktifkan dan tidak dapat diubah dari portal ini.</p><p>Referensi foto QC historis di Google Drive tetap dipertahankan; foto QC baru menggunakan Supabase privat setelah jalur backend disetujui.</p></div></section>;return <section><div className="section-head"><div><div className="eyebrow">KONFIGURASI</div><h2>Pengaturan</h2></div></div><QcReleaseInfo/><form className="panel form-stack" onSubmit={save}><label>Apps Script API URL<input value={url} onChange={e=>setUrl(e.target.value)} readOnly={readOnly}/></label><p className="muted">Backend tetap menggunakan deployment <code>/exec</code> yang sama.</p>{readOnly&&<div className="alert">Akses hanya lihat. Perubahan dinonaktifkan.</div>}{message&&<div className="alert">{message}</div>}{!readOnly&&<button className="primary">Simpan</button>}</form></section>}
