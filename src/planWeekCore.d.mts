export declare const DEFAULT_WEEKS: readonly ['W1', 'W2', 'W3', 'W4']

export interface PlanWeekItem {
  code: string
  startDay: number
  endDay: number
  startDate: string
  endDate: string
}

export interface MonthWeekConfig {
  monthKey: string
  year: number
  month: number
  weeks: PlanWeekItem[]
  isCustom: boolean
  updatedBy: string
  updatedAt: unknown
}

export interface MonthWeekCoverage {
  totalDays: number
  coveredDays: number
  missingDays: number[]
  overlapDays: number[]
  dayMap: Record<number, string[]>
}

export interface MonthWeekValidationResult {
  valid: boolean
  errors: string[]
  warnings: string[]
  normalizedWeeks: PlanWeekItem[]
  coverage: MonthWeekCoverage
}

export interface WeekRangeResult {
  start: string
  end: string
  startDay: number
  endDay: number
  found: boolean
}

export function isValidMonthKey(monthKey: string): boolean
export function isValidWeekCode(code: string): boolean
export function normalizeWeekCode(code: string): string
export function compareWeekCodes(a: string, b: string): number
export function lastDayOfMonth(monthKey: string): number
export function monthDays(monthKey: string): string[]
export function buildDefaultMonthWeeks(monthKey: string): PlanWeekItem[]
export function buildCalendarPresetWeeks(monthKey: string, weekStartDow?: number): PlanWeekItem[]
export function buildEqualSplitWeeks(monthKey: string, count: number): PlanWeekItem[]
export function proposeNextWeekItem(monthKey: string, currentWeeks?: Partial<PlanWeekItem>[]): PlanWeekItem
export function normalizeMonthWeekConfig(monthKey: string, raw: unknown): MonthWeekConfig
export function validateMonthWeeks(monthKey: string, weeks?: Partial<PlanWeekItem>[]): MonthWeekValidationResult
export function getWeekRange(monthKey: string, weekCode: string, weeks?: PlanWeekItem[]): WeekRangeResult
export function resolveWeekFromDate(date: string, weeks?: PlanWeekItem[]): string
export function formatWeekOptionLabel(item: PlanWeekItem, style?: 'compact' | 'long', monthKey?: string): string
export function formatWeekDateRangeId(monthKey: string, weekCode: string, weeks?: PlanWeekItem[], ascii?: boolean): string
export function mergeWeekCodesForMonth(configuredWeeks?: Array<PlanWeekItem | string>, extraWeekCodes?: string[]): string[]
