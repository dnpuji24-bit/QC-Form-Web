export const WEEKS: string[]

export interface PdfPlanMaterial {
  name: string
  unit: string
  dose: number
}

export interface PdfPlan {
  id: string
  week: string
  wo: string
  pid: string
  activity: string
  description: string
  code: string
  coa: string
  target: number
  materials: PdfPlanMaterial[]
}

export interface PdfActualMaterial {
  name: string
  unit: string
  totalMaterial: number
}

export interface PdfActual {
  id: string
  line: string
  wo: string
  pid: string
  activity: string
  description: string
  area: number
  date: string
  isBkm: boolean
  bkmDocId: string
  materials: PdfActualMaterial[]
}

export interface PdfBkmRecap {
  id?: string
  date?: string
  materialEntries?: Array<{
    pid?: string
    name?: string
    unit?: string
    hi?: number | null
    wo?: string
  }>
}

export interface PdfRowMaterial {
  key: string
  name: string
  unit: string
  shortUnit: string
  dose: number
  planQty: number
  estQty: number
  bkmQty: number
  bkmKnown: boolean
}

export interface PdfPlanRow extends PdfPlan {
  actual: number
  balance: number
  progressPct: number | null
  materialRows: PdfRowMaterial[]
}

export interface PdfGroupMaterialTotal {
  key: string
  name: string
  unit: string
  shortUnit: string
  planQty: number
  estQty: number
  bkmQty: number
  bkmKnown: boolean
}

export interface PdfWoGroup {
  key: string
  wo: string
  activity: string
  description: string
  code: string
  coa: string
  items: PdfPlanRow[]
  target: number
  actual: number
  balance: number
  progressPct: number | null
  materialTotals: PdfGroupMaterialTotal[]
}

export interface PdfWeekSummary {
  week: string
  items: PdfPlanRow[]
  groups: PdfWoGroup[]
  target: number
  actual: number
  balance: number
  progressPct: number | null
}

export interface PdfMaterialUsage {
  key: string
  name: string
  unit: string
  shortUnit: string
  doses: number[]
  doseLabel: string
  targetHa: number
  actualHa: number
  planned: number
  estimated: number
  remainingPlan: number
  bkmActual: number
  bkmKnown: boolean
  variance: number | null
}

export interface PdfUnitTotal {
  unitKey: string
  unit: string
  shortUnit: string
  count: number
  planned: number
  estimated: number
  remainingPlan: number
  bkmActual: number
  bkmKnown: boolean
  variance: number | null
}

export interface PdfWeeklyMaterialUsage {
  week: string
  items: PdfMaterialUsage[]
  unitTotals: PdfUnitTotal[]
}

export interface MonthlyPlanPdfSummary {
  rows: PdfPlanRow[]
  byWeek: PdfWeekSummary[]
  usage: PdfMaterialUsage[]
  unitTotals: PdfUnitTotal[]
  weeklyUsage: PdfWeeklyMaterialUsage[]
  target: number
  actual: number
  balance: number
  progressPct: number | null
}

export function formatNumberId(value: number, decimals?: number): string
export function formatPercentId(actual: number, target: number): string
export function formatWeekRange(monthKey: string, week: string, weekConfigs?: Array<{ code: string; startDay: number; endDay: number; startDate: string; endDate: string }>, ascii?: boolean): string
export function normalizeUnitKey(unit: unknown): string
export function canonicalUnitDisplay(unit: unknown): string
export function shortUnitLabel(unit: unknown): string
export function parsePlanFromDoc(id: string, raw: Record<string, unknown>): PdfPlan
export function isActiveBkmDailyReport(raw: Record<string, unknown>): boolean
export function parseActualFromDailyReport(id: string, raw: Record<string, unknown>): PdfActual
export function sameWork(plan: PdfPlan, actual: PdfActual, plans: PdfPlan[]): boolean
export function buildMonthlyPlanPdfSummary(input: {
  plans: PdfPlan[]
  chosen: PdfPlan[]
  actuals: PdfActual[]
  bkmRecaps?: PdfBkmRecap[]
  weeks: string[]
  cutoff: string
}): MonthlyPlanPdfSummary
