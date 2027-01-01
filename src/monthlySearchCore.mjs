export const MIN_CROSS_MONTH_SEARCH_CHARS = 3
export const CROSS_MONTH_CATALOG_TTL_MS = 10 * 60 * 1000
export const MAX_HYDRATION_IDS_PER_PASS = 60

export function canRunCrossMonthSearch(normalizedNeedle) {
  return typeof normalizedNeedle === 'string' && normalizedNeedle.trim().length >= MIN_CROSS_MONTH_SEARCH_CHARS
}

export function selectHydrationPlanIds(
  visibleRows = [],
  alreadyHydratedIds = new Set(),
  maxBatch = MAX_HYDRATION_IDS_PER_PASS,
) {
  const hydrated = alreadyHydratedIds instanceof Set ? alreadyHydratedIds : new Set(alreadyHydratedIds || [])
  const limit = Math.max(1, Number(maxBatch) || MAX_HYDRATION_IDS_PER_PASS)
  const out = []
  const seen = new Set()

  for (const row of Array.isArray(visibleRows) ? visibleRows : []) {
    const id = typeof row === 'string' ? row.trim() : String(row?.planLineId ?? '').trim()
    if (!id || hydrated.has(id) || seen.has(id)) continue
    seen.add(id)
    out.push(id)
    if (out.length >= limit) break
  }

  return out
}

export function isCatalogFresh(loadedAtMs, nowMs = Date.now(), ttlMs = CROSS_MONTH_CATALOG_TTL_MS) {
  if (!loadedAtMs || !Number.isFinite(loadedAtMs)) return false
  return (nowMs - loadedAtMs) < ttlMs
}
