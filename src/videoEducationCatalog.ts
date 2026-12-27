export type VideoEducationCategory = 'Herbisida' | 'Pencampuran Pestisida' | 'Pemupukan' | 'Kalibrasi Semprot' | 'Hama & Penyakit'

export type VideoEducationItem = {
  id: string
  title: string
  subtitle: string
  category: VideoEducationCategory
  durationLabel: string
  durationSeconds: number
  fileSizeLabel: string
  aspectRatio: '9:16'
  videoUrl: string
  posterUrl: string
  downloadFilename: string
  summary: string
  keyPoints: string[]
  tags: string[]
}

export const VIDEO_EDUCATION_CATEGORIES: Array<'Semua' | VideoEducationCategory> = [
  'Semua',
  'Herbisida',
  'Pencampuran Pestisida',
  'Pemupukan',
  'Kalibrasi Semprot',
  'Hama & Penyakit',
]

/**
 * Daftar materi video edukasi operasional lapangan.
 * Tambahkan entri baru di array ini untuk menampilkan video tambahan di Dashboard Edukasi Video.
 */
export const VIDEO_EDUCATION_CATALOG: VideoEducationItem[] = [
  {
    id: 'cara-kerja-glifosat-tebu',
    title: 'Cara Kerja Glifosat di Kebun Tebu',
    subtitle: 'Mekanisme Enzim EPSPS, risiko pada tebu muda, dan gulma bandel',
    category: 'Herbisida',
    durationLabel: '01:00',
    durationSeconds: 60,
    fileSizeLabel: '21,3 MB',
    aspectRatio: '9:16',
    videoUrl: '/videos/cara-kerja-glifosat-tebu.mp4',
    posterUrl: '/videos/cara-kerja-glifosat-tebu-poster.jpg',
    downloadFilename: 'cara-kerja-glifosat-tebu.mp4',
    summary:
      'Penjelasan visual 2D tentang bagaimana herbisida sistemik glifosat diserap daun hingga ke akar, memblokir Enzim EPSPS, risiko jika mengenai daun atau tunas muda tebu, serta daftar gulma yang toleran/resisten.',
    keyPoints: [
      'Diserap melalui daun lalu mengalir sistemik lewat saluran nutrisi hingga ke ujung akar.',
      'Menyumbat Enzim EPSPS sehingga produksi asam amino berhenti dan gulma mati dalam 1–2 minggu.',
      'Bersifat non-selektif: percikan ke daun atau tunas muda tebu menyebabkan menguning, kerdil, bahkan mati — hindari angin kencang dan pakai pelindung nozel (hood).',
      'Gulma bandel di kebun tebu: rumput lulangan (sering resisten), gewor (daun berlilin), serta gulma berkayu dan teki berumbi.',
    ],
    tags: ['glifosat', 'epsps', 'tebu', 'gulma', 'herbisida', 'lulangan', 'gewor', 'teki', 'spraying'],
  },
  {
    id: 'urutan-campur-pestisida-wales',
    title: 'Urutan Pencampuran Pestisida (Rumus W-A-L-E-S)',
    subtitle: 'Semua formulasi (WSB, WP, WG, SC, EC, OD, SL, perekat) & Jar Test',
    category: 'Pencampuran Pestisida',
    durationLabel: '02:00',
    durationSeconds: 120,
    fileSizeLabel: '30,2 MB',
    aspectRatio: '9:16',
    videoUrl: '/videos/urutan-campur-pestisida-wales.mp4',
    posterUrl: '/videos/urutan-campur-pestisida-wales-poster.jpg',
    downloadFilename: 'urutan-campur-pestisida-wales.mp4',
    summary:
      'Panduan lengkap urutan pencampuran tangki pestisida agar larutan tidak menggumpal dan nozel tidak mampet menggunakan rumus W-A-L-E-S, dilengkapi uji botol (Jar Test) 15 menit dan pantangan campur di kebun tebu.',
    keyPoints: [
      'Aturan #0: Isi tangki dengan air bersih 1/2–2/3 bagian terlebih dahulu (+ pengatur pH/AMS paling awal jika diperlukan).',
      'W → A: Masukkan padatan (WSB, WP, WG/WDG, DF) dengan pre-mix ember kecil, lalu aduk rata hingga pecah sempurna.',
      'L → E: Masukkan cairan kental suspensi (SC, CS, SE, ZC), baru formulasi berbasis minyak (EC, EW, ME, OD) agar tepung tidak menggumpal.',
      'S: Masukkan larutan bening (SL seperti Glifosat/2,4-D, SP/SG, pupuk daun), perekat paling terakhir agar tidak berbusa, lalu isi air 100%.',
      'Lakukan Jar Test 15 menit sebelum mencampur merek baru, dan jangan campur glifosat sistemik dengan herbisida kontak.',
    ],
    tags: ['wales', 'pencampuran', 'tank-mix', 'wsb', 'wp', 'wg', 'df', 'sc', 'cs', 'ec', 'od', 'sl', 'perekat', 'jar test', 'nozel'],
  },
  {
    id: 'pupuk-npk-tebu',
    title: 'Pupuk N, P, K untuk Tanaman Tebu',
    subtitle: 'Fungsi Nitrogen, Fosfor, Kalium serta risiko jika dosis berlebihan',
    category: 'Pemupukan',
    durationLabel: '02:00',
    durationSeconds: 120,
    fileSizeLabel: '33,9 MB',
    aspectRatio: '9:16',
    videoUrl: '/videos/pupuk-npk-tebu.mp4',
    posterUrl: '/videos/pupuk-npk-tebu-poster.jpg',
    downloadFilename: 'pupuk-npk-tebu.mp4',
    summary:
      'Penjelasan santai 2D tentang peran utama pupuk makro Nitrogen (N), Fosfor (P), dan Kalium (K) bagi pertumbuhan, kekuatan akar, dan rendemen gula tanaman tebu — lengkap dengan dampak bahaya jika diberikan berlebihan.',
    keyPoints: [
      'Nitrogen (N): memacu daun hijau pekat, anakan banyak, dan tinggi batang; jika berlebih, batang jadi lunak gampang roboh, disukai hama penggerek, dan rendemen gula anjlok.',
      'Fosfor (P): membentuk akar kuat dan dalam, energi sel, serta anakan serempak; jika berlebih, mengunci penyerapan hara mikro Zn & Fe sehingga daun muda pucat dan biaya boros.',
      'Kalium (K): bos penimbun gula (meningkatkan rendemen) dan penguat batang; jika berlebih, mengganggu serapan Mg & Ca serta menyulitkan kristalisasi gula di pabrik (banyak tetes).',
      'Kunci pemupukan kebun tebu: berikan N, P, dan K secara berimbang dan sesuai dosis anjuran agar akar kuat, batang kokoh, dan rendemen maksimal.',
    ],
    tags: ['pupuk', 'npk', 'nitrogen', 'fosfor', 'kalium', 'pemupukan', 'tebu', 'rendemen', 'overdosis', 'makro'],
  },
  {
    id: 'pupuk-mikro-tebu',
    title: 'Pupuk Mikro Umum untuk Tanaman Tebu',
    subtitle: '5 unsur mikro utama (Fe, Zn, B, Mn, Cu), bahaya overdosis & tips aplikasi',
    category: 'Pemupukan',
    durationLabel: '02:00',
    durationSeconds: 120,
    fileSizeLabel: '27,3 MB',
    aspectRatio: '9:16',
    videoUrl: '/videos/pupuk-mikro-tebu.mp4',
    posterUrl: '/videos/pupuk-mikro-tebu-poster.jpg',
    downloadFilename: 'pupuk-mikro-tebu.mp4',
    summary:
      'Panduan visual 2D tentang 5 pupuk mikro umum di kebun tebu (Besi/Fe, Zink/Zn, Boron/B, Mangan/Mn, Tembaga/Cu), gejala kekurangannya, batas aman dosis yang sempit agar daun tidak gosong, serta 3 tips aplikasi praktis.',
    keyPoints: [
      'Analogi kebun: NPK adalah nasi & lauk (porsi besar), sedangkan pupuk mikro adalah garam & bumbu (gram–ons/ha) — sedikit tapi wajib ada.',
      'Fe (Besi) pembentuk klorofil (kurang Fe: daun muda kuning bergaris tulang hijau) & Zn (Zink) pengatur hormon tumbuh (kurang Zn: ruas pendek, kerdil, daun menyempit).',
      'B (Boron) mengangkut gula ke batang & menjaga titik tumbuh (kurang B: daun muda berkerut bengkok, ujung kering, batang rapuh).',
      'Mn (Mangan) membantu fotosintesis & enzim, sedangkan Cu (Tembaga) memperkuat dinding sel batang & daya tahan penyakit (krusial di lahan gambut/berpasir).',
      'Batas aman sempit: jangan gandakan dosis agar tidak keracunan/daun gosong (terutama Boron); ikuti label, jaga pH tanah 6,0–7,0, dan semprot pagi atau sore.',
    ],
    tags: ['pupuk mikro', 'mikro', 'fe', 'besi', 'zn', 'zink', 'boron', 'mn', 'mangan', 'cu', 'tembaga', 'klorosis', 'ph tanah', 'tebu', 'pemupukan'],
  },
  {
    id: 'herbisida-kontak-vs-sistemik',
    title: 'Herbisida Kontak vs Sistemik di Kebun Tebu',
    subtitle: 'Contoh bahan aktif (Parakuat, Glufosinat vs Glifosat, 2,4-D, Ametrin) & pantangan campur',
    category: 'Herbisida',
    durationLabel: '01:00',
    durationSeconds: 60,
    fileSizeLabel: '15,3 MB',
    aspectRatio: '9:16',
    videoUrl: '/videos/herbisida-kontak-vs-sistemik.mp4',
    posterUrl: '/videos/herbisida-kontak-vs-sistemik-poster.jpg',
    downloadFilename: 'herbisida-kontak-vs-sistemik.mp4',
    summary:
      'Perbandingan cepat 1 menit antara herbisida kontak dan sistemik di kebun tebu: kecepatan reaksi, efek ke akar gulma, contoh bahan aktif lapangan, alasan dilarang mencampur keduanya dalam 1 tangki, serta pengingat pelindung nozel (hood).',
    keyPoints: [
      'Herbisida Kontak (contoh: Parakuat, Glufosinat): reaksi cepat 1–3 hari langsung mengeringkan bagian daun yang kena semprot, namun akar tetap hidup sehingga gulma berumbi/menahun bisa tumbuh lagi.',
      'Herbisida Sistemik (contoh: Glifosat, 2,4-D, Ametrin): reaksi bertahap 7–14 hari, diserap daun lalu mengalir sampai ke ujung akar sehingga tuntas membasmi alang-alang, teki, dan gulma bandel.',
      'Pantangan utama: jangan campur herbisida kontak dan sistemik dalam 1 tangki — daun keburu gosong oleh kontak sehingga herbisida sistemik gagal masuk ke akar.',
      'Tips kebun tebu: pilih jenis herbisida sesuai target gulma agar obat hemat, dan selalu gunakan pelindung nozel (hood) saat menyemprot di dekat tanaman tebu muda.',
    ],
    tags: ['herbisida', 'kontak', 'sistemik', 'parakuat', 'glufosinat', 'glifosat', '2,4-d', 'ametrin', 'gulma', 'hood', 'nozel', 'tebu'],
  },
  {
    id: 'kalibrasi-semprot-rumus-600',
    title: 'Kalibrasi Semprot Herbisida (Rumus 600)',
    subtitle: 'Hitung Water Rate (Q), Flow Rate (F) & Kecepatan (V) untuk Traktor & Knapsack',
    category: 'Kalibrasi Semprot',
    durationLabel: '02:00',
    durationSeconds: 120,
    fileSizeLabel: '25,3 MB',
    aspectRatio: '9:16',
    videoUrl: '/videos/kalibrasi-semprot-rumus-600.mp4',
    posterUrl: '/videos/kalibrasi-semprot-rumus-600-poster.jpg',
    downloadFilename: 'kalibrasi-semprot-rumus-600.mp4',
    summary:
      'Panduan visual 2D santai cara menghitung kebutuhan semprot herbisida menggunakan Rumus Sakti 600 untuk Traktor Boom Sprayer maupun Knapsack (semprot punggung), lengkap dengan efek salah kecepatan dan cara cek debit nozel 1 menit.',
    keyPoints: [
      '4 simbol & satuan wajib: Q = Water Rate (L/ha), F = Flow Rate per nozel (L/menit), V = Kecepatan (km/jam), W = Lebar Semprot / jarak antar-nozel (meter).',
      'Rumus Segitiga 600 (600 × F selalu di atas): Q = (600 × F) ÷ (V × W), F = (Q × V × W) ÷ 600, V = (600 × F) ÷ (Q × W).',
      'Contoh Traktor Boom Sprayer (W = 0,5 m, target Q = 200 L/ha): jalan 6 km/jam butuh F = 1,0 L/menit; jika pakai nozel F = 1,2 L/menit maka kecepatan dijaga di 7,2 km/jam.',
      'Contoh Knapsack (W = 1,5 m, F = 1,2 L/menit, V = 3 km/jam): menghasilkan Q = 160 L/ha atau setara 10 tangki ukuran 16 liter per hektar.',
      'Hindari terlalu ngebut (gulma gagal mati & risiko kebal) atau terlalu pelan (obat boros & tebu stres), serta cek flow rate pakai gelas ukur selama 1 menit — ganti nozel jika meleset > 10%.',
    ],
    tags: ['kalibrasi', 'rumus 600', 'water rate', 'flow rate', 'kecepatan', 'traktor', 'boom sprayer', 'knapsack', 'nozel', 'gelas ukur', 'herbisida', 'tebu'],
  },
  {
    id: 'pucu-bara-penggerek-tebu',
    title: 'Pucu & Bara: Hama Penggerek Pucuk & Batang Tebu',
    subtitle: 'Film pendek dark anime 2D tentang serangan penggerek pucuk, penggerek batang, dan siklus infestasi kebun',
    category: 'Hama & Penyakit',
    durationLabel: '03:00',
    durationSeconds: 180,
    fileSizeLabel: '33,1 MB',
    aspectRatio: '9:16',
    videoUrl: '/videos/pucu-bara-penggerek-tebu.mp4',
    posterUrl: '/videos/pucu-bara-penggerek-tebu-poster.jpg',
    downloadFilename: 'pucu-bara-penggerek-tebu.mp4',
    summary:
      'Film pendek edukasi dark anime 2D berdurasi 3 menit lengkap dengan narasi suara dan subtitle Indonesia tentang ancaman penggerek pucuk (Pucu) dan penggerek batang (Bara) di kebun tebu — mulai dari gejala awal, kerusakan di dalam batang, risiko busuk merah, hingga siklus telur-larva yang terus berulang jika kebun lengah.',
    keyPoints: [
      'Gejala awal sering tak terlihat dari luar: embun, noda gelap kecil di daun muda, dan retakan tipis batang yang merembeskan getah kelam.',
      'Penggerek Pucuk (Pucu): mengintai dari balik lubang daun muda lalu mengebor titik tumbuh sehingga pertumbuhan terhenti, daun layu, dan mati perlahan.',
      'Penggerek Batang (Bara): bersarang di balik kulit tebu dan menggali lorong di dalam ruas hingga batang berongga, keropos, lalu mudah patah dan roboh.',
      'Dampak lanjutan: rembesan getah gelap membuka jalan bagi penyakit busuk merah dan jamur, membuat kadar gula serta rendemen tebu merosot tajam.',
      'Pencegahan kunci: pengamatan dini dan sanitasi kebun wajib dilakukan untuk memutus siklus telur dan larva sebelum menyerang musim berikutnya.',
    ],
    tags: ['hama', 'penggerek', 'penggerek pucuk', 'penggerek batang', 'pucu', 'bara', 'larva', 'busuk merah', 'rendemen', 'sanitasi', 'tebu', 'anime'],
  },
]
