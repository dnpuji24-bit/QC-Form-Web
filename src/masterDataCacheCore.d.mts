export declare const MASTER_META_COLLECTION: 'master_meta'
export declare const MASTER_VERSIONS_DOC_ID: 'versions'
export declare const DEFAULT_MASTER_TTL_MS: number
export declare const MAX_VERSION_MATCH_TTL_MS: number
export declare const VERSION_CHECK_INTERVAL_MS: number
export declare const MASTER_CACHE_COLLECTIONS: readonly string[]

export interface CachedMasterDoc {
  id: string
  data: Record<string, unknown>
}

export interface CachedMasterCollection {
  key: string
  projectId: string
  collectionName: string
  version: number | null
  loadedAtMs: number
  docs: CachedMasterDoc[]
}

export function parseMasterVersionMap(raw: unknown): Record<string, number>

export function shouldRevalidateVersionDoc(params?: {
  lastCheckedAtMs?: number
  nowMs?: number
  checkIntervalMs?: number
  force?: boolean
  online?: boolean
}): boolean

export function decideMasterCacheAction(params?: {
  cachedEntry?: CachedMasterCollection | null
  serverVersion?: number | null
  nowMs?: number
  forceRefresh?: boolean
  ttlMs?: number
  maxAgeMs?: number
  online?: boolean
}): 'use_cache' | 'fetch'

export function sanitizeDocForIdb<T = unknown>(value: T, depth?: number): T
