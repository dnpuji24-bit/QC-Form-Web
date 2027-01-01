export declare const MIN_CROSS_MONTH_SEARCH_CHARS: number
export declare const CROSS_MONTH_CATALOG_TTL_MS: number
export declare const MAX_HYDRATION_IDS_PER_PASS: number

export function canRunCrossMonthSearch(normalizedNeedle: string): boolean

export function selectHydrationPlanIds(
  visibleRows?: Array<{ planLineId?: string } | string>,
  alreadyHydratedIds?: Set<string> | string[],
  maxBatch?: number,
): string[]

export function isCatalogFresh(loadedAtMs: number, nowMs?: number, ttlMs?: number): boolean
