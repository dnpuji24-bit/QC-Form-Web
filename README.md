# QC Form Web

Portal operasional QC Form dan Data UnM tersedia di [Firebase LIVE](https://form-qc-unm.web.app/react/). Halaman utama mengarahkan pengguna ke portal ini.

- Login dan persetujuan akses menggunakan Firebase Authentication dan Firestore.
- Form Spraying dan Fertilizer menyimpan draft, data siap unggah, dan data yang difinalisasi di Firestore. Antrean perangkat melanjutkan sinkronisasi setelah koneksi pulih.
- Foto QC baru disimpan privat di Supabase Storage. Laporan historis tetap dapat membaca referensi foto lama.
- Instalasi PWA menggunakan service worker dengan cakupan `/react/`.

## Pengembangan dan rilis

```bash
npm install
npm run typecheck
npm run build
python tests/static_check.py
```

Rilis LIVE dibangun dari `feature/firebase-auth-claims-supabase` oleh workflow GitHub Actions. Periksa [alur rilis](docs/qc-release-routing.md) sebelum mengubah konfigurasi build atau Hosting.
