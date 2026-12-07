import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import {
  EXCEL_SIGNED_URL_TTL_SECONDS,
  EXCEL_STORAGE_BUCKET,
  buildExcelStoragePath,
  mayAccessOperationalExcel,
  parseAndValidateExcelStoragePath,
} from '../supabase/functions/_shared/qcExcelStorageAccess.mjs'
import {
  STORAGE_FULL_RETENTION_YEARS,
  computeRetentionCutoffWit,
  isEligibleForDownscale,
} from '../supabase/functions/_shared/qcRetentionPolicy.mjs'
import { runStorageRetentionBatch } from '../supabase/functions/_shared/qcRetentionRunner.mjs'

test('Excel storage path builder & validator enforce strict private bucket layout and reject traversal', () => {
  assert.equal(EXCEL_STORAGE_BUCKET, 'qc-operational-excel')
  assert.ok(EXCEL_SIGNED_URL_TTL_SECONDS > 0 && EXCEL_SIGNED_URL_TTL_SECONDS <= 120)

  const path = buildExcelStoragePath({
    direction: 'export',
    pageKey: 'master_paddock',
    formatVersion: 'v1',
    yearMonth: '2026-08',
    fileName: 'Master_Paddock_semua_2026-08-10.xlsx',
  })
  assert.equal(path, 'export/master_paddock/v1/2026-08/Master_Paddock_semua_2026-08-10.xlsx')

  const parsed = parseAndValidateExcelStoragePath(path)
  assert.deepEqual(parsed, {
    direction: 'export',
    pageKey: 'master_paddock',
    formatVersion: 'v1',
    yearMonth: '2026-08',
    fileName: 'Master_Paddock_semua_2026-08-10.xlsx',
    objectPath: path,
  })

  // Reject path traversal, unknown page, non-xlsx, invalid yearMonth
  assert.equal(parseAndValidateExcelStoragePath('export/master_paddock/v1/2026-08/../../secret.xlsx'), null)
  assert.equal(parseAndValidateExcelStoragePath('export/unknown_page/v1/2026-08/file.xlsx'), null)
  assert.equal(parseAndValidateExcelStoragePath('export/master_paddock/v1/2026-13/file.xlsx'), null)
  assert.equal(parseAndValidateExcelStoragePath('export/master_paddock/v1/2026-08/file.csv'), null)
  assert.equal(buildExcelStoragePath({ direction: 'public', pageKey: 'master_paddock', formatVersion: 'v1', yearMonth: '2026-08', fileName: 'x.xlsx' }), null)
})

test('mayAccessOperationalExcel enforces fail-closed role & status checks', () => {
  const owner = { role: 'owner', active: true, approvalStatus: 'approved' }
  assert.equal(mayAccessOperationalExcel(owner, null, { pageKey: 'permintaan_bbm', action: 'upload', direction: 'import' }), true)

  const inactiveOwner = { role: 'owner', active: false, approvalStatus: 'approved' }
  assert.equal(mayAccessOperationalExcel(inactiveOwner, null, { pageKey: 'permintaan_bbm', action: 'download', direction: 'export' }), false)

  const pendingUser = { role: 'admin', active: true, approvalStatus: 'pending' }
  const adminRole = { role: 'admin', permissions: { data_master_paddock_list: 'view', data_master_paddock_import: 'edit' } }
  assert.equal(mayAccessOperationalExcel(pendingUser, adminRole, { pageKey: 'master_paddock', action: 'download', direction: 'export' }), false)

  const viewOnlyUser = { role: 'pengunjung', active: true, approvalStatus: 'approved' }
  const viewOnlyRole = { role: 'pengunjung', permissions: { data_master_paddock_list: 'view' } }
  assert.equal(mayAccessOperationalExcel(viewOnlyUser, viewOnlyRole, { pageKey: 'master_paddock', action: 'download', direction: 'export' }), true)
  assert.equal(mayAccessOperationalExcel(viewOnlyUser, viewOnlyRole, { pageKey: 'master_paddock', action: 'upload', direction: 'export' }), true)
  assert.equal(mayAccessOperationalExcel(viewOnlyUser, viewOnlyRole, { pageKey: 'master_paddock', action: 'upload', direction: 'import' }), false)

  const editorUser = { role: 'admin', active: true, approvalStatus: 'approved' }
  assert.equal(mayAccessOperationalExcel(editorUser, adminRole, { pageKey: 'master_paddock', action: 'upload', direction: 'import' }), true)

  // Live client pageKeys must all resolve cleanly
  for (const key of ['monthly_plan', 'daily_plan', 'actual_plan', 'rekap_bkm', 'data_qc', 'permintaan_bbm']) {
    assert.equal(mayAccessOperationalExcel(owner, null, { pageKey: key, action: 'upload', direction: 'export' }), true, `Owner export failed for ${key}`)
    assert.ok(buildExcelStoragePath({ direction: 'export', pageKey: key, formatVersion: 'v1', yearMonth: '2026-12', fileName: `${key}.xlsx` }), `Path build failed for ${key}`)
  }

  const configToml = readFileSync(new URL('../supabase/config.toml', import.meta.url), 'utf8')
  assert.match(configToml, /\[functions\.qc-excel-sign\]\s+verify_jwt\s*=\s*false/)
  assert.match(configToml, /\[functions\.qc-storage-retention\]\s+verify_jwt\s*=\s*false/)
})

test('2-year WIT retention policy computes exact WIT cutoff including 23:50 WIT and leap year boundaries', () => {
  assert.equal(STORAGE_FULL_RETENTION_YEARS, 2)

  // 2026-08-10 23:50:00 WIT === 2026-08-10T14:50:00Z
  const witLateNightMs = Date.parse('2026-08-10T14:50:00Z')
  assert.equal(computeRetentionCutoffWit(witLateNightMs), '2024-08-10')
  assert.equal(isEligibleForDownscale('2024-08-09', witLateNightMs), true)
  assert.equal(isEligibleForDownscale('2024-08-10', witLateNightMs), false)

  // 2026-08-11 00:10:00 WIT === 2026-08-10T15:10:00Z (UTC is still Aug 10, WIT is already Aug 11!)
  const witJustAfterMidnightMs = Date.parse('2026-08-10T15:10:00Z')
  assert.equal(computeRetentionCutoffWit(witJustAfterMidnightMs), '2024-08-11')
  assert.equal(isEligibleForDownscale('2024-08-10', witJustAfterMidnightMs), true)

  // Leap year check: 2028-02-29 10:00 WIT -> cutoff 2026-02-28
  const leapDayMs = Date.parse('2028-02-29T01:00:00Z')
  assert.equal(computeRetentionCutoffWit(leapDayMs), '2026-02-28')
})

test('runStorageRetentionBatch downscales >2y WIT assets, preserves numeric fields, logs audit, and retries failures', async () => {
  const nowMs = Date.parse('2026-08-10T14:50:00Z') // 2026-08-10 23:50 WIT
  const storedObjects = new Map([
    ['qc-photos:p1.jpg', new Uint8Array(4000)],
    ['qc-operational-excel:export/master_paddock/v1/2024-01/old.xlsx', new Uint8Array(8000)],
    ['qc-photos:p_fail.jpg', new Uint8Array(3000)],
  ])
  const metadataById = new Map()
  const audits = []

  const assets = [
    { id: 'photo_old', kind: 'photo', bucket: 'qc-photos', objectPath: 'p1.jpg', recordDateWit: '2024-08-09', sizeBytes: 4000, retentionState: 'full' },
    { id: 'excel_old', kind: 'excel', bucket: 'qc-operational-excel', objectPath: 'export/master_paddock/v1/2024-01/old.xlsx', recordDateWit: '2024-01-15', sizeBytes: 8000, retentionState: 'full' },
    { id: 'photo_recent', kind: 'photo', bucket: 'qc-photos', objectPath: 'recent.jpg', recordDateWit: '2025-05-01', sizeBytes: 5000, retentionState: 'full' },
    { id: 'photo_fail', kind: 'photo', bucket: 'qc-photos', objectPath: 'p_fail.jpg', recordDateWit: '2023-11-01', sizeBytes: 3000, retentionState: 'full' },
  ]

  let failOnce = true
  const run1 = await runStorageRetentionBatch({
    assets,
    nowMs,
    runId: 'run_1',
    downloadObject: async asset => storedObjects.get(`${asset.bucket}:${asset.objectPath}`),
    downscaleBinary: async (bytes, asset) => {
      if (asset.id === 'photo_fail' && failOnce) {
        failOnce = false
        throw new Error('TRANSIENT_COMPRESS_ERROR')
      }
      return new Uint8Array(Math.floor(bytes.byteLength / 4))
    },
    replaceObject: async (asset, compressed) => {
      storedObjects.set(`${asset.bucket}:${asset.objectPath}`, compressed)
    },
    updateAssetMetadata: async (asset, patch) => {
      metadataById.set(asset.id, patch)
    },
    writeAuditLog: async entry => {
      audits.push(entry)
    },
  })

  assert.equal(run1.retentionPolicyYears, 2)
  assert.equal(run1.cutoffDateWit, '2024-08-10')
  assert.equal(run1.eligibleCount, 3)
  assert.equal(run1.skippedCount, 1)
  assert.equal(run1.succeededCount, 2)
  assert.equal(run1.failedCount, 1)
  assert.equal(run1.bytesSaved, (4000 - 1000) + (8000 - 2000))

  // Full-size replaced in storage; metadata records size & WIT timestamp without touching numeric data
  assert.equal(storedObjects.get('qc-photos:p1.jpg').byteLength, 1000)
  assert.equal(metadataById.get('photo_old').retentionState, 'downscaled')
  assert.equal(metadataById.get('photo_old').fullSizeRemoved, true)
  assert.match(metadataById.get('photo_old').downscaledAtWit, /^2026-08-10 23:50:00 WIT$/)

  // Failed asset scheduled for automatic retry
  const failPatch = metadataById.get('photo_fail')
  assert.equal(failPatch.retentionState, 'retry_pending')
  assert.equal(failPatch.retryCount, 1)
  assert.ok(failPatch.nextRetryAtMs > nowMs)

  // Activity Log audit recorded with numericDataDeleted === false
  assert.equal(audits.length, 1)
  assert.equal(audits[0].numericDataDeleted, false)
  assert.equal(audits[0].succeededCount, 2)
  assert.equal(audits[0].failedCount, 1)

  // Second run after retry backoff automatically succeeds for `photo_fail`
  const retryRunNow = failPatch.nextRetryAtMs + 1000
  const run2 = await runStorageRetentionBatch({
    assets: [
      { ...assets[0], ...metadataById.get('photo_old') },
      { ...assets[3], ...failPatch },
    ],
    nowMs: retryRunNow,
    runId: 'run_2',
    downloadObject: async asset => storedObjects.get(`${asset.bucket}:${asset.objectPath}`),
    downscaleBinary: async bytes => new Uint8Array(Math.floor(bytes.byteLength / 3)),
    replaceObject: async (asset, compressed) => {
      storedObjects.set(`${asset.bucket}:${asset.objectPath}`, compressed)
    },
    updateAssetMetadata: async (asset, patch) => {
      metadataById.set(asset.id, patch)
    },
    writeAuditLog: async entry => {
      audits.push(entry)
    },
  })
  assert.equal(run2.eligibleCount, 1)
  assert.equal(run2.succeededCount, 1)
  assert.equal(run2.failedCount, 0)
  assert.equal(metadataById.get('photo_fail').retentionState, 'downscaled')
})

test('Client bundle under src/ contains zero Supabase secret keys or service_role credentials', () => {
  const srcRoot = new URL('../src', import.meta.url).pathname
  function scanDir(dir) {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry)
      const st = statSync(full)
      if (st.isDirectory()) scanDir(full)
      else if (/\.(ts|tsx|js|mjs|css)$/.test(entry)) {
        const text = readFileSync(full, 'utf8')
        assert.doesNotMatch(text, /sb_secret_/, `Forbidden sb_secret_ found in ${full}`)
        assert.doesNotMatch(text, /SUPABASE_SERVICE_ROLE_KEY/, `Forbidden SUPABASE_SERVICE_ROLE_KEY found in ${full}`)
      }
    }
  }
  scanDir(srcRoot)
})

test('QC photo retention discovery extracts qc-photos assets from qc_records without altering manifest and downscales RGBA cleanly', async () => {
  const {
    PHOTO_STORAGE_BUCKET,
    downscaleRgbaBilinear,
    extractPhotoRetentionAssetsFromQcDoc,
  } = await import('../supabase/functions/_shared/qcPhotoRetentionDiscovery.mjs')

  assert.equal(PHOTO_STORAGE_BUCKET, 'qc-photos')

  const doc = {
    name: 'projects/form-qc-unm/databases/(default)/documents/qc_records/qc-v2-rec1',
    fields: {
      date: { stringValue: '2024-01-10' },
      actualAreaHa: { doubleValue: 4.5 },
      operationalPhotoManifest: {
        mapValue: {
          fields: {
            main: {
              mapValue: {
                fields: {
                  provider: { stringValue: 'supabase' },
                  bucket: { stringValue: 'qc-photos' },
                  objectPath: { stringValue: 'uid1/qc/qc-v2-rec1/p1.jpg' },
                  contentType: { stringValue: 'image/jpeg' },
                  size: { integerValue: '512000' },
                },
              },
            },
            scan: {
              mapValue: {
                fields: {
                  provider: { stringValue: 'supabase' },
                  bucket: { stringValue: 'qc-photos' },
                  objectPath: { stringValue: 'uid1/qc/qc-v2-rec1/p2.png' },
                  contentType: { stringValue: 'image/png' },
                  size: { integerValue: '256000' },
                },
              },
            },
          },
        },
      },
      photo_retention_meta: {
        mapValue: {
          fields: {
            scan: {
              mapValue: {
                fields: {
                  retention_state: { stringValue: 'downscaled' },
                },
              },
            },
          },
        },
      },
    },
  }

  const discovered = extractPhotoRetentionAssetsFromQcDoc(doc)
  assert.equal(discovered.length, 1)
  assert.equal(discovered[0].id, 'qc-v2-rec1__main')
  assert.equal(discovered[0].kind, 'photo')
  assert.equal(discovered[0].bucket, 'qc-photos')
  assert.equal(discovered[0].objectPath, 'uid1/qc/qc-v2-rec1/p1.jpg')
  assert.equal(discovered[0].recordDateWit, '2024-01-10')
  assert.equal(discovered[0].firestoreDocPath, 'qc_records/qc-v2-rec1')
  assert.equal(discovered[0].photoSlot, 'main')

  // Bilinear downscale shrinks a 1280x960 RGBA buffer to 640x480
  const srcW = 1280
  const srcH = 960
  const rgba = new Uint8Array(srcW * srcH * 4)
  rgba.fill(180)
  const scaled = downscaleRgbaBilinear(rgba, srcW, srcH, 640)
  assert.equal(scaled.width, 640)
  assert.equal(scaled.height, 480)
  assert.equal(scaled.data.byteLength, 640 * 480 * 4)
  assert.equal(scaled.data[0], 180)
})

test('Server-side session revocation policy, config, Firestore rules, and client wiring are aligned', async () => {
  const {
    computeSessionRevokedAtSec,
    isTokenRevokedBySession,
  } = await import('../supabase/functions/_shared/qcSessionRevokePolicy.mjs')

  // Logout after login invalidates old token and allows fresh login
  const revokedAt = computeSessionRevokedAtSec(1750000000, 1750000060)
  assert.equal(revokedAt, 1750000060)
  assert.equal(isTokenRevokedBySession(1750000000, revokedAt), true)
  assert.equal(isTokenRevokedBySession(1750000060, revokedAt), false)
  assert.equal(isTokenRevokedBySession(1750000061, revokedAt), false)

  // Same-second logout still invalidates the token issued in that second
  const sameSecRevoked = computeSessionRevokedAtSec(1750000000, 1750000000)
  assert.equal(sameSecRevoked, 1750000001)
  assert.equal(isTokenRevokedBySession(1750000000, sameSecRevoked), true)

  const configToml = readFileSync(new URL('../supabase/config.toml', import.meta.url), 'utf8')
  const rules = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8')
  const clientSrc = readFileSync(new URL('../src/qcSessionRevokeClient.ts', import.meta.url), 'utf8')
  const sessionSrc = readFileSync(new URL('../src/qcFirebaseSession.ts', import.meta.url), 'utf8')
  const hostingYml = readFileSync(new URL('../.github/workflows/qc-production-hosting.yml', import.meta.url), 'utf8')

  assert.match(configToml, /\[functions\.qc-session-revoke\]\s+verify_jwt\s*=\s*false/)
  assert.match(rules, /affectedKeys\(\)\.hasOnly\(\['session_revoked_at'\]\)/)
  assert.match(rules, /session_revoked_at >= resource\.data\.get\('session_revoked_at', 0\)/)
  assert.match(clientSrc, /VITE_QC_SESSION_REVOKE_URL/)
  assert.match(clientSrc, /qc_pending_session_revoke/)
  assert.match(sessionSrc, /AUTH_SESSION_REVOKED/)
  assert.match(hostingYml, /VITE_QC_SESSION_REVOKE_URL/)
})

test('Retention metadata field mapping persists downscaled_size_bytes, original_size_bytes, and WIT timestamp', async () => {
  const {
    buildDownscaledAssetMetadata,
    buildRetentionFieldMap,
  } = await import('../supabase/functions/_shared/qcRetentionPolicy.mjs')

  const nowMs = Date.UTC(2026, 7, 10, 14, 50, 0) // 2026-08-10 23:50:00 WIT
  const patch = buildDownscaledAssetMetadata({
    originalSizeBytes: 1_048_576,
    downscaledSizeBytes: 184_320,
    nowMs,
  })
  assert.equal(patch.originalSizeBytes, 1_048_576)
  assert.equal(patch.downscaledSizeBytes, 184_320)
  assert.equal(patch.sizeBytes, 184_320)

  const fields = buildRetentionFieldMap(patch)
  assert.equal(fields.retention_state, 'downscaled')
  assert.equal(fields.original_size_bytes, 1_048_576)
  assert.equal(fields.downscaled_size_bytes, 184_320)
  assert.equal(fields.downscaled_at_wit, '2026-08-10 23:50:00 WIT')
  assert.equal(fields.full_size_removed, true)

  // Legacy patches with only sizeBytes still map cleanly to downscaled_size_bytes
  const legacyFields = buildRetentionFieldMap({
    retentionState: 'downscaled',
    originalSizeBytes: 500_000,
    sizeBytes: 120_000,
    downscaledAtWit: '2026-08-10 23:50:00 WIT',
  })
  assert.equal(legacyFields.downscaled_size_bytes, 120_000)
})

test('Photo retention badge formatter clearly distinguishes original, downscaled, and retry_pending photos', async () => {
  const { getPhotoRetentionBadge } = await import('../src/qcPhotoRetentionBadge.mjs')

  const downscaled = getPhotoRetentionBadge(
    {
      operationalPhotoManifest: { main: { size: 1_048_576 } },
      photo_retention_meta: {
        main: {
          retention_state: 'downscaled',
          original_size_bytes: 1_048_576,
          downscaled_size_bytes: 184_320,
          downscaled_at_wit: '2026-08-10 23:50:00 WIT',
        },
      },
    },
    'main',
  )
  assert.deepEqual(downscaled, {
    state: 'downscaled',
    label: 'Diperkecil · 1.00 MB → 180 KB · 2026-08-10 23:50:00 WIT',
  })

  const original = getPhotoRetentionBadge(
    {
      operationalPhotoManifest: { main: { size: 512_000 } },
    },
    'main',
  )
  assert.deepEqual(original, {
    state: 'full',
    label: 'Ukuran asli · 500 KB',
  })

  const retryPending = getPhotoRetentionBadge(
    {
      photo_retention_meta: {
        hold_1: {
          retention_state: 'retry_pending',
          retry_count: 2,
        },
      },
    },
    'hold_1',
  )
  assert.deepEqual(retryPending, {
    state: 'retry_pending',
    label: 'Menunggu pengecilan ulang (percobaan ke-2)',
  })

  assert.equal(getPhotoRetentionBadge({}, 'main'), null)
})

test('Retention handler checks HTTP responses, Activity Logs reads activity_logs, and Data QC renders photo retention badges', () => {
  const handlerSrc = readFileSync(
    new URL('../supabase/functions/qc-storage-retention/handler.ts', import.meta.url),
    'utf8',
  )
  const apiSrc = readFileSync(new URL('../src/api.ts', import.meta.url), 'utf8')
  const rulesSrc = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8')
  const appSrc = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8')
  const pickerSrc = readFileSync(new URL('../src/QcSavedPhotoPicker.tsx', import.meta.url), 'utf8')

  assert.match(handlerSrc, /buildRetentionFieldMap/)
  assert.match(handlerSrc, /FIRESTORE_RETENTION_METADATA_PATCH_FAILED_/)
  assert.match(handlerSrc, /FIRESTORE_RETENTION_AUDIT_WRITE_FAILED_/)
  assert.match(handlerSrc, /writeErrors/)
  assert.doesNotMatch(handlerSrc, /\/activity_logs[\s\S]{0,260}\.catch\(\(\) => \{\}\)/)

  assert.match(apiSrc, /collection\(firestoreDb,'activity_logs'\)/)
  assert.match(apiSrc, /systemActivityLogs/)
  assert.match(rulesSrc, /match \/activity_logs\/\{auditId\}[\s\S]{0,220}allow write: if false;/)

  assert.match(appSrc, /getPhotoRetentionBadge/)
  assert.match(appSrc, /prd-photo-retention-badge/)
  assert.match(pickerSrc, /getPhotoRetentionBadge/)
})

test('resolveSupabaseSecretKey prefers rotated named secret keys over legacy default for zero-downtime rotation', async () => {
  const { resolveSupabaseSecretKey } = await import('../supabase/functions/_shared/qcSupabaseSecretKey.mjs')

  // Both legacy default and rotated key present -> picks rotated key first
  const dualEnv = key =>
    key === 'SUPABASE_SECRET_KEYS'
      ? JSON.stringify({ default: 'sb_secret_old_dummy_fixture', supabase_secret_keys: 'sb_secret_new_dummy_fixture' })
      : ''
  assert.equal(resolveSupabaseSecretKey(dualEnv), 'sb_secret_new_dummy_fixture')

  // After legacy default is deleted -> still works with rotated named key
  const rotatedOnlyEnv = key =>
    key === 'SUPABASE_SECRET_KEYS'
      ? JSON.stringify({ qc_form_uat: 'sb_secret_uat_rotated_fixture' })
      : ''
  assert.equal(resolveSupabaseSecretKey(rotatedOnlyEnv), 'sb_secret_uat_rotated_fixture')

  // Only default present -> falls back to default
  const defaultOnlyEnv = key =>
    key === 'SUPABASE_SECRET_KEYS'
      ? JSON.stringify({ default: 'sb_secret_default_only_fixture' })
      : ''
  assert.equal(resolveSupabaseSecretKey(defaultOnlyEnv), 'sb_secret_default_only_fixture')

  // Rejects publishable or malformed keys
  const badEnv = key =>
    key === 'SUPABASE_SECRET_KEYS'
      ? JSON.stringify({ default: 'sb_publishable_not_secret' })
      : ''
  assert.equal(resolveSupabaseSecretKey(badEnv), '')
})

test('Repository contains zero real hardcoded server secrets across code, workflows, and docs', () => {
  const repoRoot = new URL('..', import.meta.url).pathname
  const scanRoots = ['src', 'supabase', '.github', 'docs', 'scripts', 'server']
  const secretPatterns = [
    { name: 'supabase_pat_sbp', re: /\bsbp_[A-Za-z0-9_-]{12,}/ },
    { name: 'supabase_jwt', re: /\beyJhbGciOi[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/ },
    { name: 'github_token', re: /\b(?:ghp|gho|ghu|ghs|github_pat)_[A-Za-z0-9_]{12,}/ },
    { name: 'bikinpakeai_token', re: /\bbpk_[A-Za-z0-9_-]{12,}/ },
    { name: 'hardcoded_retention_secret', re: /QC_RETENTION_JOB_SECRET\s*[:=]\s*['"][^'"${}]{8,}['"]/ },
    { name: 'hardcoded_x_retention_header', re: /X-Retention-Job-Secret['"]?\s*[:=]\s*['"][^'"${}]{8,}['"]/ },
  ]
  const realSbSecretRe = /\bsb_secret_([A-Za-z0-9_-]{8,})/g
  const pemBlockRe = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\r\n]+[A-Za-z0-9+/=]{20,}/
  const violations = []

  function scanDir(dir) {
    for (const entry of readdirSync(dir)) {
      if (entry.startsWith('.env') || entry === 'node_modules') continue
      const full = join(dir, entry)
      const st = statSync(full)
      if (st.isDirectory()) {
        scanDir(full)
        continue
      }
      if (!/\.(ts|tsx|js|mjs|cjs|yml|yaml|json|toml|md|sh|css)$/.test(entry)) continue
      const text = readFileSync(full, 'utf8')
      const rel = full.slice(repoRoot.length)
      for (const pat of secretPatterns) {
        if (pat.re.test(text)) violations.push(`${rel}:${pat.name}`)
      }
      if (pemBlockRe.test(text)) {
        violations.push(`${rel}:private_key_pem_body`)
      }
      realSbSecretRe.lastIndex = 0
      let m
      while ((m = realSbSecretRe.exec(text)) !== null) {
        const suffix = m[1]
        const isSyntheticTestFixture = /(?:test|fake|dummy|mock|synthetic|example|fixture|placeholder)/i.test(suffix)
        if (!isSyntheticTestFixture) {
          violations.push(`${rel}:hardcoded_sb_secret`)
          break
        }
      }
    }
  }

  for (const root of scanRoots) {
    scanDir(join(repoRoot, root))
  }
  assert.deepEqual(violations, [], `Hardcoded secrets detected: ${violations.join(', ')}`)
})



