import { readOfflineCache, writeOfflineCache } from './offlineCacheAndQueue.mjs'
import { sanitizeAuditLogsForOfflineCache } from './qcAuditMerge.mjs'

const OFFLINE_CACHE_KEY_PREFIX = 'activity_logs:'
const RAW_OFFLINE_CACHE_PREFIX = 'qc_offline_cache_v1:'
const LEGACY_ACTIVITY_LOG_CACHE_PREFIX = 'qc_activity_logs_last_sync_v1:'

function resolveStorage(options = {}) {
  if (options && 'storage' in options) {
    if (!options.storage) return { storage: null, failed: false }
    return { storage: options.storage, failed: false }
  }
  try {
    const store = typeof globalThis !== 'undefined' ? globalThis.localStorage : null
    return { storage: store || null, failed: false }
  } catch {
    return { storage: null, failed: true }
  }
}

export function activityLogsOfflineCacheKey(uid) {
  return `${OFFLINE_CACHE_KEY_PREFIX}${String(uid || '').trim()}`
}

/**
 * Reads the minimal offline summary copy of Activity Logs from browser storage.
 * Reuses `readOfflineCache` from `offlineCacheAndQueue.mjs`, while explicitly
 * distinguishing:
 * - 'cached'       : valid saved copy exists on this device (summary fields only)
 * - 'never_synced' : no saved copy has ever been stored on this device
 * - 'read_error'   : storage access failed or the stored payload is corrupted
 */
export function readActivityLogsOfflineCopy(uid, options = {}) {
  const cleanUid = String(uid || '').trim()
  const { storage, failed } = resolveStorage(options)
  if (failed || !storage) {
    return {
      status: 'read_error',
      logs: [],
      syncedAtWit: '',
      errorMessage: 'Salinan riwayat di perangkat gagal dibaca karena penyimpanan browser tidak tersedia atau diblokir.',
    }
  }
  if (!cleanUid) {
    return {
      status: 'never_synced',
      logs: [],
      syncedAtWit: '',
      errorMessage: '',
    }
  }

  const cacheKey = activityLogsOfflineCacheKey(cleanUid)
  const rawPrimaryKey = `${RAW_OFFLINE_CACHE_PREFIX}${cacheKey}`
  let rawPrimary = null
  try {
    rawPrimary = storage.getItem(rawPrimaryKey)
  } catch {
    return {
      status: 'read_error',
      logs: [],
      syncedAtWit: '',
      errorMessage: 'Salinan riwayat di perangkat gagal dibaca dari penyimpanan browser.',
    }
  }

  if (rawPrimary !== null) {
    const entry = readOfflineCache(cacheKey, { storage })
    if (!entry || !Array.isArray(entry.data)) {
      return {
        status: 'read_error',
        logs: [],
        syncedAtWit: '',
        errorMessage: 'Salinan riwayat di perangkat rusak dan tidak dapat dibaca.',
      }
    }
    return {
      status: 'cached',
      logs: sanitizeAuditLogsForOfflineCache(entry.data),
      syncedAtWit: String(entry.savedAtWit || ''),
      errorMessage: '',
    }
  }

  // Backward-compatible read for copies stored before migration to offlineCacheAndQueue.
  const legacyKey = `${LEGACY_ACTIVITY_LOG_CACHE_PREFIX}${cleanUid}`
  let rawLegacy = null
  try {
    rawLegacy = storage.getItem(legacyKey)
  } catch {
    return {
      status: 'read_error',
      logs: [],
      syncedAtWit: '',
      errorMessage: 'Salinan riwayat di perangkat gagal dibaca dari penyimpanan browser.',
    }
  }

  if (rawLegacy !== null) {
    try {
      const parsed = JSON.parse(rawLegacy)
      if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.logs)) {
        return {
          status: 'read_error',
          logs: [],
          syncedAtWit: '',
          errorMessage: 'Salinan riwayat di perangkat rusak dan tidak dapat dibaca.',
        }
      }
      return {
        status: 'cached',
        logs: sanitizeAuditLogsForOfflineCache(parsed.logs),
        syncedAtWit: String(parsed.syncedAtWit || ''),
        errorMessage: '',
      }
    } catch {
      return {
        status: 'read_error',
        logs: [],
        syncedAtWit: '',
        errorMessage: 'Salinan riwayat di perangkat rusak dan tidak dapat dibaca.',
      }
    }
  }

  return {
    status: 'never_synced',
    logs: [],
    syncedAtWit: '',
    errorMessage: '',
  }
}

/**
 * Persists ONLY the sanitized minimal summary copy (actor, action, timestamp, source)
 * via `writeOfflineCache`. Before/after details are NEVER written to device storage.
 */
export function writeActivityLogsOfflineCopy(uid, logs, options = {}) {
  const cleanUid = String(uid || '').trim()
  if (!cleanUid) return ''
  const { storage, failed } = resolveStorage(options)
  if (failed || !storage) return ''
  const minimal = sanitizeAuditLogsForOfflineCache(logs)
  const entry = writeOfflineCache(activityLogsOfflineCacheKey(cleanUid), minimal, {
    storage,
    nowMs: options.nowMs,
  })
  try {
    storage.removeItem(`${LEGACY_ACTIVITY_LOG_CACHE_PREFIX}${cleanUid}`)
  } catch {
    // Ignore cleanup errors.
  }
  return String(entry?.savedAtWit || '')
}

export function clearActivityLogsOfflineCopies(options = {}) {
  const { storage, failed } = resolveStorage(options)
  if (failed || !storage) return
  try {
    const keys = []
    const primaryPrefix = `${RAW_OFFLINE_CACHE_PREFIX}${OFFLINE_CACHE_KEY_PREFIX}`
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i)
      if (k && (k.startsWith(primaryPrefix) || k.startsWith(LEGACY_ACTIVITY_LOG_CACHE_PREFIX))) {
        keys.push(k)
      }
    }
    for (const k of keys) storage.removeItem(k)
  } catch {
    // Ignore browser storage errors during logout cleanup.
  }
}

/**
 * Computes consistent UI copy & reload button mode for the Activity Logs page
 * across offline cached, never-synced, read-error, reconnected, and online states.
 */
export function describeActivityLogsOfflineState({
  isOffline,
  fromCache,
  cacheStatus,
  syncedAtWit = '',
  rowCount = 0,
  errorMessage = '',
}) {
  const status = cacheStatus || (fromCache ? (syncedAtWit ? 'cached' : 'never_synced') : 'online')
  const reloadMode = isOffline ? 'offline-cache' : 'server'
  const reloadLabel = isOffline
    ? 'Muat Ulang Salinan'
    : fromCache
      ? 'Muat Ulang dari Server'
      : 'Muat Ulang'
  const reloadTitle = isOffline
    ? 'Baca ulang salinan riwayat yang tersimpan di perangkat tanpa menghubungi server'
    : 'Muat ulang riwayat terbaru beserta rincian sebelum → sesudah dari server'

  if (!isOffline && !fromCache) {
    return {
      status: 'online',
      showBanner: false,
      bannerTone: 'online',
      bannerRole: 'status',
      badgeLabel: 'Online',
      bannerText: '',
      emptyStateText: 'Tidak ada log yang cocok.',
      reloadMode,
      reloadLabel,
      reloadTitle,
    }
  }

  if (status === 'read_error') {
    const detail = errorMessage || 'Penyimpanan browser mungkin diblokir atau salinan rusak.'
    return {
      status: 'read_error',
      showBanner: true,
      bannerTone: 'read-error',
      bannerRole: 'alert',
      badgeLabel: isOffline ? 'Gagal Baca Salinan' : 'Online · Salinan Gagal Dibaca',
      bannerText: isOffline
        ? `Mode offline · Gagal membaca salinan riwayat di perangkat. ${detail} Tombol "Muat Ulang Salinan" hanya memeriksa ulang salinan lokal tanpa menghubungi server.`
        : `Koneksi kembali tersedia · Salinan riwayat di perangkat sebelumnya gagal dibaca (${detail}). Tekan "Muat Ulang dari Server" untuk memuat riwayat langsung dari server.`,
      emptyStateText: isOffline
        ? 'Salinan riwayat di perangkat gagal dibaca. Tekan "Muat Ulang Salinan" untuk memeriksa ulang salinan lokal, atau sambungkan kembali ke internet.'
        : 'Salinan riwayat di perangkat gagal dibaca. Tekan "Muat Ulang dari Server" untuk memuat riwayat dari server.',
      reloadMode,
      reloadLabel,
      reloadTitle,
    }
  }

  if (status === 'never_synced') {
    return {
      status: 'never_synced',
      showBanner: true,
      bannerTone: 'never-synced',
      bannerRole: 'status',
      badgeLabel: isOffline ? 'Belum Tersalin' : 'Online · Belum Tersalin',
      bannerText: isOffline
        ? 'Mode offline · Riwayat belum pernah tersalin ke perangkat ini. Buka halaman ini sekali saat online agar salinan ringkas (pelaku, jenis tindakan, waktu, sumber) tersimpan untuk dibaca offline.'
        : 'Koneksi kembali tersedia · Riwayat belum pernah tersalin ke perangkat ini. Tekan "Muat Ulang dari Server" untuk memuat riwayat beserta rincian sebelum → sesudah.',
      emptyStateText: isOffline
        ? 'Riwayat belum pernah tersalin ke perangkat ini. Sambungkan internet sekali lalu muat ulang halaman ini untuk menyimpan salinan ringkas di perangkat.'
        : 'Riwayat belum pernah tersalin ke perangkat ini. Tekan "Muat Ulang dari Server" untuk memuat riwayat dari server.',
      reloadMode,
      reloadLabel,
      reloadTitle,
    }
  }

  if (isOffline && !fromCache && status === 'online') {
    const syncLabel = syncedAtWit ? `sinkronisasi terakhir ${syncedAtWit}` : 'waktu sinkronisasi belum tercatat'
    return {
      status: 'online',
      showBanner: true,
      bannerTone: 'cached',
      bannerRole: 'status',
      badgeLabel: 'Mode Offline',
      bannerText: `Koneksi terputus · Menampilkan hasil pemuatan terakhir sebelum offline (${syncLabel}). Tekan "Muat Ulang Salinan" untuk membaca ulang salinan ringkas di perangkat tanpa menghubungi server.`,
      emptyStateText: 'Tidak ada log yang cocok.',
      reloadMode,
      reloadLabel,
      reloadTitle,
    }
  }

  // status === 'cached'
  const syncLabel = syncedAtWit ? `terakhir disinkronkan ${syncedAtWit}` : 'waktu sinkronisasi terakhir belum tercatat'
  const emptyText = rowCount === 0
    ? `Salinan riwayat di perangkat tidak berisi catatan pada sinkronisasi terakhir (${syncedAtWit || 'waktu belum tercatat'}).`
    : 'Tidak ada log yang cocok.'

  return {
    status: 'cached',
    showBanner: true,
    bannerTone: isOffline ? 'cached' : 'reconnect-ready',
    bannerRole: 'status',
    badgeLabel: isOffline ? 'Salinan Perangkat' : 'Koneksi Kembali',
    bannerText: isOffline
      ? `Mode offline · Menampilkan salinan ringkas tersimpan di perangkat (${syncLabel}). Hanya memuat pelaku, jenis tindakan, waktu, dan sumber; rincian sebelum → sesudah baru tersedia setelah kembali online.`
      : `Koneksi kembali tersedia · Yang tampil saat ini masih salinan ringkas tersimpan di perangkat (${syncLabel}). Tekan "Muat Ulang dari Server" untuk memuat data terbaru beserta rincian sebelum → sesudah.`,
    emptyStateText: emptyText,
    reloadMode,
    reloadLabel,
    reloadTitle,
  }
}
