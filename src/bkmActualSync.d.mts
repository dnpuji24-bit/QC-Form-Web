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
