export const BKM_RECONCILE_FORWARD_DAYS: number

export const MONTH_OPTIONS_ID: ReadonlyArray<{ value: string; label: string }>

export type WithdrawalPeriodSelection = {
  year: string
  month: string
}

export type WithdrawalPeriodRange = {
  year: string
  month: string
  fromDate: string | null
  toDate: string | null
  bkmFromDate: string | null
  bkmToDate: string | null
  monthKey: string | null
  prevMonthKey: string | null
  cacheKeySuffix: string
  label: string
}

export function getDefaultWithdrawalPeriod(todayWit?: string): WithdrawalPeriodSelection
export function buildWithdrawalYearOptions(currentYear: number, minYear?: number): string[]
export function previousMonthKey(monthKey: string): string
export function resolveWithdrawalPeriodRange(
  selection?: Partial<WithdrawalPeriodSelection>,
  forwardPadDays?: number,
): WithdrawalPeriodRange
export function resolveMonthlyPlanKeysForWithdrawal(
  selection?: Partial<WithdrawalPeriodSelection>,
  todayWit?: string,
  extraMonthKeys?: string[],
): string[]
