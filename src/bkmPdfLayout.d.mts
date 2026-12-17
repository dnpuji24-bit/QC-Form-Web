export type BkmPaperSize = 'a4' | 'f4' | 'letter'
export type BkmPdfOrientation = 'landscape' | 'portrait'

export type BkmPdfLayoutConfig = {
  paperSize: BkmPaperSize
  orientation: BkmPdfOrientation
  marginMm: number
  fitToWidth: boolean
  scalePercent: number
  fontSizePt: number
  hideEmptyRows: boolean
  showMaterialTable: boolean
  showSignature: boolean
}

export type BkmPdfMetrics = {
  layout: BkmPdfLayoutConfig
  pageWidthMm: number
  pageHeightMm: number
  pageWidthPx: number
  pageHeightPx: number
  printableWidthMm: number
  printableHeightMm: number
  printableWidthPx: number
  printableHeightPx: number
  autoScale: number
  effectiveScale: number
  effectivePercent: number
}

export const BKM_PAPER_SIZES: Record<BkmPaperSize, { widthMm: number; heightMm: number; label: string }>
export const DEFAULT_BKM_PDF_LAYOUT: BkmPdfLayoutConfig
export function normalizeBkmPdfLayout(raw?: unknown): BkmPdfLayoutConfig
export function computeBkmPdfMetrics(rawLayout?: Partial<BkmPdfLayoutConfig> | null, contentWidthPx?: number): BkmPdfMetrics
export function buildBkmPrintPageCss(rawLayout?: Partial<BkmPdfLayoutConfig> | null): string
