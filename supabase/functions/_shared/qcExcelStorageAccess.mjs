/**
 * Shared fail-closed access & path policy for private Supabase Storage Excel archives
 * (PRD Architecture — Supabase Storage Excel pipeline).
 *
 * Files are NEVER served via public URLs; every upload/download uses a short-lived
 * signed URL issued after verifying Firebase Auth + Firestore role permissions.
 */

export const EXCEL_STORAGE_BUCKET = 'qc-operational-excel'
export const EXCEL_SIGNED_URL_TTL_SECONDS = 90
export const EXCEL_MAX_UPLOAD_BYTES = 15 * 1024 * 1024 // 15 MB

export const EXCEL_PAGE_PERMISSION_MAP = Object.freeze({
  master_paddock: ['data_master_paddock_list', 'data_master_paddock_import'],
  master_resource: ['data_master_activity_resources', 'data_master_activity_manage'],
  master_karyawan: ['data_master_employees'],
  company_prefix: ['data_company'],
  master_unit: ['data_unit_dispatch'],
  unit_dispatch: ['data_unit_dispatch'],
  rekonsiliasi: ['data_plan_reconciliation'],
  monthly_plan: ['data_plan_monthly', 'data_plan_monthly_import'],
  daily_plan: ['data_plan_daily', 'data_plan_daily_import'],
  actual_plan: ['data_plan_actual', 'data_plan_actual_import'],
  rekap_bkm: ['data_plan_bkm', 'data_plan_actual'],
  data_qc: ['qc_records'],
  plan_monthly: ['data_plan_monthly', 'data_plan_monthly_import'],
  plan_daily: ['data_plan_daily', 'data_plan_daily_import'],
  plan_actual: ['data_plan_actual', 'data_plan_actual_import'],
  master_activity: ['data_master_activity_list', 'data_master_activity_manage'],
  permintaan_bbm: ['data_bbm_request'],
})

const SAFE_DIRECTIONS = new Set(['import', 'export'])
const VERSION_RE = /^v\d{1,3}$/
const YEAR_MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/
const SAFE_FILENAME_RE = /^[A-Za-z0-9._-]{1,140}\.xlsx$/i

export function sanitizeExcelFileName(rawName) {
  const base = String(rawName || '').trim().split(/[\\/]/).pop() || ''
  const cleaned = base.replace(/[^A-Za-z0-9._-]/g, '_').replace(/\.{2,}/g, '.')
  if (!cleaned) return ''
  const withExt = cleaned.toLowerCase().endsWith('.xlsx') ? cleaned : `${cleaned}.xlsx`
  return SAFE_FILENAME_RE.test(withExt) ? withExt : ''
}

export function buildExcelStoragePath({ direction, pageKey, formatVersion, yearMonth, fileName }) {
  if (!SAFE_DIRECTIONS.has(direction)) return null
  if (!Object.prototype.hasOwnProperty.call(EXCEL_PAGE_PERMISSION_MAP, pageKey)) return null
  if (!VERSION_RE.test(String(formatVersion || ''))) return null
  if (!YEAR_MONTH_RE.test(String(yearMonth || ''))) return null
  const safeName = sanitizeExcelFileName(fileName)
  if (!safeName) return null
  return `${direction}/${pageKey}/${formatVersion}/${yearMonth}/${safeName}`
}

export function parseAndValidateExcelStoragePath(objectPath) {
  const raw = String(objectPath || '').trim()
  if (!raw || raw.includes('..') || raw.startsWith('/') || raw.includes('\\')) return null
  const parts = raw.split('/')
  if (parts.length !== 5) return null
  const [direction, pageKey, formatVersion, yearMonth, fileName] = parts
  const rebuilt = buildExcelStoragePath({ direction, pageKey, formatVersion, yearMonth, fileName })
  if (!rebuilt || rebuilt !== raw) return null
  return { direction, pageKey, formatVersion, yearMonth, fileName, objectPath: rebuilt }
}

/**
 * Fail-closed role authorization for Excel storage operations.
 * - `action: 'download'` requires at least `view` (or `edit`) on one of the page's keys.
 * - `action: 'upload'` with `direction: 'import'` requires `edit` on one of the page's keys.
 * - `action: 'upload'` with `direction: 'export'` requires at least `view` (to archive an export).
 * - Owner always passes when active & approved.
 */
export function mayAccessOperationalExcel(profile, roleTemplate, { pageKey, action, direction }) {
  if (!profile || profile.active === false) return false
  if (profile.approvalStatus && profile.approvalStatus !== 'approved') return false
  const permKeys = EXCEL_PAGE_PERMISSION_MAP[pageKey]
  if (!permKeys || !permKeys.length) return false
  if (action !== 'upload' && action !== 'download') return false
  if (action === 'upload' && !SAFE_DIRECTIONS.has(direction)) return false

  if (profile.role === 'owner') return true
  if (!roleTemplate || roleTemplate.role !== profile.role) return false

  const perms = roleTemplate.permissions || {}
  const allowedLevels =
    action === 'upload' && direction === 'import'
      ? new Set(['edit'])
      : new Set(['view', 'edit'])

  return permKeys.some(key => allowedLevels.has(perms[key]))
}
