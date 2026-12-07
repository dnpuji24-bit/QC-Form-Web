import {mergeQcAuditLogs} from './qcAuditMerge.mjs'
import {readApprovedFirebaseSession} from './qcFirebaseSession'
import {loadQcMasterDataFirestore} from './qcMasterDataFirestore'
import {collection, getDocs, getDocsFromCache, getDocsFromServer, query, where, orderBy, limit} from 'firebase/firestore'
import type {ApiResponse, MasterData, QcRecord} from './types'
import {firebaseAuth, firestoreDb} from './firebase'
import {getUserProfileDoc} from './userRepository'

async function records():Promise<ApiResponse<QcRecord[]>>{
  if(!firestoreDb||!firebaseAuth)throw Error('Firebase belum tersedia.')
  await firebaseAuth.authStateReady()
  const current=firebaseAuth.currentUser
  if(!current)throw Error('Login Firebase diperlukan untuk Data QC.')
  const offline=typeof navigator!=='undefined'&&!navigator.onLine
  const readDocs=offline?getDocsFromCache:getDocs
  const profile=await getUserProfileDoc(current.uid,{db:firestoreDb,source:offline?'cache':'default'})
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
    const [snap,legacy,admin,ubahSnap,hapusSnap,batchSnap,activitySnap]=await Promise.all([
      getDocsFromServer(query(collection(firestoreDb,'qc_operational_audit'),orderBy('createdAt','desc'),limit(100))),
      historyEnabled?getDocsFromServer(query(collection(firestoreDb,'qc_legacy_activity_logs'),orderBy('Timestamp','desc'),limit(100))):Promise.resolve(null),
      user.role==='owner'?getDocsFromServer(query(collection(firestoreDb,'qc_admin_audit'),orderBy('createdAt','desc'),limit(100))):Promise.resolve(null),
      getDocsFromServer(query(collection(firestoreDb,'rekaman_ubah'),orderBy('waktu','desc'),limit(100))).catch(()=>null),
      getDocsFromServer(query(collection(firestoreDb,'rekaman_hapus'),orderBy('waktu','desc'),limit(100))).catch(()=>null),
      getDocsFromServer(query(collection(firestoreDb,'import_batch'),orderBy('waktu','desc'),limit(100))).catch(()=>null),
      getDocsFromServer(query(collection(firestoreDb,'activity_logs'),orderBy('Timestamp','desc'),limit(100))).catch(()=>null),
    ])
    if(firebaseAuth?.currentUser?.uid!==user.firebaseUid)throw Error('Sesi berubah.')
    const fresh=await readApprovedFirebaseSession()
    if(fresh.firebaseUid!==user.firebaseUid||fresh.role!==user.role||(fresh.role!=='owner'&&!['view','edit'].includes(fresh.permissions?.qc_logs||'')))throw Error('Akses Activity Logs berubah.')
    const project=(d:{id:string;data:()=>Record<string,unknown>})=>{
      const x=d.data()
      return {...x,id:d.id,Timestamp:(x.createdAt as {toDate?:()=>Date}|undefined)?.toDate?.().toISOString()||''}
    }
    const isoTime=(v:unknown)=>{
      if(v&&typeof v==='object'&&'toDate' in v&&typeof(v as {toDate?:unknown}).toDate==='function'){
        try{return(v as {toDate:()=>Date}).toDate().toISOString()}catch{return''}
      }
      return typeof v==='string'?v:''
    }
    const baseLogs=mergeQcAuditLogs(legacy?.docs.map(d=>({...d.data(),id:d.id}))||[],snap.docs.map(project),admin?.docs.map(project)||[])
    const ubahLogs=(ubahSnap?.docs||[]).map(d=>{
      const x=d.data() as Record<string,unknown>
      return {
        AuditId:'ubah_'+d.id,
        Timestamp:isoTime(x.waktu)||String(x.waktu_wit||''),
        Username:String(x.diubah_oleh||'-'),
        FullName:String(x.diubah_oleh||'-'),
        Role:String(x.diubah_oleh_role||'-'),
        ActionType:'UBAH_REKAMAN_FINAL',
        Description:`[${String(x.tabel||'-')} · ${String(x.id_rekaman||'-')}] kolom "${String(x.kolom||'-')}": ${String(x.nilai_lama??'')} → ${String(x.nilai_baru??'')} (Alasan: ${String(x.alasan||'-')})`,
        IP_Device:'Web',
        Source:'rekaman_ubah',
      }
    })
    const hapusLogs=(hapusSnap?.docs||[]).map(d=>{
      const x=d.data() as Record<string,unknown>
      const restored=Boolean(String(x.dipulihkan_oleh||'').trim())
      return {
        AuditId:'hapus_'+d.id,
        Timestamp:isoTime(x.waktu)||String(x.waktu_wit||''),
        Username:String(x.dihapus_oleh||'-'),
        FullName:String(x.dihapus_oleh||'-'),
        Role:String(x.dihapus_oleh_role||'-'),
        ActionType:restored?'HAPUS_LEMBUT (DIPULIHKAN)':'HAPUS_LEMBUT',
        Description:`[${String(x.tabel||'-')} · ${String(x.id_rekaman||'-')}] Alasan: ${String(x.alasan||'-')}${restored?` · Dipulihkan oleh ${String(x.dipulihkan_oleh)} (${String(x.waktu_pulih_wit||'')})`:''}`,
        IP_Device:'Web',
        Source:'rekaman_hapus',
      }
    })
    const batchLogs=(batchSnap?.docs||[]).map(d=>{
      const x=d.data() as Record<string,unknown>
      const jenis=String(x.jenis||'').toLowerCase()==='impor'?'IMPOR_EXCEL':'EKSPOR_EXCEL'
      return {
        AuditId:'batch_'+d.id,
        Timestamp:isoTime(x.waktu)||String(x.waktu_wit||''),
        Username:String(x.username||'-'),
        FullName:String(x.username||'-'),
        Role:'-',
        ActionType:jenis,
        Description:`[${String(x.modul||'-')} · ${String(x.versi_format||'v1')}] ${String(x.berkas||'-')} — ${Number(x.jumlah_baris||0)} baris, ${Number(x.jumlah_gagal||0)} gagal (${String(x.status||'-')})`,
        IP_Device:'Web',
        Source:'import_batch',
      }
    })
    const systemActivityLogs=(activitySnap?.docs||[]).map(d=>{
      const x=d.data() as Record<string,unknown>
      return {
        AuditId:'activity_'+d.id,
        Timestamp:isoTime(x.Timestamp)||String(x.Timestamp||''),
        Username:String(x.Username||'system-retention'),
        FullName:String(x.FullName||'Retensi Otomatis 2 Tahun WIT'),
        Role:String(x.Role||'system'),
        ActionType:String(x.ActionType||'STORAGE_RETENTION_DOWNSCALE'),
        Description:String(x.Description||'-'),
        IP_Device:String(x.IP_Device||'supabase-edge-cron'),
        Source:String(x.Source||'qc-storage-retention'),
      }
    })
    const logs=[...baseLogs,...ubahLogs,...hapusLogs,...batchLogs,...systemActivityLogs].sort((a,b)=>String(b.Timestamp||'').localeCompare(String(a.Timestamp||'')))
    return {ok:true,data:logs}
  },
}
