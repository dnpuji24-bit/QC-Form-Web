import {QcReleaseInfo} from './qcReleaseInfo'
import {NativeNameRequest} from './NativeNameRequests'
import {useEffect,useRef,useState,type FormEvent} from 'react'
import {EmailAuthProvider,reauthenticateWithCredential,updatePassword} from 'firebase/auth'
import {firebaseAuth} from './firebase'
import {readApprovedFirebaseSession} from './qcFirebaseSession'
import {nativePortalEnabled} from './qcNativePortalConfig'
import {canEditAccess} from './accessControl'
import {changeNativePassword} from './qcNativeAccountPolicy.mjs'
import type {User} from './types'
import {
  loadUserPreferences,
  saveUserPreferences,
  type ContrastMode,
  type TextSizeMode,
  type UserDisplayPreferences,
} from './userPreferences'

const passwordEnabled=nativePortalEnabled&&import.meta.env.VITE_QC_NATIVE_ACCOUNT_PASSWORD==='true'
const messages:Record<string,string>={
 NATIVE_PASSWORD_DISABLED:'Perubahan password belum diaktifkan.',
 NATIVE_PASSWORD_OFFLINE:'Perubahan password membutuhkan internet.',
 NATIVE_PASSWORD_SESSION_CHANGED:'Sesi berubah. Masuk kembali dengan akun yang sesuai.',
 NATIVE_PASSWORD_FORBIDDEN:'Akses Pengaturan Edit diperlukan.',
 NATIVE_PASSWORD_INVALID:'Password baru harus berbeda, minimal 8 karakter, maksimal 256 karakter, dan cocok dengan konfirmasi.',
 'auth/wrong-password':'Password saat ini tidak sesuai.',
 'auth/invalid-credential':'Kredensial saat ini tidak sesuai.',
 'auth/weak-password':'Password baru tidak memenuhi kebijakan Firebase.',
 'auth/too-many-requests':'Terlalu banyak percobaan. Coba lagi nanti.',
 'auth/requires-recent-login':'Verifikasi ulang diperlukan. Masuk kembali.',
 'auth/network-request-failed':'Koneksi gagal. Periksa status password sebelum mencoba kembali.'
}

export function NativeAccountSettings({user}:{user:User}){
 const prefKey=user.firebaseUid||user.username
 const [busy,setBusy]=useState(false),[message,setMessage]=useState('')
 const [prefs,setPrefs]=useState<UserDisplayPreferences>(()=>loadUserPreferences(prefKey))
 const [prefStatus,setPrefStatus]=useState('')
 const locked=useRef(false)

 useEffect(()=>{setPrefs(loadUserPreferences(prefKey))},[prefKey])

 function updatePrefs(patch:Partial<UserDisplayPreferences>){
  const next=saveUserPreferences(prefKey,patch)
  setPrefs(next)
  setPrefStatus('Preferensi disimpan dan langsung diterapkan ke seluruh halaman.')
 }

 async function submit(event:FormEvent<HTMLFormElement>){
  event.preventDefault()
  if(locked.current||!user.firebaseUid||!passwordEnabled||!canEditAccess(user,'qc_settings'))return
  const form=event.currentTarget,data=new FormData(form)
  locked.current=true;setBusy(true);setMessage('')
  try{
   const result=await changeNativePassword({native:nativePortalEnabled,enabled:passwordEnabled,online:()=>navigator.onLine,expectedUid:user.firebaseUid,current:String(data.get('current')||''),next:String(data.get('next')||''),confirm:String(data.get('confirm')||''),readProfile:readApprovedFirebaseSession,getIdentity:()=>firebaseAuth?.currentUser||null,reauthenticate:(identity,current)=>reauthenticateWithCredential(identity,EmailAuthProvider.credential(identity.email!,current)),update:updatePassword})
   setMessage(result.sessionChanged?'Password diperbarui. Masuk kembali menggunakan password baru.':'Password Firebase berhasil diperbarui.')
  }catch(e){
   const code=String((e as {code?:string;message?:string})?.code||(e as Error)?.message||'')
   setMessage(messages[code]||'Perubahan belum terkonfirmasi. Periksa sesi atau koneksi sebelum mencoba lagi.')
  }finally{form.reset();locked.current=false;setBusy(false)}
 }

 return <section className="qc-settings-page" data-testid="firebase-native-settings">
  <div className="section-head">
   <div className="qc-entry-heading-main">
    <div className="qc-entry-eyebrow-row"><span className="qc-entry-eyebrow">Form QC · Pengaturan</span></div>
    <h2>Pengaturan</h2>
   </div>
  </div>

  <div className="qc-settings-grid">
   <div className="qc-settings-col">
    {/* Preferensi Tampilan & Aksesibilitas Lapangan (PRD Fase 2 & Fase 5) */}
    <div className="panel form-stack">
     <h3>Tampilan &amp; Aksesibilitas Lapangan</h3>
     <p className="muted">Diterapkan ke seluruh halaman agar tetap nyaman dibaca di bawah sinar matahari langsung dan layar 360 px.</p>
     <label>Mode Kontras
      <select aria-label="Mode Kontras" value={prefs.contrast} onChange={e=>updatePrefs({contrast:e.target.value as ContrastMode})}>
       <option value="normal">Terang Standar (Hijau Daun)</option>
       <option value="high">Kontras Tinggi (Luar Ruangan / Terik)</option>
      </select>
     </label>
     <label>Ukuran Teks
      <select aria-label="Ukuran Teks" value={prefs.textSize} onChange={e=>updatePrefs({textSize:e.target.value as TextSizeMode})}>
       <option value="normal">Normal (15 px)</option>
       <option value="large">Besar (18 px · Lapangan)</option>
      </select>
     </label>
     <h3>Sinkronisasi Offline</h3>
     <label style={{display:'flex',alignItems:'center',gap:10,cursor:'pointer'}}>
      <input type="checkbox" checked={prefs.autoSync} onChange={e=>updatePrefs({autoSync:e.target.checked})}/>
      <span>Kirim otomatis antrean lokal saat koneksi kembali tersambung</span>
     </label>
     <label style={{display:'flex',alignItems:'center',gap:10,cursor:'pointer'}}>
      <input type="checkbox" checked={prefs.autoClearSynced} onChange={e=>updatePrefs({autoClearSynced:e.target.checked})}/>
      <span>Bersihkan antrean perangkat setelah dikonfirmasi tersimpan di server</span>
     </label>
     {prefStatus&&<p className="alert" role="status">{prefStatus}</p>}
    </div>

    <QcReleaseInfo/>

    <details className="panel">
     <summary style={{fontWeight:700,cursor:'pointer'}}>Bantuan Singkat Lapangan</summary>
     <ul style={{marginTop:10,paddingLeft:20,display:'grid',gap:6}}>
      <li>Seluruh tanggal dan batas hari memakai zona waktu resmi <strong>WIT (Asia/Jayapura, UTC+9)</strong>.</li>
      <li>Saat offline, seluruh menu kerja (kecuali Users &amp; Access) tetap aktif tanpa batas jam selama Anda masih masuk; draft dan antrean tersimpan di perangkat hingga sinyal kembali.</li>
      <li>Aktifkan <strong>Kontras Tinggi</strong> dan <strong>Ukuran Teks Besar</strong> di atas saat bekerja di bawah sinar matahari terik.</li>
     </ul>
    </details>
   </div>

   <div className="qc-settings-col">
    <div className="panel form-stack"><h3>Identitas Akun</h3><label>Nama lengkap<input readOnly value={user.fullName}/></label><label>Username<input readOnly value={user.username}/></label><label>Email<input readOnly value={user.email||''}/></label><label>Role<input readOnly value={user.role.replaceAll('_',' ')}/></label><p className="muted">Identitas penginput dan role tidak dapat diubah dari halaman ini. Data operasional berasal dari Firestore.</p></div>

    {canEditAccess(user,'qc_settings')?<form className="panel form-stack" onSubmit={e=>void submit(e)}><h3>Ubah password</h3>{!passwordEnabled&&<p className="alert">Perubahan password belum diaktifkan.</p>}<fieldset disabled={busy||!passwordEnabled}><label>Password saat ini<input name="current" type="password" autoComplete="current-password" required/></label><label>Password baru<input name="next" type="password" autoComplete="new-password" minLength={8} maxLength={256} required/></label><label>Konfirmasi password baru<input name="confirm" type="password" autoComplete="new-password" minLength={8} maxLength={256} required/></label><button className="primary" disabled={busy||!passwordEnabled}>{busy?'Memverifikasi…':'Ubah password'}</button></fieldset></form>:<p>Akses Pengaturan hanya lihat.</p>}

    <NativeNameRequest user={user} key={user.firebaseUid}/>
   </div>
  </div>

  {message&&<p role="status">{message}</p>}
 </section>
}
