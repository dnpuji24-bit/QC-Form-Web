import { formatWitTimestamp } from './witTime.mjs'

const ROLE_LABELS = {
  owner: 'Owner',
  manager: 'Manager',
  admin: 'Admin',
  asisten: 'Asisten',
  mandor_spraying: 'Mandor Spraying',
  mandor_fertilizer: 'Mandor Fertilizer',
  pengunjung: 'Pengunjung',
}

const ACCESS_MODE_LABELS = {
  none: 'Tidak ada akses',
  view: 'Lihat',
  edit: 'Ubah',
}

const STATUS_VALUE_LABELS = {
  active: 'Aktif',
  inactive: 'Nonaktif',
  pending: 'Menunggu persetujuan',
  approved: 'Disetujui',
  approved_for_provisioning: 'Disetujui (menunggu aktivasi)',
  rejected: 'Ditolak',
  requested: 'Diminta',
  link_sent: 'Tautan terkirim',
  template: 'Template awal',
  initialized: 'Diinisialisasi',
  updated: 'Diperbarui',
}

const PERMISSION_KEY_LABELS = {
  qc_dashboard: 'Dashboard QC',
  qc_spraying: 'Input Spraying',
  qc_fertilizer: 'Input Fertilizer',
  qc_cultivator: 'QC Cultivator',
  qc_records: 'Data QC',
  ubah_rekaman_final: 'Ubah Rekaman Final',
  'tindak_lanjut.batalkan': 'Batalkan Tindak Lanjut',
  qc_spray_report_edit: 'Laporan Spraying (Edit)',
  qc_spray_report_delete: 'Laporan Spraying (Hapus)',
  qc_fertilizer_report_edit: 'Laporan Fertilizer (Edit)',
  qc_fertilizer_report_delete: 'Laporan Fertilizer (Hapus)',
  qc_logs: 'Riwayat & Jejak Aktivitas',
  qc_settings: 'Pengaturan',
  data_plan_summary: 'Plan · Ringkasan',
  data_plan_monthly: 'Monthly Plan',
  data_plan_monthly_import: 'Monthly Plan (Impor)',
  data_plan_daily: 'Daily Plan',
  data_plan_daily_import: 'Daily Plan (Impor)',
  data_plan_actual: 'Actual Plan',
  data_plan_actual_import: 'Actual Plan (Impor)',
  data_plan_reconciliation: 'Rekonsiliasi Plan',
  data_master_paddock_list: 'Master Paddock',
  data_master_paddock_import: 'Master Paddock (Impor)',
  data_master_activity_list: 'Master Activity',
  data_master_activity_manage: 'Kelola Master Activity',
  data_master_activity_resources: 'Master Resource',
  data_master_activity_import: 'Master Activity (Impor)',
  data_company: 'Company & Prefix',
  data_unit_dispatch: 'Unit Management',
  data_master_employees: 'Master Karyawan',
  data_bbm_request: 'Permintaan BBM',
  data_material_withdrawal: 'Pengambilan Material',
}

const FIELD_LABELS = {
  role: 'Peran',
  active: 'Status akun',
  status: 'Status akun',
  karyawan_id: 'Tautan karyawan',
  passwordResetSentAt: 'Atur ulang sandi',
  resetPassword: 'Atur ulang sandi',
  username: 'Nama pengguna',
  fullName: 'Nama lengkap',
  full_name: 'Nama lengkap',
  nama: 'Nama lengkap',
  email: 'Email',
  permissions: 'Hak akses',
  approvedRole: 'Peran disetujui',
  requestedRole: 'Peran diajukan',
  rejectionReason: 'Alasan penolakan',
  createdAt: 'Dibuat pada',
  updatedAt: 'Diperbarui pada',
  approvedAt: 'Disetujui pada',
  terakhir_aktif_wit: 'Terakhir aktif',
  saveType: 'Status penyimpanan',
  deleted: 'Status hapus',
}

const ACTION_TO_RAW = {
  'Ubah Role': 'setRole',
  'Ubah Status Aktif': 'setActive',
  'Tautan Karyawan': 'setKaryawan',
  'Atur Ulang Sandi': 'resetPassword',
  'Ubah Izin Role': 'setPermissions',
}

const SECRET_KEY_PATTERN = /(?:^|[_.-])(password|passwd|pwd|sandi|kata_sandi|secret|token|apikey|api_key|credential|private_key|privatekey|access_token|refresh_token|session_token|password_hash|passwordhash|salt)(?:$|[_.-])/i
const SECRET_VALUE_PATTERN = /(?:eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|AIza[0-9A-Za-z_-]{20,}|bpk_[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{20,}|sk_(?:live|test)_[A-Za-z0-9]{12,}|(?:password|kata_sandi|secret|token)\s*[:=]\s*\S+)/i
const ISO_DATETIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/
const ISO_DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/

const witDateOnlyFormatter = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jayapura',
  day: '2-digit',
  month: 'short',
  year: 'numeric',
})

export function isSecretAuditField(fieldKey) {
  const key = String(fieldKey ?? '').trim()
  if (!key) return false
  // passwordResetSentAt / resetPassword only store status/timestamps, never a password value
  if (key === 'passwordResetSentAt' || key === 'resetPassword') return false
  return SECRET_KEY_PATTERN.test(key)
}

function sanitizeVisibleText(text) {
  const raw = String(text ?? '').trim()
  if (!raw || raw === 'undefined' || raw === 'null') return '(kosong)'
  if (SECRET_VALUE_PATTERN.test(raw)) return '(disembunyikan)'
  return raw
}

export function fieldLabelId(fieldKey) {
  const key = String(fieldKey ?? '').trim()
  if (!key) return 'Nilai'
  return PERMISSION_KEY_LABELS[key] || FIELD_LABELS[key] || key
}

export function formatRoleLabel(value) {
  const key = String(value ?? '').trim().toLowerCase()
  if (!key) return '(kosong)'
  return ROLE_LABELS[key] || sanitizeVisibleText(value)
}

function tryFormatTimestamp(value) {
  if (value instanceof Date) {
    const ms = value.getTime()
    return Number.isFinite(ms) ? formatWitTimestamp(ms) : null
  }
  if (value && typeof value === 'object') {
    if (typeof value.toDate === 'function') {
      try {
        const ms = value.toDate().getTime()
        return Number.isFinite(ms) ? formatWitTimestamp(ms) : null
      } catch {
        return null
      }
    }
    if (typeof value.seconds === 'number' && Number.isFinite(value.seconds)) {
      return formatWitTimestamp(value.seconds * 1000)
    }
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (ISO_DATETIME_PATTERN.test(trimmed)) {
      const ms = Date.parse(trimmed)
      if (Number.isFinite(ms)) return formatWitTimestamp(ms)
    }
    if (ISO_DATE_ONLY_PATTERN.test(trimmed)) {
      const ms = Date.parse(`${trimmed}T00:00:00+09:00`)
      if (Number.isFinite(ms)) return witDateOnlyFormatter.format(new Date(ms))
    }
  }
  return null
}

function formatPlainComposite(value, fieldKey) {
  if (Array.isArray(value)) {
    const items = value
      .map(item => formatAuditValue(item, { fieldKey }))
      .filter(v => v && v !== '(kosong)')
    return items.length ? items.join(', ') : '(kosong)'
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value)
      .filter(([k]) => !isSecretAuditField(k))
      .map(([k, v]) => `${fieldLabelId(k)}: ${formatAuditValue(v, { fieldKey: k })}`)
    return entries.length ? entries.join('; ') : '(kosong)'
  }
  return '(kosong)'
}

export function formatAuditValue(value, options = {}) {
  const fieldKey = String(options.fieldKey || '').trim()
  const valueKind = String(options.valueKind || '').trim()

  if (fieldKey && isSecretAuditField(fieldKey)) return '(disembunyikan)'
  if (value === null || value === undefined) return '(kosong)'

  const formattedTime = tryFormatTimestamp(value)
  if (formattedTime) return formattedTime

  if (typeof value === 'boolean') {
    if (fieldKey === 'active' || valueKind === 'active') return value ? 'Aktif' : 'Nonaktif'
    return value ? 'Ya' : 'Tidak'
  }

  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '(kosong)'
  }

  if (typeof value === 'object') {
    return formatPlainComposite(value, fieldKey)
  }

  const raw = String(value).trim()
  if (!raw || raw === 'null' || raw === 'undefined' || raw === '—') return '(kosong)'
  if (SECRET_VALUE_PATTERN.test(raw)) return '(disembunyikan)'

  // Try parsing embedded JSON objects/arrays so raw JSON never leaks to the UI
  if ((raw.startsWith('{') && raw.endsWith('}')) || (raw.startsWith('[') && raw.endsWith(']'))) {
    try {
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === 'object') {
        return formatPlainComposite(parsed, fieldKey)
      }
    } catch {
      // Treat as regular string if not valid JSON
    }
  }

  const lower = raw.toLowerCase()

  if (lower === 'true' || lower === 'false') {
    if (fieldKey === 'active' || valueKind === 'active') return lower === 'true' ? 'Aktif' : 'Nonaktif'
    return lower === 'true' ? 'Ya' : 'Tidak'
  }

  if (valueKind === 'role' || fieldKey === 'role' || fieldKey === 'approvedRole' || fieldKey === 'requestedRole') {
    return ROLE_LABELS[lower] || raw
  }

  if (valueKind === 'permissionMode' || Object.prototype.hasOwnProperty.call(PERMISSION_KEY_LABELS, fieldKey)) {
    return ACCESS_MODE_LABELS[lower] || STATUS_VALUE_LABELS[lower] || raw
  }

  if (
    valueKind === 'status' ||
    valueKind === 'active' ||
    fieldKey === 'active' ||
    fieldKey === 'status' ||
    fieldKey === 'resetPassword'
  ) {
    return STATUS_VALUE_LABELS[lower] || raw
  }

  return raw
}

function tryParseObject(input) {
  if (input && typeof input === 'object' && !Array.isArray(input) && !(input instanceof Date) && typeof input.toDate !== 'function') {
    return input
  }
  if (typeof input === 'string') {
    const trimmed = input.trim()
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      try {
        const parsed = JSON.parse(trimmed)
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
      } catch {
        return null
      }
    }
  }
  return null
}

function parsePermissionPairs(input) {
  const asObj = tryParseObject(input)
  if (asObj) {
    const map = {}
    for (const [k, v] of Object.entries(asObj)) {
      if (!isSecretAuditField(k)) map[k] = String(v ?? '').trim()
    }
    return map
  }
  const raw = String(input ?? '').trim()
  if (!raw || !raw.includes(':')) return null
  const parts = raw.split(',').map(s => s.trim()).filter(Boolean)
  const map = {}
  let matchedAny = false
  for (const part of parts) {
    if (part === '...' || part.endsWith('...')) continue
    const idx = part.lastIndexOf(':')
    if (idx <= 0) continue
    const k = part.slice(0, idx).trim()
    const v = part.slice(idx + 1).trim()
    if (!k) continue
    matchedAny = true
    map[k] = v
  }
  return matchedAny ? map : null
}

function makeChangeItem(fieldKey, label, beforeText, afterText) {
  return {
    fieldKey,
    label,
    before: beforeText,
    after: afterText,
    text: `${label}: ${beforeText} → ${afterText}`,
  }
}

function normalizeComparable(val) {
  if (val === null || val === undefined) return ''
  if (typeof val === 'object') {
    const ts = tryFormatTimestamp(val)
    if (ts) return ts
    try {
      return JSON.stringify(val)
    } catch {
      return String(val)
    }
  }
  return String(val).trim()
}

/**
 * Compares two plain before/after snapshots (or JSON strings) into human-readable
 * Indonesian diff items. Mirrors `diffRecordFields` semantics (only changed fields),
 * strips secrets, handles add-only (missing before) and delete-only (missing after).
 */
export function buildObjectDiffItems(beforeInput, afterInput) {
  const beforeObj = tryParseObject(beforeInput)
  const afterObj = tryParseObject(afterInput)
  if (!beforeObj && !afterObj) return []

  const left = beforeObj || {}
  const right = afterObj || {}
  const allKeys = Array.from(new Set([...Object.keys(left), ...Object.keys(right)]))
  const items = []

  for (const key of allKeys) {
    if (isSecretAuditField(key)) continue
    const oldRaw = left[key]
    const newRaw = right[key]
    if (normalizeComparable(oldRaw) === normalizeComparable(newRaw)) continue

    // Flatten nested `permissions` maps into one readable item per permission key
    if (key === 'permissions') {
      const nested = buildObjectDiffItems(oldRaw, newRaw)
      if (nested.length) {
        items.push(...nested)
        continue
      }
    }

    const beforeText = formatAuditValue(oldRaw, { fieldKey: key })
    const afterText = formatAuditValue(newRaw, { fieldKey: key })
    if (beforeText === afterText) continue
    items.push(makeChangeItem(key, fieldLabelId(key), beforeText, afterText))
  }
  return items
}

function resolveRawAdminAction(log) {
  const explicit = String(log?.RawAction || log?.action || log?.aksi || '').trim()
  if (explicit) return explicit
  const actionType = String(log?.ActionType || '').trim()
  return ACTION_TO_RAW[actionType] || ''
}

function extractSubjectLabel(log, rawAction) {
  const explicitTarget = String(log?.TargetLabel || '').trim()
  if (explicitTarget) {
    if (rawAction === 'setPermissions') {
      return `Peran ${formatRoleLabel(explicitTarget)}`
    }
    return sanitizeVisibleText(explicitTarget)
  }
  const desc = String(log?.Description || '').trim()
  if (desc.includes(' · ')) {
    const head = desc.split(' · ')[0].trim()
    if (head) {
      return rawAction === 'setPermissions' ? `Peran ${formatRoleLabel(head)}` : sanitizeVisibleText(head)
    }
  }
  const objId = String(log?.objek_id || log?.target || '').trim()
  if (objId) {
    return rawAction === 'setPermissions' ? `Peran ${formatRoleLabel(objId)}` : sanitizeVisibleText(objId)
  }
  return ''
}

function isUserOrRoleAuditRow(log, rawAction) {
  if (['setRole', 'setActive', 'setKaryawan', 'resetPassword', 'setPermissions'].includes(rawAction)) {
    return true
  }
  const jenisObjek = String(log?.jenis_objek || '').trim().toLowerCase()
  if (jenisObjek === 'user' || jenisObjek === 'users' || jenisObjek === 'pengguna' || jenisObjek === 'role' || jenisObjek === 'role_access' || jenisObjek === 'peran') {
    return true
  }
  return false
}

/**
 * Summarizes an audit log row into human-readable "Label: Sebelum → Sesudah" items
 * for user-change and role-change records. Non-scoped sources fall back cleanly to
 * their existing safe description without exposing raw JSON or secrets.
 */
export function summarizeAuditLogChanges(log = {}) {
  const rawAction = resolveRawAdminAction(log)
  const beforeRaw = log?.BeforeValue !== undefined ? log.BeforeValue : log?.nilai_sebelum !== undefined ? log.nilai_sebelum : log?.before
  const afterRaw = log?.AfterValue !== undefined ? log.AfterValue : log?.nilai_sesudah !== undefined ? log.nilai_sesudah : log?.after

  if (isUserOrRoleAuditRow(log, rawAction)) {
    const subject = extractSubjectLabel(log, rawAction)

    // 1. Object / JSON snapshot diffs (handles multi-field, create without before, delete without after)
    const objItems = buildObjectDiffItems(beforeRaw, afterRaw)
    if (objItems.length > 0) {
      return { kind: 'structured', subject, items: objItems, fallbackText: '' }
    }

    // 2. Role permission changes (`setPermissions`)
    if (rawAction === 'setPermissions') {
      const beforePairs = parsePermissionPairs(beforeRaw)
      const afterPairs = parsePermissionPairs(afterRaw)
      if (beforePairs || afterPairs) {
        const left = beforePairs || {}
        const right = afterPairs || {}
        const allKeys = Array.from(new Set([...Object.keys(left), ...Object.keys(right)]))
        const items = []
        for (const k of allKeys) {
          if (isSecretAuditField(k)) continue
          const oldVal = left[k]
          const newVal = right[k]
          if (normalizeComparable(oldVal) === normalizeComparable(newVal)) continue
          items.push(
            makeChangeItem(
              k,
              fieldLabelId(k),
              formatAuditValue(oldVal, { fieldKey: k, valueKind: 'permissionMode' }),
              formatAuditValue(newVal, { fieldKey: k, valueKind: 'permissionMode' }),
            ),
          )
        }
        if (items.length > 0) {
          return { kind: 'structured', subject, items, fallbackText: '' }
        }
      }
      const b = formatAuditValue(beforeRaw, { fieldKey: 'permissions', valueKind: 'status' })
      const a = formatAuditValue(afterRaw, { fieldKey: 'permissions', valueKind: 'status' })
      if (b !== '(kosong)' || a !== '(kosong)') {
        return {
          kind: 'structured',
          subject,
          items: [makeChangeItem('permissions', 'Hak akses', b, a)],
          fallbackText: '',
        }
      }
    }

    // 3. Single-field user changes (`setRole`, `setActive`, `setKaryawan`, `resetPassword`)
    if (rawAction === 'setRole') {
      const b = formatAuditValue(beforeRaw, { fieldKey: 'role', valueKind: 'role' })
      const a = formatAuditValue(afterRaw, { fieldKey: 'role', valueKind: 'role' })
      return {
        kind: 'structured',
        subject,
        items: [makeChangeItem('role', 'Peran', b, a)],
        fallbackText: '',
      }
    }

    if (rawAction === 'setActive') {
      const b = formatAuditValue(beforeRaw, { fieldKey: 'active', valueKind: 'active' })
      const a = formatAuditValue(afterRaw, { fieldKey: 'active', valueKind: 'active' })
      return {
        kind: 'structured',
        subject,
        items: [makeChangeItem('active', 'Status akun', b, a)],
        fallbackText: '',
      }
    }

    if (rawAction === 'setKaryawan') {
      const b = formatAuditValue(beforeRaw, { fieldKey: 'karyawan_id' })
      const a = formatAuditValue(afterRaw, { fieldKey: 'karyawan_id' })
      return {
        kind: 'structured',
        subject,
        items: [makeChangeItem('karyawan_id', 'Tautan karyawan', b, a)],
        fallbackText: '',
      }
    }

    if (rawAction === 'resetPassword') {
      const b = formatAuditValue(beforeRaw, { fieldKey: 'resetPassword', valueKind: 'status' })
      const a = formatAuditValue(afterRaw, { fieldKey: 'resetPassword', valueKind: 'status' })
      return {
        kind: 'structured',
        subject,
        items: [makeChangeItem('resetPassword', 'Atur ulang sandi', b, a)],
        fallbackText: '',
      }
    }

    // 4. Generic user/role row with scalar before/after (e.g., create-only or delete-only)
    const b = formatAuditValue(beforeRaw)
    const a = formatAuditValue(afterRaw)
    if (b !== '(kosong)' || a !== '(kosong)') {
      const label = fieldLabelId(log?.kolom || log?.field || 'Perubahan')
      return {
        kind: 'structured',
        subject,
        items: [makeChangeItem(String(log?.kolom || 'change'), label, b, a)],
        fallbackText: '',
      }
    }
  }

  const desc = String(log?.Description || '').trim()
  if (!desc || desc === 'undefined' || desc === 'null') {
    return { kind: 'fallback', subject: '', items: [], fallbackText: '(kosong)' }
  }
  return {
    kind: 'fallback',
    subject: '',
    items: [],
    fallbackText: SECRET_VALUE_PATTERN.test(desc) ? '(disembunyikan)' : desc,
  }
}
