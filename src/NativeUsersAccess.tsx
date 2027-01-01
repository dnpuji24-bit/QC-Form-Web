import {NativeNameReview} from './NativeNameRequests'
import {useEffect,useMemo,useState,type FormEvent} from 'react'
import {collection,getDocsFromServer} from 'firebase/firestore'
import {firebaseAuth,firestoreDb} from './firebase'
import {readApprovedFirebaseSession} from './qcFirebaseSession'
import {listNativeRegistrations,registerNativeAccount,reviewNativeRegistration,nativeRegistrationRoles,type NativeRegistrationRole,type NativeRegistrationRequest} from './qcNativeRegistration'
import {PERMISSION_CATALOG,normalizedPermissions,isQcMandor,qcReportPermissionMode,type AccessMode,type QcReportPermission} from './accessControl'
import {saveNativeRolePermissions,saveNativeUserActive,saveNativeUserKaryawan,saveNativeUserRole,sendNativeUserPasswordReset,type NativeRolePermissions} from './nativeOwnerAccess'
import {listAllUsersFromServer} from './userRepository'
import PageTabs from './components/PageTabs'
import {useDebouncedValue} from './hooks/useDebouncedValue'
import {useProgressiveRows} from './hooks/useProgressiveRows'
import {useFirestorePaginatedList} from './hooks/useFirestorePaginatedList'
import {TableSkeletonRows} from './components/TableSkeletonRows'
import {TablePaginationFooter} from './components/TablePaginationFooter'
import './native-users-access.css'

type Row={uid:string;username:string;fullName:string;email?:string;role:string;active:boolean;status:string;karyawan_id?:string;passwordResetSentAt?:{toDate?:()=>Date}}
type EmployeeOption={id:string;employeeId:string;fullName:string;jobTitle:string}
type View='users'|'permissions'|'registrations'|'logs'
const endpoint=import.meta.env.VITE_QC_NATIVE_ADMIN_URL as string|undefined
const validMode=(v:unknown):v is AccessMode=>v==='none'||v==='view'||v==='edit'
const permissionsFor=(role:NativeRegistrationRole,raw?:Record<string,unknown>):NativeRolePermissions=>{
 const saved=Object.fromEntries(Object.entries(raw||{}).filter(([,mode])=>validMode(mode))) as NativeRolePermissions
 const defaults=normalizedPermissions({role,permissions:saved})
 return Object.fromEntries(PERMISSION_CATALOG.map(p=>{
   const value=saved[p.key]
   if(p.reportAction)return[p.key,qcReportPermissionMode({role,permissions:saved},p.key as QcReportPermission)]
   return[p.key,validMode(value)?value:defaults[p.key]||'none']
 })) as NativeRolePermissions
}
async function owner(){
 const user=await readApprovedFirebaseSession()
 if(user.role!=='owner'||!firestoreDb||firebaseAuth?.currentUser?.uid!==user.firebaseUid)throw Error('Owner aktif diperlukan.')
 return {db:firestoreDb,uid:user.firebaseUid}
}
/** Only unrelated trusted backend operations use this endpoint. Role and
 * permission changes use authenticated Firestore transactions instead. */
export async function command(body:Record<string,unknown>,expectedUid?:string):Promise<Record<string,unknown>>{
 const {uid}=await owner()
 if(expectedUid!==undefined&&uid!==expectedUid)throw Error('Sesi berubah.')
 if(!endpoint)throw Error('Layanan aktivasi akun baru belum dikonfigurasi. Perubahan role dan permission pengguna yang sudah ada tetap tersedia.')
 const url=new URL(endpoint)
 if(url.protocol!=='https:'&&!(url.protocol==='http:'&&['localhost','127.0.0.1'].includes(url.hostname)))throw Error('Endpoint tidak aman.')
 const current=firebaseAuth?.currentUser
 if(!current||current.uid!==uid)throw Error('Sesi berubah.')
 const token=await current.getIdToken()
 if(firebaseAuth?.currentUser?.uid!==uid)throw Error('Sesi berubah.')
 const response=await fetch(url,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body),cache:'no-store',redirect:'error'})
 const result=await response.json()
 if(firebaseAuth?.currentUser?.uid!==uid)throw Error('Sesi berubah. Periksa status transaksi sebelum mencoba lagi.')
 if(!response.ok||!result||result.ok!==true)throw Error(String(result?.error||'Perubahan gagal.'))
 return result as Record<string,unknown>
}
const AUDIT_ACTION_LABELS:Record<string,string>={
 setRole:'Ubah Role',
 setActive:'Ubah Status Aktif',
 setKaryawan:'Tautan Karyawan',
 resetPassword:'Atur Ulang Sandi',
 setPermissions:'Ubah Izin Role',
 approveRegistration:'Setujui Registrasi',
 rejectRegistration:'Tolak Registrasi',
}
const auditBadgeClass=(act:string)=>act==='approveRegistration'?'ua-audit-badge ua-audit-approve':act==='rejectRegistration'?'ua-audit-badge ua-audit-reject':act==='resetPassword'?'ua-audit-badge ua-audit-reset':'ua-audit-badge'
export function NativeAdminLogs({actorNames={}}:{actorNames?:Record<string,string>}={}){
 const [verified,setVerified]=useState(false),[authError,setAuthError]=useState('')
 const [logQuery,setLogQuery]=useState(''),[actionFilter,setActionFilter]=useState('all')
 const debouncedLogQuery=useDebouncedValue(logQuery)
 useEffect(()=>{
   let active=true
   void owner().then(()=>{if(active){setVerified(true);setAuthError('')}}).catch(()=>{if(active){setVerified(false);setAuthError('Log administrasi belum dapat dimuat atau akses ditolak.')}})
   return()=>{active=false}
 },[])
 const pager=useFirestorePaginatedList<Record<string,unknown>>({
   db:firestoreDb,
   collectionPath:'qc_admin_audit',
   sortField:'createdAt',
   sortDirection:'desc',
   pageSize:50,
   queryKey:'qc_admin_audit:desc',
   enabled:verified,
   mapDoc:d=>({id:d.id,...d.data()}),
   getId:r=>String(r.id||''),
 })
 const filteredLogs=useMemo(()=>{
   const q=debouncedLogQuery.trim().toLowerCase()
   return pager.items.filter(row=>{
     const act=String(row.action||'')
     if(actionFilter!=='all'&&act!==actionFilter)return false
     if(!q)return true
     const actorLabel=actorNames[String(row.actorUid||'')]||''
     const targetLabel=actorNames[String(row.target||'')]||''
     return [act,AUDIT_ACTION_LABELS[act]||'',row.target,targetLabel,row.before,row.after,row.actorUid,actorLabel].some(v=>String(v||'').toLowerCase().includes(q))
   })
 },[pager.items,actionFilter,debouncedLogQuery,actorNames])
 const message=authError||(pager.error?'Log administrasi belum dapat dimuat atau akses ditolak.':'')
 return <section className="ua-pane" data-readonly-audit="true">
   <div className="ua-section-bar"><div><h3>Riwayat perubahan akses</h3><p>Daftar kejadian baca-saja (50 tindakan per halaman dari Firestore). Mencatat perubahan peran, status, tautan karyawan, atur ulang sandi, rincian izin, dan persetujuan registrasi secara permanen.</p></div><div className="ua-section-bar-actions"><span className="ua-readonly-pill">Hanya-baca · Permanen</span><span className="ua-muted">{filteredLogs.length} dari {pager.items.length} entri</span><button type="button" disabled={pager.loading||pager.loadingMore} onClick={()=>void pager.reload()}>↻ Refresh Log</button></div></div>
   {message&&<p role="status" className="ua-message">{message}</p>}
   <div className="ua-filters">
     <label>Cari riwayat<input type="search" value={logQuery} onChange={e=>setLogQuery(e.target.value)} placeholder="Pelaku, target, nilai sebelum/sesudah…"/></label>
     <label>Jenis tindakan<select value={actionFilter} onChange={e=>setActionFilter(e.target.value)}><option value="all">Semua Tindakan</option>{Object.entries(AUDIT_ACTION_LABELS).map(([k,label])=><option key={k} value={k}>{label}</option>)}</select></label>
   </div>
   <div className="ua-scroll"><table className="ua-table"><thead><tr><th>Waktu</th><th>Tindakan</th><th>Target</th><th>Nilai lama</th><th>Nilai baru</th><th>Pelaku</th></tr></thead>
     <tbody>{pager.loading&&!pager.items.length?<TableSkeletonRows columns={6} label="Memuat riwayat akses…"/>:filteredLogs.map(row=>{
       const act=String(row.action||'—'),targetKey=String(row.target||'—'),actorUid=String(row.actorUid||'—')
       return <tr key={String(row.id)}><td>{String((row.createdAt as {toDate?:()=>Date}|undefined)?.toDate?.().toLocaleString('id-ID')||'—')}</td><td><span className={auditBadgeClass(act)}>{AUDIT_ACTION_LABELS[act]||act}</span></td><td>{actorNames[targetKey]?`${actorNames[targetKey]} (${targetKey})`:targetKey}</td><td className="ua-audit-diff">{String(row.before||'—')}</td><td className="ua-audit-diff">{String(row.after||'—')}</td><td>{actorNames[actorUid]?`${actorNames[actorUid]} (${actorUid})`:actorUid}</td></tr>
     })}</tbody>
   </table></div>{!filteredLogs.length&&!pager.loading&&<p className="ua-muted">Belum ada log perubahan yang cocok.</p>}
   <TablePaginationFooter
     visibleCount={filteredLogs.length}
     hasMore={pager.hasMore}
     loading={pager.loading}
     loadingMore={pager.loadingMore}
     itemLabel="riwayat"
     onLoadMore={()=>void pager.loadMore()}
   />
 </section>
}
export default function NativeUsersAccess(){
 const [ownerAccess,setOwnerAccess]=useState<'checking'|'ok'|'denied'>('checking')
 const [users,setUsers]=useState<Row[]>([]),[requests,setRequests]=useState<NativeRegistrationRequest[]>([])
 const [employees,setEmployees]=useState<EmployeeOption[]>([])
 const [serverTemplates,setServerTemplates]=useState<Record<string,NativeRolePermissions>>({})
 const [draftTemplates,setDraftTemplates]=useState<Record<string,NativeRolePermissions>>({})
 const [unsyncedRoleKeys,setUnsyncedRoleKeys]=useState<Record<string,string[]>>({})
 const [draftRoles,setDraftRoles]=useState<Record<string,NativeRegistrationRole>>({})
 const [draftKaryawan,setDraftKaryawan]=useState<Record<string,string>>({})
 const [requestRoles,setRequestRoles]=useState<Record<string,NativeRegistrationRole>>({})
 const [selectedRole,setSelectedRole]=useState<NativeRegistrationRole>('manager')
 const [view,setView]=useState<View>('users'),[queryText,setQueryText]=useState(''),[roleFilter,setRoleFilter]=useState('all'),[statusFilter,setStatusFilter]=useState<'all'|'active'|'inactive'>('all')
 const [permissionSearch,setPermissionSearch]=useState(''),[permissionGroup,setPermissionGroup]=useState('all'),[onlyDirtyPermissions,setOnlyDirtyPermissions]=useState(false)
 const [permView,setPermView]=useState<'matrix'|'edit'>('matrix')
 const [showAddUser,setShowAddUser]=useState(false)
 const [infoOpen,setInfoOpen]=useState(false)
 const [newUserDraft,setNewUserDraft]=useState({fullName:'',username:'',email:'',password:'',confirmPassword:'',role:'pengunjung' as NativeRegistrationRole})
 const debouncedQueryText=useDebouncedValue(queryText)
 const debouncedPermissionSearch=useDebouncedValue(permissionSearch)
 const [busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState(false)
 async function load(){
   let verified:Awaited<ReturnType<typeof owner>>
   try{
     verified=await owner()
   }catch(err){
     setOwnerAccess('denied')
     throw err
   }
   setOwnerAccess('ok')
   const{db,uid}=verified
   const [accounts,registrations,templates,employeeSnap]=await Promise.all([
     listAllUsersFromServer(db),listNativeRegistrations(),getDocsFromServer(collection(db,'role_access')),
     getDocsFromServer(collection(db,'master_employees')).catch(()=>null),
   ])
   if(firebaseAuth?.currentUser?.uid!==uid)throw Error('Sesi Owner berubah.')
   const values=accounts.docs.map(d=>({...d.data(),uid:d.id} as Row)).sort((a,b)=>String(a.fullName||a.username).localeCompare(String(b.fullName||b.username),'id'))
   const empList:EmployeeOption[]=employeeSnap?employeeSnap.docs.map(d=>{
     const raw=d.data()
     return {id:d.id,employeeId:String(raw?.employeeId||d.id).trim(),fullName:String(raw?.fullName||raw?.employeeId||d.id).trim(),jobTitle:String(raw?.jobTitle||'').trim()}
   }).sort((a,b)=>a.fullName.localeCompare(b.fullName,'id',{numeric:true})):[]
   const mapped:Record<string,NativeRolePermissions>={}
   const unsynced:Record<string,string[]>={}
   for(const role of nativeRegistrationRoles){
     const raw=templates.docs.find(d=>d.id===role)?.data()?.permissions as Record<string,unknown>|undefined
     mapped[role]=permissionsFor(role,raw)
     unsynced[role]=PERMISSION_CATALOG.filter(p=>!validMode(raw?.[p.key])).map(p=>p.key)
   }
   setUsers(values);setRequests(registrations);setEmployees(empList);setServerTemplates(mapped);setDraftTemplates(mapped);setUnsyncedRoleKeys(unsynced)
   setDraftRoles({});setDraftKaryawan({});setRequestRoles({})
 }
 async function run(action:()=>Promise<void>,success='Perubahan berhasil disimpan dan diverifikasi dari server.'){
   setBusy(true);setMessage('');setError(false)
   try{await action();await load();setMessage(success)}
   catch(e){setError(true);setMessage(e instanceof Error?e.message:'Perubahan gagal. Refresh sebelum mencoba kembali.')}
   finally{setBusy(false)}
 }
 function refresh(){
   const hasDirtyRole=Object.keys(draftRoles).some(uid=>users.find(u=>u.uid===uid)?.role!==draftRoles[uid])
   const hasDirtyKaryawan=Object.keys(draftKaryawan).some(uid=>String(users.find(u=>u.uid===uid)?.karyawan_id||'').trim()!==draftKaryawan[uid])
   if(!busy&&(dirtyPermissions>0||hasDirtyRole||hasDirtyKaryawan)&&!window.confirm('Buang perubahan yang belum disimpan?'))return
   void run(async()=>{},'Data terbaru dimuat dari Firestore.')
 }
 useEffect(()=>{void run(async()=>{},'Data pengguna dan role berhasil dimuat.')},[])
 const actorNames=useMemo(()=>Object.fromEntries(users.map(u=>[u.uid,'@'+u.username])),[users])
 const employeeById=useMemo(()=>Object.fromEntries(employees.map(e=>[e.id,e])),[employees])
 const linkedOwnerByEmpId=useMemo(()=>{
   const map:Record<string,string>={}
   for(const u of users){
     const kid=String(u.karyawan_id||'').trim()
     if(kid)map[kid]=u.username
   }
   return map
 },[users])
 const filtered=useMemo(()=>users.filter(u=>{
   const q=debouncedQueryText.trim().toLowerCase()
   const linked=u.karyawan_id?employeeById[u.karyawan_id]:undefined
   const statusOk=statusFilter==='all'||(statusFilter==='active'?u.active:!u.active)
   return statusOk&&(roleFilter==='all'||roleFilter===u.role)&&(!q||[u.username,u.fullName,u.email,u.role,u.status,u.karyawan_id,linked?.employeeId,linked?.fullName].some(value=>String(value||'').toLowerCase().includes(q)))
 }),[users,debouncedQueryText,roleFilter,statusFilter,employeeById])
 const userPager=useProgressiveRows(filtered,{
   sortComparator:(a,b)=>String(a.fullName||a.username).localeCompare(String(b.fullName||b.username),'id'),
   getId:u=>u.uid,
   resetKey:`${debouncedQueryText}|${roleFilter}|${statusFilter}`,
 })
 const currentDraft=draftTemplates[selectedRole]||permissionsFor(selectedRole)
 const currentServer=serverTemplates[selectedRole]||permissionsFor(selectedRole)
 const dirtyPermissions=PERMISSION_CATALOG.filter(item=>currentDraft[item.key]!==currentServer[item.key]).length
 const unsyncedKeys=unsyncedRoleKeys[selectedRole]||[]
 const unsyncedKeySet=new Set(unsyncedKeys)
 const unsyncedCount=unsyncedKeys.length
 const canSaveTemplate=dirtyPermissions>0||unsyncedCount>0
 const permissionRows=PERMISSION_CATALOG.filter(item=>(permissionGroup==='all'||item.group===permissionGroup)
   &&(!debouncedPermissionSearch.trim()||[item.group,item.menu,item.subMenu,item.key].some(x=>x.toLowerCase().includes(debouncedPermissionSearch.trim().toLowerCase()))))
 const editPermissionRows=onlyDirtyPermissions?permissionRows.filter(item=>currentDraft[item.key]!==currentServer[item.key]):permissionRows
 async function saveRole(row:Row){
   const proposed=draftRoles[row.uid]||row.role
   if(proposed===row.role)return
   if(!window.confirm('Ubah role @'+row.username+' dari '+row.role+' menjadi '+proposed+'? Hak akses akan mengikuti role baru.'))return
   await run(()=>saveNativeUserRole(row.uid,proposed,row.role),'Role @'+row.username+' berhasil diubah menjadi '+proposed+'.')
 }
 async function saveKaryawan(row:Row){
   const currentId=String(row.karyawan_id||'').trim()
   const proposed=draftKaryawan[row.uid]!==undefined?draftKaryawan[row.uid]:currentId
   if(proposed===currentId)return
   const emp=proposed?employeeById[proposed]:undefined
   const confirmText=proposed
     ?`Tautkan akun @${row.username} ke karyawan ${emp?`${emp.fullName} (${emp.employeeId})`:proposed}?`
     :`Lepaskan tautan karyawan dari akun @${row.username}?`
   if(!window.confirm(confirmText))return
   await run(()=>saveNativeUserKaryawan(row.uid,proposed,currentId),
     proposed
       ?`Tautan karyawan untuk @${row.username} berhasil disimpan (${emp?emp.fullName:proposed}).`
       :`Tautan karyawan untuk @${row.username} berhasil dilepaskan.`)
 }
 async function toggleActive(row:Row){
   const target=!row.active
   if(!window.confirm((target?'Aktifkan kembali':'Nonaktifkan akses aplikasi')+' @'+row.username+'?'))return
   await run(()=>saveNativeUserActive(row.uid,target,row.active),
     'Akses aplikasi @'+row.username+' '+(target?'diaktifkan':'dinonaktifkan')+'.')
 }
 async function saveTemplate(){
   if(!canSaveTemplate)return
   const confirmMsg=dirtyPermissions>0&&unsyncedCount>0
     ?'Simpan '+dirtyPermissions+' perubahan permission (dan sinkronkan '+unsyncedCount+' izin baru) untuk seluruh pengguna dengan role '+selectedRole+'?'
     :dirtyPermissions>0
       ?'Simpan '+dirtyPermissions+' perubahan permission untuk seluruh pengguna dengan role '+selectedRole+'?'
       :'Sinkronkan '+unsyncedCount+' izin baru ke dokumen server untuk seluruh pengguna dengan role '+selectedRole+'?'
   if(!window.confirm(confirmMsg))return
   await run(()=>saveNativeRolePermissions(selectedRole,currentDraft),
     'Hak akses role '+selectedRole+' sudah disimpan di Firestore. Akun terkait akan menerima izin baru setelah sesi diperbarui.')
 }
 async function review(row:NativeRegistrationRequest,decision:'approve'|'reject'){
   const nextRole=requestRoles[row.uid]||(nativeRegistrationRoles.includes(row.approvedRole as NativeRegistrationRole)?row.approvedRole as NativeRegistrationRole:row.requestedRole)
   let rejectionReason=''
   if(decision==='reject'){
     const input=window.prompt('Masukkan alasan penolakan registrasi @'+row.username+' (wajib, minimal 3 karakter):','')
     if(input===null)return
     rejectionReason=input.trim()
     if(rejectionReason.length<3){setError(true);setMessage('Alasan penolakan wajib diisi minimal 3 karakter.');return}
   }else{
     if(!window.confirm('Setujui dan aktifkan akun @'+row.username+' sebagai role '+nextRole+'? Pendaftar akan langsung dapat masuk ke web.'))return
   }
   await run(()=>reviewNativeRegistration(row.uid,decision,nextRole,rejectionReason),
     decision==='approve'
       ?'Registrasi @'+row.username+' disetujui sebagai '+nextRole+'. Akun sudah aktif dan langsung bisa login ke web.'
       :'Registrasi @'+row.username+' ditolak dengan alasan tercatat.')
 }
 const active=users.filter(u=>u.active).length
 const pending=requests.filter(r=>r.status==='pending'||r.status==='approved_for_provisioning').length
 const matrixRoles=['owner',...nativeRegistrationRoles] as const
 async function resetPassword(row:Row){
   const targetEmail=String(row.email||'').trim()
   if(!targetEmail){setError(true);setMessage('Akun @'+row.username+' belum memiliki alamat email terdaftar.');return}
   if(!window.confirm('Kirim tautan atur ulang sandi ke email '+targetEmail+' untuk akun @'+row.username+'? Pengguna akan menetapkan sandi baru lewat tautan email tersebut.'))return
   await run(async()=>{await sendNativeUserPasswordReset(row.uid,targetEmail)},
     'Tautan atur ulang sandi berhasil dikirim ke '+targetEmail+' (@'+row.username+') dan tercatat di Riwayat.')
 }
 async function handleAddUserSubmit(e:FormEvent){
   e.preventDefault()
   const name=newUserDraft.fullName.trim()
   const uname=newUserDraft.username.trim().toLowerCase()
   const mail=newUserDraft.email.trim().toLowerCase()
   const password=newUserDraft.password
   if(name.length<2||name.length>120){setError(true);setMessage('Nama lengkap wajib diisi (2–120 karakter).');return}
   if(!/^[a-z0-9_]{3,40}$/.test(uname)){setError(true);setMessage('Username wajib 3–40 karakter huruf kecil, angka, atau garis bawah (_).');return}
   if(!mail||!mail.includes('@')){setError(true);setMessage('Email valid wajib diisi.');return}
   if(password.length<8){setError(true);setMessage('Kata sandi awal minimal 8 karakter.');return}
   if(password!==newUserDraft.confirmPassword){setError(true);setMessage('Konfirmasi kata sandi tidak cocok.');return}
   if(users.some(u=>u.username.toLowerCase()===uname)){setError(true);setMessage('Username @'+uname+' sudah terdaftar.');return}
   const role=newUserDraft.role
   if(endpoint){
     await run(async()=>{
       await command({action:'createUser',fullName:name,username:uname,email:mail,password,role})
       setShowAddUser(false)
       setNewUserDraft({fullName:'',username:'',email:'',password:'',confirmPassword:'',role:'pengunjung'})
     },'Akun baru @'+uname+' ('+role+') berhasil dibuat melalui layanan administrasi.')
     return
   }
   await run(async()=>{
     const created=await registerNativeAccount({username:uname,fullName:name,email:mail,password,requestedRole:role})
     if(created.status!=='approved'){
       await reviewNativeRegistration(created.uid,'approve',role)
     }
     setShowAddUser(false)
     setNewUserDraft({fullName:'',username:'',email:'',password:'',confirmPassword:'',role:'pengunjung'})
   },'Akun baru @'+uname+' ('+role+') berhasil dibuat dan langsung aktif! Pengguna sudah bisa login sekarang.')
 }
 if(ownerAccess==='denied'){
   return <div className="ua-workspace"><section className="ua-pane ua-denied" data-owner-denied="true" role="alert">
     <h3>Akses Ditolak</h3>
     <p>Halaman Pengguna &amp; Hak Akses hanya dapat dibuka oleh akun Owner yang aktif dan terverifikasi.</p>
   </section></div>
 }
 return <div className="ua-workspace">
   <div className="ua-intro">
     <div><h2>Users & Access</h2><p>Kelola pengguna, matriks hak akses, persetujuan pendaftaran, dan riwayat langsung di Firestore. Perubahan hanya diizinkan untuk Owner.</p></div>
     <button type="button" onClick={refresh} disabled={busy}>↻ Refresh</button>
   </div>
   <div className="ua-stats">
     {[
       {key:'all',label:'Total Pengguna',value:users.length,hint:'Lihat semua pengguna →',active:view==='users'&&statusFilter==='all',onClick:()=>{setView('users');setStatusFilter('all')}},
       {key:'active',label:'Aktif',value:active,hint:'Filter akun aktif →',active:view==='users'&&statusFilter==='active',onClick:()=>{setView('users');setStatusFilter('active')}},
       {key:'inactive',label:'Nonaktif',value:users.length-active,hint:'Filter akun nonaktif →',active:view==='users'&&statusFilter==='inactive',onClick:()=>{setView('users');setStatusFilter('inactive')}},
       {key:'pending',label:'Registrasi Pending',value:pending,hint:'Buka persetujuan →',active:view==='registrations',onClick:()=>setView('registrations')},
     ].map(x=><button key={x.key} type="button" className={'ua-stat-card ux-bounce-glass'+(x.active?' is-active':'')} onClick={x.onClick}><small>{x.label}</small><strong>{x.value}</strong><span className="ua-stat-hint">{x.hint}</span></button>)}
   </div>
   {message&&<p role="status" className={'ua-message '+(error?'ua-error':'ua-ok')}>{message}</p>}
   <div className="ua-tabs-row">
     <PageTabs<'users'|'permissions'|'registrations'|'logs'>
       ariaLabel="Pengelolaan pengguna"
       className="ua-page-tabs"
       value={view}
       onChange={setView}
       options={[
         {value:'users',label:'Kelola Pengguna',badge:users.length,disabled:busy},
         {value:'permissions',label:'Hak Akses Role',disabled:busy},
         {value:'registrations',label:'Registrasi',badge:pending||undefined,disabled:busy},
         {value:'logs',label:'Riwayat',disabled:busy},
       ]}
     />
     <div className={'ua-info-wrap'+(infoOpen?' is-open':'')} onMouseLeave={()=>setInfoOpen(false)}>
       <button
         type="button"
         className="ua-info-btn ux-bounce-glass"
         aria-label="Informasi penyimpanan role dan registrasi"
         aria-expanded={infoOpen}
         onClick={()=>setInfoOpen(open=>!open)}
       >i</button>
       <div className="ua-info-popover" role="tooltip">
         <strong>Role, tautan karyawan, persetujuan akun &amp; permission dapat disimpan sekarang.</strong> Begitu Owner menekan Setujui pada tab Registrasi atau membuat akun baru, akun langsung aktif di Firestore dan bisa langsung masuk ke web. Izin <code>ubah_rekaman_final</code> hanya dapat diberikan oleh Owner dan tidak otomatis aktif untuk Admin.
       </div>
     </div>
   </div>
   {view==='users'&&<section className="ua-pane">
     <div className="ua-section-bar">
       <div><h3>Daftar Pengguna</h3><p>Pilih role baru atau tautan karyawan lalu klik Simpan pada baris yang bersangkutan. Akun Owner terlindungi untuk role/status.</p></div>
       <div className="ua-section-bar-actions">
         <span>{filtered.length} dari {users.length} pengguna</span>
         <button type="button" className="ua-primary" disabled={busy} onClick={()=>setShowAddUser(open=>!open)}>{showAddUser?'Tutup Form':'+ Tambah Pengguna'}</button>
       </div>
     </div>
     {showAddUser&&<form className="ua-add-panel" onSubmit={e=>void handleAddUserSubmit(e)}>
       <div className="ua-add-head">
         <strong>Tambah Pengguna Baru</strong>
         <small>{endpoint?'Membuat akun baru langsung melalui layanan administrasi backend.':'Membuat akun Firebase Auth di sesi terpisah dan langsung mengaktifkannya tanpa memutus sesi Owner.'}</small>
       </div>
       <div className="ua-filters">
         <label>Nama Lengkap<input type="text" required minLength={2} maxLength={120} value={newUserDraft.fullName} onChange={e=>setNewUserDraft(p=>({...p,fullName:e.target.value}))} placeholder="Contoh: Budi Santoso"/></label>
         <label>Username<input type="text" required pattern="[a-z0-9_]{3,40}" value={newUserDraft.username} onChange={e=>setNewUserDraft(p=>({...p,username:e.target.value.toLowerCase()}))} placeholder="budi_santoso"/></label>
         <label>Email<input type="email" required value={newUserDraft.email} onChange={e=>setNewUserDraft(p=>({...p,email:e.target.value}))} placeholder="budi@perusahaan.co.id"/></label>
         <label>Peran<select value={newUserDraft.role} onChange={e=>setNewUserDraft(p=>({...p,role:e.target.value as NativeRegistrationRole}))}>{nativeRegistrationRoles.map(r=><option key={r} value={r}>{r}</option>)}</select></label>
         <label>Kata Sandi Awal<input type="password" required minLength={8} autoComplete="new-password" value={newUserDraft.password} onChange={e=>setNewUserDraft(p=>({...p,password:e.target.value}))} placeholder="Minimal 8 karakter"/></label>
         <label>Konfirmasi Sandi<input type="password" required minLength={8} autoComplete="new-password" value={newUserDraft.confirmPassword} onChange={e=>setNewUserDraft(p=>({...p,confirmPassword:e.target.value}))} placeholder="Ulangi kata sandi"/></label>
       </div>
       <div className="ua-actions">
         <button type="submit" className="ua-primary" disabled={busy}>Buat & Aktifkan Akun</button>
         <button type="button" disabled={busy} onClick={()=>setShowAddUser(false)}>Batal</button>
       </div>
     </form>}
     <div className="ua-filters">
       <label>Cari pengguna<input type="search" value={queryText} onChange={e=>setQueryText(e.target.value)} placeholder="Nama, username, email, karyawan atau jabatan…"/></label>
       <label>Filter Role<select value={roleFilter} onChange={e=>setRoleFilter(e.target.value)}><option value="all">Semua Role</option>{['owner',...nativeRegistrationRoles].map(r=><option key={r} value={r}>{r}</option>)}</select></label>
       <label>Filter Status<select value={statusFilter} onChange={e=>setStatusFilter(e.target.value as 'all'|'active'|'inactive')}><option value="all">Semua Status</option><option value="active">Aktif</option><option value="inactive">Nonaktif</option></select></label>
     </div>
     <div className="ua-scroll"><table className="ua-table"><thead><tr><th>Nama / Username</th><th>Email</th><th>Role Saat Ini</th><th>Ubah Role</th><th>Tautan Karyawan</th><th>Status</th><th>Aksi</th></tr></thead>
       <tbody>{busy&&!users.length?<TableSkeletonRows columns={7} label="Memuat daftar pengguna…"/>:userPager.visibleRows.map(row=>{
         const locked=row.role==='owner'||!['approved','APPROVED'].includes(row.status)
         const canLinkKaryawan=row.role==='owner'||['approved','APPROVED'].includes(row.status)
         const chosen=draftRoles[row.uid]||row.role,changed=chosen!==row.role
         const currentKaryawan=String(row.karyawan_id||'').trim()
         const chosenKaryawan=draftKaryawan[row.uid]!==undefined?draftKaryawan[row.uid]:currentKaryawan
         const karyawanChanged=chosenKaryawan!==currentKaryawan
         const linkedEmployee=currentKaryawan?employeeById[currentKaryawan]:undefined
         const missingCurrentEmployee=Boolean(currentKaryawan&&!linkedEmployee)
         const lastResetText=row.passwordResetSentAt?.toDate?.()?.toLocaleString('id-ID')||''
         return <tr key={row.uid} className={changed||karyawanChanged?'ua-modified':''}>
           <td>
             <strong>{row.fullName||row.username}</strong>
             <small>@{row.username}</small>
             {linkedEmployee&&<span className="ua-user-meta">{linkedEmployee.fullName} ({linkedEmployee.employeeId})</span>}
           </td>
           <td>{row.email||'—'}{lastResetText&&<small>Reset sandi: {lastResetText}</small>}</td><td><span className="ua-role-label">{row.role}</span></td>
           <td>{locked?<span className="ua-muted">{row.role==='owner'?'Owner dilindungi':'Belum approved'}</span>:
             <select aria-label={'Role baru '+row.username} value={chosen} disabled={busy} onChange={e=>setDraftRoles(prev=>({...prev,[row.uid]:e.target.value as NativeRegistrationRole}))}>{nativeRegistrationRoles.map(r=><option key={r} value={r}>{r}</option>)}</select>}</td>
           <td>{!canLinkKaryawan?<span className="ua-muted">Belum approved</span>:
             <select aria-label={'Tautan karyawan '+row.username} value={chosenKaryawan} disabled={busy} onChange={e=>setDraftKaryawan(prev=>({...prev,[row.uid]:e.target.value}))}>
               <option value="">— Belum ditautkan —</option>
               {missingCurrentEmployee&&<option value={currentKaryawan}>{currentKaryawan} (tidak ada di master)</option>}
               {employees.map(emp=>{
                 const takenBy=linkedOwnerByEmpId[emp.id]&&linkedOwnerByEmpId[emp.id]!==row.username?linkedOwnerByEmpId[emp.id]:''
                 return <option key={emp.id} value={emp.id} disabled={Boolean(takenBy)}>{emp.fullName} ({emp.employeeId}){takenBy?` — dipakai @${takenBy}`:''}</option>
               })}
             </select>}</td>
           <td><span className={'ua-state '+(row.active?'ua-state-ready':'ua-state-off')}>{row.active?'Aktif':'Nonaktif'}</span></td>
           <td><div className="ua-actions">
             {canLinkKaryawan&&<button type="button" className="ua-secondary" disabled={busy||!karyawanChanged} onClick={()=>void saveKaryawan(row)}>Simpan Karyawan</button>}
             {!locked&&<><button type="button" className="ua-primary" disabled={busy||!changed} onClick={()=>void saveRole(row)}>Simpan Role</button>
             <button type="button" disabled={busy} onClick={()=>void toggleActive(row)}>{row.active?'Nonaktifkan':'Aktifkan'}</button>
             <button type="button" className="ua-secondary" disabled={busy||!String(row.email||'').trim()} title={!String(row.email||'').trim()?'Akun ini belum memiliki alamat email terdaftar':'Kirim tautan atur ulang sandi ke email pengguna'} onClick={()=>void resetPassword(row)}>Atur Ulang Sandi</button></>}
           </div></td>
         </tr>})}</tbody></table></div>
     {!filtered.length&&!busy&&<p className="ua-muted">Tidak ada pengguna yang cocok dengan pencarian.</p>}
     <TablePaginationFooter
       visibleCount={userPager.visibleCount}
       totalCount={userPager.totalCount}
       hasMore={userPager.hasMore}
       loading={busy}
       itemLabel="pengguna"
       onLoadMore={userPager.loadMore}
     />
   </section>}
   {view==='permissions'&&<section className="ua-pane">
     <div className="ua-section-bar">
       <div><h3>Matriks Hak Akses & Permission per Role</h3><p>Owner selalu punya akses penuh. Lihat ringkasan centang lintas peran pada Matriks ({permissionRows.length} dari {PERMISSION_CATALOG.length} izin · {nativeRegistrationRoles.length} peran terkelola + Owner), atau buka Ubah per Role untuk menyunting izin.</p></div>
       <div className="ua-subtabs" role="group" aria-label="Mode tampilan hak akses">
         <button type="button" className={permView==='matrix'?'ua-primary':''} onClick={()=>setPermView('matrix')}>Matriks Hak Akses</button>
         <button type="button" className={permView==='edit'?'ua-primary':''} onClick={()=>setPermView('edit')}>Ubah per Role{dirtyPermissions?` (${dirtyPermissions})`:''}</button>
       </div>
     </div>
     {permView==='matrix'&&<>
       <div className="ua-filters">
         <label>Cari menu<input type="search" value={permissionSearch} onChange={e=>setPermissionSearch(e.target.value)} placeholder="Cari menu / sub-menu…"/></label>
         <label>Grup<select value={permissionGroup} onChange={e=>setPermissionGroup(e.target.value)}><option value="all">Semua</option><option value="Form QC">Form QC</option><option value="Data UnM">Data UnM</option></select></label>
       </div>
       <div className="ua-matrix-legend">
         <span><strong className="ua-check ua-check-edit">✓</strong> Edit / Penuh</span>
         <span><strong className="ua-check ua-check-view">✓</strong> Lihat saja</span>
         <span><strong className="ua-check ua-check-none">—</strong> Tidak akses</span>
         <small>Ketuk nama peran atau sel izin untuk menyunting peran terkait.</small>
       </div>
       <div className="ua-scroll"><table className="ua-table ua-matrix-table"><thead><tr><th className="ua-sticky-col">Izin / Menu</th>{matrixRoles.map(role=><th key={role} className="ua-matrix-col">{role==='owner'?<span>owner</span>:<button type="button" className="ua-role-col-btn" onClick={()=>{setSelectedRole(role);setPermView('edit')}} title={'Ubah izin role '+role}>{role}</button>}</th>)}</tr></thead>
         <tbody>{permissionRows.map(item=>{
           const rowDirty=nativeRegistrationRoles.some(r=>(draftTemplates[r]?.[item.key]||serverTemplates[r]?.[item.key])!==serverTemplates[r]?.[item.key])
           return <tr key={item.key} className={rowDirty?'ua-modified':''}>
           <td className="ua-sticky-col"><strong>{item.subMenu}</strong><small>{item.group} · {item.menu}</small></td>
           {matrixRoles.map(role=>{
             const mode:AccessMode=role==='owner'?'edit':((draftTemplates[role]||serverTemplates[role]||permissionsFor(role))[item.key]||'none')
             const icon=mode==='edit'?<span className="ua-check ua-check-edit" title={role+': Edit / Penuh'} aria-label="Edit">✓</span>
               :mode==='view'?<span className="ua-check ua-check-view" title={role+': Lihat saja'} aria-label="Lihat">✓</span>
               :<span className="ua-check ua-check-none" title={role+': Tidak akses'} aria-label="Tidak akses">—</span>
             return <td key={role} className="ua-matrix-cell">
               {role==='owner'?icon:<button type="button" className="ua-matrix-cell-btn" onClick={()=>{setSelectedRole(role);setPermView('edit')}} aria-label={'Ubah izin '+item.subMenu+' untuk role '+role} title={'Ubah izin '+item.subMenu+' ('+role+')'}>{icon}</button>}
             </td>
           })}
         </tr>})}</tbody>
       </table></div>
     </>}
     {permView==='edit'&&<>
       <div className="ua-section-bar"><div><h4>Ubah Permission: <span className="ua-role-label">{selectedRole}</span></h4><p>Perubahan berlaku untuk seluruh akun dengan role yang dipilih.</p></div><button className="ua-primary" type="button" disabled={busy||!canSaveTemplate} onClick={()=>void saveTemplate()}>{dirtyPermissions?'Simpan '+dirtyPermissions+' Perubahan':unsyncedCount?'Sinkronkan '+unsyncedCount+' Izin Baru':'Simpan Permission'}</button></div>
       <div className="ua-filters">
         <label>Pilih Role<select value={selectedRole} disabled={busy} onChange={e=>{if(dirtyPermissions&&!window.confirm('Buang perubahan permission role ini yang belum disimpan?'))return;setSelectedRole(e.target.value as NativeRegistrationRole)}}>{nativeRegistrationRoles.map(r=><option key={r} value={r}>{r}</option>)}</select></label>
         <label>Cari menu<input type="search" value={permissionSearch} onChange={e=>setPermissionSearch(e.target.value)} placeholder="Cari menu / sub-menu…"/></label>
         <label>Grup<select value={permissionGroup} onChange={e=>setPermissionGroup(e.target.value)}><option value="all">Semua</option><option value="Form QC">Form QC</option><option value="Data UnM">Data UnM</option></select></label>
         <label className="ua-check-filter"><input type="checkbox" checked={onlyDirtyPermissions} onChange={e=>setOnlyDirtyPermissions(e.target.checked)}/>Hanya yang berubah ({dirtyPermissions})</label>
       </div>
       <div className="ua-scroll"><table className="ua-table"><thead><tr><th>Grup</th><th>Menu</th><th>Sub Menu</th><th>Permission Saat Ini</th><th>Ubah Permission</th></tr></thead><tbody>{editPermissionRows.map(item=>{
         const previous=currentServer[item.key],draft=currentDraft[item.key]
         const ownLabel=item.reportAction?'Laporan sendiri':'Lihat'
         const allLabel=item.reportAction?'Semua laporan':'Edit'
         return <tr key={item.key} className={draft!==previous?'ua-modified':''}>
           <td>{item.group}</td><td>{item.menu}</td><td>{item.subMenu}</td><td>{previous==='edit'?allLabel:previous==='view'?ownLabel:'Tidak Akses'}{unsyncedKeySet.has(item.key)&&<small className="ua-muted"> (default)</small>}</td>
           <td><select aria-label={'Permission '+item.key} value={draft} disabled={busy} onChange={e=>setDraftTemplates(current=>({...current,[selectedRole]:{...currentDraft,[item.key]:e.target.value as AccessMode}}))}>
             <option value="none">Tidak Akses</option><option value="view">{ownLabel}</option>{(!item.reportAction||!isQcMandor(selectedRole))&&<option value="edit">{allLabel}</option>}
           </select></td>
         </tr>})}</tbody></table></div>
       {!editPermissionRows.length&&<p className="ua-muted">{onlyDirtyPermissions?'Belum ada izin yang diubah untuk role ini.':'Tidak ada izin yang cocok dengan filter.'}</p>}
       <div className="ua-footer"><span>{dirtyPermissions?dirtyPermissions+' perubahan belum disimpan':unsyncedCount?unsyncedCount+' izin baru memakai default role (belum tersimpan eksplisit ke server)':'0 perubahan belum disimpan'}</span><button type="button" disabled={busy||!dirtyPermissions} onClick={()=>setDraftTemplates(old=>({...old,[selectedRole]:{...currentServer}}))}>Batalkan Perubahan</button><button className="ua-primary" disabled={busy||!canSaveTemplate} onClick={()=>void saveTemplate()}>Simpan Permission Role</button></div>
     </>}
   </section>}
   {view==='registrations'&&<section className="ua-pane">
     <div className="ua-section-bar"><div><h3>Persetujuan Pendaftaran</h3><p>Daftar pendaftar yang menunggu persetujuan Owner. Menekan Setujui langsung mengaktifkan akun agar pendaftar bisa segera masuk ke web.</p></div><span>{requests.length} permintaan ({pending} menunggu)</span></div>
     <div className="ua-scroll"><table className="ua-table"><thead><tr><th>Nama</th><th>Username / Email</th><th>Role Diminta</th><th>Status</th><th>Aksi / Catatan</th></tr></thead><tbody>{busy&&!requests.length?<TableSkeletonRows columns={5} label="Memuat registrasi…"/>:requests.map(row=>{
       const defaultRole=nativeRegistrationRoles.includes(row.approvedRole as NativeRegistrationRole)?row.approvedRole as NativeRegistrationRole:row.requestedRole
       return <tr key={row.uid}>
       <td>{row.fullName}</td><td>@{row.username}<small>{row.email}</small></td><td>{row.requestedRole}</td>
       <td><span className={'ua-state '+(row.status==='pending'||row.status==='approved_for_provisioning'?'ua-state-pending':row.status==='approved'?'ua-state-ready':'ua-state-off')}>{row.status==='pending'?'Menunggu':row.status==='approved_for_provisioning'?'Perlu Aktivasi':row.status==='approved'?'Aktif':'Ditolak'}</span></td>
       <td>{row.status==='pending'?<div className="ua-actions">
         <select aria-label={'Role persetujuan '+row.username} value={requestRoles[row.uid]||defaultRole} disabled={busy} onChange={e=>setRequestRoles(old=>({...old,[row.uid]:e.target.value as NativeRegistrationRole}))}>{nativeRegistrationRoles.map(r=><option key={r} value={r}>{r}</option>)}</select>
         <button type="button" disabled={busy} className="ua-primary" onClick={()=>void review(row,'approve')}>Setujui</button>
         <button type="button" disabled={busy} onClick={()=>void review(row,'reject')}>Tolak</button>
       </div>:row.status==='approved_for_provisioning'?<div className="ua-actions">
         <select aria-label={'Role aktivasi '+row.username} value={requestRoles[row.uid]||defaultRole} disabled={busy} onChange={e=>setRequestRoles(old=>({...old,[row.uid]:e.target.value as NativeRegistrationRole}))}>{nativeRegistrationRoles.map(r=><option key={r} value={r}>{r}</option>)}</select>
         <button type="button" disabled={busy} className="ua-primary" onClick={()=>void review(row,'approve')}>Aktifkan Sekarang</button>
       </div>:row.status==='approved'?<span className="ua-muted">Akun aktif ({row.approvedRole||row.requestedRole}) — sudah bisa login</span>:row.status==='rejected'&&row.rejectionReason?<span className="ua-muted">Alasan tolak: {row.rejectionReason}</span>:'—'}</td>
     </tr>})}</tbody></table></div>
     {!requests.length&&!busy&&<p className="ua-muted">Belum ada permintaan registrasi.</p>}
     {endpoint?<NativeNameReview review={command}/>:<p className="ua-info">Persetujuan pendaftaran langsung mengaktifkan profil pengguna di Firestore secara atomik dan tercatat di Riwayat. Pendaftar bisa langsung login menggunakan email & sandi yang didaftarkan.</p>}
   </section>}
   {view==='logs'&&<NativeAdminLogs actorNames={actorNames}/>}
 </div>
}