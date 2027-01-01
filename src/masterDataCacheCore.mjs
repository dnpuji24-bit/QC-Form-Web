export const MASTER_META_COLLECTION = 'master_meta'
export const MASTER_VERSIONS_DOC_ID = 'versions'
export const DEFAULT_MASTER_TTL_MS = 30 * 60 * 1000
export const MAX_VERSION_MATCH_TTL_MS = 24 * 60 * 60 * 1000
export const VERSION_CHECK_INTERVAL_MS = 2 * 60 * 1000

export const MASTER_CACHE_COLLECTIONS = Object.freeze([
  'master_paddocks',
  'master_activities',
  'master_materials',
  'master_activity_catalog',
  'master_companies',
  'master_employees',
  'master_units',
  'master_unit_numbers',
  'master_shifts',
  'master_foremen',
  'master_nozzles',
  'master_nozzle_specs',
  'master_droppers',
  'master_assistants',
  'master_water_qualities',
  'master_weather_conditions',
  'master_activity_types',
  'master_activity_categories',
])

export function parseMasterVersionMap(raw) {
  const out = {}
  if (!raw || typeof raw !== 'object') return out
  for (const [key, value] of Object.entries(raw)) {
    if (key === 'updatedAt' || key === 'updatedBy') continue
    const num = Number(value)
    if (Number.isFinite(num) && num >= 0) {
      out[key] = Math.floor(num)
    }
  }
  return out
}

export function shouldRevalidateVersionDoc({
  lastCheckedAtMs = 0,
  nowMs = Date.now(),
  checkIntervalMs = VERSION_CHECK_INTERVAL_MS,
  force = false,
  online = true,
} = {}) {
  if (!online) return false
  if (force) return true
  if (!lastCheckedAtMs || !Number.isFinite(lastCheckedAtMs)) return true
  return (nowMs - lastCheckedAtMs) >= checkIntervalMs
}

export function decideMasterCacheAction({
  cachedEntry = null,
  serverVersion = null,
  nowMs = Date.now(),
  forceRefresh = false,
  ttlMs = DEFAULT_MASTER_TTL_MS,
  maxAgeMs = MAX_VERSION_MATCH_TTL_MS,
  online = true,
} = {}) {
  if (forceRefresh) return 'fetch'
  if (!cachedEntry || !Array.isArray(cachedEntry.docs)) return 'fetch'
  if (!online) return 'use_cache'

  const ageMs = nowMs - (Number(cachedEntry.loadedAtMs) || 0)
  const hasServerVersion = typeof serverVersion === 'number' && Number.isFinite(serverVersion)
  const hasCachedVersion = typeof cachedEntry.version === 'number' && Number.isFinite(cachedEntry.version)

  if (hasServerVersion && hasCachedVersion) {
    if (serverVersion !== cachedEntry.version) return 'fetch'
    return ageMs < maxAgeMs ? 'use_cache' : 'fetch'
  }

  return ageMs < ttlMs ? 'use_cache' : 'fetch'
}

function isTimestampLike(value) {
  if (!value || typeof value !== 'object') return false
  if (typeof value.toDate === 'function') return true
  return (
    typeof value.seconds === 'number'
    && Number.isFinite(value.seconds)
    && typeof value.nanoseconds === 'number'
    && Number.isFinite(value.nanoseconds)
    && Object.keys(value).length <= 3
  )
}

function timestampLikeToIso(value) {
  try {
    if (typeof value.toDate === 'function') {
      const date = value.toDate()
      if (date instanceof Date && !Number.isNaN(date.getTime())) return date.toISOString()
    }
    if (typeof value.seconds === 'number') {
      const ms = value.seconds * 1000 + Math.floor((Number(value.nanoseconds) || 0) / 1e6)
      const date = new Date(ms)
      if (!Number.isNaN(date.getTime())) return date.toISOString()
    }
  } catch {
    // Fall through to empty string
  }
  return ''
}

export function sanitizeDocForIdb(value, depth = 0) {
  if (depth > 16) return null
  if (value === null || value === undefined) return value
  const t = typeof value
  if (t === 'string' || t === 'boolean') return value
  if (t === 'number') return Number.isFinite(value) ? value : null
  if (t === 'function' || t === 'symbol' || t === 'bigint') return undefined
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString()
  if (isTimestampLike(value)) return timestampLikeToIso(value)
  if (Array.isArray(value)) {
    return value
      .map((item) => sanitizeDocForIdb(item, depth + 1))
      .filter((item) => item !== undefined)
  }
  if (t === 'object') {
    const out = {}
    for (const [k, v] of Object.entries(value)) {
      const clean = sanitizeDocForIdb(v, depth + 1)
      if (clean !== undefined) out[k] = clean
    }
    return out
  }
  return undefined
}
