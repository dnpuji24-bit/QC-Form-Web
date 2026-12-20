export interface MonthlyWoPlanLike {
  id: string
  planLineId: string
  woNumber?: string
  companyCode?: string
  pid?: string
  activity?: string
  description?: string
  coaCode?: string
  operationCode?: string
  department?: string
  plannedShift?: string
  monthKey?: string
  week?: string
  targetAreaHa?: number
  storedStatus?: string
  deleted?: boolean
}

export interface WoRenameCounts {
  monthly?: number
  daily?: number
  actual?: number
  withdrawal?: number
  bkm?: number
}

export declare function normalizeMonthlyWo(value: unknown): string
export declare function isValidMonthlyWo(value: unknown): boolean
export declare function monthlyWoDocId(wo: unknown): string
export declare function canCreateWorkOrderHeader(
  plan: MonthlyWoPlanLike | null | undefined,
  planDocId: string,
  newWo: string,
): boolean

export declare function selectSiblingPlansForWoRename<T extends MonthlyWoPlanLike>(
  allMonthlyPlans: T[],
  editingPlan: T,
  applyToSiblingPlans?: boolean,
): {
  targetPlans: T[]
  siblingPlans: T[]
  targetPlanLineIds: string[]
  targetPids: string[]
}

export declare function filterDailyPlansForWoRename<T extends Record<string, unknown>>(
  dailyPlans: T[],
  targetPlanLineIds: string[],
  newWo: string,
): T[]

export declare function filterActualReportsForWoRename<T extends Record<string, unknown>>(
  actualReports: T[],
  targetPlanLineIds: string[],
  newWo: string,
): {
  eligible: T[]
  skippedQc: T[]
}

export declare function filterWithdrawalsForWoRename<T extends Record<string, unknown>>(
  withdrawals: T[],
  options: {
    oldWo?: string
    newWo?: string
    targetPids?: string[]
    applyToSiblingPlans?: boolean
  },
): T[]

export declare function patchBkmSnapshotWo(
  bkmDoc: Record<string, unknown> | null | undefined,
  options: {
    targetPlanLineIds?: string[]
    targetPids?: string[]
    oldWo?: string
    newWo?: string
    applyToSiblingPlans?: boolean
  },
): {
  changed: boolean
  rows: unknown[]
  materialEntries?: unknown[]
}

export declare function formatWoCascadeSummary(input: {
  oldWo?: string
  newWo?: string
  counts?: WoRenameCounts
  skipped?: string[]
}): string
