# Daftar Periksa Uji Alur Data, Uji Lapangan, Rilis & Rollback (PRD Fase 6)

Dokumen ini merupakan artefak resmi **PRD Fase 6 — Uji & Rilis** yang disimpan bersama kode sumber. Rilis ke Firebase Hosting hanya dianggap selesai setelah seluruh daftar periksa teknis, uji perangkat nyata, uji lapangan, dan verifikasi alamat di bawah ini terisi dan lolos.

---

## 1. Pemeriksaan Teknis Wajib (Otomatis)

> **Catatan:** `tests/static_check.py` hanya berlaku untuk versi legacy v47 di branch lama dan **tidak** digunakan pada rilis React/Vite/Firebase ini.

| No | Pemeriksaan | Perintah Verifikasi | Status |
|---|---|---|---|
| 1 | Pemeriksaan tipe TypeScript (`tsc -b`) tanpa galat | `npm run typecheck` | [x] Lolos |
| 2 | Build produksi Vite tanpa galat | `npm run build` | [x] Lolos |
| 3 | Uji Alur Data Fase 6 pada dataset contoh tetap (`scripts/fixtures/prd-data-flow-dataset.mjs`) di zona waktu non-WIT | `TZ=America/Los_Angeles node --test scripts/test-prd-fase6-data-flow.mjs` | [x] Lolos |
| 4 | Uji Model Pekerjaan Belum Jelas (7 kategori + WIT 1 hari) | `node --test scripts/test-unclear-work-model.mjs` | [x] Lolos |
| 5 | Uji Tukar Data Bolak-Balik (Ekspor = Impor) & Tata Kelola Rekaman Final | `node --test scripts/test-excel-exchange-and-governance.mjs` | [x] Lolos |
| 6 | Uji Modul Permintaan Pengisian BBM (kalkulasi, kunci harga final, WA/Excel/PDF, rules) | `node --test scripts/test-bbm-module.mjs` | [x] Lolos |
| 7 | Uji Supabase Storage Excel Signed URL & Kebijakan Retensi 2 Tahun WIT | `node --test scripts/test-supabase-excel-and-retention.mjs` | [x] Lolos |
| 8 | Uji Offline Penuh Lintas Menu, Finalisasi BBM Tanpa Sinyal & Akses Offline Tanpa Batas Jam | `node --test scripts/test-full-offline-prd.mjs scripts/test-qc-offline-verified-menu.mjs` | [x] Lolos |
| 9 | Uji Regresi Identitas Rilis & Paritas WO/Shift QC | `npm run test:cutover:release-identity && npm run test:qc:wo-shift-parity` | [x] Lolos |

---

## 2. Daftar Periksa Uji Alur Data Menyeluruh (Dataset Contoh Tetap)

Dataset contoh tetap disimpan di `scripts/fixtures/prd-data-flow-dataset.mjs` dan diverifikasi otomatis oleh `scripts/test-prd-fase6-data-flow.mjs`.

- [x] **Blok tanpa rencana** (`B204`, 6,25 ha) — terdeteksi sebagai realisasi tanpa rencana, tidak hilang dari rekap.
- [x] **Tanggal dengan realisasi nol** (`A101`, rencana `2026-08-08` tanpa realisasi pada `2026-08-10 WIT`) — terdeteksi terlewat oleh satu fungsi bersama `isPlanOverdueWit` di Beranda, Pekerjaan Belum Jelas, dan Calendar Rekap.
- [x] **Dua baris dengan nilai kembar** (`A102` & `A103`, masing-masing 5,00 ha pada `2026-08-09`) — keduanya tetap utuh (total 10,00 ha), tidak terpotong oleh deduplikasi.
- [x] **Rencana & realisasi beda bulan** (rencana `2026-07-31`, realisasi `2026-08-01`) — periode tercatat akurat tanpa menggeser periode rencana.
- [x] **Batas waktu WIT 23:50 & 00:10 WIT** — diuji pada lingkungan non-WIT (`TZ=America/Los_Angeles`); tanggal tetap WIT (`Asia/Jayapura`, UTC+9), tidak berpindah hari dan tidak menimbulkan selisih palsu.
- [x] **Tukar data bolak-balik (Ekspor = Impor)** — berkas ekspor 7 skema lolos unggah balik 1:1; berkas dengan versi format berbeda atau kolom asing ditolak dengan pesan perbaikan yang jelas.
- [x] **Kalkulasi Form QC & BBM** — Spraying, Fertilizer, Cultivator, dan BBM (termasuk kunci harga aktif saat finalisasi) cocok 100% dengan hitungan manual.
- [x] **Antrean offline & kunci rekaman final** — pengiriman ulang bersifat idempoten (terkirim tepat satu kali, tidak dobel dan tidak hilang); rekaman final terkunci bagi pembuat kecuali memiliki izin `ubah_rekaman_final`.
- [x] **Riwayat tukar data (`import_batch`)** — mencatat pelaku, modul, jenis, nama berkas, versi format, jumlah baris, jumlah gagal, status, cap waktu WIT, dan jalur arsip Supabase Storage.

---

## 3. Daftar Periksa Uji Perangkat Nyata (Sebelum Go-Live Lapangan)

Diisi oleh tim penguji pada ponsel Android kelas menengah (layar ~5–6 inci, viewport 360 px) yang biasa dipakai petugas:

- [ ] **Pemasangan PWA ke Layar Utama** — ikon aplikasi muncul dengan tema hijau-daun (`#16794A`) dan terbuka dalam mode standalone.
- [ ] **Kecepatan Muat ≤ 2 Detik** — Beranda dari cache terbuka ≤ 2 detik pada perangkat lapangan kelas menengah.
- [ ] **Layar 360 px + Ukuran Teks Besar** — aktifkan mode *Ukuran Teks Besar* di Pengaturan; pastikan seluruh kartu, tombol, tabel, dan formulir tetap rapi tanpa teks terpotong atau overflow horizontal yang merusak.
- [ ] **Sinar Matahari Langsung & Sarung Tangan** — aktifkan mode *Kontras Tinggi*; pastikan teks terbaca jelas di luar ruangan dan seluruh tombol aksi utama nyaman ditekan (≥ 48×48 px) saat memakai sarung tangan.
- [ ] **Mode Tanpa Sinyal (Offline) & Sinyal Lemah** — buka Beranda, isi draft QC + pilih foto, matikan jaringan, tutup penuh aplikasi, buka kembali -> pastikan seluruh menu kerja tetap terbuka **tanpa batas jam** dengan keterangan waktu verifikasi terakhir WIT (tanpa layar paksa tersambung), draft & antrean tetap utuh, lalu nyalakan sinyal dan kirim -> pastikan terkirim **tepat satu kali**.
- [ ] **Pembatasan Menu Owner Saat Offline** — pastikan menu *Users & Access* tersembunyi saat offline dan hanya dapat dibuka oleh Owner saat online.
- [ ] **Pembaruan Service Worker** — buka perangkat yang sebelumnya sudah meng-cache versi lama; muat ulang setelah rilis dan pastikan versi baru aktif tanpa tertahan cache lama.

---

## 4. Daftar Periksa Uji Alur Kerja Nyata di Lapangan (2–3 Petugas)

- [ ] **Petugas 1 (Mandor Spraying / Fertilizer)**: mengisi 1 blok nyata dari memilih blok/WO, melampirkan foto bukti, hingga finalisasi & kirim. Hasil dicocokkan dengan catatan manual: _[isi hasil & catatan hambatan]_
- [ ] **Petugas 2 (Mandor Cultivator / Operator BBM)**: mengisi QC Cultivator dan/atau Permintaan Pengisian BBM (termasuk uji salin WhatsApp & ekspor PDF/Excel). Hasil dicocokkan dengan catatan manual: _[isi hasil & catatan hambatan]_
- [ ] **Petugas 3 (Admin / Asisten)**: memeriksa Beranda, Pekerjaan Belum Jelas, Rekonsiliasi, Calendar Rekap, serta ekspor-impor Excel 1 halaman. Hasil dicocokkan dengan rekap manual: _[isi hasil & catatan hambatan]_

---

## 5. Verifikasi Satu Versi di Semua Alamat (Pasca-Rilis)

- [ ] **Alamat Resmi Firebase Hosting** (`https://form-qc-unm.web.app/react/`): menampilkan versi rilis terbaru dan cocok dengan nomor versi di halaman **Pengaturan**.
- [ ] **Alamat GitHub Pages Root** (`https://dnpuji24-bit.github.io/QC-Form-Web/`): otomatis mengalihkan (`meta refresh`) ke `https://form-qc-unm.web.app/react/`, tidak menyajikan aplikasi lama v47.
- [ ] **Alamat GitHub Pages `/public/`** (`https://dnpuji24-bit.github.io/QC-Form-Web/public/`): otomatis mengalihkan ke `https://form-qc-unm.web.app/react/`.
- [ ] **Firestore Security Rules & Supabase Edge Functions** (`qc-excel-sign`, `qc-storage-retention`): terpasang sesuai versi rilis dan diverifikasi tidak membuka URL publik.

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
3. **Verifikasi Pasca-Rollback**
   - Pastikan aplikasi dapat login, membuka Beranda, menyimpan draft/final QC, dan antrean offline petugas tidak terhapus.
   - Catat penyebab gangguan dan ID rilis yang dibatalkan pada log insiden sebelum menjadwalkan rilis perbaikan.

---

## 7. Penutup & Tanda Tangan Rilis

| Item | Nilai |
|---|---|
| Versi Aplikasi Rilis | `48.5.3` (Branch `feature/prd-alignment-fase1-5`) |
| Commit Dasar Terverifikasi | `9827d87` |
| Pemeriksaan Teknis & Fase 6 Otomatis | Lolos (`tsc -b`, `vite build`, seluruh suite uji Node) |
| Uji Perangkat Nyata & Uji Lapangan | _[Menunggu eksekusi lapangan sebelum deploy]_ |
| Penanggung Jawab Rilis | _[Nama / Tanggal WIT]_ |
