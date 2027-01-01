export const CALENDAR_WEEKDAYS_ID: ReadonlyArray<string>

export interface CalendarPlanSourceDoc {
  woNumber?: string
  plannedDate?: string
  week?: string
  targetAreaHa?: number | string
  deleted?: boolean
  cancelled?: boolean
  sourceStatus?: string
}

export interface CalendarWoItem {
  wo: string
  areaHa: number
  lineCount: number
}

export interface CalendarDateSummary {
  date: string
  items: CalendarWoItem[]
  totalAreaHa: number
}

export interface CalendarCell {
  key: string
  inMonth: boolean
  date?: string
  day?: number
  weekCode?: string
  items?: CalendarWoItem[]
  totalAreaHa?: number
}

export interface CalendarUndatedGroup {
  weekCode: string
  items: CalendarWoItem[]
  totalAreaHa: number
}

export interface MonthlyPlanCalendarModel {
  monthKey: string
  daysInMonth: number
  cells: CalendarCell[]
  byDate: Record<string, CalendarDateSummary>
  activeDaysCount: number
  distinctWoCount: number
  totalScheduledAreaHa: number
  undatedGroups: CalendarUndatedGroup[]
  undatedTotalAreaHa: number
  undatedWoCount: number
  totalMonthAreaHa: number
}

export interface FilteredMonthlyPlanCalendarModel {
  weekCode: string
  startDay: number
  endDay: number
  days: CalendarCell[]
  activeDaysCount: number
  distinctWoCount: number
  totalScheduledAreaHa: number
  undatedGroups: CalendarUndatedGroup[]
  undatedTotalAreaHa: number
  undatedWoCount: number
  totalScopeAreaHa: number
}

export function shiftMonthKey(monthKey: string, deltaMonths: number): string
export function isActiveCalendarPlanDoc(raw: CalendarPlanSourceDoc | null | undefined): boolean
export function formatCalendarHa(area: number): string
export function formatCalendarHaCompact(area: number): string
export function buildMonthlyPlanCalendarModel(
  docs: CalendarPlanSourceDoc[],
  monthKey: string,
  weekConfigs?: Array<{ code: string; startDay: number; endDay: number; label?: string }>,
): MonthlyPlanCalendarModel
export function filterCalendarModelByWeek(
  model: MonthlyPlanCalendarModel,
  weekCode: string,
  weekConfigs?: Array<{ code: string; startDay: number; endDay: number; label?: string }>,
): FilteredMonthlyPlanCalendarModel
