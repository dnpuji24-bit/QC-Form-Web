import type { BkmCandidate } from './bkmAggregation.mjs'
import type { BkmResolvedRow } from './bkmOperation'
import type { BkmMaterialEntry } from './bkmFirestore'

export const BKM_SHIFT_VALUES: readonly ['1', '2']
export function normalizeBkmShift(value: unknown): string
export function isAreaUnit(unit: unknown): boolean
export type ResolvedActualQuantity = {
  isArea: boolean
  areaHa: number
  outputQty: number
  outputUnit: string
}
export function resolveActualQuantity(
  record: Record<string, unknown> | null | undefined,
): ResolvedActualQuantity
export function bkmActualDocId(bkmDocId: string, rowKey: string): string
export function ensureBkmRowKeys<T extends { rowKey?: string }>(
  rows: T[],
  generateKey?: () => string,
): Array<T & { rowKey: string }>

export type BkmEligibleSyncRow = {
  rowIndex: number
  rowKey: string
  candidate: BkmCandidate
  hi: number
  bkm: string
  uom?: string
  isArea?: boolean
}

export type BkmActualSyncEntry = {
  docId: string
  rowKey: string
  rowIndex: number
  isUpdate: boolean
  payload: Record<string, unknown>
}

export type BkmActualSyncSkipped = {
  rowIndex: number
  pid: string
  description: string
  reason: string
}

export type BkmActualPlanResult = {
  entries: BkmActualSyncEntry[]
  toCreate: BkmActualSyncEntry[]
  toUpdate: BkmActualSyncEntry[]
  toSoftDelete: string[]
  skipped: BkmActualSyncSkipped[]
  activeIds: string[]
}

export function matchBkmMaterialsForRows(
  eligibleRows: BkmEligibleSyncRow[],
  materialEntries: BkmMaterialEntry[],
): Map<number, Array<{
  material: string
  code?: string
  dosePerHa: number
  doseUnit: string
  totalMaterial: number
  unit: string
}>>

export function buildBkmActualPlan(input: {
  bkmDocId: string
  revision?: number
  date: string
  company?: string
  number?: string
  resolvedRows?: BkmResolvedRow[]
  materialEntries?: BkmMaterialEntry[]
  username?: string
  existingSyncedIds?: string[]
}): BkmActualPlanResult

export type BkmDateRangeResult = {
  valid: boolean
  from: string
  to: string
  error: string
}

export function normalizeBkmDateRange(
  dateFrom: string,
  dateTo?: string,
): BkmDateRangeResult

export type BkmInputterAccount = {
  label: string
  username: string
  role: string
}

export function resolveBkmInputterAccount(input?: {
  ownerUid?: string
  profile?: {
    fullName?: unknown
    username?: unknown
    email?: unknown
    role?: unknown
  } | null
  fallbackUsername?: string
}): BkmInputterAccount

export function sortBkmRecapsForList<T extends { date?: string; company?: string; number?: string }>(
  docs: T[],
): T[]

export function buildCleanedBkmDocument<TRow, TMat>(input: {
  current?: {
    date?: string
    company?: string
    division?: string
    sheetTitle?: string
  }
  format?: {
    sheetTitle?: string
    operationColumns?: string[]
    materialColumns?: string[]
  }
  createBlankRow: (extraCount: number) => TRow
  createBlankMaterial: (extraCount: number) => TMat
  rowCount?: number
}): {
  id: ''
  revision: 0
  date: string
  company: string
  division: string
  number: ''
  sheetTitle: string
  actualSync: undefined
  operationTotal: undefined
  ownerUid: undefined
  inputtedByLabel: undefined
  inputtedByUsername: undefined
  inputtedByRole: undefined
  rows: TRow[]
  operationColumns: string[]
  materialColumns: string[]
  materialEntries: TMat[] | undefined
}

export function shouldAutoSyncBkmSource(input?: {
  view?: string
  serverAvailable?: boolean
  uid?: string
  editable?: boolean
  reportId?: string
  date?: string
  loadedDate?: string
}): boolean

export function extractBkmDateScope(input?: {
  daily?: Array<Record<string, unknown>>
  actual?: Array<Record<string, unknown>>
}): {
  lines: string[]
  activeWos: string[]
  activePids: string[]
}

export function mergeScopedBkmSources<T extends { id?: string; date?: unknown; tanggal?: unknown; sourceOrigin?: unknown; bkmDocId?: unknown }>(input?: {
  date?: string
  actual?: T[]
  history?: T[]
  bkmActualsByWo?: T[]
  withdrawalsToday?: T[]
  withdrawalsByWo?: T[]
  withdrawalsByPid?: T[]
}): {
  withdrawals: T[]
  bkmActuals: T[]
}

export type BkmRecapJobSummaryItem = {
  key: string
  wo: string
  pid: string
  activities: string[]
  rowCount: number
  syncedRowCount: number
  shifts: string[]
  totalHk: number | null
  outputsByUnit: Array<{ unit: string; total: number }>
}

export type BkmRecapJobSummary = {
  totalRows: number
  uniqueGroups: number
  items: BkmRecapJobSummaryItem[]
}

export function summarizeBkmRecapJobs(input?: {
  resolvedRows?: BkmResolvedRow[]
  bkmDocId?: string
  syncedActualIds?: string[]
}): BkmRecapJobSummary

export type BkmRecapSortBy = 'date' | 'inputter' | 'wo'
export type BkmRecapSortDir = 'asc' | 'desc'

export function extractBkmRecapWoNumbers(doc?: {
  rows?: Array<{
    filterWo?: string
    candidate?: { wo?: string } | null
    operationFields?: { wo?: string }
  }>
  materialEntries?: Array<{ wo?: string }>
}): string[]

export function sortAndFilterBkmRecaps<T extends {
  number?: string
  company?: string
  division?: string
  date?: string
  inputtedByLabel?: string
  inputtedByUsername?: string
  inputtedByRole?: string
  rows?: Array<{
    filterWo?: string
    candidate?: { wo?: string; pid?: string; description?: string; activity?: string } | null
    operationFields?: { wo?: string; pid?: string; description?: string }
  }>
  materialEntries?: Array<{ wo?: string }>
}>(
  docs: T[],
  options?: {
    sortBy?: BkmRecapSortBy
    sortDir?: BkmRecapSortDir
    query?: string
  },
): T[]


