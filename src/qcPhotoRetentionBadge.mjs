/**
 * Formats file size in human-readable units (B / KB / MB) for photo retention badges.
 */
export function formatRetentionBytes(bytes) {
  const n = Number(bytes)
  if (!Number.isFinite(n) || n <= 0) return ''
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`
  if (n >= 1024) return `${Math.round(n / 1024)} KB`
  return `${Math.round(n)} B`
}

/**
 * Returns a human-readable retention badge descriptor for a QC photo slot,
 * so users can clearly tell whether a photo is still original (`full`) or
 * has been automatically downscaled (`downscaled`) with its original -> new size and WIT timestamp.
 *
 * @param {Record<string, unknown> | undefined | null} record
 * @param {string} slot
 * @returns {{ state: 'downscaled' | 'retry_pending' | 'full'; label: string } | null}
 */
export function getPhotoRetentionBadge(record, slot) {
  if (!record || typeof record !== 'object' || !slot) return null
  const metaMap = record.photo_retention_meta
  const slotMeta =
    metaMap && typeof metaMap === 'object' && !Array.isArray(metaMap) && metaMap[slot] && typeof metaMap[slot] === 'object'
      ? metaMap[slot]
      : null

  const state = slotMeta ? String(slotMeta.retention_state || '').trim() : ''
  if (state === 'downscaled') {
    const orig = formatRetentionBytes(slotMeta.original_size_bytes)
    const next = formatRetentionBytes(slotMeta.downscaled_size_bytes ?? slotMeta.size_bytes)
    const wit = String(slotMeta.downscaled_at_wit || '').trim()
    const sizePart = orig && next ? `${orig} → ${next}` : orig ? `asal ${orig}` : next ? `kini ${next}` : ''
    const parts = ['Diperkecil', sizePart, wit].filter(Boolean)
    return { state: 'downscaled', label: parts.join(' · ') }
  }

  if (state === 'retry_pending') {
    const tries = Number(slotMeta.retry_count || 0)
    return {
      state: 'retry_pending',
      label: tries > 0 ? `Menunggu pengecilan ulang (percobaan ke-${tries})` : 'Menunggu pengecilan ulang',
    }
  }

  const manifest = record.operationalPhotoManifest
  const manifestSlot =
    manifest && typeof manifest === 'object' && !Array.isArray(manifest) && manifest[slot] && typeof manifest[slot] === 'object'
      ? manifest[slot]
      : null
  if (manifestSlot) {
    const sizeText = formatRetentionBytes(manifestSlot.size)
    return {
      state: 'full',
      label: sizeText ? `Ukuran asli · ${sizeText}` : 'Ukuran asli',
    }
  }

  return null
}
