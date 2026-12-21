export type VideoEducationCategory = 'Herbisida' | 'Pencampuran Pestisida'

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
]
