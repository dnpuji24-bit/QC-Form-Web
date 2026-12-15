import { formatWitTimestamp, witNowParts } from './witTime.mjs'

export const RESTORABLE_SOFT_DELETE_TABLES = Object.freeze([
  'monthly_plans',
  'daily_plans',
  'daily_reports',
  'bbm_requests',
  'record_cultivator',
  'material_withdrawals',
])

const TABLE_SET = new Set(RESTORABLE_SOFT_DELETE_TABLES)

export const SOFT_DELETE_TABLE_LABELS = Object.freeze({
  monthly_plans: 'Monthly Plan',
  daily_plans: 'Daily Plan',
  daily_reports: 'Actual Plan',
  bbm_requests: 'Permintaan BBM',
  record_cultivator: 'QC Cultivator',
  material_withdrawals: 'Pengambilan Material',
})

export function isRestorableSoftDeleteTable(table) {
  return TABLE_SET.has(String(table || '').trim())
}

export function canOwnerRestoreSoftDelete(user) {
  return Boolean(user && user.role === 'owner')
}

export function validateRestoreReason(reason) {
  const clean = String(reason || '').trim()
  if (clean.length < 3) {
    return { ok: false, reason: clean, error: 'Alasan pemulihan wajib minimal 3 karakter.' }
  }
  if (clean.length > 500) {
    return { ok: false, reason: clean, error: 'Alasan pemulihan maksimal 500 karakter.' }
  }
  return { ok: true, reason: clean, error: '' }
}

export function filterPendingSoftDeleteRows(rows, table) {
  const target = String(table || '').trim()
  if (!isRestorableSoftDeleteTable(target)) return []
  return (rows || []).filter(row => {
    if (!row || String(row.tabel || '').trim() !== target) return false
    const restoredBy = String(row.dipulihkanOleh ?? row.dipulihkan_oleh ?? '').trim()
    const restoredAt = String(row.waktuPulihWit ?? row.waktu_pulih_wit ?? '').trim()
    const hasPulihTs = Boolean(row.waktuPulih ?? row.waktu_pulih)
    return !restoredBy && !restoredAt && !hasPulihTs
  })
}

export function formatSoftDeleteSnapshotSummary(snapshot) {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return ''
  const pick = (...keys) => {
    for (const k of keys) {
      const v = snapshot[k]
      if (v !== undefined && v !== null && String(v).trim() !== '') return String(v).trim()
    }
    return ''
  }
  const parts = []
  const code = pick('planLineId', 'dailyPlanId', 'actualReportId', 'requestNo', 'nomor')
  if (code) parts.push(code)
  const date = pick('date', 'tanggal', 'monthKey')
  if (date) parts.push(date)
  const pid = pick('pid', 'paddock')
  if (pid) parts.push(`PID ${pid}`)
  const activity = pick('activity', 'kegiatan', 'unit', 'noUnit')
  if (activity) parts.push(activity)
  const area = pick('actualAreaHa', 'targetAreaHa', 'areaHa')
  if (area) parts.push(`${area} Ha`)
  const liter = pick('totalLiter', 'liter')
  if (liter) parts.push(`${liter} L`)
  return parts.join(' · ')
}

export function buildRestoreMarkPayload(actorName, serverTimeSentinel, nowMs = Date.now()) {
  const cleanActor = String(actorName || '').trim()
  if (!cleanActor) throw new Error('Nama pelaku pemulihan wajib diisi.')
  return {
    dipulihkan_oleh: cleanActor.slice(0, 120),
    waktu_pulih: serverTimeSentinel,
    waktu_pulih_wit: formatWitTimestamp(nowMs),
  }
}

export function buildRestoreAuditPayload({
  tabel,
  idRekaman,
  actorName,
  actorUid,
  alasan,
  serverTimeSentinel,
  nowMs = Date.now(),
}) {
  const cleanTable = String(tabel || '').trim()
  const cleanRecordId = String(idRekaman || '').trim()
  const cleanActor = String(actorName || '').trim()
  const cleanUid = String(actorUid || '').trim()
  const check = validateRestoreReason(alasan)
  if (!isRestorableSoftDeleteTable(cleanTable)) throw new Error('Tabel tidak mendukung pemulihan dari menu ini.')
  if (!cleanRecordId) throw new Error('ID rekaman tidak valid.')
  if (!cleanActor || !cleanUid) throw new Error('Identitas pelaku tidak valid.')
  if (!check.ok) throw new Error(check.error)

  const parts = witNowParts(new Date(nowMs))
  return {
    tabel: cleanTable,
    id_rekaman: cleanRecordId,
    kolom: 'deleted',
    nilai_lama: 'true',
    nilai_baru: 'false',
    diubah_oleh: cleanActor.slice(0, 120),
    diubah_oleh_uid: cleanUid,
    waktu_wit: formatWitTimestamp(nowMs),
    tanggal_wit: parts.date,
    waktu: serverTimeSentinel,
    alasan: check.reason,
  }
}
