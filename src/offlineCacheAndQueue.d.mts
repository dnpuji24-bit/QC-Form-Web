export interface OfflineCacheEntry<T = unknown> {
  data: T
  savedAtMs: number
  savedAtWit: string
  savedDateWit: string
}

export interface OfflineFreshnessInfo {
  state: 'online' | 'cached' | 'unloaded'
  label: string
  savedAtWit: string
}

export type OfflineMutationKind =
  | 'bbm_request'
  | 'cultivator_record'
  | 'plan_daily'
  | 'plan_actual'
  | 'bkm_recap'

export interface OfflineMutationEntry<T = unknown> {
  key: string
  kind: OfflineMutationKind
  ownerUid: string
  recordId: string
  revision: string
  status: 'draft' | 'final' | 'uploaded'
  lockedForCreator: boolean
  label: string
  dateWit: string
  payload: T
  createdAtMs: number
  createdAtWit: string
  updatedAtMs: number
  attempts: number
  lastError: string
}

export interface OfflineStorageOptions {
  storage?: Storage
  nowMs?: number
  kind?: OfflineMutationKind
}

export declare function writeOfflineCache<T>(
  cacheKey: string,
  data: T,
  options?: OfflineStorageOptions,
): OfflineCacheEntry<T>

export declare function readOfflineCache<T>(
  cacheKey: string,
  options?: OfflineStorageOptions,
): OfflineCacheEntry<T> | null

export declare function describeOfflineFreshness(input: {
  online: boolean
  hasData: boolean
  savedAtWit?: string
}): OfflineFreshnessInfo

export declare function offlineMutationKey(
  kind: OfflineMutationKind,
  ownerUid: string,
  recordId: string,
  revision?: string,
): string

export declare function listOfflineMutations<T = unknown>(
  ownerUid: string,
  options?: OfflineStorageOptions,
): Array<OfflineMutationEntry<T>>

export declare function enqueueOfflineMutation<T = unknown>(
  input: {
    kind: OfflineMutationKind
    ownerUid: string
    recordId: string
    revision?: string
    status?: 'draft' | 'final' | 'uploaded'
    lockedForCreator?: boolean
    allowOverwriteFinal?: boolean
    label?: string
    dateWit?: string
    payload: T
  },
  options?: OfflineStorageOptions,
): OfflineMutationEntry<T>

export declare function removeOfflineMutation(
  ownerUid: string,
  key: string,
  options?: OfflineStorageOptions,
): number

export declare function flushOfflineMutations<T = unknown>(
  ownerUid: string,
  deliver: (entry: OfflineMutationEntry<T>) => Promise<void>,
  options?: OfflineStorageOptions,
): Promise<{
  sent: number
  left: number
  failures: Array<{ key: string; recordId: string; error: string }>
}>

export declare function countPendingOfflineMutations(
  ownerUid: string,
  options?: OfflineStorageOptions,
): number
