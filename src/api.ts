import {mergeQcAuditLogs,projectEmployeeOrgAuditRecords,sanitizeAuditLogsForOfflineCache} from './qcAuditMerge.mjs'
import {readApprovedFirebaseSession} from './qcFirebaseSession'
import {loadQcMasterDataFirestore} from './qcMasterDataFirestore'
import {collection, getDocs, getDocsFromCache, getDocsFromServer, query, where, orderBy, limit, type QueryConstraint} from 'firebase/firestore'
import type {ApiResponse, MasterData, QcRecord} from './types'
import {firebaseAuth, firestoreDb} from './firebase'
import {getUserProfileDoc, listAllUsersFromServer} from './userRepository'
import {formatWitTimestamp} from './witTime'
import {witToday} from './witTime.mjs'
import {resolveQcDateRange, type QcRecordsScope} from './qcWindowCore.mjs'
import {isOfflineError} from './firestoreOfflineRead'
import {
  clearActivityLogsOfflineCopies,
  readActivityLogsOfflineCopy,
  writeActivityLogsOfflineCopy,
  type ActivityLogsCacheStatus,
} from './activityLogsOfflineCache.mjs'

export type ActivityLogsResponse=ApiResponse<Record<string,unknown>[]> & {
  fromCache?:boolean
  syncedAtWit?:string
  cacheStatus?:ActivityLogsCacheStatus|'online'
  cacheError?:string
}

export type ActivityLogsLoadOptions={
  uid?:string
  offlineOnly?:boolean
}

export function clearCachedActivityLogs(){
  clearActivityLogsOfflineCopies()
}

function buildOfflineLogsResponse(uid:string):ActivityLogsResponse{
  const copy=readActivityLogsOfflineCopy(uid)
  return {
    ok:copy.status!=='read_error',
    data:copy.logs,
    logs:copy.logs,
    fromCache:true,
    syncedAtWit:copy.syncedAtWit,
    cacheStatus:copy.status,
    cacheError:copy.errorMessage||undefined,
    message:copy.errorMessage||undefined,
  }
}

async function records(options?:{scope?:QcRecordsScope;todayWit?:string}):Promise<ApiResponse<QcRecord[]>>{
  if(!firestoreDb||!firebaseAuth)throw Error('Firebase belum tersedia.')
  await firebaseAuth.authStateReady()
  const current=firebaseAuth.currentUser
  if(!current)throw Error('Login Firebase diperlukan untuk Data QC.')
  const offline=typeof navigator!=='undefined'&&!navigator.onLine
  const readDocs=offline?getDocsFromCache:getDocs
  const profile=await getUserProfileDoc(current.uid,{db:firestoreDb,source:offline?'cache':'default'})
  const role=String(profile.data()?.role||'')
  const owner=String(profile.data()?.username||'')
  const range=resolveQcDateRange(options?.scope??{mode:'30d'},options?.todayWit||witToday())
  const source=collection(firestoreDb,'qc_records')
  const constraints:QueryConstraint[]=[]
  if(role.startsWith('mandor_'))constraints.push(where('inputtedBy','==',owner))
  if(range.fromDate)constraints.push(where('date','>=',range.fromDate))
  if(range.toDate)constraints.push(where('date','<=',range.toDate))
  const snapshot=await readDocs(constraints.length?query(source,...constraints):source)
  if(firebaseAuth.currentUser?.uid!==current.uid)throw Error('Sesi berubah.')
  const records=snapshot.docs.map(item=>({id:item.id,...item.data()}) as QcRecord)
  records.sort((a,b)=>String(b.createdAt||b.date||'').localeCompare(String(a.createdAt||a.date||'')))
  return {ok:true,data:records,records}
}

export const qcApi={
  masterData:async ():Promise<ApiResponse<MasterData>>=>({ok:true,data:await loadQcMasterDataFirestore()}),
  records,
  logs:async (options?:ActivityLogsLoadOptions):Promise<ActivityLogsResponse>=>{
    const offline=Boolean(options?.offlineOnly)||(typeof navigator!=='undefined'&&!navigator.onLine)
    const currentUid=String(options?.uid||firebaseAuth?.currentUser?.uid||'').trim()
    if(offline){
      return buildOfflineLogsResponse(currentUid)
    }
    try{
    const user=await readApprovedFirebaseSession()
    if(!firestoreDb||!user.firebaseUid||(user.role!=='owner'&&!['view','edit'].includes(user.permissions?.qc_logs||'')))throw Error('Akses Activity Logs ditolak.')
    const db=firestoreDb
    const historyEnabled=import.meta.env.VITE_QC_LEGACY_AUDIT==='true'
    const isOwner=user.role==='owner'
    const safeFetch=(col:string,orderField:string,max=100)=>
      getDocsFromServer(query(collection(db,col),orderBy(orderField,'desc'),limit(max))).catch(()=>null)
    const [
      snap,legacy,admin,ubahSnap,hapusSnap,batchSnap,activitySnap,
      usersSnap,employeeOrgSnap,
    ]=await Promise.all([
      getDocsFromServer(query(collection(db,'qc_operational_audit'),orderBy('createdAt','desc'),limit(100))),
      historyEnabled?safeFetch('qc_legacy_activity_logs','Timestamp',100):Promise.resolve(null),
      isOwner?safeFetch('qc_admin_audit','createdAt',100):Promise.resolve(null),
      safeFetch('rekaman_ubah','waktu',100),
      safeFetch('rekaman_hapus','waktu',100),
      safeFetch('import_batch','waktu',100),
      getDocsFromServer(query(collection(firestoreDb,'activity_logs'),orderBy('Timestamp','desc'),limit(100))).catch(()=>null),
      isOwner?listAllUsersFromServer(db).catch(()=>null):Promise.resolve(null),
      safeFetch('employee_org_audit','createdAt',100),
    ])
    if(firebaseAuth?.currentUser?.uid!==user.firebaseUid)throw Error('Sesi berubah.')
    const fresh=await readApprovedFirebaseSession()
    if(fresh.firebaseUid!==user.firebaseUid||fresh.role!==user.role||(fresh.role!=='owner'&&!['view','edit'].includes(fresh.permissions?.qc_logs||'')))throw Error('Akses Activity Logs berubah.')
    const actorNames:Record<string,string>={}
    for(const d of usersSnap?.docs||[]){
      const uname=String(d.data()?.username||'').trim()
      if(uname)actorNames[d.id]='@'+uname
    }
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
    const baseLogs=mergeQcAuditLogs(
      legacy?.docs.map(d=>({...d.data(),id:d.id}))||[],
      snap.docs.map(project),
      admin?.docs.map(project)||[],
      {actorNames},
    )
    const employeeOrgLogs=projectEmployeeOrgAuditRecords(
      employeeOrgSnap?.docs.map(d=>({id:d.id,...d.data()}))||[],
      {actorNames},
    )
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
        BeforeValue:String(x.nilai_lama??''),
        AfterValue:String(x.nilai_baru??''),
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
    const seen=new Set<string>()
    const logs=[...baseLogs,...employeeOrgLogs,...ubahLogs,...hapusLogs,...batchLogs,...systemActivityLogs]
      .filter(item=>{const key=String(item.AuditId||'');if(!key||seen.has(key))return false;seen.add(key);return true})
      .sort((a,b)=>String(b.Timestamp||'').localeCompare(String(a.Timestamp||'')))
    const nowMs=Date.now()
    const minimalOfflineSummary=sanitizeAuditLogsForOfflineCache(logs) as unknown as Record<string,unknown>[]
    const syncedAtWit=writeActivityLogsOfflineCopy(user.firebaseUid,minimalOfflineSummary,{nowMs})||formatWitTimestamp(nowMs)
    return {ok:true,data:logs,logs,fromCache:false,syncedAtWit,cacheStatus:'online'}
    }catch(error){
      if(isOfflineError(error)){
        return buildOfflineLogsResponse(currentUid)
      }
      throw error
    }
  },
}
