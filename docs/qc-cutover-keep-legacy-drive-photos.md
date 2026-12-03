# Cutover berikutnya — pertahankan foto historis Google Drive (22 November 2026)

## Keputusan yang tidak boleh dilanggar

- **Tidak ada ekspor, unduh massal, salin, migrasi, upload ulang, atau penghapusan foto QC historis dari Google Drive ke Supabase.**
- Pertahankan apa adanya `photoDriveUrl`, `scanReportDriveUrl`, dan `holdIntervals[].photoDriveUrl` (termasuk `downtimeList[].photoDriveUrl` bila ada) di dokumen Firestore dan pada laporan lama. Tidak ada rewrite ID, URL atau rekaman historis.
- Tidak ada impor ulang akun, QC, MP/DP/AP dan master data. Data tersebut **sudah ada** di Firestore `form-qc-unm`; lakukan hanya perbandingan read-only, audit koneksi, dan backup sebelum rilis.
- Hanya **upload foto baru** setelah cutover boleh memakai Supabase privat, melalui backend tepercaya, Firebase Auth dan permission. Ini bukan alasan mengubah foto yang sudah disimpan di Drive.
- Modul material gudang IN/OUT **ditunda**. Tidak mengaktifkan Google Cloud Billing, membuat project baru, mendeploy ke Hosting/Rules produksi atau menulis data live melalui tahap ini.

## Pemeriksaan foto historis

Portal membaca referensi foto Drive lama melalui laporan QC. Untuk foto baru,
`src/qcOperationalPhotoManifest.mjs` memisahkan file dari metadata dan
mempertahankan referensi historis saat record dibaca atau diperbarui.

```bash
npm run test:cutover:drive-retention
```

Pengujian ini berjalan lokal dan memeriksa bahwa referensi historis tetap utuh,
laporan masih membacanya, dan transport foto baru tidak mengunggah URL Drive.
