/**
 * Pure retention job orchestrator for photos and Excel archives in Supabase Storage.
 * Shared between the Deno scheduled Edge Function (`qc-storage-retention`) and Node tests.
 *
 * Guarantees:
 * - Reads age policy solely from `STORAGE_FULL_RETENTION_YEARS` (2 years in WIT).
 * - Never touches or deletes numeric Firestore records.
 * - Replaces full-size objects in-place with downscaled copies so full-size is no longer stored.
 * - Marks failures as `retry_pending` so they automatically retry on the next run.
 * - Always records an Activity Log audit entry.
 */
import {
  STORAGE_FULL_RETENTION_YEARS,
  buildDownscaledAssetMetadata,
  buildRetentionAuditEntry,
  buildRetryAssetMetadata,
  selectAssetsForRetentionRun,
} from './qcRetentionPolicy.mjs'

export async function runStorageRetentionBatch({
  assets,
  nowMs = Date.now(),
  runId = `ret_${Date.now().toString(36)}`,
  downloadObject,
  downscaleBinary,
  replaceObject,
  updateAssetMetadata,
  writeAuditLog,
}) {
  const plan = selectAssetsForRetentionRun(assets, nowMs, STORAGE_FULL_RETENTION_YEARS)
  let succeededCount = 0
  let failedCount = 0
  let bytesSaved = 0
  const results = []

  for (const entry of plan.eligible) {
    const asset = entry.asset
    try {
      const originalBytes = await downloadObject(asset)
      const originalSize = originalBytes?.byteLength ?? Number(asset.sizeBytes || 0)
      const compressed = await downscaleBinary(originalBytes, asset)
      const compressedSize = compressed?.byteLength ?? 0
      if (!compressed || compressedSize <= 0) {
        throw new Error('DOWNSCALE_EMPTY_OUTPUT')
      }

      // Overwrite original path in Supabase Storage so full-size copy is no longer kept,
      // while the original link/reference from the parent record remains valid.
      await replaceObject(asset, compressed)

      const metadataPatch = buildDownscaledAssetMetadata({
        originalSizeBytes: originalSize,
        downscaledSizeBytes: compressedSize,
        nowMs,
      })
      await updateAssetMetadata(asset, metadataPatch)

      succeededCount++
      bytesSaved += Math.max(0, originalSize - compressedSize)
      results.push({
        id: asset.id,
        bucket: asset.bucket,
        objectPath: asset.objectPath,
        status: 'downscaled',
        trigger: entry.trigger,
        metadataPatch,
      })
    } catch (cause) {
      failedCount++
      const retryPatch = buildRetryAssetMetadata({
        previousRetryCount: asset.retryCount || 0,
        errorMessage: cause instanceof Error ? cause.message : String(cause || 'DOWNSCALE_FAILED'),
        nowMs,
      })
      await updateAssetMetadata(asset, retryPatch)
      results.push({
        id: asset.id,
        bucket: asset.bucket,
        objectPath: asset.objectPath,
        status: 'retry_pending',
        trigger: entry.trigger,
        metadataPatch: retryPatch,
      })
    }
  }

  const auditEntry = buildRetentionAuditEntry({
    runId,
    cutoffDateWit: plan.cutoffDateWit,
    processedCount: plan.eligible.length,
    succeededCount,
    failedCount,
    bytesSaved,
    nowMs,
  })
  await writeAuditLog(auditEntry)

  return {
    runId,
    retentionPolicyYears: plan.retentionPolicyYears,
    cutoffDateWit: plan.cutoffDateWit,
    eligibleCount: plan.eligible.length,
    skippedCount: plan.skipped.length,
    succeededCount,
    failedCount,
    bytesSaved,
    auditEntry,
    results,
  }
}
