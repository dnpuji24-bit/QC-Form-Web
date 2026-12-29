import type { jsPDF } from 'jspdf'
import type { BkmPdfLayoutConfig } from './bkmPdfLayout.mjs'

export type BkmPdfRowInput = {
  cells: Array<string | number | null | undefined>
  isEmpty?: boolean
}

export type BkmPdfTotalsInput = {
  hk?: string
  unit?: string
  target?: string
  hi?: string
  shi?: string
}

export type BkmPdfRecapInput = {
  sheetTitle?: string
  number?: string
  company?: string
  division?: string
  date?: string
  inputtedByLabel?: string
  operationColumns?: string[]
  materialColumns?: string[]
  operationRows?: BkmPdfRowInput[]
  materialRows?: BkmPdfRowInput[]
  totals?: BkmPdfTotalsInput
}

export type BkmPdfRenderOptions = {
  bulkMode?: boolean
  isCancelled?: () => boolean
  onProgress?: (currentIndex: number, totalCount: number, recap: BkmPdfRecapInput) => void
}

export type BkmPdfPageMeta = {
  pageNumber: number
  recapIndex: number
  recapPage: number
  company: string
  division: string
  date: string
  number: string
  isContinuation: boolean
}

export type BkmPdfRepeatedHeader = {
  page: number
  section: 'operation' | 'material'
  recapIndex: number
}

export type BkmPdfRenderResult = {
  pageCount: number
  recapCount: number
  recapPageCounts: number[]
  continuationPages: number[]
  repeatedHeaders: BkmPdfRepeatedHeader[]
  cancelled: boolean
  pageMeta: BkmPdfPageMeta[]
}

export const BKM_PDF_RULES: Readonly<{
  preventRowSplit: boolean
  repeatHeadersOnPageBreak: boolean
  preventOrphanHeader: boolean
  preventOrphanSignature: boolean
  trimEmptyRowsInBulk: boolean
  maxNoteLinesNormal: number
  maxNoteLinesCompact: number
  maxCellLines: number
  footerReserveMm: number
  autoCompactFitRatio: number
}>

export const BKM_OP_COL_WEIGHTS: readonly number[]
export const BKM_MAT_COL_WEIGHTS: readonly number[]

export function sanitizePdfText(value: unknown): string
export function computeBkmColumnWidthsMm(
  baseWeights: readonly number[],
  extraCount?: number,
  printableWidthMm?: number,
): number[]
export function renderBkmRecapsToPdf(
  doc: jsPDF,
  recaps: BkmPdfRecapInput[],
  rawLayout?: Partial<BkmPdfLayoutConfig> | null,
  options?: BkmPdfRenderOptions,
): BkmPdfRenderResult
export function buildBkmPdfDocument(
  JsPdfCtor: typeof jsPDF,
  recaps: BkmPdfRecapInput[],
  rawLayout?: Partial<BkmPdfLayoutConfig> | null,
  options?: BkmPdfRenderOptions,
): { pdf: jsPDF } & BkmPdfRenderResult
