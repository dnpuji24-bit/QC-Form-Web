// Never display raw Firebase errors: they may contain email, API keys or request details.
// Display only a verified error code and a fixed, actionable message.
const descriptions={
  'auth/invalid-credential':'Email atau password tidak cocok. Periksa data login dan gunakan metode pemulihan akun jika diperlukan.',
  'auth/wrong-password':'Email atau password tidak cocok. Periksa data login dan gunakan metode pemulihan akun jika diperlukan.',
  'auth/user-not-found':'Email atau password tidak cocok. Periksa data login dan gunakan metode pemulihan akun jika diperlukan.',
  'auth/invalid-login-credentials':'Email atau password tidak cocok. Periksa data login dan gunakan metode pemulihan akun jika diperlukan.',
  'auth/invalid-email':'Format email tidak valid.',
  'auth/missing-password':'Password belum diisi.',
  'auth/too-many-requests':'Firebase membatasi percobaan login sementara. Jangan mencoba berulang-ulang; ikuti proses pemulihan akun bila diperlukan.',
  'auth/user-disabled':'Akun Firebase Authentication dinonaktifkan. Owner perlu memeriksa status akun melalui konsol Firebase.',
  'auth/network-request-failed':'Firebase belum dapat dijangkau. Coba ganti antara data seluler dan Wi-Fi, lalu masuk kembali.',
  'auth/operation-not-allowed':'Metode login email/password belum diaktifkan dalam Firebase Authentication.',
  'auth/unauthorized-domain':'Domain halaman belum diizinkan untuk autentikasi Firebase.',
  'auth/invalid-api-key':'Konfigurasi Firebase Authentication tidak valid.',
  'auth/app-not-authorized':'Aplikasi web belum diizinkan menggunakan Firebase Authentication.',
  'auth/app-check-token-is-invalid':'Verifikasi keamanan aplikasi Firebase gagal. Periksa konfigurasi App Check dan domain browser.',
  'auth/invalid-app-credential':'Verifikasi keamanan Firebase gagal. Periksa konfigurasi App Check dan domain browser.',
  'auth/internal-error':'Firebase Authentication mengembalikan kesalahan internal. Periksa status layanan dan ulangi setelah koneksi normal.',
  'auth/web-storage-unsupported':'Browser memblokir penyimpanan sesi Firebase. Periksa pengaturan privasi atau gunakan profil browser biasa.'
}
export function safeFirebaseLoginMessage(error){
 const code=typeof error?.code==='string'?error.code:''
 if(Object.prototype.hasOwnProperty.call(descriptions,code))return descriptions[code]+' (Kode: '+code+')'
 if(code.startsWith('auth/')&&/^auth\/[a-z0-9-]{1,70}$/.test(code))
   return 'Firebase Authentication menolak permintaan. Sampaikan kode berikut untuk pemeriksaan lebih lanjut: '+code
 if(error?.message==='QC_NATIVE_CONFIG_INVALID')return 'Konfigurasi portal Firebase belum lengkap. Hubungi administrator.'
 return 'Login belum berhasil. Kesalahan belum dapat diklasifikasikan. Periksa koneksi lalu hubungi administrator; jangan kirim password.'
}
export function safeFirebaseProfileMessage(error){
 const code=typeof error?.code==='string'?error.code:''
 const cause=typeof error?.message==='string'?error.message:''
 if(cause==='AUTH_BROWSER_STORAGE')
   return 'Sesi belum dapat disimpan di perangkat. Periksa ruang kosong dan izin penyimpanan browser, lalu tekan Periksa ulang akses akun.'
 if(isProfileQuotaError(error))
   return 'Kuota Firestore terlampaui. Akses profil bisa diperiksa kembali setelah kuota tersedia.'
 if(cause==='AUTH_PROFILE_MISSING')
   return 'Profil aplikasi belum tersedia untuk akun yang tertera. Periksa emailnya. Jika sudah benar, minta Owner memeriksa profil akun ini.'
 if(code==='permission-denied'||code==='firestore/permission-denied')
   return 'Firebase Authentication mungkin sudah menerima login, tetapi Firestore menolak akses profil. Periksa status pengguna Owner dan Firestore Rules. (Kode: permission-denied)'
 if(code==='unavailable'||code==='firestore/unavailable')
   return 'Firebase Authentication aktif, tetapi profil Firestore tidak dapat diakses karena layanan/koneksi belum tersedia. (Kode: unavailable)'
 if(cause==='AUTH_PROFILE_NOT_APPROVED')
   return 'Profil aplikasi belum aktif atau belum disetujui. Hubungi Owner untuk memeriksa status akun.'
 if(cause==='AUTH_PROFILE_IDENTITY_MISMATCH')
   return 'Akun Firebase dikenali, tetapi UID/email tidak cocok dengan profil Firestore. Perlu pemeriksaan Owner tanpa mengubah data.'
 if(cause==='AUTH_PROFILE_INVALID')
   return 'Akun Firebase dikenali, tetapi struktur role atau profil Firestore tidak valid.'
 if(cause==='AUTH_SESSION_REVOKED')
   return 'Sesi Anda sudah berakhir. Silakan masuk kembali.'
 if(cause==='AUTH_SESSION_CHANGED'||cause==='AUTH_REQUIRED')
   return 'Sesi Firebase berubah saat memverifikasi profil. Ulangi login dengan akun yang benar.'
 return 'Sesi Firebase telah terbentuk, tetapi profil aplikasi belum dapat dikonfirmasi. Periksa koneksi dan izin Firestore; jangan hapus data browser.'
}
export function isProfileQuotaError(error){
 return error?.code==='resource-exhausted'||error?.code==='firestore/resource-exhausted'
}
