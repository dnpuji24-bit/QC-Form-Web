# Daftar Periksa Uji Alur Data, Uji Lapangan, Rilis & Rollback (PRD Fase 6)

Dokumen ini merupakan artefak resmi **PRD Fase 6 — Uji & Rilis** yang disimpan bersama kode sumber. Daftar ini mencerminkan kondisi rilis **`v49.3.0`** serta status terbaru pada [qc-form-lapangan-revisi-PRD.md](file:///home/antigravity/qc-form-lapangan-revisi-PRD.md).

---

## 1. Pemeriksaan Teknis Wajib (Otomatis)

> **Catatan:** `tests/static_check.py` hanya berlaku untuk versi legacy v47 di branch lama dan **tidak** digunakan pada rilis React/Vite/Firebase ini.

| No | Pemeriksaan | Perintah Verifikasi | Status |
|---|---|---|---|
| 1 | Pemeriksaan tipe TypeScript (`tsc -b`) tanpa galat | `npm run typecheck` | [x] Lolos |
| 2 | Build produksi Vite tanpa galat & cek App Shell offline (59 aset) | `npm run build && node --test scripts/test-qc-offline-shell-build.mjs` | [x] Lolos |
| 3 | Uji Alur Data Fase 6 pada dataset contoh tetap (`scripts/fixtures/prd-data-flow-dataset.mjs`) di zona waktu non-WIT | `TZ=America/Los_Angeles node --test scripts/test-prd-fase6-data-flow.mjs` | [x] Lolos |
| 4 | Uji Model Pekerjaan Belum Jelas (7 kategori + WIT 1 hari) | `node --test scripts/test-unclear-work-model.mjs` | [x] Lolos |
| 5 | Uji Tukar Data Bolak-Balik (Ekspor = Impor, 12 skema) & Tata Kelola Rekaman Final | `node --test scripts/test-excel-exchange-and-governance.mjs` | [x] Lolos |
| 6 | Uji Modul Permintaan Pengisian BBM (kalkulasi, kunci harga final, WA/Excel/PDF, rules) | `node --test scripts/test-bbm-module.mjs` | [x] Lolos |
| 7 | Uji Supabase Storage Excel Signed URL & Kebijakan Retensi 2 Tahun WIT | `node --test scripts/test-supabase-excel-and-retention.mjs` | [x] Lolos |
| 8 | Uji Offline Penuh Lintas Menu, Finalisasi BBM Tanpa Sinyal & Akses Offline Tanpa Batas Jam | `node --test scripts/test-full-offline-prd.mjs scripts/test-qc-offline-verified-menu.mjs` | [x] Lolos |
| 9 | Uji Regresi Identitas Rilis, Paritas WO/Shift QC, 5 Suite Firestore Emulator & Playwright Offline (`zero network egress`) | Workflow CI `qc-wo-coa-pr-checks.yml` | [x] Lolos |

---

## 2. Daftar Periksa Uji Alur Data Menyeluruh (Dataset Contoh Tetap)

Dataset contoh tetap disimpan di `scripts/fixtures/prd-data-flow-dataset.mjs` dan diverifikasi otomatis oleh `scripts/test-prd-fase6-data-flow.mjs`.

- [x] **Blok tanpa rencana** (`B204`, 6,25 ha) — terdeteksi sebagai realisasi tanpa rencana, tidak hilang dari rekap.
- [x] **Tanggal dengan realisasi nol** (`A101`, rencana `2026-08-08` tanpa realisasi pada `2026-08-10 WIT`) — terdeteksi terlewat oleh satu fungsi bersama `isPlanOverdueWit` di Beranda, Pekerjaan Belum Jelas, dan Calendar Rekap.
- [x] **Dua baris dengan nilai kembar** (`A102` & `A103`, masing-masing 5,00 ha pada `2026-08-09`) — keduanya tetap utuh (total 10,00 ha), tidak terpotong oleh deduplikasi.
- [x] **Rencana & realisasi beda bulan** (rencana `2026-07-31`, realisasi `2026-08-01`) — periode tercatat akurat tanpa menggeser periode rencana.
- [x] **Batas waktu WIT 23:50 & 00:10 WIT** — diuji pada lingkungan non-WIT (`TZ=America/Los_Angeles`); tanggal tetap WIT (`Asia/Jayapura`, UTC+9), tidak berpindah hari dan tidak menimbulkan selisih palsu.
- [x] **Tukar data bolak-balik (Ekspor = Impor)** — berkas ekspor **12 skema** (Master Paddock, Master Activity, Master Resource, Master Karyawan, Company & Prefix, Master Unit, Unit Dispatch, Monthly Plan, Daily Plan, Actual Plan, Rekonsiliasi, Permintaan Pengisian BBM) lolos unggah balik 1:1; berkas dengan versi format berbeda atau kolom asing ditolak dengan pesan perbaikan yang jelas.
- [x] **Kalkulasi Form QC & BBM** — Spraying, Fertilizer, Cultivator, dan BBM (termasuk kunci harga aktif saat finalisasi) cocok 100% dengan hitungan manual.
- [x] **Antrean offline & kunci rekaman final** — pengiriman ulang bersifat idempoten (terkirim tepat satu kali, tidak dobel dan tidak hilang); rekaman final terkunci bagi pembuat kecuali memiliki izin `ubah_rekaman_final` dengan audit kolom sebelum–sesudah pada `rekaman_ubah`.
- [x] **Riwayat tukar data (`import_batch`)** — mencatat pelaku, modul, jenis (`ekspor`/`impor`), nama berkas, versi format, jumlah baris, jumlah gagal, status, cap waktu WIT, dan jalur arsip Supabase Storage.

---

## 3. Uji Perangkat Nyata & Uji Alur Kerja Nyata di Lapangan

> Sesuai keterangan pemilik produk pada **PRD Fase 6 — Status pelaksanaan**, uji perangkat nyata (ponsel Android kelas menengah, layar 360 px, sinar matahari langsung, sarung tangan, pemakaian offline) dan uji alur kerja nyata bersama 2–3 petugas di satu blok **sudah dilaksanakan**.

- [x] **Pemasangan PWA, layar 360 px + Ukuran Teks Besar, Kontras Tinggi (sinar matahari & sarung tangan), serta mode offline tanpa batas jam** — sudah dilaksanakan di perangkat Android kelas menengah.
- [x] **Uji alur kerja nyata bersama 2–3 petugas pada satu blok** — sudah dilaksanakan dan dicocokkan dengan catatan lapangan.

---

## 4. Verifikasi Satu Versi di Semua Alamat & Layanan Supabase (Pasca-Rilis)

- [x] **Alamat Resmi Firebase Hosting** (`https://form-qc-unm.web.app/react/`): ter-deploy LIVE pada **`v49.3.0`** (branch `feature/firebase-auth-claims-supabase`) bersama preview identik `react-test` dan `firestore.rules`.
- [x] **Alamat GitHub Pages Root & `/public/`** (`https://dnpuji24-bit.github.io/QC-Form-Web/` dan `/public/`): branch `main` (`bb020f9`, Run `#47657640241`) mengalihkan otomatis ke `https://form-qc-unm.web.app/react/`.
- [x] **Supabase Storage Bucket Privat (`qc-operational-excel` & `qc-photos`)**: terpasang di proyek `mcfwnstdfhhtcbksgrlj` (`public = false`), terverifikasi menolak akses URL publik.
- [x] **Supabase Edge Functions (`qc-excel-sign`, `qc-storage-retention`, `qc-session-revoke`)**: ter-deploy `ACTIVE` (`verify_jwt = false`), terverifikasi CORS (`https://form-qc-unm.web.app`), blokir origin asing (`403`), blokir tanpa token/secret (`401`), `dryRun` retensi 2 tahun WIT lintas Excel (`import_batch`) + Foto QC (`qc_records` / `qc-photos`) (`200 OK`), serta pencabutan sesi server-side saat keluar (online & tunda-saat-offline).
- [x] **Jadwal Pengecilan Harian (2 Tahun WIT)**: terjadwal otomatis setiap hari pukul **02.00 WIT (`0 17 * * *` UTC)** melalui Supabase `pg_cron` + `pg_net` + `vault.secrets` (`qc-storage-retention-daily-wit`) serta workflow `.github/workflows/qc-storage-retention-daily.yml`.
- [x] **Penyambungan Alamat pada Rilis**: variabel GitHub repository `VITE_QC_EXCEL_SIGN_URL` dan `VITE_QC_SESSION_REVOKE_URL` aktif pada `.github/workflows/qc-production-hosting.yml`.

---

## 5. Daftar Periksa Operasional Penutup (Tindakan Pemilik Produk)

- [x] **Pembaruan Service Worker di Perangkat Lama** — terkonfirmasi selesai oleh pemilik produk (`v49.3.0` tampil sesuai di perangkat).
- [x] **Harga BBM Aktif Awal** — terkonfirmasi selesai oleh pemilik produk pada menu *Permintaan Pengisian BBM*.
- [x] **Tinjauan Izin `ubah_rekaman_final`** — terkonfirmasi selesai oleh pemilik produk di *Users & Access → Hak Akses Role*.

---

## 6. Prosedur Pemulihan Cepat (Rollback) Bila Bermasalah di Lapangan

Jika ditemukan gangguan kritis setelah rilis (misalnya kegagalan simpan QC, galat navigasi berat, atau regresi akses), jalankan langkah cepat berikut:

1. **Rollback Instan Firebase Hosting (≤ 1 menit)**
   - Buka Firebase Console → *Hosting* → *Release History* → pilih rilis stabil sebelumnya (mis. rilis dari commit `9827d87` atau rilis stabil terakhir) → klik **Rollback**.
   - Atau lewat CLI:
     ```bash
     firebase hosting:rollback --project form-qc-unm
     ```
2. **Rollback Firestore Rules (jika perubahan rules memblokir operasi sah)**
   ```bash
   git checkout <commit-stabil-sebelumnya> -- firestore.rules
   firebase deploy --only firestore:rules --project form-qc-unm
   ```
3. **Menonaktifkan Sementara Penandatanganan Excel Supabase (tanpa mengganggu unduh lokal)**
   - Ubah secret Supabase `QC_OPERATIONAL_EXCEL_ENABLED=false`; klien akan tetap mengunduh Excel lokal secara aman tanpa blokir.
4. **Verifikasi Pasca-Rollback**
   - Pastikan aplikasi dapat login, membuka Beranda, menyimpan draft/final QC, dan antrean offline petugas tidak terhapus.
   - Catat penyebab gangguan dan ID rilis yang dibatalkan pada log insiden sebelum menjadwalkan rilis perbaikan.

---

## 7. Penutup & Tanda Tangan Rilis

| Item | Nilai |
|---|---|
| Versi Aplikasi Rilis | `49.3.0` (Branch `feature/firebase-auth-claims-supabase`) |
| Commit Dasar Terverifikasi | `9827d87` |
| Pemeriksaan Teknis & Fase 6 Otomatis | Lolos (`tsc -b`, `vite build`, 5 suite Emulator, Playwright offline, 12 skema Excel, retensi Foto + Excel, pencabutan sesi server-side) |
| Uji Perangkat Nyata & Uji Lapangan | Selesai (terkonfirmasi oleh pemilik produk pada PRD) |
| Layanan Supabase Produksi | Aktif (`qc-operational-excel`, `qc-photos`, `qc-excel-sign`, `qc-storage-retention`, `qc-session-revoke`, cron 02.00 WIT, `VITE_QC_EXCEL_SIGN_URL`, `VITE_QC_SESSION_REVOKE_URL`) |
| Daftar Operasional Penutup (Bagian 5) | Selesai (`v49.3.0` perangkat, Harga BBM Aktif, Hak Akses Role — dikonfirmasi pemilik produk) |
| Status & Tanggal Rilis (WIT) | **Selesai · 7 Desember 2026 WIT** |
