export const DEFAULT_QC_WINDOW_DAYS: number

export type QcRecordsScope =
  | { mode: '30d' }
  | { mode: 'month'; monthKey: string }
  | { mode: 'all' }

export type QcDateRange = {
  fromDate: string | null
  toDate: string | null
  mode: '30d' | 'month' | 'all'
  monthKey?: string
}

export function shiftIsoDate(baseDate: string, deltaDays: number): string
export function resolveQcDateRange(scope?: QcRecordsScope, todayWit?: string): QcDateRange
export function isDateOutsideQcRange(dateStr: string, range: QcDateRange): boolean
export function qcScopeKey(scope?: QcRecordsScope): string
export function formatQcScopeLabel(scope: QcRecordsScope, range: QcDateRange): string
