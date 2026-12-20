import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  RESTORABLE_SOFT_DELETE_TABLES,
  buildRestoreAuditPayload,
  buildRestoreMarkPayload,
  canOwnerRestoreSoftDelete,
  filterPendingSoftDeleteRows,
  formatSoftDeleteSnapshotSummary,
  isRestorableSoftDeleteTable,
  validateRestoreReason,
} from '../src/softDeleteRestoreCore.mjs'

const readRepo = rel => readFileSync(new URL('../' + rel, import.meta.url), 'utf8')

test('canOwnerRestoreSoftDelete allows only Owner and rejects every other role', () => {
  assert.equal(canOwnerRestoreSoftDelete({ role: 'owner' }), true)
  for (const role of ['admin', 'manager', 'asisten', 'mandor_spraying', 'mandor_fertilizer', 'pengunjung', '']) {
    assert.equal(canOwnerRestoreSoftDelete({ role }), false, `role ${role} must not restore`)
  }
  assert.equal(canOwnerRestoreSoftDelete(undefined), false)
  assert.equal(canOwnerRestoreSoftDelete(null), false)
})

test('isRestorableSoftDeleteTable allows exactly the 6 soft-delete operational tables and never audit/user collections', () => {
  assert.deepEqual(
    [...RESTORABLE_SOFT_DELETE_TABLES],
    ['monthly_plans', 'daily_plans', 'daily_reports', 'bbm_requests', 'record_cultivator', 'material_withdrawals'],
  )
  for (const t of RESTORABLE_SOFT_DELETE_TABLES) {
    assert.equal(isRestorableSoftDeleteTable(t), true)
  }
  for (const forbidden of ['users', 'role_access', 'qc_admin_audit', 'rekaman_hapus', 'rekaman_ubah', 'import_batch']) {
    assert.equal(isRestorableSoftDeleteTable(forbidden), false)
  }
})

test('validateRestoreReason enforces 3..500 trimmed characters matching firestore.rules', () => {
  assert.equal(validateRestoreReason('').ok, false)
  assert.equal(validateRestoreReason('  ab  ').ok, false)
  assert.equal(validateRestoreReason('a'.repeat(501)).ok, false)
  const valid = validateRestoreReason('  Dihapus keliru oleh operator  ')
  assert.equal(valid.ok, true)
  assert.equal(valid.reason, 'Dihapus keliru oleh operator')
})

test('filterPendingSoftDeleteRows scopes strictly to target table and excludes already-restored entries', () => {
  const rows = [
    { id: '1', tabel: 'monthly_plans', dipulihkanOleh: '', waktuPulihWit: '', waktuPulih: null },
    { id: '2', tabel: 'monthly_plans', dipulihkanOleh: 'owner', waktuPulihWit: '10 Des 2026, 12.00 WIT', waktuPulih: {} },
    { id: '3', tabel: 'daily_plans', dipulihkanOleh: '', waktuPulihWit: '', waktuPulih: null },
    { id: '4', tabel: 'monthly_plans', dipulihkan_oleh: '', waktu_pulih_wit: '10 Des 2026, 12.05 WIT', waktu_pulih: null },
  ]
  const pendingMonthly = filterPendingSoftDeleteRows(rows, 'monthly_plans')
  assert.deepEqual(pendingMonthly.map(r => r.id), ['1'])
  const pendingDaily = filterPendingSoftDeleteRows(rows, 'daily_plans')
  assert.deepEqual(pendingDaily.map(r => r.id), ['3'])
})

test('formatSoftDeleteSnapshotSummary and restore payload builders match firestore.rules schema', () => {
  const summary = formatSoftDeleteSnapshotSummary({
    planLineId: 'MP-2026-12-001',
    monthKey: '2026-12',
    pid: 'A-007',
    activity: 'Spraying Herbisida',
    targetAreaHa: 12.5,
  })
  assert.equal(summary, 'MP-2026-12-001 · 2026-12 · PID A-007 · Spraying Herbisida · 12.5 Ha')
  assert.equal(formatSoftDeleteSnapshotSummary(null), '')

  const sentinel = { __serverTimestamp: true }
  const nowMs = Date.parse('2026-12-10T03:00:00.000Z')
  const mark = buildRestoreMarkPayload('owner_kebun', sentinel, nowMs)
  assert.deepEqual(Object.keys(mark).sort(), ['dipulihkan_oleh', 'waktu_pulih', 'waktu_pulih_wit'])
  assert.equal(mark.dipulihkan_oleh, 'owner_kebun')
  assert.equal(mark.waktu_pulih, sentinel)
  assert.match(mark.waktu_pulih_wit, /WIT$/)

  const audit = buildRestoreAuditPayload({
    tabel: 'bbm_requests',
    idRekaman: 'bbm-001',
    actorName: 'owner_kebun',
    actorUid: 'uid-owner',
    alasan: 'Dipulihkan kembali oleh Owner',
    serverTimeSentinel: sentinel,
    nowMs,
  })
  assert.deepEqual(Object.keys(audit).sort(), [
    'alasan', 'diubah_oleh', 'diubah_oleh_uid', 'id_rekaman', 'kolom',
    'nilai_baru', 'nilai_lama', 'tabel', 'tanggal_wit', 'waktu', 'waktu_wit',
  ])
  assert.equal(audit.kolom, 'deleted')
  assert.equal(audit.nilai_lama, 'true')
  assert.equal(audit.nilai_baru, 'false')
  assert.equal(audit.tanggal_wit, '2026-12-10')
})

test('Option B mounts SoftDeleteRestorePanel in all 6 owning data modules and NEVER in ActivityLogs', () => {
  const expectedMounts = [
    ['src/MonthlyPlanListPanel.tsx', 'monthly_plans'],
    ['src/DailyPlanListPanel.tsx', 'daily_plans'],
    ['src/ActualPlanListPanel.tsx', 'daily_reports'],
    ['src/BbmRequestWorkspace.tsx', 'bbm_requests'],
    ['src/CultivatorForm.tsx', 'record_cultivator'],
    ['src/MaterialWithdrawalWorkspace.tsx', 'material_withdrawals'],
  ]
  for (const [file, table] of expectedMounts) {
    const src = readRepo(file)
    assert.match(src, /SoftDeleteRestorePanel/, `${file} must import and render SoftDeleteRestorePanel`)
    assert.match(src, new RegExp(`table=["']${table}["']`), `${file} must wire table="${table}"`)
  }

  // ActivityLogs must remain strictly read-only with zero restore panels
  const admin = readRepo('src/AdminPages.tsx')
  assert.doesNotMatch(admin, /SoftDeleteRestorePanel|softDeleteRestore|Pulihkan/)

  // Service uses atomic writeBatch and verifies Owner session
  const svc = readRepo('src/softDeleteRestore.ts')
  assert.match(svc, /writeBatch\(firestoreDb\)/)
  assert.match(svc, /readApprovedFirebaseSession\(\)/)
  assert.match(svc, /session\.role !== 'owner'/)

  // CSS uses design tokens only (no raw hex/rgb), >=44px targets, 360px responsive & high contrast
  const css = readRepo('src/components/soft-delete-restore.css')
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b|rgb\(|rgba\(/, 'CSS must use PRD tokens only')
  assert.match(css, /min-height:\s*44px/)
  assert.match(css, /@media\s*\(max-width:\s*480px\)/)
  assert.match(css, /html\[data-contrast="high"\]/)
})
