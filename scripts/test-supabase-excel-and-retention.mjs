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
