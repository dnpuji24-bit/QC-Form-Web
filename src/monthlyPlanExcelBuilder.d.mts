import type { Workbook } from 'exceljs'
import type { MonthlyPlanPdfSummary } from './monthlyPlanPdfModel.mjs'

export interface MonthlyPlanSemiExcelOptions {
  monthKey: string
  cutoff: string
  weeks: string[]
  summary: MonthlyPlanPdfSummary
  bkmError?: string
  companyLabel?: string
  weekConfigs?: Array<{ code: string; startDay: number; endDay: number; label?: string }>
}

export function buildMonthlyPlanSemiExcelWorkbook(
  options: MonthlyPlanSemiExcelOptions,
): Promise<Workbook>
