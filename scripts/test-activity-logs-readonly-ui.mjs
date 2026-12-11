import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  readActivityLogsOfflineCopy,
  writeActivityLogsOfflineCopy,
} from '../src/activityLogsOfflineCache.mjs'

const readRepo = rel => readFileSync(new URL('../' + rel, import.meta.url), 'utf8')

test('ActivityLogs UI exposes zero edit, delete, restore, row-action, context-menu, bulk-checkbox, form, or edit-shortcut entry points', () => {
  const admin = readRepo('src/AdminPages.tsx')

  assert.match(admin, /export function ActivityLogs\(/)
  assert.match(admin, /data-readonly-audit="true"/)
  assert.match(admin, /HANYA-BACA PERMANEN/)

  // No forms, checkboxes, context menus, prompts/confirms, or anchor shortcuts to editable views
  assert.doesNotMatch(admin, /<form\b/i)
  assert.doesNotMatch(admin, /type=["']checkbox["']/i)
  assert.doesNotMatch(admin, /\bonContextMenu\b/)
  assert.doesNotMatch(admin, /\bwindow\.(?:prompt|confirm)\b/)
  assert.doesNotMatch(admin, /<a\b/i)

  // No row-level or bulk mutation controls
  assert.doesNotMatch(admin, /Pulihkan Rekaman|Rekaman Terhapus|restoreDeleted|RESTORABLE_TABLES/)
  assert.doesNotMatch(admin, />(?:Hapus|Delete|Ubah|Edit|Sunting|Simpan|Setujui|Tolak|Pulihkan)[^<]*</i)
  assert.doesNotMatch(admin, /<th>\s*Aksi\s*<\/th>/i)
})

test('ActivityLogs component and qcApi.logs contain zero reachable Firestore write or offline mutation queue calls', () => {
  const admin = readRepo('src/AdminPages.tsx')
  const api = readRepo('src/api.ts')

  const forbiddenWriteTokens = [
    /\bsetDoc\b/,
    /\bupdateDoc\b/,
    /\baddDoc\b/,
    /\bdeleteDoc\b/,
    /\bwriteBatch\b/,
    /\brunTransaction\b/,
    /\bmarkSoftDeleteRestored\b/,
    /\blogFinalRecordChanges\b/,
    /\brecordSoftDelete\b/,
    /\benqueueOfflineMutation\b/,
    /\bflushOfflineMutations\b/,
  ]

  // Neither AdminPages.tsx nor its direct Firestore imports may perform writes
  assert.doesNotMatch(admin, /from ['"]firebase\/firestore['"]/)
  assert.doesNotMatch(admin, /from ['"]\.\/finalRecordGovernance['"]/)
  for (const pattern of forbiddenWriteTokens) {
    assert.doesNotMatch(admin, pattern, `AdminPages.tsx must not reference ${pattern}`)
  }

  // Extract qcApi.logs block from src/api.ts and verify zero Firestore writes or offline outbox mutations
  const logsIdx = api.indexOf('logs:async')
  assert.ok(logsIdx >= 0, 'qcApi.logs must exist in src/api.ts')
  const logsBlock = api.slice(logsIdx)
  for (const pattern of forbiddenWriteTokens) {
    assert.doesNotMatch(api, pattern, `src/api.ts must not import or call ${pattern}`)
    assert.doesNotMatch(logsBlock, pattern, `qcApi.logs must not reference ${pattern}`)
  }

  // Verify the only Firestore imports in src/api.ts are read-only query helpers
  const fsImportMatch = api.match(/import\s*\{([^}]+)\}\s*from\s*['"]firebase\/firestore['"]/)
  assert.ok(fsImportMatch, 'expected firebase/firestore import in src/api.ts')
  const importedNames = fsImportMatch[1].split(',').map(s => s.trim()).filter(Boolean)
  const allowedReadOnlyImports = new Set([
    'collection', 'getDocs', 'getDocsFromCache', 'getDocsFromServer', 'query', 'where', 'orderBy', 'limit',
  ])
  for (const name of importedNames) {
    assert.ok(allowedReadOnlyImports.has(name), `unexpected non-read-only Firestore import in src/api.ts: ${name}`)
  }
})

test('Offline reload ("Muat Ulang Salinan") is strictly read-only on device storage and never creates offline outbox entries', () => {
  const backing = new Map()
  let writeCount = 0
  let removeCount = 0

  const seedStorage = {
    get length() { return backing.size },
    key(i) { return Array.from(backing.keys())[i] ?? null },
    getItem(k) { return backing.has(k) ? backing.get(k) : null },
    setItem(k, v) { backing.set(String(k), String(v)) },
    removeItem(k) { backing.delete(String(k)) },
  }

  writeActivityLogsOfflineCopy('uid-readonly-proof', [
    {
      AuditId: 'admin:99',
      Timestamp: '2026-12-10T02:00:00.000Z',
      Username: '@owner',
      ActionType: 'Ubah Role',
      Description: '@budi · pengunjung → asisten',
      Source: 'Firestore Admin',
    },
  ], { storage: seedStorage, nowMs: Date.parse('2026-12-10T02:05:00.000Z') })

  const spyStorage = {
    get length() { return backing.size },
    key(i) { return Array.from(backing.keys())[i] ?? null },
    getItem(k) { return backing.has(k) ? backing.get(k) : null },
    setItem(k, v) {
      writeCount++
      backing.set(String(k), String(v))
    },
    removeItem(k) {
      removeCount++
      backing.delete(String(k))
    },
  }

  const readResult = readActivityLogsOfflineCopy('uid-readonly-proof', { storage: spyStorage })
  assert.equal(readResult.status, 'cached')
  assert.equal(readResult.logs.length, 1)
  assert.equal(writeCount, 0, 'offline reload must never write to storage')
  assert.equal(removeCount, 0, 'offline reload must never remove from storage')

  // No offline mutation outbox key was created
  for (const k of backing.keys()) {
    assert.doesNotMatch(k, /^qc_offline_outbox_v1:/, 'Activity Logs must never enqueue offline mutations')
  }
})

test('Dead restore helper markSoftDeleteRestored is removed and rekaman_hapus update rule is Owner-only and one-time', () => {
  const gov = readRepo('src/finalRecordGovernance.ts')
  const rules = readRepo('firestore.rules')

  assert.doesNotMatch(gov, /\bmarkSoftDeleteRestored\b/)
  assert.doesNotMatch(gov, /\bupdateDoc\b/)

  const match = rules.match(/match \/rekaman_hapus\/\{hapusId\}\s*\{[\s\S]*?\n\s{4}\}/)
  assert.ok(match, 'rekaman_hapus rules block must exist')
  const block = match[0]
  assert.match(block, /allow update:\s*if nativeRegistrationOwner\(\)/)
  assert.doesNotMatch(block, /permission\('ubah_rekaman_final'\)/)
  assert.match(block, /resource\.data\.get\('dipulihkan_oleh',''\) == ''/)
  assert.match(block, /resource\.data\.get\('waktu_pulih',null\) == null/)
  assert.match(block, /resource\.data\.get\('waktu_pulih_wit',''\) == ''/)
  assert.match(block, /affectedKeys\(\)\.hasOnly\(\['dipulihkan_oleh','waktu_pulih','waktu_pulih_wit'\]\)/)
  assert.match(block, /allow delete:\s*if false;/)
})
