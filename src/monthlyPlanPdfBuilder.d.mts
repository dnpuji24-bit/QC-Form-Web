import type { jsPDF } from 'jspdf'
import type { MonthlyPlanPdfSummary } from './monthlyPlanPdfModel.mjs'

export function renderMonthlyPlanSemiExcelPdf(
  doc: jsPDF,
  options: {
    monthKey: string
    cutoff: string
    weeks: string[]
    summary: MonthlyPlanPdfSummary
    bkmError?: string
    companyLabel?: string
    weekConfigs?: Array<{ code: string; startDay: number; endDay: number; startDate: string; endDate: string }>
  },
): void
