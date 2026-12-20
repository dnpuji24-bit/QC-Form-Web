export type ActivityLogsCacheStatus = 'cached' | 'never_synced' | 'read_error'

export interface ActivityLogsOfflineCopyResult {
  status: ActivityLogsCacheStatus
  logs: Array<Record<string, unknown>>
  syncedAtWit: string
  errorMessage: string
}

export interface ActivityLogsOfflineUiState {
  status: ActivityLogsCacheStatus | 'online'
  showBanner: boolean
  bannerTone: 'online' | 'cached' | 'never-synced' | 'read-error' | 'reconnect-ready'
  bannerRole: 'status' | 'alert'
  badgeLabel: string
  bannerText: string
  emptyStateText: string
  reloadMode: 'offline-cache' | 'server'
  reloadLabel: string
  reloadTitle: string
}

export declare function activityLogsOfflineCacheKey(uid: string): string

export declare function readActivityLogsOfflineCopy(
  uid: string,
  options?: { storage?: Storage | null },
): ActivityLogsOfflineCopyResult

export declare function writeActivityLogsOfflineCopy(
  uid: string,
  logs: Array<Record<string, unknown>>,
  options?: { storage?: Storage | null; nowMs?: number },
): string

export declare function clearActivityLogsOfflineCopies(
  options?: { storage?: Storage | null },
): void

export declare function describeActivityLogsOfflineState(input: {
  isOffline: boolean
  fromCache: boolean
  cacheStatus?: ActivityLogsCacheStatus | 'online'
  syncedAtWit?: string
  rowCount?: number
  errorMessage?: string
}): ActivityLogsOfflineUiState
