export interface MonthlyPlanComponentItem {
  sequence: number
  label: string
  activeIngredient: string
  material: string
  dosePerHa: number
  unit: string
}

export interface MonthlyPlanMaterialPreview {
  material: string
  dosePerHa: number
  doseUnit: string
  totalMaterial: number
  unit: string
}

export interface MonthlyActivityPatch {
  activity: string
  description: string
  masterActivityId: string
  catalogActivityId: string
  activityCode: string
  coaCode: string
  operationCode: string
  department: string
  type: string
  activityCategory: string
}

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
  masterActivityId?: string
  catalogActivityId?: string
  activityCode?: string
  type?: string
  activityCategory?: string
  componentsSnapshot?: Array<Record<string, unknown> | MonthlyPlanComponentItem>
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

export declare function normalizePlanComponents(
  items?: Array<Record<string, unknown> | MonthlyPlanComponentItem> | unknown[],
): MonthlyPlanComponentItem[]

export declare function buildMaterialsPreviewForArea(
  components?: Array<Record<string, unknown> | MonthlyPlanComponentItem> | unknown[],
  areaHa?: number,
): MonthlyPlanMaterialPreview[]

export declare function componentsSignature(
  components?: Array<Record<string, unknown> | MonthlyPlanComponentItem> | unknown[],
): string

export declare function arePlanComponentsEqual(
  a?: Array<Record<string, unknown> | MonthlyPlanComponentItem> | unknown[],
  b?: Array<Record<string, unknown> | MonthlyPlanComponentItem> | unknown[],
): boolean

export declare function formatComponentsAuditValue(
  components?: Array<Record<string, unknown> | MonthlyPlanComponentItem> | unknown[],
): string

export declare function buildMonthlyActivityPatch(
  input?: Partial<MonthlyActivityPatch> | Record<string, unknown>,
): MonthlyActivityPatch

export declare function hasMonthlyActivityChange(
  editingPlan?: MonthlyWoPlanLike | Record<string, unknown>,
  nextPatch?: Partial<MonthlyActivityPatch> | Record<string, unknown>,
): boolean

export declare function buildMonthlySiblingCascadePatch(
  siblingPlan: Record<string, unknown> | MonthlyWoPlanLike,
  options?: {
    woChanged?: boolean
    newWo?: string
    activityChanged?: boolean
    activityPatch?: Partial<MonthlyActivityPatch>
    materialsChanged?: boolean
    componentsSnapshot?: Array<Record<string, unknown> | MonthlyPlanComponentItem>
  },
): Record<string, unknown>

export declare function buildDailyPlanCascadePatch(
  dailyDoc: Record<string, unknown>,
  options?: {
    woChanged?: boolean
    newWo?: string
    activityChanged?: boolean
    activityPatch?: Partial<MonthlyActivityPatch>
    materialsChanged?: boolean
    componentsSnapshot?: Array<Record<string, unknown> | MonthlyPlanComponentItem>
  },
): Record<string, unknown>

export declare function filterDailyPlansForMonthlyCascade<T extends Record<string, unknown>>(
  dailyPlans: T[],
  targetPlanLineIds: string[],
  options?: {
    woChanged?: boolean
    newWo?: string
    activityChanged?: boolean
    activityPatch?: Partial<MonthlyActivityPatch>
    materialsChanged?: boolean
    componentsSnapshot?: Array<Record<string, unknown> | MonthlyPlanComponentItem>
  },
): T[]

export declare function filterActualReportsForMonthlyCascade<T extends Record<string, unknown>>(
  actualReports: T[],
  targetPlanLineIds: string[],
  options?: {
    woChanged?: boolean
    newWo?: string
    activityChanged?: boolean
    activityPatch?: Partial<MonthlyActivityPatch>
  },
): {
  eligible: T[]
  skippedQc: T[]
}

export declare function filterWithdrawalsForMonthlyCascade<T extends Record<string, unknown>>(
  withdrawals: T[],
  options: {
    oldWo?: string
    newWo?: string
    woChanged?: boolean
    activityChanged?: boolean
    nextActivity?: string
    targetPids?: string[]
    applyToSiblingPlans?: boolean
  },
): T[]

export declare function patchBkmSnapshotMonthlyCascade(
  bkmDoc: Record<string, unknown> | null | undefined,
  options: {
    targetPlanLineIds?: string[]
    targetPids?: string[]
    oldWo?: string
    newWo?: string
    woChanged?: boolean
    activityChanged?: boolean
    nextActivity?: string
    nextDescription?: string
    nextOperationCode?: string
    nextCoaCode?: string
    nextDepartment?: string
    applyToSiblingPlans?: boolean
  },
): {
  changed: boolean
  rows: unknown[]
  materialEntries?: unknown[]
}

export declare function formatMonthlyCascadeSummary(input: {
  oldWo?: string
  newWo?: string
  woChanged?: boolean
  oldActivity?: string
  newActivity?: string
  activityChanged?: boolean
  materialsChanged?: boolean
  materialCount?: number
  counts?: WoRenameCounts
  skipped?: string[]
}): string
