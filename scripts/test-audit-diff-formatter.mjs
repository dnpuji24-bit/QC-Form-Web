import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  buildObjectDiffItems,
  formatAuditValue,
  isSecretAuditField,
  summarizeAuditLogChanges,
} from '../src/auditDiffFormatter.mjs'
import {
  mergeQcAuditLogs,
  sanitizeAuditLogsForOfflineCache,
} from '../src/qcAuditMerge.mjs'
import {
  readActivityLogsOfflineCopy,
  writeActivityLogsOfflineCopy,
} from '../src/activityLogsOfflineCache.mjs'

const readRepo = rel => readFileSync(new URL('../' + rel, import.meta.url), 'utf8')

test('single-field user changes render one Indonesian "Label: lama → baru" item', () => {
  const [roleRow] = mergeQcAuditLogs([], [], [
    {
      id: 'a-role-1',
      Timestamp: '2026-12-10T01:00:00.000Z',
      actorUid: 'u-owner',
      action: 'setRole',
      target: 'u-budi',
      before: 'admin',
      after: 'asisten',
    },
  ], { actorNames: { 'u-owner': '@owner', 'u-budi': '@budi' } })

  const roleSummary = summarizeAuditLogChanges(roleRow)
  assert.equal(roleSummary.kind, 'structured')
  assert.equal(roleSummary.subject, '@budi (u-budi)')
  assert.equal(roleSummary.items.length, 1)
  assert.equal(roleSummary.items[0].text, 'Peran: Admin → Asisten')

  const statusSummary = summarizeAuditLogChanges({
    Source: 'Firestore Admin',
    RawAction: 'setActive',
    TargetLabel: '@siti',
    BeforeValue: 'pending',
    AfterValue: 'active',
  })
  assert.equal(statusSummary.kind, 'structured')
  assert.equal(statusSummary.items.length, 1)
  assert.equal(statusSummary.items[0].text, 'Status akun: Menunggu persetujuan → Aktif')
})

test('multi-field role permission changes and multi-field object diffs list every changed field and skip unchanged fields', () => {
  const [permRow] = mergeQcAuditLogs([], [], [
    {
      id: 'a-perm-1',
      Timestamp: '2026-12-10T01:10:00.000Z',
      actorUid: 'u-owner',
      action: 'setPermissions',
      target: 'asisten',
      before: 'qc_records:view, data_bbm_request:none, qc_dashboard:view',
      after: 'qc_records:edit, data_bbm_request:edit, qc_dashboard:view',
    },
  ], { actorNames: { 'u-owner': '@owner' } })

  const permSummary = summarizeAuditLogChanges(permRow)
  assert.equal(permSummary.kind, 'structured')
  assert.equal(permSummary.subject, 'Peran Asisten')
  assert.equal(permSummary.items.length, 2, 'unchanged qc_dashboard must be omitted')
  assert.deepEqual(
    permSummary.items.map(i => i.text),
    [
      'Data QC: Lihat → Ubah',
      'Permintaan BBM: Tidak ada akses → Ubah',
    ],
  )

  // Multi-field JSON snapshot on a user-change audit row, including an unknown technical field
  const multiObj = summarizeAuditLogChanges({
    jenis_objek: 'users',
    objek_id: '@andi',
    nilai_sebelum: JSON.stringify({
      role: 'pengunjung',
      active: false,
      fullName: 'Andi',
      kode_cabang_custom: 'UNM-01',
    }),
    nilai_sesudah: JSON.stringify({
      role: 'asisten',
      active: true,
      fullName: 'Andi',
      kode_cabang_custom: 'UNM-02',
    }),
  })
  assert.equal(multiObj.kind, 'structured')
  assert.equal(multiObj.items.length, 3, 'unchanged fullName must be omitted')
  assert.deepEqual(
    multiObj.items.map(i => i.text),
    [
      'Peran: Pengunjung → Asisten',
      'Status akun: Nonaktif → Aktif',
      'kode_cabang_custom: UNM-01 → UNM-02',
    ],
  )
})

test('empty values, booleans, and timestamps format into readable Indonesian and WIT', () => {
  assert.equal(formatAuditValue(null), '(kosong)')
  assert.equal(formatAuditValue(undefined), '(kosong)')
  assert.equal(formatAuditValue(''), '(kosong)')
  assert.equal(formatAuditValue('undefined'), '(kosong)')
  assert.equal(formatAuditValue('null'), '(kosong)')

  assert.equal(formatAuditValue(true), 'Ya')
  assert.equal(formatAuditValue(false), 'Tidak')
  assert.equal(formatAuditValue('true'), 'Ya')
  assert.equal(formatAuditValue('false'), 'Tidak')
  assert.equal(formatAuditValue(true, { fieldKey: 'active' }), 'Aktif')
  assert.equal(formatAuditValue(false, { fieldKey: 'active' }), 'Nonaktif')

  const witFormatted = formatAuditValue('2026-12-10T01:30:00.000Z', { fieldKey: 'updatedAt' })
  assert.match(witFormatted, /10 Des 2026.*10[.:]30.*WIT/)
})

test('create-only (no before) and delete-only (no after) records summarize cleanly without breaking', () => {
  // Creation: before is null/empty
  const createSummary = summarizeAuditLogChanges({
    jenis_objek: 'users',
    objek_id: '@baru',
    nilai_sebelum: null,
    nilai_sesudah: {
      fullName: 'User Baru',
      role: 'mandor_spraying',
      active: true,
    },
  })
  assert.equal(createSummary.kind, 'structured')
  assert.deepEqual(
    createSummary.items.map(i => i.text),
    [
      'Nama lengkap: (kosong) → User Baru',
      'Peran: (kosong) → Mandor Spraying',
      'Status akun: (kosong) → Aktif',
    ],
  )

  // Deletion: after is null/empty
  const deleteSummary = summarizeAuditLogChanges({
    jenis_objek: 'users',
    objek_id: '@lama',
    nilai_sebelum: {
      karyawan_id: 'emp-000123456',
      active: true,
    },
    nilai_sesudah: null,
  })
  assert.equal(deleteSummary.kind, 'structured')
  assert.deepEqual(
    deleteSummary.items.map(i => i.text),
    [
      'Tautan karyawan: emp-000123456 → (kosong)',
      'Status akun: Aktif → (kosong)',
    ],
  )

  // Real qc_admin_audit setKaryawan link/unlink with empty string on one side
  const linkSummary = summarizeAuditLogChanges({
    RawAction: 'setKaryawan',
    TargetLabel: '@budi',
    BeforeValue: '',
    AfterValue: 'emp-000123456',
  })
  assert.equal(linkSummary.items[0].text, 'Tautan karyawan: (kosong) → emp-000123456')

  const unlinkSummary = summarizeAuditLogChanges({
    RawAction: 'setKaryawan',
    TargetLabel: '@budi',
    BeforeValue: 'emp-000123456',
    AfterValue: '',
  })
  assert.equal(unlinkSummary.items[0].text, 'Tautan karyawan: emp-000123456 → (kosong)')
})

test('no raw JSON braces, "undefined", or "null" leak into formatted output', () => {
  const items = buildObjectDiffItems(
    JSON.stringify({
      role: null,
      permissions: { qc_records: 'view', data_bbm_request: 'none' },
      metadata: { unit: 'TR-01', verified: false },
    }),
    JSON.stringify({
      role: 'manager',
      permissions: { qc_records: 'edit', data_bbm_request: 'view' },
      metadata: { unit: 'TR-02', verified: true },
    }),
  )

  assert.ok(items.length >= 3)
  const combined = items.map(i => i.text).join('\n')
  assert.doesNotMatch(combined, /[\{\}]/)
  assert.doesNotMatch(combined, /\bundefined\b/i)
  assert.doesNotMatch(combined, /\bnull\b/i)
  assert.match(combined, /Peran: \(kosong\) → Manager/)
  assert.match(combined, /Data QC: Lihat → Ubah/)
  assert.match(combined, /Permintaan BBM: Tidak ada akses → Lihat/)
})

test('passwords, tokens, and secrets are never surfaced in diff summaries', () => {
  assert.equal(isSecretAuditField('password'), true)
  assert.equal(isSecretAuditField('kata_sandi'), true)
  assert.equal(isSecretAuditField('apiKey'), true)
  assert.equal(isSecretAuditField('access_token'), true)
  assert.equal(isSecretAuditField('resetPassword'), false)
  assert.equal(isSecretAuditField('passwordResetSentAt'), false)

  const syntheticJwt = ['eyJ', 'hbGciOiJIUzI1NiJ9', '.', 'eyJzdWIiOiIxMjMifQ', '.sig'].join('')
  const syntheticApiTok = ['bpk', 'synthetic', 'test', 'token', '99999'].join('_')

  const summary = summarizeAuditLogChanges({
    jenis_objek: 'users',
    objek_id: '@budi',
    nilai_sebelum: {
      role: 'pengunjung',
      password: 'OldSecretPassword123!',
      kata_sandi: 'RahasiaLama',
      access_token: syntheticJwt,
    },
    nilai_sesudah: {
      role: 'asisten',
      password: 'NewSecretPassword456!',
      kata_sandi: 'RahasiaBaru',
      access_token: syntheticApiTok,
    },
  })

  assert.equal(summary.kind, 'structured')
  assert.equal(summary.items.length, 1)
  assert.equal(summary.items[0].text, 'Peran: Pengunjung → Asisten')
  const rendered = JSON.stringify(summary)
  assert.doesNotMatch(rendered, /OldSecretPassword|NewSecretPassword|RahasiaLama|RahasiaBaru|synthetic_test_token/)
  assert.ok(!rendered.includes(syntheticJwt))
  assert.ok(!rendered.includes(syntheticApiTok))

  // Password reset action shows status only, never a password
  const resetSummary = summarizeAuditLogChanges({
    RawAction: 'resetPassword',
    TargetLabel: '@budi',
    BeforeValue: 'requested',
    AfterValue: 'link_sent',
  })
  assert.equal(resetSummary.items[0].text, 'Atur ulang sandi: Diminta → Tautan terkirim')
})

test('offline cache remains strictly summary-only and never persists before/after values or target account names', () => {
  const merged = mergeQcAuditLogs([], [], [
    {
      id: 'a-priv-1',
      Timestamp: '2026-12-10T02:00:00.000Z',
      actorUid: 'u-owner',
      action: 'setRole',
      target: 'u-rahasia',
      before: 'pengunjung',
      after: 'asisten',
    },
    {
      id: 'a-priv-2',
      Timestamp: '2026-12-10T02:05:00.000Z',
      actorUid: 'u-owner',
      action: 'setPermissions',
      target: 'asisten',
      before: 'qc_records:view',
      after: 'qc_records:edit',
    },
  ], { actorNames: { 'u-owner': '@owner', 'u-rahasia': '@akun_target' } })

  // Verify enriched online row contains RawAction/TargetLabel for formatting...
  assert.equal(merged[0].RawAction, 'setPermissions')
  assert.equal(merged[1].TargetLabel, '@akun_target (u-rahasia)')

  // ...but offline sanitizer strips ALL before/after, TargetLabel, RawAction, and Description!
  const sanitized = sanitizeAuditLogsForOfflineCache(merged)
  for (const row of sanitized) {
    assert.deepEqual(Object.keys(row).sort(), [
      'ActionType',
      'AuditId',
      'OfflineSummaryOnly',
      'Source',
      'Timestamp',
      'Username',
    ])
  }

  const backing = new Map()
  const storage = {
    get length() { return backing.size },
    key(i) { return Array.from(backing.keys())[i] ?? null },
    getItem(k) { return backing.has(k) ? backing.get(k) : null },
    setItem(k, v) { backing.set(String(k), String(v)) },
    removeItem(k) { backing.delete(String(k)) },
  }
  writeActivityLogsOfflineCopy('uid-owner', merged, { storage, nowMs: Date.parse('2026-12-10T02:10:00.000Z') })
  const rawStored = JSON.stringify(Object.fromEntries(backing.entries()))
  assert.doesNotMatch(rawStored, /@akun_target|u-rahasia|pengunjung|qc_records|BeforeValue|AfterValue|TargetLabel|RawAction|Description/)

  const readBack = readActivityLogsOfflineCopy('uid-owner', { storage })
  assert.equal(readBack.status, 'cached')
  assert.equal(readBack.logs.length, 2)
  assert.equal(readBack.logs[0].OfflineSummaryOnly, true)
})

test('ActivityLogs UI wires auditDiffFormatter and token-based high-contrast 360px CSS without raw colors', () => {
  const admin = readRepo('src/AdminPages.tsx')
  const css = readRepo('src/activity-logs.css')

  assert.match(admin, /import\s*\{\s*summarizeAuditLogChanges\s*\}\s*from\s*'\.\/auditDiffFormatter\.mjs'/)
  assert.match(admin, /summarizeAuditLogChanges\(log\)/)
  assert.match(admin, /activity-log-diff-list/)
  assert.match(admin, /activity-log-diff-before/)
  assert.match(admin, /activity-log-diff-after/)
  assert.match(admin, /Rincian sebelum → sesudah hanya dimuat saat online/)

  // Extract new diff CSS block and confirm zero raw hex/rgb colors inside it
  const diffStart = css.indexOf('.activity-log-diff-cell')
  const mediaStart = css.indexOf('@media (max-width: 480px)')
  assert.ok(diffStart >= 0 && mediaStart > diffStart)
  const diffCssBlock = css.slice(diffStart, mediaStart)
  assert.doesNotMatch(diffCssBlock, /#[0-9a-fA-F]{3,8}\b|rgb\(|rgba\(/, 'diff CSS must use design tokens only, no raw color values')
  assert.match(diffCssBlock, /var\(--teks\)/)
  assert.match(diffCssBlock, /var\(--hijau-gelap\)/)
  assert.match(diffCssBlock, /html\[data-contrast="high"\]\s+\.activity-log-diff-item/)
  assert.match(css, /\.activity-log-diff-item\s*\{[^}]*flex-direction:\s*column/)
})
