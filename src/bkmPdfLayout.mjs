// Pure PDF layout settings and metric helpers for Rekap BKM preview and export.
export const BKM_PAPER_SIZES = {
  a4: { widthMm: 210, heightMm: 297, label: 'A4 (210 × 297 mm)' },
  f4: { widthMm: 215, heightMm: 330, label: 'F4 / Folio (215 × 330 mm)' },
  letter: { widthMm: 215.9, heightMm: 279.4, label: 'Letter (216 × 279 mm)' },
}

export const DEFAULT_BKM_PDF_LAYOUT = {
  paperSize: 'a4',
  orientation: 'landscape',
  marginMm: 10,
  fitToWidth: true,
  scalePercent: 100,
  fontSizePt: 9.5,
  hideEmptyRows: false,
  showMaterialTable: true,
  showSignature: true,
}

const PX_PER_MM = 96 / 25.4
const clamp = (value, min, max, fallback) => {
  const num = Number(value)
  if (!Number.isFinite(num)) return fallback
  return Math.min(max, Math.max(min, num))
}

export function normalizeBkmPdfLayout(raw) {
  const src = raw && typeof raw === 'object' ? raw : {}
  const paperSize = Object.hasOwn(BKM_PAPER_SIZES, src.paperSize)
    ? src.paperSize
    : DEFAULT_BKM_PDF_LAYOUT.paperSize
  const orientation = src.orientation === 'portrait' || src.orientation === 'landscape'
    ? src.orientation
    : DEFAULT_BKM_PDF_LAYOUT.orientation
  return {
    paperSize,
    orientation,
    marginMm: clamp(src.marginMm, 4, 25, DEFAULT_BKM_PDF_LAYOUT.marginMm),
    fitToWidth: typeof src.fitToWidth === 'boolean' ? src.fitToWidth : DEFAULT_BKM_PDF_LAYOUT.fitToWidth,
    scalePercent: Math.round(clamp(src.scalePercent, 55, 115, DEFAULT_BKM_PDF_LAYOUT.scalePercent)),
    fontSizePt: Number(clamp(src.fontSizePt, 7, 12, DEFAULT_BKM_PDF_LAYOUT.fontSizePt).toFixed(1)),
    hideEmptyRows: typeof src.hideEmptyRows === 'boolean' ? src.hideEmptyRows : DEFAULT_BKM_PDF_LAYOUT.hideEmptyRows,
    showMaterialTable: typeof src.showMaterialTable === 'boolean' ? src.showMaterialTable : DEFAULT_BKM_PDF_LAYOUT.showMaterialTable,
    showSignature: typeof src.showSignature === 'boolean' ? src.showSignature : DEFAULT_BKM_PDF_LAYOUT.showSignature,
  }
}

export function computeBkmPdfMetrics(rawLayout, contentWidthPx = 960) {
  const layout = normalizeBkmPdfLayout(rawLayout)
  const spec = BKM_PAPER_SIZES[layout.paperSize]
  const landscape = layout.orientation === 'landscape'
  const pageWidthMm = landscape ? spec.heightMm : spec.widthMm
  const pageHeightMm = landscape ? spec.widthMm : spec.heightMm
  const printableWidthMm = Math.max(20, Number((pageWidthMm - layout.marginMm * 2).toFixed(2)))
  const printableHeightMm = Math.max(20, Number((pageHeightMm - layout.marginMm * 2).toFixed(2)))
  const printableWidthPx = printableWidthMm * PX_PER_MM
  const printableHeightPx = printableHeightMm * PX_PER_MM
  const safeContentWidth = Math.max(1, Number(contentWidthPx) || 960)
  const autoScale = Math.min(1, printableWidthPx / safeContentWidth)
  const effectiveScale = layout.fitToWidth ? autoScale : layout.scalePercent / 100
  return {
    layout,
    pageWidthMm,
    pageHeightMm,
    pageWidthPx: pageWidthMm * PX_PER_MM,
    pageHeightPx: pageHeightMm * PX_PER_MM,
    printableWidthMm,
    printableHeightMm,
    printableWidthPx,
    printableHeightPx,
    autoScale,
    effectiveScale,
    effectivePercent: Math.round(effectiveScale * 100),
  }
}

export function buildBkmPrintPageCss(rawLayout) {
  const { layout, pageWidthMm, pageHeightMm } = computeBkmPdfMetrics(rawLayout)
  return `@page { size: ${pageWidthMm}mm ${pageHeightMm}mm; margin: ${layout.marginMm}mm; }`
}
