import { collection, getDocsFromCache, onSnapshot, query, where } from 'firebase/firestore'
import { firebaseAuth, firestoreDb } from './firebase'
import { hydrateReportPhotoPreviews } from './reportPhoto'
import type { QcRecord } from './types'
import {reconcileServerSnapshot} from './qcPendingReconciliation'
import {getUserProfileDoc} from './userRepository'

export type RealtimeState={
  source:'firestore'|'apps-script'
  connected:boolean
  error?:string
}

type FirebaseProfile={
  active?:boolean
  role?:string
  username?:string
}

export function subscribeQcRecords(
  onRecords:(records:QcRecord[])=>void,
  onState?:(state:RealtimeState)=>void,
):()=>void{
  if(!firestoreDb||!firebaseAuth?.currentUser){
    onState?.({source:'apps-script',connected:false,error:'Firebase Auth/Firestore belum siap.'})
    return()=>{}
  }

  let stopped=false
  let stopSnapshot:()=>void=()=>{}
  let liveStarted=false

  const readCacheOffline=async()=>{
    try{
      const current=firebaseAuth?.currentUser
      if(!current||!firestoreDb||stopped)return
      const profileSnap=await getUserProfileDoc(current.uid,{db:firestoreDb,source:'cache'})
      if(!profileSnap.exists()||stopped)return
      const profile=profileSnap.data() as FirebaseProfile
      if(profile.active!==true)return
      const base=collection(firestoreDb,'qc_records')
      const role=String(profile.role||'')
      const username=String(profile.username||'')
      const ref=role.startsWith('mandor_')
        ? query(base,where('inputtedBy','==',username))
        : query(base)
      const snapshot=await getDocsFromCache(ref)
      if(stopped)return
      const records=snapshot.docs.map(docSnap=>{
        const record=hydrateReportPhotoPreviews({id:docSnap.id,...docSnap.data()} as QcRecord)
        return reconcileServerSnapshot(record,false)
      })
      records.sort((a,b)=>String(b.createdAt||b.date||'').localeCompare(String(a.createdAt||a.date||'')))
      onRecords(records)
      onState?.({source:'firestore',connected:true})
    }catch{
      // Offline cache may not be populated yet; keep local queue without opening WebChannel.
    }
  }

  const startLive=async()=>{
    if(stopped||liveStarted)return
    liveStarted=true
    try{
      const current=firebaseAuth?.currentUser
      if(!current||!firestoreDb)throw new Error('Firebase Auth belum login.')
      const profileSnap=await getUserProfileDoc(current.uid,{db:firestoreDb})
      if(!profileSnap.exists())throw new Error('Profil Firebase user belum tersedia.')
      const profile=profileSnap.data() as FirebaseProfile
      if(profile.active!==true)throw new Error('Profil Firebase user belum aktif.')

      const base=collection(firestoreDb,'qc_records')
      const role=String(profile.role||'')
      const username=String(profile.username||'')
      const ref=role.startsWith('mandor_')
        ? query(base,where('inputtedBy','==',username))
        : query(base)

      if(stopped)return
      // Metadata-only acknowledgements matter: the SDK may first serve a cached
      // pending QC and later confirm the exact same bytes from the server.
      stopSnapshot=onSnapshot(ref,{includeMetadataChanges:true},snapshot=>{
        const records=snapshot.docs.map(docSnap=>{
          const record=hydrateReportPhotoPreviews({id:docSnap.id,...docSnap.data()} as QcRecord)
          return reconcileServerSnapshot(record,!snapshot.metadata.fromCache&&!docSnap.metadata.hasPendingWrites)
        })
        records.sort((a,b)=>String(b.createdAt||b.date||'').localeCompare(String(a.createdAt||a.date||'')))
        onRecords(records)
        onState?.({source:'firestore',connected:true})
      },error=>{
        onState?.({source:'apps-script',connected:false,error:error instanceof Error?error.message:String(error)})
      })
    }catch(error){
      liveStarted=false
      onState?.({source:'apps-script',connected:false,error:error instanceof Error?error.message:String(error)})
    }
  }

  const onOnline=()=>{void startLive()}
  if(typeof navigator!=='undefined'&&!navigator.onLine){
    void readCacheOffline()
    if(typeof window!=='undefined')window.addEventListener('online',onOnline)
  }else{
    void startLive()
  }

  return()=>{
    stopped=true
    if(typeof window!=='undefined')window.removeEventListener('online',onOnline)
    stopSnapshot()
  }
}
