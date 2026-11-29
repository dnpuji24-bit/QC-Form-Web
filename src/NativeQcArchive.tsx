import {useState} from 'react'
import {collection,getDocsFromServer,query,orderBy,limit} from 'firebase/firestore'
import {firebaseAuth,firestoreDb} from './firebase'
import {readApprovedFirebaseSession} from './qcFirebaseSession'
import {command} from './NativeUsersAccess'
import {nativePortalEnabled} from './qcNativePortalConfig'
import {qcFirestoreOnly} from './qcCutover'
import {isOperationalQcId} from './qcOperationalFormBridge'
import type {QcRecord,User} from './types'

export const nativeArchiveEnabled=nativePortalEnabled&&qcFirestoreOnly&&import.meta.env.VITE_QC_NATIVE_ARCHIVE==='true'&&Boolean(import.meta.env.VITE_QC_NATIVE_ADMIN_URL)
export const fertilizerAdminEnabled=nativePortalEnabled&&qcFirestoreOnly&&import.meta.env.VITE_QC_FERTILIZER_ADMIN==='true'&&Boolean(import.meta.env.VITE_QC_NATIVE_ADMIN_URL)
export const fertilizerOwnerFirestoreEnabled=nativePortalEnabled&&qcFirestoreOnly&&import.meta.env.VITE_QC_FERTILIZER_FIRESTORE_OWNER!=='false'
function canManageConfirmedQc(user:User,record:QcRecord){
 return user.role==='owner'&&Boolean(user.firebaseUid)&&isOperationalQcId(record.id)&&record.firestoreSaveState==='confirmed'&&
  ['draft','ready','uploaded'].includes(String(record.saveType))&&typeof record.clientRevision==='string'&&Boolean(record.clientRevision)
}
export function canManageFertilizerQc(user:User,record:QcRecord){
 return (fertilizerAdminEnabled||fertilizerOwnerFirestoreEnabled)&&record.formType==='fertilizer'&&canManageConfirmedQc(user,record)
}
export function canArchiveQc(user:User,record:QcRecord){
 return (nativeArchiveEnabled||fertilizerAdminEnabled&&record.formType==='fertilizer')&&canManageConfirmedQc(user,record)
}
export async function archiveQcFromPortal(user:User,record:QcRecord,reason:string){
 if(!canArchiveQc(user,record))throw Error('Pengarsipan belum tersedia untuk laporan ini.')
 const action=fertilizerAdminEnabled&&record.formType==='fertilizer'?'archiveFertilizerQc':'archiveQc'
 try{
  await command({action,recordId:record.id,baseRevision:record.clientRevision,reason,operationId:crypto.randomUUID()},user.firebaseUid)
 }catch(error){
  if(error instanceof Error&&error.message==='QC_REVISION_CONFLICT')throw Error('Laporan sudah berubah. Muat data terbaru sebelum menghapus.')
  if(error instanceof Error&&error.message==='QC_ACTUAL_LINK_CONFLICT')throw Error('Actual Plan terkait perlu diperiksa sebelum laporan dapat dihapus.')
  throw error
 }
}
type Marker={recordId:string;operationId:string;reason:string;formType:string}
const canRestore=(row:Marker)=>nativeArchiveEnabled||fertilizerAdminEnabled&&row.formType==='fertilizer'
export function NativeQcArchive(){
 const [rows,setRows]=useState<Marker[]>([]),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[selected,setSelected]=useState<Marker|null>(null),[reason,setReason]=useState('')
 async function read(){
  const user=await readApprovedFirebaseSession(),db=firestoreDb
  if(!db||user.role!=='owner'||firebaseAuth?.currentUser?.uid!==user.firebaseUid)throw Error('Owner aktif diperlukan.')
  const snap=await getDocsFromServer(query(collection(db,'qc_archive_markers'),orderBy('archivedAt','desc'),limit(100)))
  if(firebaseAuth?.currentUser?.uid!==user.firebaseUid)throw Error('Sesi berubah.')
  setRows(snap.docs.map(d=>({recordId:d.id,operationId:String(d.data().operationId||''),reason:String(d.data().reason||''),formType:String(d.data().formType||'')})))
 }
 async function refresh(){setBusy(true);setMessage('');setSelected(null);setRows([]);try{await read()}catch(e){setMessage(e instanceof Error?e.message:'Gagal membaca arsip.')}finally{setBusy(false)}}
 async function restore(){
  if(!selected||!canRestore(selected)||reason.trim().length<5||!navigator.onLine)return
  if(!window.confirm('Pulihkan QC dan Actual Plan yang terkait?'))return
  setBusy(true);setMessage('')
  try{const action=fertilizerAdminEnabled&&selected.formType==='fertilizer'?'restoreFertilizerQc':'restoreQc';await command({action,recordId:selected.recordId,archiveOperationId:selected.operationId,operationId:crypto.randomUUID(),reason:reason.trim()});setSelected(null);setReason('');setRows([]);setMessage('QC dipulihkan. Muat ulang daftar arsip dan verifikasi Actual Plan.')}
  catch(e){setMessage(e instanceof Error?e.message:'Restore gagal. Periksa data sebelum mencoba lagi.')}finally{setBusy(false)}
 }
 if(!nativePortalEnabled)return null
 return <section className="panel"><h3>QC Archive</h3><p>100 arsip terbaru.</p>{!nativeArchiveEnabled&&!fertilizerAdminEnabled&&<p>Archive dan Restore belum diaktifkan.</p>}<button disabled={busy} onClick={()=>void refresh()}>Muat arsip</button><p role="status">{message}</p><div className="table-wrap"><table><thead><tr><th>Record ID</th><th>Alasan pengarsipan</th><th>Aksi</th></tr></thead><tbody>{rows.map(r=><tr key={r.recordId}><td>{r.recordId}</td><td>{r.reason}</td><td><button disabled={busy||!canRestore(r)||!r.operationId} onClick={()=>{setSelected(r);setReason('')}}>Restore</button></td></tr>)}</tbody></table></div>{selected&&<div><p>Restore: {selected.recordId}</p><label>Alasan pemulihan<textarea value={reason} maxLength={300} onChange={e=>setReason(e.target.value)}/></label><button disabled={busy||reason.trim().length<5} onClick={()=>void restore()}>Konfirmasi Restore</button><button disabled={busy} onClick={()=>setSelected(null)}>Batal</button></div>}</section>
}
