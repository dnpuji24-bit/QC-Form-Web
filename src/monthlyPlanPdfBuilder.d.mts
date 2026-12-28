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
  },
): void
