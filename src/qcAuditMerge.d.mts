export interface AuditMergeOptions {
  actorNames?: Record<string, string>
}

export interface OfflineAuditSummaryRow {
  AuditId: string
  Timestamp: string
  Username: string
  ActionType: string
  Source: string
  OfflineSummaryOnly: true
}

export interface AuditLogFilterOptions {
  query?: string
  actor?: string
  action?: string
  source?: string
  dateFrom?: string
  dateTo?: string
  dateKeyFn?: (value: unknown) => string
}

export function mergeQcAuditLogs(
  legacy: Record<string, unknown>[],
  operational: Record<string, unknown>[],
  administration?: Record<string, unknown>[],
  options?: AuditMergeOptions,
): Record<string, unknown>[]

export function projectEmployeeOrgAuditRecords(
  records?: Record<string, unknown>[],
  options?: AuditMergeOptions,
): Record<string, unknown>[]

export function sanitizeAuditLogsForOfflineCache(
  logs?: Record<string, unknown>[],
): OfflineAuditSummaryRow[]

export function filterAuditLogs(
  logs: Record<string, unknown>[],
  filters?: AuditLogFilterOptions,
): Record<string, unknown>[]
