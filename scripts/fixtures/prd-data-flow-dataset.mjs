/**
 * Single Fixed Reference Dataset for PRD Fase 6 — Uji Alur Data Menyeluruh.
 *
 * Stored alongside code and consumed by `scripts/test-prd-fase6-data-flow.mjs`.
 * Covers all mandatory PRD edge cases:
 *  1. Blok tanpa rencana (realisasi berdiri sendiri)
 *  2. Tanggal dengan realisasi nol (rencana terlewat > 1 hari WIT)
 *  3. Dua baris dengan nilai kembar
 *  4. Rencana dan realisasi jatuh di bulan berbeda
 *  5. Rekaman diisi pukul 23:50 WIT (dan 00:10 WIT lintas hari UTC)
 *  6. Satu rekaman difinalisasi lalu dikirim dari antrean offline
 *  7. Kalkulasi manual Spraying, Fertilizer, Cultivator, dan BBM
 *  8. Baris uji tukar data bolak-balik (Ekspor = Impor) untuk seluruh skema
 */

export const FASE6_TODAY_WIT = '2026-08-10'

// 2026-08-10 23:50:00 WIT === 2026-08-10T14:50:00Z
export const FASE6_LATE_NIGHT_WIT_EPOCH_MS = Date.parse('2026-08-10T14:50:00Z')
// 2026-08-11 00:10:00 WIT === 2026-08-10T15:10:00Z (UTC is still Aug 10, WIT is already Aug 11)
export const FASE6_AFTER_MIDNIGHT_WIT_EPOCH_MS = Date.parse('2026-08-10T15:10:00Z')

export const FASE6_DAILY_PLANS = [
  // Edge case 2: Tanggal dengan realisasi nol -> rencana terlewat (> 1 hari WIT dari 2026-08-10)
  {
    id: 'dp_overdue_zero',
    date: '2026-08-08',
    paddock: 'A101',
    activityCode: 'ACT-SPR',
    activity: 'Spraying Herbisida',
    areaHa: 12.0,
    workStatus: 'open',
    cancelReason: '',
  },
  // Edge case 3: Dua baris dengan nilai kembar (5.00 ha & 5.00 ha pada tanggal sama)
  {
    id: 'dp_twin_1',
    date: '2026-08-09',
    paddock: 'A102',
    activityCode: 'ACT-FRT',
    activity: 'Fertilizer NPK',
    areaHa: 5.0,
    workStatus: 'done',
    cancelReason: '',
  },
  {
    id: 'dp_twin_2',
    date: '2026-08-09',
    paddock: 'A103',
    activityCode: 'ACT-FRT',
    activity: 'Fertilizer NPK',
    areaHa: 5.0,
    workStatus: 'done',
    cancelReason: '',
  },
  // Edge case 4: Rencana di bulan Juli (2026-07-31), realisasi jatuh di bulan Agustus (2026-08-01)
  {
    id: 'dp_cross_month',
    date: '2026-07-31',
    paddock: 'C301',
    activityCode: 'ACT-CLV',
    activity: 'Cultivator Olah Tanah',
    areaHa: 8.5,
    workStatus: 'done',
    cancelReason: '',
  },
  // Normal same-day plan on 2026-08-10 (NOT overdue yet on 2026-08-10 23:50 WIT)
  {
    id: 'dp_today_late_night',
    date: '2026-08-10',
    paddock: 'D401',
    activityCode: 'ACT-SPR',
    activity: 'Spraying Herbisida',
    areaHa: 4.5,
    workStatus: 'open',
    cancelReason: '',
  },
]

export const FASE6_ACTUALS = [
  // Edge case 1: Blok tanpa rencana (B204 tidak punya Daily Plan)
  {
    id: 'act_no_plan',
    dailyPlanId: '',
    date: '2026-08-09',
    paddock: 'B204',
    activityCode: 'ACT-SPR',
    activity: 'Spraying Herbisida',
    areaHa: 6.25,
    source: 'manual',
    workStatus: 'done',
    reason: '',
  },
  // Edge case 3: Realisasi untuk dua baris kembar (masing-masing 5.00 ha)
  {
    id: 'act_twin_1',
    dailyPlanId: 'dp_twin_1',
    date: '2026-08-09',
    paddock: 'A102',
    activityCode: 'ACT-FRT',
    activity: 'Fertilizer NPK',
    areaHa: 5.0,
    source: 'qc',
    workStatus: 'done',
    reason: '',
  },
  {
    id: 'act_twin_2',
    dailyPlanId: 'dp_twin_2',
    date: '2026-08-09',
    paddock: 'A103',
    activityCode: 'ACT-FRT',
    activity: 'Fertilizer NPK',
    areaHa: 5.0,
    source: 'qc',
    workStatus: 'done',
    reason: '',
  },
  // Edge case 4: Realisasi jatuh di bulan berikutnya (2026-08-01) untuk rencana 2026-07-31
  {
    id: 'act_cross_month',
    dailyPlanId: 'dp_cross_month',
    date: '2026-08-01',
    paddock: 'C301',
    activityCode: 'ACT-CLV',
    activity: 'Cultivator Olah Tanah',
    areaHa: 8.25,
    source: 'manual',
    workStatus: 'done',
    reason: '',
  },
]

export const FASE6_MANUAL_QC_CASES = {
  // Spraying: 4.5 ha * 2.50 L/ha = 11.25 L standard; actual 11.80 L -> variance +0.55 L
  spray: {
    paddock: 'D401',
    dateWit: '2026-08-10',
    areaHa: 4.5,
    dosePerHa: 2.5,
    unit: 'L',
    actualMaterial: 11.8,
    expectedStandardMaterial: 11.25,
    expectedVariance: 0.55,
  },
  // Fertilizer: 3.25 ha * 250 kg/ha = 812.50 kg standard; actual 800.00 kg -> variance -12.50 kg
  fertilizer: {
    paddock: 'A102',
    dateWit: '2026-08-09',
    areaHa: 3.25,
    dosePerHa: 250,
    unit: 'kg',
    actualMaterial: 800.0,
    expectedStandardMaterial: 812.5,
    expectedVariance: -12.5,
  },
  // Cultivator: 3 hourly checks, 2 full-pass, 1 fail on guludan -> pass rate 2/3 (66.67%)
  cultivator: {
    paddock: 'C301',
    dateWit: '2026-08-01',
    areaHa: 6.4,
    rows: [
      { time: '08:00', unit: 'TR-11', abLine: 'pass', guludan: 'pass', jalur: 'pass' },
      { time: '09:00', unit: 'TR-11', abLine: 'pass', guludan: 'fail', jalur: 'pass' },
      { time: '10:00', unit: 'TR-11', abLine: 'pass', guludan: 'pass', jalur: 'pass' },
    ],
    expectedPassRows: 2,
    expectedTotalRows: 3,
  },
  // BBM: 2 units finalized at Rp 14.000/L -> (48 + 30) * 14000 = Rp 1.092.000
  bbm: {
    tanggal: '2026-08-10',
    kode_paddock: 'D401',
    pengisian_luar: false,
    lokasi_lain: '',
    username: 'mandor_lapangan',
    activePrice: 14000,
    laterPrice: 16200,
    items: [
      { id_item: 'bbm_i1', kode_unit: 'TR-11', jam: '23:50', liter_diminta: 50, liter_aktual: 48, keterangan: 'Shift malam' },
      { id_item: 'bbm_i2', kode_unit: 'TR-12', jam: '23:50', liter_diminta: 30, liter_aktual: 30, keterangan: 'Shift malam' },
    ],
    expectedTotalLiterDiminta: 80,
    expectedTotalLiterAktual: 78,
    expectedTotalBiaya: 1092000,
  },
}

export const FASE6_OFFLINE_FINAL_RECORD = {
  uploaderUid: 'uid-mandor-fase6',
  action: 'finalizeRecord',
  changes: [{ field: 'saveType', from: 'draft', to: 'uploaded' }],
  record: {
    id: 'qc-v2-fase6-offline-001',
    ownerUid: 'uid-mandor-fase6',
    formType: 'spray',
    paddock: 'D401',
    date: '2026-08-10',
    recordedAtEpochMs: FASE6_LATE_NIGHT_WIT_EPOCH_MS,
    saveType: 'uploaded',
    clientRevision: 'rev_1',
    areaHa: 4.5,
  },
}
