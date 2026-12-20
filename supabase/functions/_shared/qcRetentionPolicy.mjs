/**
 * Centralized Storage Retention & Automatic Downscaling Policy (PRD — Penyimpanan dan Umur Data).
 *
 * SINGLE SOURCE OF TRUTH:
 *   `STORAGE_FULL_RETENTION_YEARS = 2`
 * Changing the retention policy requires editing ONLY this constant.
 *
 * Rules enforced:
 * 1. Numeric operational records in Firestore are NEVER deleted due to age.
 * 2. Photos and Excel files are kept at full size for `STORAGE_FULL_RETENTION_YEARS`
 *    measured strictly in WIT (Asia/Jayapura, UTC+9) from the record date.
 * 3. After that cutoff, files are automatically downscaled/compressed, full-size
 *    copies are replaced (not kept alongside), and each asset is tagged with its
 *    new size and downscaled WIT timestamp.
 * 4. Failed downscale attempts are flagged for automatic retry on the next run
 *    and every outcome is logged to Activity Logs.
 */

export const STORAGE_FULL_RETENTION_YEARS = 2
export const WIT_OFFSET_MS = 9 * 60 * 60 * 1000
export const MAX_RETRY_BACKOFF_HOURS = 72

function pad2(n) {
  return String(n).padStart(2, '0')
}

export function toWitDateString(epochMs = Date.now()) {
  const d = new Date(epochMs + WIT_OFFSET_MS)
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`
}

export function toWitTimestampString(epochMs = Date.now()) {
  const d = new Date(epochMs + WIT_OFFSET_MS)
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())} WIT`
}

/**
 * Computes the exact YYYY-MM-DD cutoff date in WIT (`nowWit - STORAGE_FULL_RETENTION_YEARS`).
 * Handles Feb 29 -> Feb 28 cleanly when subtracting years from a leap day.
 */
export function computeRetentionCutoffWit(nowMs = Date.now(), retentionYears = STORAGE_FULL_RETENTION_YEARS) {
  const d = new Date(nowMs + WIT_OFFSET_MS)
  const targetYear = d.getUTCFullYear() - retentionYears
  const month = d.getUTCMonth() + 1
  const day = d.getUTCDate()
  const maxDayInMonth = new Date(Date.UTC(targetYear, month, 0)).getUTCDate()
  const clampedDay = Math.min(day, maxDayInMonth)
  return `${targetYear}-${pad2(month)}-${pad2(clampedDay)}`
}

/**
 * Returns true iff `recordDateWit` (YYYY-MM-DD) is strictly older than
 * `STORAGE_FULL_RETENTION_YEARS` in WIT.
 */
export function isEligibleForDownscale(recordDateWit, nowMs = Date.now(), retentionYears = STORAGE_FULL_RETENTION_YEARS) {
  const raw = String(recordDateWit || '').trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return false
  const cutoff = computeRetentionCutoffWit(nowMs, retentionYears)
  return raw < cutoff
}

/**
 * Filters asset descriptors needing downscaling now:
 * - Already `downscaled` -> skipped
 * - `retry_pending` whose `nextRetryAtMs <= nowMs` -> included
 * - `full` whose `recordDateWit` is past the 2-year WIT cutoff -> included
 */
export function selectAssetsForRetentionRun(assets, nowMs = Date.now(), retentionYears = STORAGE_FULL_RETENTION_YEARS) {
  const cutoffDateWit = computeRetentionCutoffWit(nowMs, retentionYears)
  const eligible = []
  const skipped = []

  for (const asset of assets || []) {
    if (!asset || !asset.objectPath || !asset.bucket) continue
    if (asset.retentionState === 'downscaled') {
      skipped.push({ asset, reason: 'already_downscaled' })
      continue
    }
    if (asset.retentionState === 'retry_pending') {
      const due = !asset.nextRetryAtMs || Number(asset.nextRetryAtMs) <= nowMs
      if (due) {
        eligible.push({ asset, trigger: 'retry' })
      } else {
        skipped.push({ asset, reason: 'retry_not_due' })
      }
      continue
    }
    if (isEligibleForDownscale(asset.recordDateWit, nowMs, retentionYears)) {
      eligible.push({ asset, trigger: 'age_cutoff' })
    } else {
      skipped.push({ asset, reason: 'within_retention_window' })
    }
  }

  return {
    cutoffDateWit,
    retentionPolicyYears: retentionYears,
    eligible,
    skipped,
  }
}

/**
 * Produces ONLY file-retention metadata fields for an asset after successful downscaling.
 * Intentionally excludes and never mutates any numeric operational data fields.
 */
export function buildDownscaledAssetMetadata({ originalSizeBytes, downscaledSizeBytes, nowMs = Date.now() }) {
  const newSize = Number(downscaledSizeBytes || 0)
  return {
    retentionState: 'downscaled',
    retentionPolicyYears: STORAGE_FULL_RETENTION_YEARS,
    originalSizeBytes: Number(originalSizeBytes || 0),
    downscaledSizeBytes: newSize,
    sizeBytes: newSize,
    downscaledAtWit: toWitTimestampString(nowMs),
    downscaledAtIso: new Date(nowMs).toISOString(),
    fullSizeRemoved: true,
    retryCount: 0,
    lastError: '',
    nextRetryAtMs: null,
  }
}

/**
 * Maps a retention metadata patch into Firestore snake_case fields stored under
 * `photo_retention_meta.<slot>` (for QC photos) or top-level Excel batch metadata.
 */
export function buildRetentionFieldMap(patch) {
  if (!patch || typeof patch !== 'object') return {}
  const downscaledSize =
    typeof patch.downscaledSizeBytes === 'number'
      ? patch.downscaledSizeBytes
      : typeof patch.sizeBytes === 'number'
        ? patch.sizeBytes
        : undefined
  return {
    retention_state: patch.retentionState,
    ...(patch.downscaledAtWit ? { downscaled_at_wit: patch.downscaledAtWit } : {}),
    ...(patch.downscaledAtIso ? { downscaled_at_iso: patch.downscaledAtIso } : {}),
    ...(typeof patch.originalSizeBytes === 'number' ? { original_size_bytes: patch.originalSizeBytes } : {}),
    ...(typeof downscaledSize === 'number' ? { downscaled_size_bytes: downscaledSize } : {}),
    ...(typeof patch.fullSizeRemoved === 'boolean' ? { full_size_removed: patch.fullSizeRemoved } : {}),
    ...(typeof patch.retryCount === 'number' ? { retry_count: patch.retryCount } : {}),
    ...(patch.nextRetryAtMs !== undefined ? { next_retry_at_ms: patch.nextRetryAtMs } : {}),
    ...(patch.lastError ? { retention_last_error: patch.lastError } : {}),
  }
}

/**
 * Produces retry metadata when downscaling fails so the next scheduled run automatically retries.
 */
export function buildRetryAssetMetadata({ previousRetryCount = 0, errorMessage = 'DOWNSCALE_FAILED', nowMs = Date.now() }) {
  const nextCount = Number(previousRetryCount || 0) + 1
  const delayHours = Math.min(MAX_RETRY_BACKOFF_HOURS, Math.pow(2, Math.min(nextCount, 6)))
  const nextRetryAtMs = nowMs + delayHours * 60 * 60 * 1000
  return {
    retentionState: 'retry_pending',
    retentionPolicyYears: STORAGE_FULL_RETENTION_YEARS,
    retryCount: nextCount,
    lastError: String(errorMessage || 'DOWNSCALE_FAILED').slice(0, 240),
    lastAttemptWit: toWitTimestampString(nowMs),
    nextRetryAtMs,
    nextRetryAtWit: toWitTimestampString(nextRetryAtMs),
  }
}

/**
 * Builds an Activity Log entry documenting a retention job execution (automatic, no user intervention).
 */
export function buildRetentionAuditEntry({
  runId,
  cutoffDateWit,
  processedCount,
  succeededCount,
  failedCount,
  bytesSaved,
  nowMs = Date.now(),
}) {
  return {
    action: 'storage_retention_downscale',
    modul: 'Penyimpanan & Retensi',
    actor: 'system:retention-job',
    runId,
    retentionPolicyYears: STORAGE_FULL_RETENTION_YEARS,
    cutoffDateWit,
    processedCount,
    succeededCount,
    failedCount,
    bytesSaved,
    numericDataDeleted: false,
    waktu_wit: toWitTimestampString(nowMs),
    tanggal_wit: toWitDateString(nowMs),
    createdAtIso: new Date(nowMs).toISOString(),
  }
}
