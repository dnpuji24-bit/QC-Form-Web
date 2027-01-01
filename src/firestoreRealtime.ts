import { collection, getDocsFromCache, onSnapshot, query, where, type Firestore, type QueryConstraint } from 'firebase/firestore'
import { firebaseAuth, firestoreDb } from './firebase'
import { hydrateReportPhotoPreviews } from './reportPhoto'
import type { QcRecord } from './types'
import {reconcileServerSnapshot} from './qcPendingReconciliation'
import {getUserProfileDoc} from './userRepository'
import { witToday } from './witTime.mjs'
import { resolveQcDateRange, type QcRecordsScope } from './qcWindowCore.mjs'

export type RealtimeState={
  source:'firestore'|'apps-script'
  connected:boolean
  error?:string
}

export type SubscribeQcRecordsOptions={
  scope?:QcRecordsScope
  todayWit?:string
}

type FirebaseProfile={
  active?:boolean
  role?:string
  username?:string
}

export function subscribeQcRecords(
  onRecords:(records:QcRecord[])=>void,
  onState?:(state:RealtimeState)=>void,
  options?:SubscribeQcRecordsOptions,
):()=>void{
  if(!firestoreDb||!firebaseAuth?.currentUser){
    onState?.({source:'apps-script',connected:false,error:'Firebase Auth/Firestore belum siap.'})
    return()=>{}
  }

  let stopped=false
  let stopSnapshot:()=>void=()=>{}
  let liveStarted=false
  const range=resolveQcDateRange(options?.scope??{mode:'30d'},options?.todayWit||witToday())

  const buildQcQuery=(db:Firestore,role:string,username:string)=>{
    const base=collection(db,'qc_records')
    const constraints:QueryConstraint[]=[]
    if(role.startsWith('mandor_'))constraints.push(where('inputtedBy','==',username))
    if(range.fromDate)constraints.push(where('date','>=',range.fromDate))
    if(range.toDate)constraints.push(where('date','<=',range.toDate))
    return constraints.length?query(base,...constraints):query(base)
  }

  const readCacheOffline=async()=>{
    try{
      const current=firebaseAuth?.currentUser
      if(!current||!firestoreDb||stopped)return
      const profileSnap=await getUserProfileDoc(current.uid,{db:firestoreDb,source:'cache'})
      if(!profileSnap.exists()||stopped)return
      const profile=profileSnap.data() as FirebaseProfile
      if(profile.active!==true)return
      const role=String(profile.role||'')
      const username=String(profile.username||'')
      const ref=buildQcQuery(firestoreDb,role,username)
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

      const role=String(profile.role||'')
      const username=String(profile.username||'')
      const ref=buildQcQuery(firestoreDb,role,username)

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
