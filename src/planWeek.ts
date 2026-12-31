import {
  getWeekRange,
  monthDays,
  resolveWeekFromDate,
  type PlanWeekItem,
} from './planWeekCore.mjs'
import { getCachedMonthWeeks } from './planWeekStore'

export {
  DEFAULT_WEEKS,
  buildCalendarPresetWeeks,
  buildDefaultMonthWeeks,
  buildEqualSplitWeeks,
  compareWeekCodes,
  formatWeekDateRangeId,
  formatWeekOptionLabel,
  getWeekRange,
  isValidMonthKey,
  isValidWeekCode,
  lastDayOfMonth,
  mergeWeekCodesForMonth,
  monthDays,
  normalizeMonthWeekConfig,
  normalizeWeekCode,
  proposeNextWeekItem,
  resolveWeekFromDate,
  validateMonthWeeks,
  type MonthWeekConfig,
  type MonthWeekCoverage,
  type MonthWeekValidationResult,
  type PlanWeekItem,
  type WeekRangeResult,
} from './planWeekCore.mjs'

export function weekDates(monthKey: string, week: string, weeks?: PlanWeekItem[]) {
  const source = weeks && weeks.length ? weeks : getCachedMonthWeeks(monthKey)
  const range = getWeekRange(monthKey, week, source)
  return { start: range.start, end: range.end }
}

export function weekFromDate(date: string, weeks?: PlanWeekItem[]) {
  const raw = String(date ?? '').trim()
  const source = weeks && weeks.length ? weeks : (/^\d{4}-\d{2}/.test(raw) ? getCachedMonthWeeks(raw.slice(0, 7)) : undefined)
  return resolveWeekFromDate(raw, source)
}

