import {mergeQcAuditLogs} from './qcAuditMerge.mjs'
import {readApprovedFirebaseSession} from './qcFirebaseSession'
import {loadQcMasterDataFirestore} from './qcMasterDataFirestore'
import {collection, doc, getDoc, getDocFromCache, getDocs, getDocsFromCache, getDocsFromServer, query, where, orderBy, limit} from 'firebase/firestore'
import type {ApiResponse, MasterData, QcRecord} from './types'
import {firebaseAuth, firestoreDb} from './firebase'

async function records():Promise<ApiResponse<QcRecord[]>>{
  if(!firestoreDb||!firebaseAuth)throw Error('Firebase belum tersedia.')
  await firebaseAuth.authStateReady()
  const current=firebaseAuth.currentUser
  if(!current)throw Error('Login Firebase diperlukan untuk Data QC.')
  const offline=typeof navigator!=='undefined'&&!navigator.onLine
  const readDoc=offline?getDocFromCache:getDoc
  const readDocs=offline?getDocsFromCache:getDocs
  const profile=await readDoc(doc(firestoreDb,'users',current.uid))
  const role=String(profile.data()?.role||'')
  const owner=String(profile.data()?.username||'')
  const source=collection(firestoreDb,'qc_records')
  const snapshot=await readDocs(role.startsWith('mandor_')?query(source,where('inputtedBy','==',owner)):source)
  if(firebaseAuth.currentUser?.uid!==current.uid)throw Error('Sesi berubah.')
  const records=snapshot.docs.map(item=>({id:item.id,...item.data()}) as QcRecord)
  records.sort((a,b)=>String(b.createdAt||b.date||'').localeCompare(String(a.createdAt||a.date||'')))
  return {ok:true,data:records,records}
}

export const qcApi={
  masterData:async ():Promise<ApiResponse<MasterData>>=>({ok:true,data:await loadQcMasterDataFirestore()}),
  records,
  logs:async ():Promise<ApiResponse<Record<string,unknown>[]>>=>{
    const user=await readApprovedFirebaseSession()
    if(!firestoreDb||!user.firebaseUid||(user.role!=='owner'&&!['view','edit'].includes(user.permissions?.qc_logs||'')))throw Error('Akses Activity Logs ditolak.')
    const historyEnabled=import.meta.env.VITE_QC_LEGACY_AUDIT==='true'
    const [snap,legacy,admin]=await Promise.all([
      getDocsFromServer(query(collection(firestoreDb,'qc_operational_audit'),orderBy('createdAt','desc'),limit(100))),
      historyEnabled?getDocsFromServer(query(collection(firestoreDb,'qc_legacy_activity_logs'),orderBy('Timestamp','desc'),limit(100))):Promise.resolve(null),
      user.role==='owner'?getDocsFromServer(query(collection(firestoreDb,'qc_admin_audit'),orderBy('createdAt','desc'),limit(100))):Promise.resolve(null)
    ])
    if(firebaseAuth?.currentUser?.uid!==user.firebaseUid)throw Error('Sesi berubah.')
    const fresh=await readApprovedFirebaseSession()
    if(fresh.firebaseUid!==user.firebaseUid||fresh.role!==user.role||(fresh.role!=='owner'&&!['view','edit'].includes(fresh.permissions?.qc_logs||'')))throw Error('Akses Activity Logs berubah.')
    const project=(d:{id:string;data:()=>Record<string,unknown>})=>{
      const x=d.data()
      return {...x,id:d.id,Timestamp:(x.createdAt as {toDate?:()=>Date}|undefined)?.toDate?.().toISOString()||''}
    }
    const logs=mergeQcAuditLogs(legacy?.docs.map(d=>({...d.data(),id:d.id}))||[],snap.docs.map(project),admin?.docs.map(project)||[])
    return {ok:true,data:logs}
  },
}
