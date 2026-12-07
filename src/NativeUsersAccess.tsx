import {NativeNameReview} from './NativeNameRequests'
import {useEffect,useMemo,useState,type FormEvent} from 'react'
import {collection,getDocsFromServer} from 'firebase/firestore'
import {firebaseAuth,firestoreDb} from './firebase'
import {readApprovedFirebaseSession} from './qcFirebaseSession'
import {listNativeRegistrations,reviewNativeRegistration,nativeRegistrationRoles,type NativeRegistrationRole,type NativeRegistrationRequest} from './qcNativeRegistration'
import {PERMISSION_CATALOG,normalizedPermissions,isQcMandor,qcReportPermissionMode,type AccessMode,type QcReportPermission} from './accessControl'
import {saveNativeRolePermissions,saveNativeUserActive,saveNativeUserRole,type NativeRolePermissions} from './nativeOwnerAccess'
import {listAllUsersFromServer} from './userRepository'
import PageTabs from './components/PageTabs'
import {useDebouncedValue} from './hooks/useDebouncedValue'
import {useProgressiveRows} from './hooks/useProgressiveRows'
import {useFirestorePaginatedList} from './hooks/useFirestorePaginatedList'
import {TableSkeletonRows} from './components/TableSkeletonRows'
import {TablePaginationFooter} from './components/TablePaginationFooter'
import './native-users-access.css'

type Row={uid:string;username:string;fullName:string;email?:string;role:string;active:boolean;status:string}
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
export function NativeAdminLogs(){
 const [verified,setVerified]=useState(false),[authError,setAuthError]=useState('')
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
 const message=authError||(pager.error?'Log administrasi belum dapat dimuat atau akses ditolak.':'')
 return <section className="ua-pane" data-readonly-audit="true">
   <div className="ua-section-bar"><div><h3>Riwayat perubahan akses</h3><p>Daftar kejadian baca-saja (50 tindakan per halaman dari Firestore). Catatan permanen dan tidak dapat diubah atau dihapus.</p></div><div className="ua-section-bar-actions"><span className="ua-readonly-pill">Hanya-baca · Permanen</span><button type="button" disabled={pager.loading||pager.loadingMore} onClick={()=>void pager.reload()}>↻ Refresh Log</button></div></div>
   {message&&<p role="status" className="ua-message">{message}</p>}
   <div className="ua-scroll"><table className="ua-table"><thead><tr><th>Waktu</th><th>Tindakan</th><th>Target</th><th>Nilai lama</th><th>Nilai baru</th><th>Owner UID</th></tr></thead>
     <tbody>{pager.loading&&!pager.items.length?<TableSkeletonRows columns={6} label="Memuat riwayat akses…"/>:pager.items.map(row=><tr key={String(row.id)}><td>{String((row.createdAt as {toDate?:()=>Date}|undefined)?.toDate?.().toLocaleString('id-ID')||'—')}</td><td>{String(row.action||'—')}</td><td>{String(row.target||'—')}</td><td>{String(row.before||'—')}</td><td>{String(row.after||'—')}</td><td>{String(row.actorUid||'—')}</td></tr>)}</tbody>
   </table></div>{!pager.items.length&&!pager.loading&&<p className="ua-muted">Belum ada log perubahan.</p>}
   <TablePaginationFooter
     visibleCount={pager.items.length}
     hasMore={pager.hasMore}
     loading={pager.loading}
     loadingMore={pager.loadingMore}
     itemLabel="riwayat"
     onLoadMore={()=>void pager.loadMore()}
   />
 </section>
}
export default function NativeUsersAccess(){
 const [users,setUsers]=useState<Row[]>([]),[requests,setRequests]=useState<NativeRegistrationRequest[]>([])
 const [serverTemplates,setServerTemplates]=useState<Record<string,NativeRolePermissions>>({})
 const [draftTemplates,setDraftTemplates]=useState<Record<string,NativeRolePermissions>>({})
 const [draftRoles,setDraftRoles]=useState<Record<string,NativeRegistrationRole>>({})
 const [requestRoles,setRequestRoles]=useState<Record<string,NativeRegistrationRole>>({})
 const [selectedRole,setSelectedRole]=useState<NativeRegistrationRole>('manager')
 const [view,setView]=useState<View>('users'),[queryText,setQueryText]=useState(''),[roleFilter,setRoleFilter]=useState('all')
 const [permissionSearch,setPermissionSearch]=useState(''),[permissionGroup,setPermissionGroup]=useState('all')
 const [permView,setPermView]=useState<'matrix'|'edit'>('matrix')
 const [showAddUser,setShowAddUser]=useState(false)
 const [newUserDraft,setNewUserDraft]=useState({fullName:'',username:'',email:'',role:'pengunjung' as NativeRegistrationRole})
 const debouncedQueryText=useDebouncedValue(queryText)
 const debouncedPermissionSearch=useDebouncedValue(permissionSearch)
 const [busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState(false)
 async function load(){
   const{db,uid}=await owner()
   const [accounts,registrations,templates]=await Promise.all([
     listAllUsersFromServer(db),listNativeRegistrations(),getDocsFromServer(collection(db,'role_access'))
   ])
   if(firebaseAuth?.currentUser?.uid!==uid)throw Error('Sesi Owner berubah.')
   const values=accounts.docs.map(d=>({...d.data(),uid:d.id} as Row)).sort((a,b)=>String(a.fullName||a.username).localeCompare(String(b.fullName||b.username),'id'))
   const mapped:Record<string,NativeRolePermissions>={}
   for(const role of nativeRegistrationRoles){
     const raw=templates.docs.find(d=>d.id===role)?.data()?.permissions as Record<string,unknown>|undefined
     mapped[role]=permissionsFor(role,raw)
   }
   setUsers(values);setRequests(registrations);setServerTemplates(mapped);setDraftTemplates(mapped)
   setDraftRoles({});setRequestRoles({})
 }
 async function run(action:()=>Promise<void>,success='Perubahan berhasil disimpan dan diverifikasi dari server.'){
   setBusy(true);setMessage('');setError(false)
   try{await action();await load();setMessage(success)}
   catch(e){setError(true);setMessage(e instanceof Error?e.message:'Perubahan gagal. Refresh sebelum mencoba kembali.')}
   finally{setBusy(false)}
 }
 function refresh(){
   if(!busy&&(dirtyPermissions>0||Object.keys(draftRoles).some(uid=>users.find(u=>u.uid===uid)?.role!==draftRoles[uid]))&&!window.confirm('Buang perubahan yang belum disimpan?'))return
   void run(async()=>{},'Data terbaru dimuat dari Firestore.')
 }
 useEffect(()=>{void run(async()=>{},'Data pengguna dan role berhasil dimuat.')},[])
 const filtered=useMemo(()=>users.filter(u=>{
   const q=debouncedQueryText.trim().toLowerCase()
   return(roleFilter==='all'||roleFilter===u.role)&&(!q||[u.username,u.fullName,u.email,u.role,u.status].some(value=>String(value||'').toLowerCase().includes(q)))
 }),[users,debouncedQueryText,roleFilter])
 const userPager=useProgressiveRows(filtered,{
   sortComparator:(a,b)=>String(a.fullName||a.username).localeCompare(String(b.fullName||b.username),'id'),
   getId:u=>u.uid,
   resetKey:`${debouncedQueryText}|${roleFilter}`,
 })
 const currentDraft=draftTemplates[selectedRole]||permissionsFor(selectedRole)
 const currentServer=serverTemplates[selectedRole]||permissionsFor(selectedRole)
 const dirtyPermissions=PERMISSION_CATALOG.filter(item=>currentDraft[item.key]!==currentServer[item.key]).length
 const permissionRows=PERMISSION_CATALOG.filter(item=>(permissionGroup==='all'||item.group===permissionGroup)
   &&(!debouncedPermissionSearch.trim()||[item.group,item.menu,item.subMenu,item.key].some(x=>x.toLowerCase().includes(debouncedPermissionSearch.trim().toLowerCase()))))
 async function saveRole(row:Row){
   const proposed=draftRoles[row.uid]||row.role
   if(proposed===row.role)return
   if(!window.confirm('Ubah role @'+row.username+' dari '+row.role+' menjadi '+proposed+'? Hak akses akan mengikuti role baru.'))return
   await run(()=>saveNativeUserRole(row.uid,proposed,row.role),'Role @'+row.username+' berhasil diubah menjadi '+proposed+'.')
 }
 async function toggleActive(row:Row){
   const target=!row.active
   if(!window.confirm((target?'Aktifkan kembali':'Nonaktifkan akses aplikasi')+' @'+row.username+'?'))return
   await run(()=>saveNativeUserActive(row.uid,target,row.active),
     'Akses aplikasi @'+row.username+' '+(target?'diaktifkan':'dinonaktifkan')+'.')
 }
 async function saveTemplate(){
   if(!dirtyPermissions)return
   if(!window.confirm('Simpan '+dirtyPermissions+' perubahan permission untuk seluruh pengguna dengan role '+selectedRole+'?'))return
   await run(()=>saveNativeRolePermissions(selectedRole,currentDraft),
     'Hak akses role '+selectedRole+' sudah disimpan di Firestore. Akun terkait akan menerima izin baru setelah sesi diperbarui.')
 }
 async function review(row:NativeRegistrationRequest,decision:'approve'|'reject'){
   const nextRole=requestRoles[row.uid]||row.requestedRole
   let rejectionReason=''
   if(decision==='reject'){
     const input=window.prompt('Masukkan alasan penolakan registrasi @'+row.username+' (wajib, minimal 3 karakter):','')
     if(input===null)return
     rejectionReason=input.trim()
     if(rejectionReason.length<3){setError(true);setMessage('Alasan penolakan wajib diisi minimal 3 karakter.');return}
   }else{
     if(!window.confirm('Setujui registrasi @'+row.username+' sebagai role '+nextRole+'? Persetujuan belum mengaktifkan akun Firebase.'))return
   }
   await run(()=>reviewNativeRegistration(row.uid,decision,nextRole,rejectionReason),
     decision==='approve'
       ?'Keputusan persetujuan registrasi disimpan. Aktivasi akun baru masih membutuhkan backend administrasi.'
       :'Registrasi @'+row.username+' ditolak dengan alasan tercatat.')
 }
 const active=users.filter(u=>u.active).length
 const pending=requests.filter(r=>r.status==='pending').length
 const matrixRoles=['owner',...nativeRegistrationRoles] as const
 function handleResetPasswordNotice(row:Row){
   setError(false)
   setMessage('Atur ulang sandi untuk @'+row.username+' masih berupa tampilan; alur reset sandi dikerjakan pada task terpisah.')
 }
 function handleAddUserSubmit(e:FormEvent){
   e.preventDefault()
   const name=newUserDraft.fullName.trim(),uname=newUserDraft.username.trim(),mail=newUserDraft.email.trim()
   if(!name||!uname||!mail){setError(true);setMessage('Nama lengkap, username, dan email wajib diisi.');return}
   setError(false)
   setMessage('Rancangan akun @'+uname+' ('+newUserDraft.role+') dicatat pada pratinjau. Pembuatan akun Firebase baru tetap menunggu aktivasi backend atau lewat alur Registrasi.')
   setShowAddUser(false)
   setNewUserDraft({fullName:'',username:'',email:'',role:'pengunjung'})
 }
 return <div className="ua-workspace">
   <div className="ua-intro">
     <div><h2>Users & Access</h2><p>Kelola pengguna, matriks hak akses, persetujuan pendaftaran, dan riwayat langsung di Firestore. Perubahan hanya diizinkan untuk Owner.</p></div>
     <button type="button" onClick={refresh} disabled={busy}>↻ Refresh</button>
   </div>
   <div className="ua-stats">
     {[{label:'Total Pengguna',value:users.length},{label:'Aktif',value:active},{label:'Nonaktif',value:users.length-active},{label:'Registrasi Pending',value:pending}].map(x=><div key={x.label}><small>{x.label}</small><strong>{x.value}</strong></div>)}
   </div>
   <div className="ua-info"><strong>Role & permission dapat disimpan sekarang.</strong> Perubahan aktif/nonaktif mengendalikan akses aplikasi melalui Firestore Rules, bukan menghapus/men-disable akun Firebase Authentication. Izin <code>ubah_rekaman_final</code> hanya dapat diberikan oleh Owner dan tidak otomatis aktif untuk Admin.</div>
   {message&&<p role="status" className={'ua-message '+(error?'ua-error':'ua-ok')}>{message}</p>}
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
   {view==='users'&&<section className="ua-pane">
     <div className="ua-section-bar">
       <div><h3>Daftar Pengguna</h3><p>Pilih role baru lalu klik Simpan pada baris yang bersangkutan. Akun Owner terlindungi.</p></div>
       <div className="ua-section-bar-actions">
         <span>{filtered.length} dari {users.length} pengguna</span>
         <button type="button" className="ua-primary" disabled={busy} onClick={()=>setShowAddUser(open=>!open)}>{showAddUser?'Tutup Form':'+ Tambah Pengguna'}</button>
       </div>
     </div>
     {showAddUser&&<form className="ua-add-panel" onSubmit={handleAddUserSubmit}>
       <div className="ua-add-head"><strong>Tambah Pengguna Baru</strong><small>Akun baru terhubung ke alur registrasi & aktivasi backend.</small></div>
       <div className="ua-filters">
         <label>Nama Lengkap<input type="text" required value={newUserDraft.fullName} onChange={e=>setNewUserDraft(p=>({...p,fullName:e.target.value}))} placeholder="Contoh: Budi Santoso"/></label>
         <label>Username<input type="text" required value={newUserDraft.username} onChange={e=>setNewUserDraft(p=>({...p,username:e.target.value}))} placeholder="budi.santoso"/></label>
         <label>Email<input type="email" required value={newUserDraft.email} onChange={e=>setNewUserDraft(p=>({...p,email:e.target.value}))} placeholder="budi@perusahaan.co.id"/></label>
         <label>Peran<select value={newUserDraft.role} onChange={e=>setNewUserDraft(p=>({...p,role:e.target.value as NativeRegistrationRole}))}>{nativeRegistrationRoles.map(r=><option key={r} value={r}>{r}</option>)}</select></label>
       </div>
       <div className="ua-actions">
         <button type="submit" className="ua-primary" disabled={busy}>Simpan Pratinjau Akun</button>
         <button type="button" onClick={()=>setShowAddUser(false)}>Batal</button>
       </div>
     </form>}
     <div className="ua-filters">
       <label>Cari pengguna<input type="search" value={queryText} onChange={e=>setQueryText(e.target.value)} placeholder="Nama, username, email atau jabatan…"/></label>
       <label>Filter Role<select value={roleFilter} onChange={e=>setRoleFilter(e.target.value)}><option value="all">Semua Role</option>{['owner',...nativeRegistrationRoles].map(r=><option key={r} value={r}>{r}</option>)}</select></label>
     </div>
     <div className="ua-scroll"><table className="ua-table"><thead><tr><th>Nama / Username</th><th>Email</th><th>Role Saat Ini</th><th>Ubah Role</th><th>Status</th><th>Aksi</th></tr></thead>
       <tbody>{busy&&!users.length?<TableSkeletonRows columns={6} label="Memuat daftar pengguna…"/>:userPager.visibleRows.map(row=>{
         const locked=row.role==='owner'||!['approved','APPROVED'].includes(row.status)
         const chosen=draftRoles[row.uid]||row.role,changed=chosen!==row.role
         return <tr key={row.uid}>
           <td><strong>{row.fullName||row.username}</strong><small>@{row.username}</small></td>
           <td>{row.email||'—'}</td><td><span className="ua-role-label">{row.role}</span></td>
           <td>{locked?<span className="ua-muted">{row.role==='owner'?'Owner dilindungi':'Belum approved'}</span>:
             <select aria-label={'Role baru '+row.username} value={chosen} disabled={busy} onChange={e=>setDraftRoles(prev=>({...prev,[row.uid]:e.target.value as NativeRegistrationRole}))}>{nativeRegistrationRoles.map(r=><option key={r} value={r}>{r}</option>)}</select>}</td>
           <td><span className={'ua-state '+(row.active?'ua-state-ready':'ua-state-off')}>{row.active?'Aktif':'Nonaktif'}</span></td>
           <td><div className="ua-actions">
             {!locked&&<><button type="button" className="ua-primary" disabled={busy||!changed} onClick={()=>void saveRole(row)}>Simpan Role</button>
             <button type="button" disabled={busy} onClick={()=>void toggleActive(row)}>{row.active?'Nonaktifkan':'Aktifkan'}</button>
             <button type="button" className="ua-secondary" disabled={busy} onClick={()=>handleResetPasswordNotice(row)}>Atur Ulang Sandi</button></>}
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
       <div><h3>Matriks Hak Akses & Permission per Role</h3><p>Owner selalu punya akses penuh. Lihat ringkasan centang lintas peran pada Matriks, atau buka Ubah per Role untuk menyunting izin.</p></div>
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
         <small>Ketuk nama peran di kepala kolom untuk mengubah izinnya.</small>
       </div>
       <div className="ua-scroll"><table className="ua-table ua-matrix-table"><thead><tr><th className="ua-sticky-col">Izin / Menu</th>{matrixRoles.map(role=><th key={role} className="ua-matrix-col">{role==='owner'?<span>owner</span>:<button type="button" className="ua-role-col-btn" onClick={()=>{setSelectedRole(role);setPermView('edit')}} title={'Ubah izin role '+role}>{role}</button>}</th>)}</tr></thead>
         <tbody>{permissionRows.map(item=><tr key={item.key}>
           <td className="ua-sticky-col"><strong>{item.subMenu}</strong><small>{item.group} · {item.menu}</small></td>
           {matrixRoles.map(role=>{
             const mode:AccessMode=role==='owner'?'edit':((draftTemplates[role]||serverTemplates[role]||permissionsFor(role))[item.key]||'none')
             return <td key={role} className="ua-matrix-cell">
               {mode==='edit'?<span className="ua-check ua-check-edit" title={role+': Edit / Penuh'} aria-label="Edit">✓</span>
                 :mode==='view'?<span className="ua-check ua-check-view" title={role+': Lihat saja'} aria-label="Lihat">✓</span>
                 :<span className="ua-check ua-check-none" title={role+': Tidak akses'} aria-label="Tidak akses">—</span>}
             </td>
           })}
         </tr>)}</tbody>
       </table></div>
     </>}
     {permView==='edit'&&<>
       <div className="ua-section-bar"><div><h4>Ubah Permission: <span className="ua-role-label">{selectedRole}</span></h4><p>Perubahan berlaku untuk seluruh akun dengan role yang dipilih.</p></div><button className="ua-primary" type="button" disabled={busy||!dirtyPermissions} onClick={()=>void saveTemplate()}>Simpan {dirtyPermissions?dirtyPermissions+' Perubahan':'Permission'}</button></div>
       <div className="ua-filters">
         <label>Pilih Role<select value={selectedRole} disabled={busy} onChange={e=>{if(dirtyPermissions&&!window.confirm('Buang perubahan permission role ini yang belum disimpan?'))return;setSelectedRole(e.target.value as NativeRegistrationRole)}}>{nativeRegistrationRoles.map(r=><option key={r} value={r}>{r}</option>)}</select></label>
         <label>Cari menu<input type="search" value={permissionSearch} onChange={e=>setPermissionSearch(e.target.value)} placeholder="Cari menu / sub-menu…"/></label>
         <label>Grup<select value={permissionGroup} onChange={e=>setPermissionGroup(e.target.value)}><option value="all">Semua</option><option value="Form QC">Form QC</option><option value="Data UnM">Data UnM</option></select></label>
       </div>
       <div className="ua-scroll"><table className="ua-table"><thead><tr><th>Grup</th><th>Menu</th><th>Sub Menu</th><th>Permission Saat Ini</th><th>Ubah Permission</th></tr></thead><tbody>{permissionRows.map(item=>{
         const previous=currentServer[item.key],draft=currentDraft[item.key]
         const ownLabel=item.reportAction?'Laporan sendiri':'Lihat'
         const allLabel=item.reportAction?'Semua laporan':'Edit'
         return <tr key={item.key} className={draft!==previous?'ua-modified':''}>
           <td>{item.group}</td><td>{item.menu}</td><td>{item.subMenu}</td><td>{previous==='edit'?allLabel:previous==='view'?ownLabel:'Tidak Akses'}</td>
           <td><select aria-label={'Permission '+item.key} value={draft} disabled={busy} onChange={e=>setDraftTemplates(current=>({...current,[selectedRole]:{...currentDraft,[item.key]:e.target.value as AccessMode}}))}>
             <option value="none">Tidak Akses</option><option value="view">{ownLabel}</option>{(!item.reportAction||!isQcMandor(selectedRole))&&<option value="edit">{allLabel}</option>}
           </select></td>
         </tr>})}</tbody></table></div>
       <div className="ua-footer"><span>{dirtyPermissions} perubahan belum disimpan</span><button type="button" disabled={busy||!dirtyPermissions} onClick={()=>setDraftTemplates(old=>({...old,[selectedRole]:{...currentServer}}))}>Batalkan Perubahan</button><button className="ua-primary" disabled={busy||!dirtyPermissions} onClick={()=>void saveTemplate()}>Simpan Permission Role</button></div>
     </>}
   </section>}
   {view==='registrations'&&<section className="ua-pane">
     <div className="ua-section-bar"><div><h3>Persetujuan Pendaftaran</h3><p>Daftar pendaftar yang menunggu persetujuan Owner. Penolakan wajib mencantumkan alasan.</p></div><span>{requests.length} permintaan ({pending} menunggu)</span></div>
     <div className="ua-scroll"><table className="ua-table"><thead><tr><th>Nama</th><th>Username / Email</th><th>Role Diminta</th><th>Status</th><th>Aksi / Catatan</th></tr></thead><tbody>{busy&&!requests.length?<TableSkeletonRows columns={5} label="Memuat registrasi…"/>:requests.map(row=><tr key={row.uid}>
       <td>{row.fullName}</td><td>@{row.username}<small>{row.email}</small></td><td>{row.requestedRole}</td>
       <td><span className={'ua-state '+(row.status==='pending'?'ua-state-pending':row.status==='approved_for_provisioning'?'ua-state-ready':'ua-state-off')}>{row.status==='pending'?'Menunggu':row.status==='approved_for_provisioning'?'Disetujui':'Ditolak'}</span></td>
       <td>{row.status==='pending'?<div className="ua-actions">
         <select aria-label={'Role persetujuan '+row.username} value={requestRoles[row.uid]||row.requestedRole} disabled={busy} onChange={e=>setRequestRoles(old=>({...old,[row.uid]:e.target.value as NativeRegistrationRole}))}>{nativeRegistrationRoles.map(r=><option key={r} value={r}>{r}</option>)}</select>
         <button type="button" disabled={busy} className="ua-primary" onClick={()=>void review(row,'approve')}>Setujui</button>
         <button type="button" disabled={busy} onClick={()=>void review(row,'reject')}>Tolak</button>
       </div>:row.status==='approved_for_provisioning'?<span className="ua-muted">Menunggu aktivasi backend — belum dapat login operasional</span>:row.status==='rejected'&&row.rejectionReason?<span className="ua-muted">Alasan tolak: {row.rejectionReason}</span>:'—'}</td>
     </tr>)}</tbody></table></div>
     {!requests.length&&!busy&&<p className="ua-muted">Belum ada permintaan registrasi.</p>}
     {endpoint?<NativeNameReview review={command}/>:<p className="ua-info">Peninjauan nama dan aktivasi Firebase Authentication masih menunggu layanan backend. Tidak ada akun dibuat atau diaktifkan otomatis dari menu ini.</p>}
   </section>}
   {view==='logs'&&<NativeAdminLogs/>}
 </div>
}
