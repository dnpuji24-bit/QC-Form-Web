export interface AuditMergeOptions {
  actorNames?: Record<string, string>
}

export interface UnreadAuditSources {
  ownerCorrections?: Record<string, unknown>[]
  archiveMarkers?: Record<string, unknown>[]
  archiveHistory?: Record<string, unknown>[]
  catalogHistory?: Record<string, unknown>[]
  unitEvents?: Record<string, unknown>[]
  employeeOrgAudit?: Record<string, unknown>[]
  resourceImportLogs?: Record<string, unknown>[]
  moduleImportLogs?: Record<string, unknown>[]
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

export function projectUnreadAuditRecords(
  sources?: UnreadAuditSources,
  options?: AuditMergeOptions,
): Record<string, unknown>[]

export function filterAuditLogs(
  logs: Record<string, unknown>[],
  filters?: AuditLogFilterOptions,
): Record<string, unknown>[]
