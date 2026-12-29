import { computeBkmPdfMetrics, normalizeBkmPdfLayout } from './bkmPdfLayout.mjs'

export const BKM_PDF_RULES = Object.freeze({
  preventRowSplit: true,
  repeatHeadersOnPageBreak: true,
  preventOrphanHeader: true,
  preventOrphanSignature: true,
  trimEmptyRowsInBulk: true,
  maxNoteLinesNormal: 4,
  maxNoteLinesCompact: 3,
  maxCellLines: 3,
  footerReserveMm: 6.5,
  autoCompactFitRatio: 1.18,
})

// 15 Operation columns summing strictly to 100
export const BKM_OP_COL_WEIGHTS = Object.freeze([
  3.0,  // 0: No
  6.0,  // 1: Opr Code
  11.5, // 2: Desc
  8.2,  // 3: Paddock / Block
  4.5,  // 4: Luas Area
  4.2,  // 5: Jml HK
  3.5,  // 6: UoM
  4.8,  // 7: Luas WO
  4.5,  // 8: HI
  4.8,  // 9: SHI
  3.8,  // 10: %
  9.2,  // 11: No WO (wide enough for GPA_RFPS_0003 on 1 line)
  7.2,  // 12: No BKM
  3.8,  // 13: Shift
  21.0, // 14: Keterangan (roomy to avoid 7-10 line wrap)
])

// 10 Material columns summing strictly to 100
export const BKM_MAT_COL_WEIGHTS = Object.freeze([
  3.5,  // 0: No
  10.5, // 1: Block/Paddock
  9.5,  // 2: No Material
  20.0, // 3: Nama Material
  4.5,  // 4: UoM
  6.0,  // 5: Qty HI
  6.5,  // 6: Qty SHI
  11.0, // 7: No WO (wide enough for GPA_RFPS_0003 on 1 line)
  9.5,  // 8: No BKM
  19.0, // 9: Keterangan
])

const EXTRA_COL_WEIGHT = 7.5

const OP_BASE_HEADERS = [
  'No', 'Opr Code', 'Desc', 'Paddock / Block', 'Luas Area',
  'Jml HK', 'UoM', 'Luas WO', 'HI', 'SHI', '%',
  'No WO', 'No BKM', 'Shift', 'Keterangan',
]

const MAT_BASE_HEADERS = [
  'No', 'Block/Paddock', 'No Material', 'Nama Material', 'UoM',
  'Qty HI', 'Qty SHI', 'No WO', 'No BKM', 'Keterangan',
]

const COLOR = {
  navy: [0, 32, 96],          // #002060
  navyBorder: [0, 24, 72],
  white: [255, 255, 255],
  noBg: [226, 232, 240],      // #e2e8f0
  totalBg: [226, 232, 240],   // #e2e8f0
  zebraBg: [248, 250, 252],   // #f8fafc
  metaBg: [248, 250, 252],    // #f8fafc
  metaBorder: [203, 213, 225],// #cbd5e1
  contBg: [238, 242, 255],    // #eef2ff
  contBorder: [147, 197, 253],// #93c5fd
  grid: [148, 163, 184],      // #94a3b8
  gridDark: [30, 41, 59],     // #1e293b
  textDark: [15, 23, 42],     // #0f172a
  textMuted: [71, 85, 105],   // #475569
  textFooter: [51, 65, 85],   // #334155
  infoText: [100, 116, 139],  // #64748b
}

const clamp = (value, min, max) => Math.min(max, Math.max(min, value))

function setFill(doc, rgb) {
  doc.setFillColor(rgb[0], rgb[1], rgb[2])
}

function setStroke(doc, rgb) {
  doc.setDrawColor(rgb[0], rgb[1], rgb[2])
}

function setText(doc, rgb) {
  doc.setTextColor(rgb[0], rgb[1], rgb[2])
}

/**
 * Sanitizes strings for jsPDF built-in Helvetica (WinAnsiEncoding)
 * so characters like Unicode minus (−), multiplication (×), em/en dash,
 * smart quotes, ellipsis, or middle dots never render as garbled glyphs.
 */
export function sanitizePdfText(value) {
  if (value === null || value === undefined) return ''
  let text = String(value)
  text = text
    .replace(/[\u2212\u2013\u2014\u2015\u2012]/g, '-')
    .replace(/\u00D7/g, 'x')
    .replace(/\u2026/g, '...')
    .replace(/[\u201C\u201D\u201E\u00AB\u00BB]/g, '"')
    .replace(/[\u2018\u2019\u201A]/g, "'")
    .replace(/\u00B7/g, ' - ')
    .replace(/\u00A0/g, ' ')
    .replace(/[\r\n\t]+/g, ' ')
    // Strip remaining characters outside safe printable ASCII / basic Latin-1 letters
    .replace(/[^\x20-\x7E\xC0-\xFF]/g, '')
    .replace(/ {2,}/g, ' ')
    .trim()
  return text
}

/**
 * Normalizes column weights (including optional extra user columns) so
 * their widths in mm sum exactly to printableWidthMm.
 */
export function computeBkmColumnWidthsMm(baseWeights, extraCount = 0, printableWidthMm = 277) {
  const safeExtra = Math.max(0, Math.floor(Number(extraCount) || 0))
  const safeTotalMm = Math.max(20, Number(printableWidthMm) || 277)
  const weights = [...baseWeights, ...Array.from({ length: safeExtra }, () => EXTRA_COL_WEIGHT)]
  const weightSum = weights.reduce((acc, w) => acc + Math.max(0.1, Number(w) || 0), 0)
  const widths = weights.map(w => (Math.max(0.1, Number(w) || 0) / weightSum) * safeTotalMm)
  // Adjust last column to eliminate floating-point rounding drift
  if (widths.length > 0) {
    const partialSum = widths.slice(0, -1).reduce((acc, w) => acc + w, 0)
    widths[widths.length - 1] = Math.max(0.5, safeTotalMm - partialSum)
  }
  return widths
}

function formatCellWithEllipsis(doc, rawText, maxW, maxLines) {
  const clean = sanitizePdfText(rawText)
  if (!clean) return ['']
  const safeMaxW = Math.max(2, maxW)
  const wrapped = doc.splitTextToSize(clean, safeMaxW)
  if (wrapped.length <= maxLines) return wrapped
  const kept = wrapped.slice(0, maxLines)
  let last = String(kept[maxLines - 1] || '').trimEnd()
  const ellipsis = '...'
  while (last.length > 0 && doc.getTextWidth(last + ellipsis) > safeMaxW) {
    last = last.slice(0, -1).trimEnd()
  }
  kept[maxLines - 1] = last ? last + ellipsis : ellipsis
  return kept
}

function computeStyleProfile(layout, isPortrait, compactMode) {
  const baseTablePt = clamp(layout.fontSizePt * 0.68, 5.4, 8.2)
  const portraitFactor = isPortrait ? 0.86 : 1.0
  const compactFactor = compactMode ? 0.90 : 1.0
  const tableFontPt = clamp(baseTablePt * portraitFactor * compactFactor, 5.0, 8.0)
  const headerFontPt = clamp(tableFontPt * 0.96, 4.9, 7.6)
  const bandFontPt = clamp(tableFontPt * 1.12, 6.2, 8.8)
  const titleFontPt = clamp(layout.fontSizePt * (isPortrait ? 1.08 : 1.2) * compactFactor, 9.5, 13.5)
  const metaFontPt = clamp(tableFontPt * 1.06, 5.8, 8.2)
  const footerFontPt = 6.3

  const lineH = tableFontPt * 0.42 // mm per text line
  const headerLineH = headerFontPt * 0.40
  const padX = compactMode ? 0.9 : 1.15
  const padY = compactMode ? 0.75 : 1.0
  const minRowH = compactMode ? 4.3 : 5.0
  const sectionGap = compactMode ? 2.6 : 4.0
  const bandH = compactMode ? 4.6 : 5.2
  const headerGapH = 0.8
  const opTier1H = compactMode ? 3.5 : 4.0
  const opTier2H = compactMode ? 3.5 : 4.0
  const opTier3H = compactMode ? 3.7 : 4.2
  const matHeaderRowH = compactMode ? 5.6 : 6.4
  const contBannerH = 6.2
  const signBoxH = compactMode ? 11.0 : 14.0
  const signHeadH = 4.6
  const signFootH = 4.6
  const maxNoteLines = compactMode ? BKM_PDF_RULES.maxNoteLinesCompact : BKM_PDF_RULES.maxNoteLinesNormal
  const maxCellLines = compactMode ? Math.min(2, BKM_PDF_RULES.maxCellLines) : BKM_PDF_RULES.maxCellLines

  return {
    compactMode,
    tableFontPt,
    headerFontPt,
    bandFontPt,
    titleFontPt,
    metaFontPt,
    footerFontPt,
    lineH,
    headerLineH,
    padX,
    padY,
    minRowH,
    sectionGap,
    bandH,
    headerGapH,
    opTier1H,
    opTier2H,
    opTier3H,
    opFullHeaderH: bandH + headerGapH + opTier1H + opTier2H + opTier3H,
    matHeaderRowH,
    matFullHeaderH: bandH + headerGapH + matHeaderRowH,
    contBannerH,
    signBoxH,
    signHeadH,
    signFootH,
    signTotalH: signHeadH + signBoxH + signFootH,
    maxNoteLines,
    maxCellLines,
  }
}

function getColumnAlign(tableKind, colIndex, cells) {
  if (colIndex === 0) return 'center'
  if (tableKind === 'op') {
    if (colIndex === 6 || colIndex === 13) return 'center' // UoM, Shift
    if (colIndex === 4 || colIndex === 5 || colIndex === 7 || colIndex === 8 || colIndex === 9 || colIndex === 10) {
      return 'right'
    }
    return 'left'
  }
  // material
  if (colIndex === 4) return 'center' // UoM
  if (colIndex === 5 || colIndex === 6) return 'right' // Qty HI, Qty SHI
  return 'left'
}

function getRowMaxLines(tableKind, colIndex, totalCols, style) {
  if (colIndex === 0 || colIndex === totalCols) return 1
  if (tableKind === 'op') {
    if (colIndex === 11) return 2 // No WO prefers 1 line; fallback 2 if very long
    if (colIndex === 14) return style.maxNoteLines
    if (colIndex === 2) return style.maxCellLines
    if (colIndex === 3 || colIndex === 12) return 2
    if (colIndex >= 15) return style.maxCellLines
    return 1
  }
  // material
  if (colIndex === 7) return 2 // No WO prefers 1 line
  if (colIndex === 9) return style.maxNoteLines
  if (colIndex === 3) return style.maxCellLines
  if (colIndex >= 10) return style.maxCellLines
  return 2
}

function measureRowLayout(doc, tableKind, rawCells, widths, style) {
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(style.tableFontPt)
  let maxLines = 1
  const cellLines = widths.map((w, colIdx) => {
    const raw = colIdx < rawCells.length ? rawCells[colIdx] : ''
    const maxL = getRowMaxLines(tableKind, colIdx, widths.length, style)
    const lines = formatCellWithEllipsis(doc, raw, Math.max(2, w - style.padX * 2), maxL)
    if (lines.length > maxLines) maxLines = lines.length
    return lines
  })
  const height = Math.max(style.minRowH, maxLines * style.lineH + style.padY * 2)
  return { cellLines, height, lineCount: maxLines }
}

function drawTextLinesInBox(doc, lines, x, y, w, h, align, padX, lineH) {
  const arr = Array.isArray(lines) && lines.length ? lines : ['']
  const totalH = arr.length * lineH
  const baselineOffset = lineH * 0.72
  const startY = y + (h - totalH) / 2 + baselineOffset
  for (let i = 0; i < arr.length; i++) {
    const line = arr[i]
    if (!line) continue
    const ty = startY + i * lineH
    if (align === 'right') {
      doc.text(line, x + w - padX, ty, { align: 'right' })
    } else if (align === 'center') {
      doc.text(line, x + w / 2, ty, { align: 'center' })
    } else {
      doc.text(line, x + padX, ty)
    }
  }
}

function drawBoxedHeaderCell(doc, text, x, y, w, h, style, opts = {}) {
  setFill(doc, COLOR.navy)
  setStroke(doc, opts.borderColor || COLOR.white)
  doc.setLineWidth(0.2)
  doc.rect(x, y, w, h, 'FD')
  if (!text) return
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(opts.fontSize || style.headerFontPt)
  setText(doc, COLOR.white)
  const lh = (opts.fontSize || style.headerFontPt) * 0.40
  const maxLines = Math.max(1, Math.floor((h - 0.8) / Math.max(1.8, lh)))
  const lines = formatCellWithEllipsis(doc, text, Math.max(2, w - 1.4), maxLines)
  drawTextLinesInBox(doc, lines, x, y, w, h, 'center', 0.7, lh)
}

function drawSectionBand(doc, title, x, y, totalW, style) {
  setFill(doc, COLOR.navy)
  setStroke(doc, COLOR.navyBorder)
  doc.setLineWidth(0.2)
  doc.rect(x, y, totalW, style.bandH, 'FD')
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(style.bandFontPt)
  setText(doc, COLOR.white)
  drawTextLinesInBox(doc, [sanitizePdfText(title)], x, y, totalW, style.bandH, 'center', 1.2, style.bandFontPt * 0.40)
  return y + style.bandH + style.headerGapH
}

function drawOperationHeader(doc, startX, y, widths, extraCols, style, isContinuation) {
  const totalW = widths.reduce((a, b) => a + b, 0)
  const title = isContinuation ? 'Operation (Lanjutan)' : 'Operation'
  let cy = drawSectionBand(doc, title, startX, y, totalW, style)

  const xs = []
  let acc = startX
  for (const w of widths) {
    xs.push(acc)
    acc += w
  }
  const h1 = style.opTier1H
  const h2 = style.opTier2H
  const h3 = style.opTier3H
  const totalHeaderH = h1 + h2 + h3

  // Outer border reference
  // Col 0: No (rowSpan 3)
  drawBoxedHeaderCell(doc, OP_BASE_HEADERS[0], xs[0], cy, widths[0], totalHeaderH, style)
  // Pekerjaan (col 1-2)
  drawBoxedHeaderCell(doc, 'Pekerjaan', xs[1], cy, widths[1] + widths[2], h1, style)
  // Field (col 3-4)
  drawBoxedHeaderCell(doc, 'Field', xs[3], cy, widths[3] + widths[4], h1, style)
  // Target Kerja (col 5-10)
  const targetSpanW = widths.slice(5, 11).reduce((a, b) => a + b, 0)
  drawBoxedHeaderCell(doc, 'Target Kerja', xs[5], cy, targetSpanW, h1, style)
  // Col 11..14 + extra (rowSpan 3)
  const headersTail = [...OP_BASE_HEADERS.slice(11), ...extraCols]
  for (let i = 0; i < headersTail.length; i++) {
    const colIdx = 11 + i
    if (colIdx >= widths.length) break
    drawBoxedHeaderCell(doc, headersTail[i], xs[colIdx], cy, widths[colIdx], totalHeaderH, style)
  }

  // Row 2
  const y2 = cy + h1
  for (let colIdx = 1; colIdx <= 7; colIdx++) {
    drawBoxedHeaderCell(doc, OP_BASE_HEADERS[colIdx], xs[colIdx], y2, widths[colIdx], h2 + h3, style)
  }
  // Actual (col 8-10)
  const actualSpanW = widths.slice(8, 11).reduce((a, b) => a + b, 0)
  drawBoxedHeaderCell(doc, 'Actual', xs[8], y2, actualSpanW, h2, style)

  // Row 3
  const y3 = y2 + h2
  for (let colIdx = 8; colIdx <= 10; colIdx++) {
    drawBoxedHeaderCell(doc, OP_BASE_HEADERS[colIdx], xs[colIdx], y3, widths[colIdx], h3, style)
  }

  // Crisp outer navy table header frame
  setStroke(doc, COLOR.gridDark)
  doc.setLineWidth(0.28)
  doc.rect(startX, cy, totalW, totalHeaderH, 'S')

  return cy + totalHeaderH
}

function drawMaterialHeader(doc, startX, y, widths, extraCols, style, isContinuation) {
  const totalW = widths.reduce((a, b) => a + b, 0)
  const title = isContinuation ? 'Material (Lanjutan)' : 'Material'
  const cy = drawSectionBand(doc, title, startX, y, totalW, style)
  const headers = [...MAT_BASE_HEADERS, ...extraCols]

  let cx = startX
  for (let i = 0; i < widths.length; i++) {
    drawBoxedHeaderCell(doc, headers[i] || '', cx, cy, widths[i], style.matHeaderRowH, style)
    cx += widths[i]
  }
  setStroke(doc, COLOR.gridDark)
  doc.setLineWidth(0.28)
  doc.rect(startX, cy, totalW, style.matHeaderRowH, 'S')
  return cy + style.matHeaderRowH
}

function drawDataRow(doc, tableKind, startX, y, widths, measured, rowIndex, style) {
  const rowBg = rowIndex % 2 === 1 ? COLOR.zebraBg : COLOR.white
  let cx = startX
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(style.tableFontPt)
  for (let colIdx = 0; colIdx < widths.length; colIdx++) {
    const w = widths[colIdx]
    const bg = tableKind === 'op' && colIdx === 0 ? COLOR.noBg : rowBg
    setFill(doc, bg)
    setStroke(doc, COLOR.grid)
    doc.setLineWidth(0.16)
    doc.rect(cx, y, w, measured.height, 'FD')
    setText(doc, COLOR.textDark)
    const align = getColumnAlign(tableKind, colIdx, measured.cellLines)
    drawTextLinesInBox(doc, measured.cellLines[colIdx], cx, y, w, measured.height, align, style.padX, style.lineH)
    cx += w
  }
  // Crisp outer left/right border
  const totalW = widths.reduce((a, b) => a + b, 0)
  setStroke(doc, COLOR.gridDark)
  doc.setLineWidth(0.25)
  doc.line(startX, y, startX, y + measured.height)
  doc.line(startX + totalW, y, startX + totalW, y + measured.height)
  return y + measured.height
}

function drawOperationTotalRow(doc, startX, y, widths, totals, style) {
  const h = Math.max(style.minRowH + 0.4, 5.4)
  const labelW = widths.slice(0, 5).reduce((a, b) => a + b, 0)
  const tailW = widths.slice(11).reduce((a, b) => a + b, 0)
  const safeTotals = totals || {}
  const cellDefs = [
    { w: labelW, text: 'Total', align: 'center' },
    { w: widths[5], text: safeTotals.hk ?? '', align: 'right' },
    { w: widths[6], text: safeTotals.unit ?? '', align: 'center' },
    { w: widths[7], text: safeTotals.target ?? '', align: 'right' },
    { w: widths[8], text: safeTotals.hi ?? '', align: 'right' },
    { w: widths[9], text: safeTotals.shi ?? '', align: 'right' },
    { w: widths[10], text: '', align: 'center' },
    { w: tailW, text: '', align: 'left' },
  ]

  let cx = startX
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(style.tableFontPt)
  for (const cell of cellDefs) {
    setFill(doc, COLOR.totalBg)
    setStroke(doc, COLOR.gridDark)
    doc.setLineWidth(0.22)
    doc.rect(cx, y, cell.w, h, 'FD')
    setText(doc, COLOR.textDark)
    const lines = formatCellWithEllipsis(doc, cell.text, Math.max(2, cell.w - style.padX * 2), 1)
    drawTextLinesInBox(doc, lines, cx, y, cell.w, h, cell.align, style.padX, style.lineH)
    cx += cell.w
  }
  return y + h
}

function drawMaterialEmptyInfoRow(doc, startX, y, totalW, style) {
  const h = Math.max(style.minRowH + 1.2, 6.4)
  setFill(doc, COLOR.zebraBg)
  setStroke(doc, COLOR.gridDark)
  doc.setLineWidth(0.22)
  doc.rect(startX, y, totalW, h, 'FD')
  doc.setFont('helvetica', 'italic')
  doc.setFontSize(style.tableFontPt)
  setText(doc, COLOR.infoText)
  drawTextLinesInBox(
    doc,
    ['Tidak ada pemakaian material pada rekap ini.'],
    startX,
    y,
    totalW,
    h,
    'center',
    style.padX,
    style.lineH,
  )
  return y + h
}

function drawFirstPageHeader(doc, recap, startX, startY, totalW, style) {
  const title = sanitizePdfText(recap.sheetTitle || 'REKAP BUKU KERJA MANDOR').toUpperCase()
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(style.titleFontPt)
  setText(doc, COLOR.navy)
  const titleH = style.compactMode ? 5.6 : 6.5
  doc.text(title, startX + totalW / 2, startY + titleH * 0.72, { align: 'center' })

  const lineY = startY + titleH + 0.6
  setStroke(doc, COLOR.navy)
  doc.setLineWidth(0.6)
  doc.line(startX, lineY, startX + totalW, lineY)

  // Compact 2-column x 2-row metadata strip
  const metaY = lineY + (style.compactMode ? 1.8 : 2.5)
  const rowH = style.compactMode ? 4.4 : 5.0
  const metaH = rowH * 2
  setFill(doc, COLOR.metaBg)
  setStroke(doc, COLOR.metaBorder)
  doc.setLineWidth(0.22)
  doc.rect(startX, metaY, totalW, metaH, 'FD')
  doc.line(startX, metaY + rowH, startX + totalW, metaY + rowH)
  const midX = startX + totalW * 0.5
  doc.line(midX, metaY, midX, metaY + metaH)

  const noVal = sanitizePdfText(recap.number) || '-'
  const divVal = sanitizePdfText(recap.division) || '-'
  const ptVal = sanitizePdfText(recap.company) || '-'
  const inputter = sanitizePdfText(recap.inputtedByLabel)
  const dateVal = sanitizePdfText(recap.date) || '-'

  const labelW = style.compactMode ? 16 : 18
  const padX = 2.2
  const drawMetaCell = (label, value, cx, cy, cw) => {
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(style.metaFontPt)
    setText(doc, COLOR.textMuted)
    const ty = cy + rowH * 0.68
    doc.text(label, cx + padX, ty)
    doc.setFont('helvetica', 'normal')
    setText(doc, COLOR.textDark)
    const maxValW = Math.max(10, cw - labelW - padX * 2)
    const lines = formatCellWithEllipsis(doc, ': ' + value, maxValW, 1)
    doc.text(lines[0] || ': -', cx + labelW, ty)
  }

  drawMetaCell('No', noVal, startX, metaY, totalW * 0.5)
  drawMetaCell('Divisi', divVal, midX, metaY, totalW * 0.5)
  drawMetaCell('PT', ptVal, startX, metaY + rowH, totalW * 0.5)
  const dateDisplay = inputter ? `${dateVal} | Diinput: ${inputter}` : dateVal
  drawMetaCell('Tanggal', dateDisplay, midX, metaY + rowH, totalW * 0.5)

  return metaY + metaH + (style.compactMode ? 2.4 : 3.4)
}

function drawContinuationBanner(doc, recap, startX, startY, totalW, style) {
  const h = style.contBannerH
  setFill(doc, COLOR.contBg)
  setStroke(doc, COLOR.contBorder)
  doc.setLineWidth(0.28)
  doc.rect(startX, startY, totalW, h, 'FD')

  const leftTitle = sanitizePdfText((recap.sheetTitle || 'REKAP BUKU KERJA MANDOR') + ' (Lanjutan)')
  const metaParts = [
    `PT: ${sanitizePdfText(recap.company) || '-'}`,
    `Divisi: ${sanitizePdfText(recap.division) || '-'}`,
    `Tanggal: ${sanitizePdfText(recap.date) || '-'}`,
  ]
  const numClean = sanitizePdfText(recap.number)
  if (numClean) metaParts.push(`No: ${numClean}`)
  const rightMeta = metaParts.join(' | ')

  const ty = startY + h * 0.66
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(clamp(style.metaFontPt, 5.8, 7.6))
  setText(doc, COLOR.navy)
  const leftLines = formatCellWithEllipsis(doc, leftTitle, totalW * 0.44, 1)
  doc.text(leftLines[0], startX + 2.2, ty)

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(clamp(style.metaFontPt * 0.94, 5.6, 7.2))
  setText(doc, COLOR.textFooter)
  const rightLines = formatCellWithEllipsis(doc, rightMeta, totalW * 0.52, 1)
  doc.text(rightLines[0], startX + totalW - 2.2, ty, { align: 'right' })

  return startY + h + 2.2
}

function drawSignatureSummaryLine(doc, recap, startX, y, totalW, style) {
  const h = 5.6
  setFill(doc, COLOR.metaBg)
  setStroke(doc, COLOR.metaBorder)
  doc.setLineWidth(0.2)
  doc.rect(startX, y, totalW, h, 'FD')
  const parts = [
    `Pengesahan Rekap BKM`,
    `PT ${sanitizePdfText(recap.company) || '-'}`,
    `Divisi ${sanitizePdfText(recap.division) || '-'}`,
    `Tanggal ${sanitizePdfText(recap.date) || '-'}`,
  ]
  const numClean = sanitizePdfText(recap.number)
  if (numClean) parts.push(`No: ${numClean}`)
  if (recap.totals && sanitizePdfText(recap.totals.hk)) parts.push(`Total HK: ${sanitizePdfText(recap.totals.hk)}`)
  if (recap.totals && sanitizePdfText(recap.totals.hi)) {
    const unit = sanitizePdfText(recap.totals.unit)
    parts.push(`Total HI: ${sanitizePdfText(recap.totals.hi)}${unit ? ' ' + unit : ''}`)
  }
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(clamp(style.metaFontPt * 0.94, 5.8, 7.2))
  setText(doc, COLOR.textDark)
  const line = formatCellWithEllipsis(doc, parts.join(' | '), totalW - 4, 1)[0]
  drawTextLinesInBox(doc, [line], startX, y, totalW, h, 'left', 2.0, style.lineH)
  return y + h + 2.4
}

function drawSignatureBlock(doc, startX, y, totalW, style) {
  const blockW = Math.min(132, totalW * 0.48)
  const bx = startX + totalW - blockW
  const colW = blockW / 3
  const headLabels = ['Disetujui Oleh', 'Diverifikasi oleh,', 'Dibuat oleh,']
  const footLabels = ['General Manager', 'Manager', 'Asisten']

  const headY = y
  const boxY = headY + style.signHeadH
  const footY = boxY + style.signBoxH

  for (let i = 0; i < 3; i++) {
    const cx = bx + i * colW
    setFill(doc, COLOR.white)
    setStroke(doc, COLOR.gridDark)
    doc.setLineWidth(0.22)
    doc.rect(cx, headY, colW, style.signHeadH, 'FD')
    doc.rect(cx, boxY, colW, style.signBoxH, 'FD')
    doc.rect(cx, footY, colW, style.signFootH, 'FD')

    doc.setFont('helvetica', 'bold')
    doc.setFontSize(clamp(style.metaFontPt * 0.94, 5.6, 7.4))
    setText(doc, COLOR.textDark)
    drawTextLinesInBox(doc, [headLabels[i]], cx, headY, colW, style.signHeadH, 'center', 0.8, style.lineH)
    drawTextLinesInBox(doc, [footLabels[i]], cx, footY, colW, style.signFootH, 'center', 0.8, style.lineH)
  }

  return footY + style.signFootH
}

function prepareRecapRows(recap, trimEmpty) {
  const opExtra = Array.isArray(recap.operationColumns) ? recap.operationColumns.map(c => sanitizePdfText(c)) : []
  const matExtra = Array.isArray(recap.materialColumns) ? recap.materialColumns.map(c => sanitizePdfText(c)) : []
  const allOps = Array.isArray(recap.operationRows) ? recap.operationRows : []
  const allMats = Array.isArray(recap.materialRows) ? recap.materialRows : []

  let ops = trimEmpty ? allOps.filter(r => !r?.isEmpty) : allOps
  let opPlaceholder = false
  if (ops.length === 0) {
    ops = [{ cells: Array(OP_BASE_HEADERS.length + opExtra.length).fill(''), isEmpty: true }]
    opPlaceholder = true
  }

  let mats = trimEmpty ? allMats.filter(r => !r?.isEmpty) : allMats
  const showMatInfoPlaceholder = trimEmpty && mats.length === 0

  return { opExtra, matExtra, ops, opPlaceholder, mats, showMatInfoPlaceholder }
}

function estimateSingleRecapHeight(doc, recap, widthsOp, widthsMat, style, layout, trimEmpty) {
  const { ops, mats, showMatInfoPlaceholder } = prepareRecapRows(recap, trimEmpty)
  const titleAndMetaH = (style.compactMode ? 5.6 : 6.5) + 0.6 + (style.compactMode ? 1.8 : 2.5) + (style.compactMode ? 4.4 : 5.0) * 2 + (style.compactMode ? 2.4 : 3.4)
  let total = titleAndMetaH + style.opFullHeaderH
  for (const row of ops) {
    total += measureRowLayout(doc, 'op', row.cells || [], widthsOp, style).height
  }
  total += Math.max(style.minRowH + 0.4, 5.4) // Operation Total row

  if (layout.showMaterialTable) {
    total += style.sectionGap + style.matFullHeaderH
    if (showMatInfoPlaceholder) {
      total += Math.max(style.minRowH + 1.2, 6.4)
    } else {
      for (const row of mats) {
        total += measureRowLayout(doc, 'mat', row.cells || [], widthsMat, style).height
      }
    }
  }
  if (layout.showSignature) {
    total += style.sectionGap + style.signTotalH
  }
  return total
}

/**
 * Renders one or more BKM recaps into an existing jsPDF instance using vector drawing
 * with strict pagination, anti-row-split, repeated navy headers, and anti-orphan rules.
 */
export function renderBkmRecapsToPdf(doc, recaps, rawLayout, options = {}) {
  const list = Array.isArray(recaps) ? recaps : []
  const metrics = computeBkmPdfMetrics(rawLayout)
  const layout = metrics.layout
  const isPortrait = layout.orientation === 'portrait'
  const orientationCode = isPortrait ? 'p' : 'l'
  const pageW = metrics.pageWidthMm
  const pageH = metrics.pageHeightMm
  const margin = layout.marginMm
  const printableW = metrics.printableWidthMm
  const contentBottomY = pageH - margin - BKM_PDF_RULES.footerReserveMm
  const availablePageH = Math.max(20, contentBottomY - margin)

  const bulkMode = Boolean(options.bulkMode)
  const trimEmpty = bulkMode ? BKM_PDF_RULES.trimEmptyRowsInBulk : Boolean(layout.hideEmptyRows)
  const isCancelled = typeof options.isCancelled === 'function' ? options.isCancelled : () => false
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null

  const pageMeta = []
  const recapPageCounts = []
  const continuationPages = []
  const repeatedHeaders = []
  let recapCountRendered = 0
  let cancelled = false

  if (list.length === 0) {
    return {
      pageCount: doc.getNumberOfPages(),
      recapCount: 0,
      recapPageCounts: [],
      continuationPages: [],
      repeatedHeaders: [],
      cancelled: false,
      pageMeta: [],
    }
  }

  for (let rIdx = 0; rIdx < list.length; rIdx++) {
    if (isCancelled()) {
      cancelled = true
      break
    }
    const recap = list[rIdx] || {}
    if (onProgress) onProgress(rIdx + 1, list.length, recap)

    const startPageForRecap = rIdx === 0 ? doc.getNumberOfPages() : (() => {
      doc.addPage([pageW, pageH], orientationCode)
      return doc.getNumberOfPages()
    })()

    const { opExtra, matExtra, ops, mats, showMatInfoPlaceholder } = prepareRecapRows(recap, trimEmpty)
    const widthsOp = computeBkmColumnWidthsMm(BKM_OP_COL_WEIGHTS, opExtra.length, printableW)
    const widthsMat = computeBkmColumnWidthsMm(BKM_MAT_COL_WEIGHTS, matExtra.length, printableW)

    // Smart auto-compact fit when estimated total height is within 100%-118% of 1 page
    const normalStyle = computeStyleProfile(layout, isPortrait, false)
    const estNormalH = estimateSingleRecapHeight(doc, recap, widthsOp, widthsMat, normalStyle, layout, trimEmpty)
    const useCompact = BKM_PDF_RULES.preventOrphanSignature
      && estNormalH > availablePageH
      && estNormalH <= availablePageH * BKM_PDF_RULES.autoCompactFitRatio
    const style = useCompact ? computeStyleProfile(layout, isPortrait, true) : normalStyle

    const registerCurrentPage = (isCont) => {
      const pNo = doc.getNumberOfPages()
      pageMeta.push({
        pageNumber: pNo,
        recapIndex: rIdx,
        recapPage: pNo - startPageForRecap + 1,
        company: sanitizePdfText(recap.company) || '-',
        division: sanitizePdfText(recap.division) || '-',
        date: sanitizePdfText(recap.date) || '-',
        number: sanitizePdfText(recap.number),
        isContinuation: isCont,
      })
      if (isCont) continuationPages.push(pNo)
      return pNo
    }

    const addContinuationPage = () => {
      doc.addPage([pageW, pageH], orientationCode)
      registerCurrentPage(true)
      return drawContinuationBanner(doc, recap, margin, margin, printableW, style)
    }

    // First page of this recap
    registerCurrentPage(false)
    let y = drawFirstPageHeader(doc, recap, margin, margin, printableW, style)

    // Measure Operation rows ahead of time for strict anti-row-split & anti-orphan-header rules
    const measuredOps = ops.map(r => measureRowLayout(doc, 'op', r.cells || [], widthsOp, style))
    const opTotalH = Math.max(style.minRowH + 0.4, 5.4)
    const firstOpNeededH = measuredOps[0].height + (measuredOps.length === 1 ? opTotalH : 0)

    if (BKM_PDF_RULES.preventOrphanHeader && y + style.opFullHeaderH + firstOpNeededH > contentBottomY) {
      y = addContinuationPage()
    }
    y = drawOperationHeader(doc, margin, y, widthsOp, opExtra, style, false)

    for (let i = 0; i < measuredOps.length; i++) {
      const m = measuredOps[i]
      if (BKM_PDF_RULES.preventRowSplit && y + m.height > contentBottomY) {
        y = addContinuationPage()
        y = drawOperationHeader(doc, margin, y, widthsOp, opExtra, style, true)
        repeatedHeaders.push({ page: doc.getNumberOfPages(), section: 'operation', recapIndex: rIdx })
      }
      y = drawDataRow(doc, 'op', margin, y, widthsOp, m, i, style)
    }

    // Operation Total row (never orphan without header)
    if (y + opTotalH > contentBottomY) {
      y = addContinuationPage()
      y = drawOperationHeader(doc, margin, y, widthsOp, opExtra, style, true)
      repeatedHeaders.push({ page: doc.getNumberOfPages(), section: 'operation', recapIndex: rIdx })
    }
    y = drawOperationTotalRow(doc, margin, y, widthsOp, recap.totals, style)

    // Material Table
    if (layout.showMaterialTable) {
      const measuredMats = showMatInfoPlaceholder
        ? []
        : mats.map(r => measureRowLayout(doc, 'mat', r.cells || [], widthsMat, style))
      const matFirstRowH = showMatInfoPlaceholder
        ? Math.max(style.minRowH + 1.2, 6.4)
        : (measuredMats[0]?.height || style.minRowH)

      const neededMatStart = style.sectionGap + style.matFullHeaderH + matFirstRowH
      if (BKM_PDF_RULES.preventOrphanHeader && y + neededMatStart > contentBottomY) {
        y = addContinuationPage()
      } else {
        y += style.sectionGap
      }

      y = drawMaterialHeader(doc, margin, y, widthsMat, matExtra, style, false)

      if (showMatInfoPlaceholder) {
        y = drawMaterialEmptyInfoRow(doc, margin, y, printableW, style)
      } else {
        for (let i = 0; i < measuredMats.length; i++) {
          const m = measuredMats[i]
          if (BKM_PDF_RULES.preventRowSplit && y + m.height > contentBottomY) {
            y = addContinuationPage()
            y = drawMaterialHeader(doc, margin, y, widthsMat, matExtra, style, true)
            repeatedHeaders.push({ page: doc.getNumberOfPages(), section: 'material', recapIndex: rIdx })
          }
          y = drawDataRow(doc, 'mat', margin, y, widthsMat, m, i, style)
        }
      }
    }

    // Signature Block (never split, never bare orphan on an empty page)
    if (layout.showSignature) {
      const gap = style.sectionGap
      let sigStyle = style
      if (y + gap + style.signTotalH > contentBottomY) {
        // Try compact signature box (11 mm) on the current page first
        const tightBoxStyle = {
          ...style,
          signBoxH: 11.0,
          signTotalH: style.signHeadH + 11.0 + style.signFootH,
        }
        if (y + Math.min(gap, 2.5) + tightBoxStyle.signTotalH <= contentBottomY) {
          y += Math.min(gap, 2.5)
          sigStyle = tightBoxStyle
        } else {
          // Move to continuation page WITH recap context summary line (never bare orphan signature)
          y = addContinuationPage()
          y = drawSignatureSummaryLine(doc, recap, margin, y, printableW, style)
        }
      } else {
        y += gap
      }
      drawSignatureBlock(doc, margin, y, printableW, sigStyle)
    }

    const endPageForRecap = doc.getNumberOfPages()
    recapPageCounts.push(endPageForRecap - startPageForRecap + 1)
    recapCountRendered++
  }

  // 2-pass footer stamp across all rendered pages
  const totalPages = doc.getNumberOfPages()
  const isBulkTotal = list.length > 1
  for (const meta of pageMeta) {
    doc.setPage(meta.pageNumber)
    const ruleY = pageH - margin - 4.2
    const textY = pageH - margin - 1.2
    setStroke(doc, COLOR.metaBorder)
    doc.setLineWidth(0.2)
    doc.line(margin, ruleY, pageW - margin, ruleY)

    const leftParts = []
    if (isBulkTotal) leftParts.push(`Rekap ${meta.recapIndex + 1}/${list.length}`)
    leftParts.push(`PT ${meta.company}`, `Divisi ${meta.division}`, `Tanggal ${meta.date}`)
    if (meta.number) leftParts.push(`No: ${meta.number}`)
    const leftText = leftParts.join(' | ')

    const rTotal = recapPageCounts[meta.recapIndex] || 1
    const rightText = isBulkTotal
      ? `Hal Rekap ${meta.recapPage}/${rTotal} | Total Hal ${meta.pageNumber}/${totalPages}`
      : `Halaman ${meta.pageNumber} / ${totalPages}`

    doc.setFont('helvetica', 'normal')
    doc.setFontSize(6.3)
    setText(doc, COLOR.textMuted)
    const leftClipped = formatCellWithEllipsis(doc, leftText, printableW * 0.62, 1)[0]
    doc.text(leftClipped, margin, textY)

    doc.setFont('helvetica', 'bold')
    doc.setFontSize(6.3)
    setText(doc, COLOR.textFooter)
    doc.text(rightText, pageW - margin, textY, { align: 'right' })
  }

  return {
    pageCount: totalPages,
    recapCount: recapCountRendered,
    recapPageCounts,
    continuationPages,
    repeatedHeaders,
    cancelled,
    pageMeta,
  }
}

/**
 * Convenience factory creating a configured jsPDF instance and rendering recaps in one call.
 */
export function buildBkmPdfDocument(JsPdfCtor, recaps, rawLayout, options = {}) {
  const layout = normalizeBkmPdfLayout(rawLayout)
  const metrics = computeBkmPdfMetrics(layout)
  const orientation = layout.orientation === 'portrait' ? 'p' : 'l'
  const shortSide = Math.min(metrics.pageWidthMm, metrics.pageHeightMm)
  const longSide = Math.max(metrics.pageWidthMm, metrics.pageHeightMm)
  const pdf = new JsPdfCtor({
    orientation,
    unit: 'mm',
    format: [shortSide, longSide],
  })
  const result = renderBkmRecapsToPdf(pdf, recaps, layout, options)
  return { pdf, ...result }
}
