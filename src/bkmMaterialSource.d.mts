export type BkmMaterialReconciliationStatus = 'empty' | 'no_withdrawal' | 'under' | 'exact' | 'over'

export interface BkmWithdrawalCandidateMaterial {
  code: string
  name: string
  unit: string
  hi: number | null
  shi: number | null
  priorUsed: number
  withdrawnToday: number
  withdrawnToDate: number
  remaining: number
  yonyouNumbers: string[]
  withdrawalDates: string[]
  withdrawalCount: number
}

export interface BkmMaterialReconciliation {
  matched: boolean
  status: BkmMaterialReconciliationStatus
  withdrawnToday: number
  withdrawnToDate: number
  priorUsed: number
  earlierSheetHi: number
  totalSheetHi: number
  expectedShi: number | null
  effectiveShi: number | null
  totalUsedToDate: number
  remaining: number
  shiMismatch: boolean
  yonyouNumbers: string[]
  withdrawalDates: string[]
  withdrawalCount: number
}

export interface BkmMaterialSheetRow {
  pid: string
  code: string
  name: string
  unit: string
  hi: number | null
  shi: number | null
  wo: string
  bkm: string
  note: string
  extra: string[]
}

export function buildCandidateMaterialsFromWithdrawals(input: {
  date?: string
  pid?: string
  wo?: string
  withdrawals?: Array<Record<string, unknown>>
  bkmActuals?: Array<Record<string, unknown>>
  masterMaterials?: Array<Record<string, unknown>>
  excludeBkmDocId?: string
}): BkmWithdrawalCandidateMaterial[]

export function reconcileBkmMaterialRow(input: {
  row?: Partial<BkmMaterialSheetRow> | null
  allRows?: Array<Partial<BkmMaterialSheetRow>>
  rowIndex?: number
  date?: string
  withdrawals?: Array<Record<string, unknown>>
  bkmActuals?: Array<Record<string, unknown>>
  excludeBkmDocId?: string
}): BkmMaterialReconciliation

export function recomputeMaterialSheetShi(
  rows?: BkmMaterialSheetRow[],
  options?: {
    date?: string
    withdrawals?: Array<Record<string, unknown>>
    bkmActuals?: Array<Record<string, unknown>>
    excludeBkmDocId?: string
    preserveManualIndex?: number
  },
): BkmMaterialSheetRow[]

export function buildBkmWithdrawalMaterialGrid(input: {
  date?: string
  bkmDocId?: string
  operationRows?: Array<{ pid?: string; wo?: string; bkm?: string }>
  materialColumnsCount?: number
  minRows?: number
  withdrawals?: Array<Record<string, unknown>>
  bkmActuals?: Array<Record<string, unknown>>
  masterMaterials?: Array<Record<string, unknown>>
  fallbackBkmNumber?: string
}): BkmMaterialSheetRow[]
