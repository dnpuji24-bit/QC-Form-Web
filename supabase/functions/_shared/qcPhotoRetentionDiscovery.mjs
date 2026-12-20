/**
 * Pure QC Photo discovery & bilinear downscale helpers for the 2-year WIT retention job.
 * Shared between `supabase/functions/qc-storage-retention/handler.ts` and Node tests.
 *
 * Guarantees:
 * - Reads photo paths strictly from `qc_records.operationalPhotoManifest` (bucket `qc-photos`).
 * - Never alters `operationalPhotoManifest` (keeping `qc-photo-sign-operational` verification intact)
 *   and never touches any numeric QC fields.
 * - Stores retention metadata exclusively under `photo_retention_meta.<slot>`.
 */

export const PHOTO_STORAGE_BUCKET = 'qc-photos'
export const PHOTO_DOWNSCALE_MAX_DIM = 640
const ALLOWED_PHOTO_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp'])
const SLOT_PATTERN = /^[A-Za-z0-9_-]{1,80}$/

export function decodeFsValue(v) {
  if (!v || typeof v !== 'object') return undefined
  if ('stringValue' in v) return v.stringValue
  if ('booleanValue' in v) return v.booleanValue
  if ('integerValue' in v) return Number(v.integerValue)
  if ('doubleValue' in v) return Number(v.doubleValue)
  if ('nullValue' in v) return null
  if ('timestampValue' in v) return v.timestampValue
  if ('mapValue' in v) return decodeFsMap(v.mapValue?.fields)
  if ('arrayValue' in v) {
    const vals = Array.isArray(v.arrayValue?.values) ? v.arrayValue.values : []
    return vals.map(decodeFsValue)
  }
  return undefined
}

export function decodeFsMap(fields) {
  if (!fields || typeof fields !== 'object') return {}
  const out = {}
  for (const [k, v] of Object.entries(fields)) {
    out[k] = decodeFsValue(v)
  }
  return out
}

function isoToWitDate(iso) {
  const ms = Date.parse(String(iso || ''))
  if (!Number.isFinite(ms)) return ''
  const wit = new Date(ms + 9 * 3600 * 1000)
  return `${wit.getUTCFullYear()}-${String(wit.getUTCMonth() + 1).padStart(2, '0')}-${String(wit.getUTCDate()).padStart(2, '0')}`
}

export function extractPhotoRetentionAssetsFromQcDoc(docItem) {
  const name = String(docItem?.name || '')
  const recordId = name.split('/').pop() || ''
  if (!recordId) return []

  const data = decodeFsMap(docItem?.fields)
  const manifest = data.operationalPhotoManifest
  if (!manifest || typeof manifest !== 'object') return []

  let recordDateWit = String(data.date || '').trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(recordDateWit)) {
    const createdStr = String(data.createdAt || docItem?.createTime || '').trim()
    recordDateWit = /^\d{4}-\d{2}-\d{2}/.test(createdStr) ? createdStr.slice(0, 10) : isoToWitDate(createdStr)
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(recordDateWit)) return []

  const retentionMetaMap =
    data.photo_retention_meta && typeof data.photo_retention_meta === 'object' ? data.photo_retention_meta : {}

  const assets = []
  for (const [slot, photo] of Object.entries(manifest)) {
    if (!SLOT_PATTERN.test(slot) || !photo || typeof photo !== 'object') continue
    if (photo.provider !== 'supabase') continue
    const bucket = String(photo.bucket || '').trim()
    const objectPath = String(photo.objectPath || '').trim()
    const contentType = String(photo.contentType || '').trim()
    if (bucket !== PHOTO_STORAGE_BUCKET || !objectPath || !ALLOWED_PHOTO_MIMES.has(contentType)) continue

    const slotMeta =
      retentionMetaMap[slot] && typeof retentionMetaMap[slot] === 'object' ? retentionMetaMap[slot] : {}
    const retentionState = String(slotMeta.retention_state || 'full')
    if (retentionState === 'downscaled') continue

    assets.push({
      id: `${recordId}__${slot}`,
      kind: 'photo',
      bucket,
      objectPath,
      recordDateWit,
      sizeBytes: Number(photo.size || 0) || undefined,
      retentionState,
      retryCount: Number(slotMeta.retry_count || 0),
      nextRetryAtMs: typeof slotMeta.next_retry_at_ms === 'number' ? slotMeta.next_retry_at_ms : null,
      contentType,
      firestoreDocPath: `qc_records/${recordId}`,
      photoSlot: slot,
    })
  }
  return assets
}

export function downscaleRgbaBilinear(srcRgba, srcWidth, srcHeight, maxDim = PHOTO_DOWNSCALE_MAX_DIM) {
  if (!srcRgba || srcWidth <= 0 || srcHeight <= 0) {
    return { data: srcRgba, width: srcWidth, height: srcHeight }
  }
  const longest = Math.max(srcWidth, srcHeight)
  const scale = longest > maxDim ? maxDim / longest : 1
  const dstWidth = Math.max(1, Math.round(srcWidth * scale))
  const dstHeight = Math.max(1, Math.round(srcHeight * scale))
  if (dstWidth === srcWidth && dstHeight === srcHeight) {
    return { data: srcRgba, width: srcWidth, height: srcHeight }
  }

  const dst = new Uint8Array(dstWidth * dstHeight * 4)
  const xRatio = srcWidth / dstWidth
  const yRatio = srcHeight / dstHeight

  for (let y = 0; y < dstHeight; y++) {
    const sy = (y + 0.5) * yRatio - 0.5
    const y0 = Math.max(0, Math.min(srcHeight - 1, Math.floor(sy)))
    const y1 = Math.max(0, Math.min(srcHeight - 1, y0 + 1))
    const wy = Math.max(0, sy - y0)
    const wy0 = 1 - wy

    for (let x = 0; x < dstWidth; x++) {
      const sx = (x + 0.5) * xRatio - 0.5
      const x0 = Math.max(0, Math.min(srcWidth - 1, Math.floor(sx)))
      const x1 = Math.max(0, Math.min(srcWidth - 1, x0 + 1))
      const wx = Math.max(0, sx - x0)
      const wx0 = 1 - wx

      const i00 = (y0 * srcWidth + x0) * 4
      const i10 = (y0 * srcWidth + x1) * 4
      const i01 = (y1 * srcWidth + x0) * 4
      const i11 = (y1 * srcWidth + x1) * 4
      const outIdx = (y * dstWidth + x) * 4

      for (let c = 0; c < 4; c++) {
        const top = srcRgba[i00 + c] * wx0 + srcRgba[i10 + c] * wx
        const bot = srcRgba[i01 + c] * wx0 + srcRgba[i11 + c] * wx
        dst[outIdx + c] = Math.round(top * wy0 + bot * wy)
      }
    }
  }

  return { data: dst, width: dstWidth, height: dstHeight }
}
