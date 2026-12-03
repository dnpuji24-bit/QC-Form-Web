import {doc,getDocFromServer} from 'firebase/firestore'
import {firebaseAuth,firebaseAuthPersistenceReady,firestoreDb} from './firebase'
import {openLocalDb,QUEUE_STORE} from './localDb'
import {canSyncVerifiedNativeUid} from './nativeOfflineRuntime'
import {strictLegacyOwner,summarizeLegacyQueue} from './qcLegacyQueueInventory.mjs'
import {flushOperationalQc,operationalQueuedRecords,operationalSaveEnabled} from './qcOperationalAdapters'
import {isOperationalQcId} from './qcOperationalFormBridge'
import {operationalFailureForRecord} from './qcOperationalQueue.mjs'
import {sameQcRevision,serverConfirmsPendingQc} from './qcPendingReconciliation'
import type {QcRecord} from './types'

type HistoricQueueItem={id:string;action:'syncRecord'|'finalizeRecord';record:QcRecord;createdAt:number;ownerUsername?:string}
type FlushResult={sent:number;left:number}

let activeFlush:Promise<FlushResult>|null=null

async function legacyQueueItems():Promise<HistoricQueueItem[]>{
  const db=await openLocalDb()
  try{
    return await new Promise((resolve,reject)=>{
      const request=db.transaction(QUEUE_STORE,'readonly').objectStore(QUEUE_STORE).getAll()
      request.onsuccess=()=>resolve((request.result as HistoricQueueItem[]).sort((a,b)=>a.createdAt-b.createdAt))
      request.onerror=()=>reject(request.error)
    })
  }finally{db.close()}
}

function currentUsername(){
  const uid=firebaseAuth?.currentUser?.uid
  if(!uid)return ''
  try{
    const raw=sessionStorage.getItem('qc_user')||localStorage.getItem('qc_user')||''
    const profile=raw?JSON.parse(raw) as {username?:string;firebaseUid?:string}:null
    return profile?.firebaseUid===uid?String(profile.username||'').trim().toLowerCase():''
  }catch{return ''}
}

async function currentLegacyItems(){
  const items=await legacyQueueItems()
  const username=currentUsername()
  return items.filter(item=>strictLegacyOwner(item,username))
}

function currentOperationalJobs(){
  return operationalSaveEnabled&&firebaseAuth?.currentUser?operationalQueuedRecords():Promise.resolve([])
}

export async function queueCount(){
  const [legacy,operational]=await Promise.all([currentLegacyItems(),currentOperationalJobs()])
  return legacy.length+operational.length
}

export async function legacyQueueInventory(){
  return summarizeLegacyQueue(await legacyQueueItems(),currentUsername())
}

export async function queuedRecords():Promise<QcRecord[]>{
  const uid=firebaseAuth?.currentUser?.uid
  const [legacy,operational]=await Promise.all([currentLegacyItems(),currentOperationalJobs()])
  if(uid!==firebaseAuth?.currentUser?.uid)return []
  return [
    ...legacy.map(item=>item.record),
    ...operational.map((job):QcRecord=>({
      ...job.record,
      saveType:job.action==='finalizeRecord'||job.record.saveType==='uploaded'?'upload_queued':
        job.record.saveType==='draft'?'draft_queued':'ready',
      firestoreSaveState:'queued',
      ...(job.lastError?{firestoreSaveError:String(job.lastError).slice(0,280)}:{})
    })),
  ]
}

function emitUploadState(record:QcRecord){
  if(typeof window!=='undefined')window.dispatchEvent(new CustomEvent('qc:upload-state',{detail:record}))
}

async function markLegacyRevisionVerified(remote:QcRecord,uid:string,username:string){
  const db=await openLocalDb()
  try{
    await new Promise<void>((resolve,reject)=>{
      if(firebaseAuth?.currentUser?.uid!==uid||currentUsername()!==username){resolve();return}
      const tx=db.transaction(QUEUE_STORE,'readwrite')
      const request=tx.objectStore(QUEUE_STORE).openCursor()
      request.onsuccess=()=>{
        const cursor=request.result
        if(!cursor)return
        if(firebaseAuth?.currentUser?.uid!==uid||currentUsername()!==username){tx.abort();return}
        const item=cursor.value as HistoricQueueItem
        if(item.action==='syncRecord'&&item.record.id===remote.id&&strictLegacyOwner(item,username)&&sameQcRevision(item.record,remote)){
          // Update confirmation metadata only. Keep the original record and queue item.
          cursor.update({...item,firestoreSynced:true,lastError:'',nextAttemptAt:0,
            record:{...item.record,firestoreSaveState:'confirmed',firestoreSaveError:''}})
        }
        cursor.continue()
      }
      tx.oncomplete=()=>resolve()
      tx.onerror=()=>reject(tx.error)
      tx.onabort=()=>reject(tx.error||Error('Sesi Firebase berubah selama verifikasi QC.'))
    })
  }finally{db.close()}
}

/** Check the exact historical revision on the server without replaying it. */
export async function verifyQueuedQcOnServer(record:QcRecord):Promise<boolean>{
  await firebaseAuthPersistenceReady
  if(!firestoreDb||!firebaseAuth)throw Error('Firebase tidak tersedia untuk pemeriksaan QC.')
  if(typeof firebaseAuth.authStateReady==='function')await firebaseAuth.authStateReady()
  const uid=firebaseAuth.currentUser?.uid,username=currentUsername()
  if(!uid)throw Error('Sesi Firebase belum aktif. Masuk kembali ke akun QC yang benar sebelum memeriksa record.')
  if(!record.id||!record.clientRevision)throw Error('Record '+(record.id||'-')+' belum memiliki revisi terverifikasi. Migrasi historis memerlukan pemeriksaan manual; data lokal tidak diubah.')
  let snapshot
  try{snapshot=await getDocFromServer(doc(firestoreDb,'qc_records',record.id))}
  catch(error){
    const message=error instanceof Error?error.message:String(error)
    if(/permission-denied|insufficient permissions/i.test(message))throw Error('Firestore menolak pembacaan QC '+record.id+'. Pastikan akun Firebase dan izin pemilik record benar. Data lokal aman.')
    throw Error('Verifikasi server untuk QC '+record.id+' gagal: '+message)
  }
  if(firebaseAuth.currentUser?.uid!==uid)throw Error('Sesi Firebase berubah selama verifikasi QC.')
  if(!snapshot.exists())return false
  const remote={id:snapshot.id,...snapshot.data()} as QcRecord
  if(!serverConfirmsPendingQc(record,remote))throw Error('QC '+record.id+' ada di Firestore tetapi identitas atau revisinya berbeda. Jangan timpa data; minta Owner memeriksa histori dan revisi.')
  await markLegacyRevisionVerified(remote,uid,username)
  if(firebaseAuth.currentUser?.uid!==uid)throw Error('Sesi Firebase berubah selama verifikasi QC.')
  const confirmed:QcRecord={...record,...remote,firestoreSaveState:'confirmed',firestoreSaveError:''}
  emitUploadState(confirmed)
  return true
}

export async function retryQueuedRecord(record:QcRecord):Promise<boolean>{
  const recordId=record.id
  if(!isOperationalQcId(recordId))throw Error('Antrean QC lama hanya dapat diperiksa di Firestore.')
  const uid=firebaseAuth?.currentUser?.uid
  if(!canSyncVerifiedNativeUid(uid))throw Error('Periksa koneksi dan sesi Firebase sebelum menyinkronkan QC.')
  const pending=(await currentOperationalJobs()).find(job=>job.record.id===recordId)
  if(firebaseAuth?.currentUser?.uid!==uid)throw Error('Sesi Firebase berubah.')
  if(!pending)return false
  const result=await flushOperationalQc(recordId)
  if(firebaseAuth?.currentUser?.uid!==uid)throw Error('Sesi Firebase berubah.')
  const failure=operationalFailureForRecord(result.failures,recordId)
  if(failure){
    emitUploadState({...pending.record,saveType:pending.record.saveType==='draft'?'draft_queued':pending.record.saveType,
      firestoreSaveState:'queued',firestoreSaveError:failure})
    throw Error('Sinkronisasi QC belum berhasil: '+failure)
  }
  const remains=(await currentOperationalJobs()).some(job=>job.record.id===recordId)
  if(remains)throw Error('Sinkronisasi QC belum terkonfirmasi. Antrean aman; periksa koneksi dan sesi Firebase.')
  return true
}

async function flushQueueInternal():Promise<FlushResult>{
  if(!operationalSaveEnabled||!canSyncVerifiedNativeUid(firebaseAuth?.currentUser?.uid))return {sent:0,left:await queueCount()}
  const result=await flushOperationalQc()
  return {sent:result.sent,left:await queueCount()}
}

export async function flushQueue():Promise<FlushResult>{
  if(activeFlush)return activeFlush
  activeFlush=flushQueueInternal().finally(()=>{activeFlush=null})
  return activeFlush
}

function autoFlushQueue(){
  if(!canSyncVerifiedNativeUid(firebaseAuth?.currentUser?.uid))return
  void flushQueue().catch(error=>console.info('Sinkronisasi antrean tertunda.',error))
}

if(typeof window!=='undefined'){
  window.addEventListener('online',autoFlushQueue)
  window.setInterval(autoFlushQueue,15_000)
}
