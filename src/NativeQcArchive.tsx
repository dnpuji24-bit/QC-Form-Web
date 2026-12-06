import {useState} from 'react'
import {collection,getDocsFromServer,query,orderBy,limit} from 'firebase/firestore'
import {firebaseAuth,firestoreDb} from './firebase'
import {readApprovedFirebaseSession} from './qcFirebaseSession'
import {command} from './NativeUsersAccess'
import {nativePortalEnabled} from './qcNativePortalConfig'
import {qcFirestoreOnly} from './qcCutover'
import {isOperationalQcId} from './qcOperationalFormBridge'
import {canActOnQcReport} from './accessControl'
import {archiveQcReportInFirestore} from './qcReportArchiveFirestore.mjs'
import {recordSoftDelete} from './finalRecordGovernance'
import type {QcRecord,User} from './types'

export const nativeArchiveEnabled=nativePortalEnabled&&qcFirestoreOnly&&import.meta.env.VITE_QC_NATIVE_ARCHIVE==='true'&&Boolean(import.meta.env.VITE_QC_NATIVE_ADMIN_URL)
export const fertilizerAdminEnabled=nativePortalEnabled&&qcFirestoreOnly&&import.meta.env.VITE_QC_FERTILIZER_ADMIN==='true'&&Boolean(import.meta.env.VITE_QC_NATIVE_ADMIN_URL)
export const fertilizerOwnerFirestoreEnabled=nativePortalEnabled&&qcFirestoreOnly&&import.meta.env.VITE_QC_FERTILIZER_FIRESTORE_OWNER!=='false'
function canManageConfirmedQc(user:User,record:QcRecord){
 return Boolean(user.firebaseUid)&&isOperationalQcId(record.id)&&record.firestoreSaveState==='confirmed'&&
  ['draft','ready','uploaded'].includes(String(record.saveType))&&typeof record.clientRevision==='string'&&Boolean(record.clientRevision)
}
export function canCorrectOperationalQc(user:User,record:QcRecord){
 return canManageConfirmedQc(user,record)&&canActOnQcReport(user,record,'edit')&&
  (fertilizerOwnerFirestoreEnabled||fertilizerAdminEnabled&&user.role==='owner'&&record.formType==='fertilizer')
}
export function canArchiveQc(user:User,record:QcRecord){
 return nativePortalEnabled&&qcFirestoreOnly&&canManageConfirmedQc(user,record)&&canActOnQcReport(user,record,'delete')
}
export async function archiveQcFromPortal(user:User,record:QcRecord,reason:string){
 if(!canArchiveQc(user,record))throw Error('Pengarsipan belum tersedia untuk laporan ini.')
 const uid=user.firebaseUid,db=firestoreDb
 if(!db||!uid||typeof record.clientRevision!=='string'||!record.clientRevision||firebaseAuth?.currentUser?.uid!==uid)throw Error('Sesi berubah. Buka kembali Data QC.')
 try{
  await archiveQcReportInFirestore({db,uid,currentUid:()=>firebaseAuth?.currentUser?.uid??null,id:record.id,
   baseRevision:record.clientRevision,reason,operationId:crypto.randomUUID()})
  await recordSoftDelete(user,{tabel:'qc_records',idRekaman:record.id,alasan:reason,snapshot:{formType:record.formType,paddock:record.paddock,date:record.date,shift:record.shift}}).catch(()=>{})
 }catch(error){
  if(error instanceof Error&&error.message==='QC_REVISION_CONFLICT')throw Error('Laporan sudah berubah. Muat data terbaru sebelum menghapus.')
  if(error instanceof Error&&error.message==='QC_ACTUAL_LINK_CONFLICT')throw Error('Actual Plan terkait perlu diperiksa sebelum laporan dapat dihapus.')
  if(error&&typeof error==='object'&&'code'in error&&error.code==='permission-denied')throw Error('Hak Hapus untuk laporan ini tidak tersedia. Periksa izin role di Users & Access.')
  throw error
 }
}
type Marker={recordId:string;operationId:string;reason:string;formType:string;storageVersion:string}
const canRestore=(row:Marker)=>row.storageVersion!=='spark-v1'&&(nativeArchiveEnabled||fertilizerAdminEnabled&&row.formType==='fertilizer')
export function NativeQcArchive(){
 const [rows,setRows]=useState<Marker[]>([]),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[selected,setSelected]=useState<Marker|null>(null),[reason,setReason]=useState('')
 async function read(){
  const user=await readApprovedFirebaseSession(),db=firestoreDb
  if(!db||user.role!=='owner'||firebaseAuth?.currentUser?.uid!==user.firebaseUid)throw Error('Owner aktif diperlukan.')
  const snap=await getDocsFromServer(query(collection(db,'qc_archive_markers'),orderBy('archivedAt','desc'),limit(100)))
  if(firebaseAuth?.currentUser?.uid!==user.firebaseUid)throw Error('Sesi berubah.')
  setRows(snap.docs.map(d=>({recordId:d.id,operationId:String(d.data().operationId||''),reason:String(d.data().reason||''),formType:String(d.data().formType||''),storageVersion:String(d.data().storageVersion||'')})))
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
 return <section className="panel"><h3>QC Archive</h3><p>100 arsip terbaru.</p><button disabled={busy} onClick={()=>void refresh()}>Muat arsip</button><p role="status">{message}</p><div className="table-wrap"><table><thead><tr><th>Record ID</th><th>Alasan pengarsipan</th><th>Aksi</th></tr></thead><tbody>{rows.map(r=><tr key={r.recordId}><td>{r.recordId}</td><td>{r.reason}</td><td>{canRestore(r)?<button disabled={busy||!r.operationId} onClick={()=>{setSelected(r);setReason('')}}>Restore</button>:'Diarsipkan'}</td></tr>)}</tbody></table></div>{selected&&<div><p>Restore: {selected.recordId}</p><label>Alasan pemulihan<textarea value={reason} maxLength={300} onChange={e=>setReason(e.target.value)}/></label><button disabled={busy||reason.trim().length<5} onClick={()=>void restore()}>Konfirmasi Restore</button><button disabled={busy} onClick={()=>setSelected(null)}>Batal</button></div>}</section>
}
