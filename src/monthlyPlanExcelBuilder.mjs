import ExcelJS from 'exceljs'
import { formatNumberId, formatPercentId, formatWeekRange } from './monthlyPlanPdfModel.mjs'

// Palette matching src/monthlyPlanPdfBuilder.mjs (ARGB)
const ARGB = {
  emerald: 'FF1D4A3B',
  emeraldDark: 'FF14382C',
  sageBg: 'FFE6F0EC',
  sageText: 'FF123528',
  groupBg: 'FFEDF5F1',
  subtotalBg: 'FFE2EDE8',
  actualBg: 'FFECFDF5',
  actualText: 'FF065F46',
  zebraBg: 'FFF8FAFC',
  kpiBg: 'FFF4F8F6',
  white: 'FFFFFFFF',
  textDark: 'FF0F172A',
  textMuted: 'FF475569',
  textSoft: 'FF94A3B8',
  grid: 'FFCBD5E1',
  gridHeader: 'FF9FB7AC',
}

const FONT_NAME = 'Calibri'
const COL_WIDTHS = [6, 28, 14, 15, 15, 12, 34, 16, 16, 16, 17]
const TOTAL_COLS = 11

const DETAIL_HEADERS = [
  'NO',
  'PID / PADDOCK',
  'TARGET (HA)',
  'ACTUAL (HA)',
  'BALANCE (HA)',
  '%',
  'BAHAN / MATERIAL',
  'DOSIS (/HA)',
  'PLAN BAHAN',
  'EST. PAKAI',
  'AKTUAL BKM',
]

const REKAP_HEADERS = [
  'NO',
  'NAMA BAHAN / MATERIAL',
  'SATUAN',
  'DOSIS REF.',
  'LUAS PLAN (HA)',
  'LUAS ACT (HA)',
  'TOTAL PLAN BAHAN',
  'EST. TERPAKAI',
  'SISA PLAN BAHAN',
  'AKTUAL BKM',
  'SELISIH (EST-BKM)',
]

const solidFill = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } })
const thinEdge = (argb) => ({ style: 'thin', color: { argb } })
const medEdge = (argb) => ({ style: 'medium', color: { argb } })
const boxBorder = (argb = ARGB.grid) => ({
  top: thinEdge(argb),
  right: thinEdge(argb),
  bottom: thinEdge(argb),
  left: thinEdge(argb),
})

function styleRange(ws, row, c1, c2, { fill, border, font, alignment, numFmt }) {
  for (let c = c1; c <= c2; c++) {
    const cell = ws.getCell(row, c)
    if (fill) cell.fill = fill
    if (border) {
      cell.border = typeof border === 'function' ? border(c, c1, c2) : border
    }
    if (font) cell.font = font
    if (alignment) cell.alignment = alignment
    if (numFmt) cell.numFmt = numFmt
  }
}

function compactMatSummary(materialTotals, kind) {
  if (!materialTotals || !materialTotals.length) return kind === 'plan' ? 'Tanpa bahan' : '—'
  if (kind === 'plan') {
    return materialTotals
      .map((m) => {
        const shortName = String(m.name || '').split(' ')[0]
        return `${shortName}: ${formatNumberId(m.planQty)} ${m.shortUnit}`
      })
      .join(' · ')
  }
  const hasAnyBkm = materialTotals.some((m) => m.bkmKnown)
  if (!hasAnyBkm) return '—'
  return materialTotals
    .filter((m) => m.bkmKnown)
    .map((m) => `${formatNumberId(m.bkmQty)} ${m.shortUnit}`)
    .join(' / ')
}

function appendSectionBand(ws, leftText, rightText = '') {
  const row = ws.rowCount + 1
  ws.getRow(row).height = 20
  ws.mergeCells(row, 1, row, rightText ? 7 : TOTAL_COLS)
  const left = ws.getCell(row, 1)
  left.value = leftText
  styleRange(ws, row, 1, rightText ? 7 : TOTAL_COLS, {
    fill: solidFill(ARGB.emerald),
    border: { top: thinEdge(ARGB.emeraldDark), bottom: thinEdge(ARGB.emeraldDark), left: thinEdge(ARGB.emeraldDark) },
    font: { name: FONT_NAME, size: 9.5, bold: true, color: { argb: ARGB.white } },
    alignment: { horizontal: 'left', vertical: 'middle', indent: 1 },
  })
  if (rightText) {
    ws.mergeCells(row, 8, row, TOTAL_COLS)
    const right = ws.getCell(row, 8)
    right.value = rightText
    styleRange(ws, row, 8, TOTAL_COLS, {
      fill: solidFill(ARGB.emerald),
      border: { top: thinEdge(ARGB.emeraldDark), bottom: thinEdge(ARGB.emeraldDark), right: thinEdge(ARGB.emeraldDark) },
      font: { name: FONT_NAME, size: 8.5, italic: false, color: { argb: ARGB.white } },
      alignment: { horizontal: 'right', vertical: 'middle', indent: 1 },
    })
  }
  return row
}

function appendHeaderRow(ws, labels, alignments, height = 24) {
  const row = ws.rowCount + 1
  ws.getRow(row).height = height
  labels.forEach((label, idx) => {
    const col = idx + 1
    const cell = ws.getCell(row, col)
    cell.value = label
    cell.fill = solidFill(ARGB.sageBg)
    cell.font = { name: FONT_NAME, size: 8.5, bold: true, color: { argb: ARGB.sageText } }
    cell.alignment = { horizontal: alignments[idx] || 'left', vertical: 'middle', wrapText: true }
    cell.border = {
      top: thinEdge(ARGB.gridHeader),
      left: thinEdge(ARGB.gridHeader),
      right: thinEdge(ARGB.gridHeader),
      bottom: medEdge(ARGB.emerald),
    }
  })
  return row
}

function appendMaterialSummaryTable(ws, { sectionTitle, sectionRight, items, unitTotals }) {
  appendSectionBand(ws, sectionTitle, sectionRight)
  appendHeaderRow(
    ws,
    REKAP_HEADERS,
    ['center', 'left', 'center', 'right', 'right', 'right', 'right', 'right', 'right', 'right', 'right'],
    26,
  )

  if (!items.length) {
    const row = ws.rowCount + 1
    ws.getRow(row).height = 20
    ws.mergeCells(row, 1, row, TOTAL_COLS)
    ws.getCell(row, 1).value = 'Tidak ada data pemakaian bahan pada pilihan pekerjaan ini.'
    styleRange(ws, row, 1, TOTAL_COLS, {
      fill: solidFill(ARGB.white),
      border: boxBorder(ARGB.grid),
      font: { name: FONT_NAME, size: 9, color: { argb: ARGB.textMuted } },
      alignment: { horizontal: 'center', vertical: 'middle' },
    })
    return
  }

  items.forEach((m, idx) => {
    const row = ws.rowCount + 1
    const hasActivity = m.estimated > 0 || m.bkmKnown
    const fill = solidFill(hasActivity ? ARGB.actualBg : (idx % 2 === 1 ? ARGB.zebraBg : ARGB.white))
    const vals = [
      idx + 1,
      m.name,
      m.unit,
      m.doseLabel,
      m.targetHa,
      m.actualHa,
      m.planned,
      m.estimated,
      m.remainingPlan,
      m.bkmKnown ? m.bkmActual : '—',
      m.variance !== null ? m.variance : '—',
    ]
    const aligns = ['center', 'left', 'center', 'right', 'right', 'right', 'right', 'right', 'right', 'right', 'right']
    const approxLines = Math.max(1, Math.ceil(String(m.name || '').length / 36))
    ws.getRow(row).height = Math.max(18, approxLines * 14)

    vals.forEach((val, ci) => {
      const col = ci + 1
      const cell = ws.getCell(row, col)
      cell.value = val
      cell.fill = fill
      cell.border = boxBorder(ARGB.grid)
      const isHighlight = (ci === 5 && m.actualHa > 0) || (ci === 7 && m.estimated > 0) || (ci === 9 && m.bkmKnown)
      const isMuted = (ci === 5 && m.actualHa === 0) || (ci === 7 && m.estimated === 0) || ((ci === 9 || ci === 10) && !m.bkmKnown)
      cell.font = {
        name: FONT_NAME,
        size: ci === 0 ? 8.5 : 9,
        bold: ci === 1 || ci === 6 || isHighlight,
        color: { argb: isHighlight ? ARGB.actualText : (isMuted ? ARGB.textMuted : ARGB.textDark) },
      }
      cell.alignment = { horizontal: aligns[ci], vertical: 'middle', wrapText: ci === 1 }
      if (ci >= 4 && typeof val === 'number') {
        cell.numFmt = '#,##0.00'
      }
    })
  })

  for (const u of unitTotals || []) {
    const row = ws.rowCount + 1
    ws.getRow(row).height = 19
    ws.mergeCells(row, 1, row, 6)
    ws.getCell(row, 1).value = `Total Satuan ${u.unit.toUpperCase()} (${u.count} bahan)`
    styleRange(ws, row, 1, 6, {
      fill: solidFill(ARGB.subtotalBg),
      border: boxBorder(ARGB.gridHeader),
      font: { name: FONT_NAME, size: 9, bold: true, color: { argb: ARGB.sageText } },
      alignment: { horizontal: 'right', vertical: 'middle' },
    })
    const totals = [
      `${formatNumberId(u.planned)} ${u.shortUnit}`,
      `${formatNumberId(u.estimated)} ${u.shortUnit}`,
      `${formatNumberId(u.remainingPlan)} ${u.shortUnit}`,
      u.bkmKnown ? `${formatNumberId(u.bkmActual)} ${u.shortUnit}` : '—',
      u.variance !== null ? `${formatNumberId(u.variance)} ${u.shortUnit}` : '—',
    ]
    totals.forEach((val, i) => {
      const cell = ws.getCell(row, 7 + i)
      cell.value = val
      cell.fill = solidFill(ARGB.subtotalBg)
      cell.border = boxBorder(ARGB.gridHeader)
      cell.font = { name: FONT_NAME, size: 9, bold: true, color: { argb: ARGB.sageText } }
      cell.alignment = { horizontal: 'right', vertical: 'middle' }
    })
  }
}

function appendBlankRow(ws, height = 8) {
  const row = ws.rowCount + 1
  ws.getRow(row).height = height
}

export async function buildMonthlyPlanSemiExcelWorkbook({
  monthKey,
  cutoff,
  weeks,
  summary,
  bkmError = '',
  companyLabel = 'PT GLOBAL PAPUA ABADI',
  weekConfigs,
}) {
  const wb = new ExcelJS.Workbook()
  wb.creator = 'QC Form Web'
  wb.created = new Date()

  const ws = wb.addWorksheet('Monthly Plan & Actual', {
    views: [{ showGridLines: true }],
    pageSetup: {
      orientation: 'landscape',
      paperSize: 9, // A4
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      margins: { left: 0.35, right: 0.35, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 },
    },
  })

  COL_WIDTHS.forEach((width, idx) => {
    ws.getColumn(idx + 1).width = width
  })

  const weeksLabel = weeks.length === 1
    ? `${weeks[0]} (${formatWeekRange(monthKey, weeks[0], weekConfigs, true)})`
    : weeks.map((w) => `${w} (${formatWeekRange(monthKey, w, weekConfigs, true)})`).join(' · ')

  // Top Banner (Rows 1-3)
  ws.getRow(1).height = 16
  ws.getRow(2).height = 24
  ws.getRow(3).height = 17

  ws.mergeCells(1, 1, 1, 8)
  ws.getCell(1, 1).value = companyLabel
  ws.getCell(1, 1).font = { name: FONT_NAME, size: 9.5, bold: true, color: { argb: ARGB.emerald } }
  ws.getCell(1, 1).alignment = { horizontal: 'left', vertical: 'middle' }

  ws.mergeCells(2, 1, 2, 8)
  ws.getCell(2, 1).value = 'MONTHLY PLAN & ACTUAL REPORT'
  ws.getCell(2, 1).font = { name: FONT_NAME, size: 14, bold: true, color: { argb: ARGB.textDark } }
  ws.getCell(2, 1).alignment = { horizontal: 'left', vertical: 'middle' }

  ws.mergeCells(3, 1, 3, 8)
  ws.getCell(3, 1).value = `Periode: ${monthKey}  |  Cutoff Aktual: As of ${cutoff}  |  Week: ${weeksLabel}`
  ws.getCell(3, 1).font = { name: FONT_NAME, size: 9, color: { argb: ARGB.textMuted } }
  ws.getCell(3, 1).alignment = { horizontal: 'left', vertical: 'middle', wrapText: true }

  ws.mergeCells(1, 9, 1, TOTAL_COLS)
  ws.getCell(1, 9).value = 'FORMAT SEMI-EXCEL · A4-L'
  styleRange(ws, 1, 9, TOTAL_COLS, {
    fill: solidFill(ARGB.zebraBg),
    border: (c) => ({ top: thinEdge(ARGB.grid), left: c === 9 ? thinEdge(ARGB.grid) : undefined, right: c === TOTAL_COLS ? thinEdge(ARGB.grid) : undefined }),
    font: { name: FONT_NAME, size: 8.5, bold: true, color: { argb: ARGB.emerald } },
    alignment: { horizontal: 'right', vertical: 'middle' },
  })

  ws.mergeCells(2, 9, 2, TOTAL_COLS)
  ws.getCell(2, 9).value = 'Grup per No. WO & Activity'
  styleRange(ws, 2, 9, TOTAL_COLS, {
    fill: solidFill(ARGB.zebraBg),
    border: (c) => ({ left: c === 9 ? thinEdge(ARGB.grid) : undefined, right: c === TOTAL_COLS ? thinEdge(ARGB.grid) : undefined }),
    font: { name: FONT_NAME, size: 8.5, color: { argb: ARGB.textDark } },
    alignment: { horizontal: 'right', vertical: 'middle' },
  })

  ws.mergeCells(3, 9, 3, TOTAL_COLS)
  ws.getCell(3, 9).value = 'Sumber Bahan: Rekap BKM'
  styleRange(ws, 3, 9, TOTAL_COLS, {
    fill: solidFill(ARGB.zebraBg),
    border: (c) => ({ left: c === 9 ? thinEdge(ARGB.grid) : undefined, right: c === TOTAL_COLS ? thinEdge(ARGB.grid) : undefined }),
    font: { name: FONT_NAME, size: 8.5, color: { argb: ARGB.textMuted } },
    alignment: { horizontal: 'right', vertical: 'middle' },
  })

  for (let c = 1; c <= TOTAL_COLS; c++) {
    const prev = ws.getCell(3, c).border || {}
    ws.getCell(3, c).border = { ...prev, bottom: medEdge(ARGB.emerald) }
  }

  // Row 4 spacer
  appendBlankRow(ws, 8)

  // KPI Strip (Rows 5-6)
  const kpiCards = [
    { c1: 1, c2: 2, label: 'TOTAL PEKERJAAN', value: `${summary.rows.length} item`, sub: weeks.join(', '), highlight: false },
    { c1: 3, c2: 5, label: 'TARGET LUAS', value: `${formatNumberId(summary.target)} Ha`, sub: `Periode ${monthKey}`, highlight: false },
    { c1: 6, c2: 8, label: 'ACTUAL LUAS', value: `${formatNumberId(summary.actual)} Ha`, sub: formatPercentId(summary.actual, summary.target), highlight: true },
    { c1: 9, c2: 11, label: 'BALANCE (SISA)', value: `${formatNumberId(summary.balance)} Ha`, sub: 'Target - Actual', highlight: false },
  ]
  ws.getRow(5).height = 15
  ws.getRow(6).height = 24
  for (const k of kpiCards) {
    const fill = solidFill(k.highlight ? ARGB.actualBg : ARGB.kpiBg)
    const edgeColor = k.highlight ? ARGB.emerald : ARGB.gridHeader
    ws.mergeCells(5, k.c1, 5, k.c2)
    ws.getCell(5, k.c1).value = k.label
    styleRange(ws, 5, k.c1, k.c2, {
      fill,
      border: (c) => ({
        top: k.highlight ? medEdge(edgeColor) : thinEdge(edgeColor),
        left: c === k.c1 ? (k.highlight ? medEdge(edgeColor) : thinEdge(edgeColor)) : undefined,
        right: c === k.c2 ? (k.highlight ? medEdge(edgeColor) : thinEdge(edgeColor)) : undefined,
      }),
      font: { name: FONT_NAME, size: 8, bold: true, color: { argb: k.highlight ? ARGB.emerald : ARGB.textMuted } },
      alignment: { horizontal: 'left', vertical: 'bottom', indent: 1 },
    })

    ws.mergeCells(6, k.c1, 6, k.c2)
    ws.getCell(6, k.c1).value = `${k.value}  ·  ${k.sub}`
    styleRange(ws, 6, k.c1, k.c2, {
      fill,
      border: (c) => ({
        bottom: k.highlight ? medEdge(edgeColor) : thinEdge(edgeColor),
        left: c === k.c1 ? (k.highlight ? medEdge(edgeColor) : thinEdge(edgeColor)) : undefined,
        right: c === k.c2 ? (k.highlight ? medEdge(edgeColor) : thinEdge(edgeColor)) : undefined,
      }),
      font: { name: FONT_NAME, size: 11, bold: true, color: { argb: k.highlight ? ARGB.actualText : ARGB.textDark } },
      alignment: { horizontal: 'left', vertical: 'middle', indent: 1 },
    })
  }

  appendBlankRow(ws, 9)

  // Weekly Summary Mini-Table (ONLY when > 1 week is selected)
  if (weeks.length > 1) {
    appendSectionBand(ws, 'RINGKASAN PER WEEK', `${weeks.length} week dipilih`)
    const wkHeadRow = ws.rowCount + 1
    ws.getRow(wkHeadRow).height = 20
    const wkCols = [
      { c1: 1, c2: 4, label: 'WEEK / RENTANG TANGGAL', align: 'left' },
      { c1: 5, c2: 5, label: 'PEKERJAAN', align: 'center' },
      { c1: 6, c2: 7, label: 'TARGET (HA)', align: 'right' },
      { c1: 8, c2: 8, label: 'ACTUAL (HA)', align: 'right' },
      { c1: 9, c2: 10, label: 'BALANCE (HA)', align: 'right' },
      { c1: 11, c2: 11, label: 'PROGRESS', align: 'right' },
    ]
    for (const col of wkCols) {
      if (col.c2 > col.c1) ws.mergeCells(wkHeadRow, col.c1, wkHeadRow, col.c2)
      ws.getCell(wkHeadRow, col.c1).value = col.label
      styleRange(ws, wkHeadRow, col.c1, col.c2, {
        fill: solidFill(ARGB.sageBg),
        border: (c) => ({
          top: thinEdge(ARGB.gridHeader),
          bottom: medEdge(ARGB.emerald),
          left: c === col.c1 ? thinEdge(ARGB.gridHeader) : undefined,
          right: c === col.c2 ? thinEdge(ARGB.gridHeader) : undefined,
        }),
        font: { name: FONT_NAME, size: 8.5, bold: true, color: { argb: ARGB.sageText } },
        alignment: { horizontal: col.align, vertical: 'middle' },
      })
    }

    summary.byWeek.forEach((w, idx) => {
      const r = ws.rowCount + 1
      ws.getRow(r).height = 18
      const fill = solidFill(idx % 2 === 1 ? ARGB.zebraBg : ARGB.white)
      const cells = [
        { c1: 1, c2: 4, val: `${w.week}  ·  ${formatWeekRange(monthKey, w.week, weekConfigs, true)}`, align: 'left', bold: true },
        { c1: 5, c2: 5, val: `${w.items.length} PID`, align: 'center', bold: false },
        { c1: 6, c2: 7, val: w.target, align: 'right', numFmt: '#,##0.00' },
        { c1: 8, c2: 8, val: w.actual, align: 'right', numFmt: '#,##0.00', highlight: w.actual > 0 },
        { c1: 9, c2: 10, val: w.balance, align: 'right', numFmt: '#,##0.00' },
        { c1: 11, c2: 11, val: w.target > 0 ? w.actual / w.target : '—', align: 'right', numFmt: w.target > 0 ? '0.0%' : undefined },
      ]
      for (const item of cells) {
        if (item.c2 > item.c1) ws.mergeCells(r, item.c1, r, item.c2)
        const cell = ws.getCell(r, item.c1)
        cell.value = item.val
        styleRange(ws, r, item.c1, item.c2, {
          fill,
          border: (c) => ({
            top: thinEdge(ARGB.grid),
            bottom: thinEdge(ARGB.grid),
            left: c === item.c1 ? thinEdge(ARGB.grid) : undefined,
            right: c === item.c2 ? thinEdge(ARGB.grid) : undefined,
          }),
          font: {
            name: FONT_NAME,
            size: 9,
            bold: Boolean(item.bold || item.highlight),
            color: { argb: item.highlight ? ARGB.actualText : ARGB.textDark },
          },
          alignment: { horizontal: item.align, vertical: 'middle' },
          numFmt: item.numFmt,
        })
      }
    })

    appendBlankRow(ws, 9)
  }

  // Section A — Detail Pekerjaan & Pemakaian Bahan (Option B: Grouped by No. WO & Activity)
  const sectionALabel = weeks.length === 1
    ? `A. DETAIL PEKERJAAN & PEMAKAIAN BAHAN — ${weeks[0]} (${formatWeekRange(monthKey, weeks[0], weekConfigs, true)})`
    : `A. DETAIL PEKERJAAN & PEMAKAIAN BAHAN — ${monthKey}`
  appendSectionBand(ws, sectionALabel, 'Baris hijau = Actual > 0 Ha')

  let rowNo = 1
  for (const weekData of summary.byWeek) {
    if (weeks.length > 1) {
      appendSectionBand(
        ws,
        `${weekData.week}  |  ${formatWeekRange(monthKey, weekData.week, weekConfigs, true)}`,
        `${weekData.items.length} PID`,
      )
    }

    appendHeaderRow(
      ws,
      DETAIL_HEADERS,
      ['center', 'left', 'right', 'right', 'right', 'right', 'left', 'right', 'right', 'right', 'right'],
      24,
    )

    for (const group of weekData.groups) {
      // Group Banner
      const gr = ws.rowCount + 1
      ws.getRow(gr).height = 19
      const descPart = group.description && group.description !== group.activity ? ` (${group.description})` : ''
      const leftLabel = `${group.wo}  |  ${group.activity}${descPart}`
      const metaParts = []
      if (group.code) metaParts.push(`Opr: ${group.code}`)
      if (group.coa) metaParts.push(`CoA: ${group.coa}`)
      metaParts.push(`${group.items.length} PID`)

      ws.mergeCells(gr, 1, gr, 8)
      ws.getCell(gr, 1).value = leftLabel
      styleRange(ws, gr, 1, 8, {
        fill: solidFill(ARGB.groupBg),
        border: { top: medEdge(ARGB.emerald), bottom: thinEdge(ARGB.gridHeader), left: thinEdge(ARGB.gridHeader) },
        font: { name: FONT_NAME, size: 9, bold: true, color: { argb: ARGB.sageText } },
        alignment: { horizontal: 'left', vertical: 'middle', wrapText: true },
      })

      ws.mergeCells(gr, 9, gr, TOTAL_COLS)
      ws.getCell(gr, 9).value = metaParts.join('  ·  ')
      styleRange(ws, gr, 9, TOTAL_COLS, {
        fill: solidFill(ARGB.groupBg),
        border: { top: medEdge(ARGB.emerald), bottom: thinEdge(ARGB.gridHeader), right: thinEdge(ARGB.gridHeader) },
        font: { name: FONT_NAME, size: 8.5, color: { argb: ARGB.textMuted } },
        alignment: { horizontal: 'right', vertical: 'middle' },
      })

      // PID Rows (vertically merge A..F across stacked material rows)
      group.items.forEach((item, idx) => {
        const isActual = item.actual > 0
        const fill = solidFill(isActual ? ARGB.actualBg : (idx % 2 === 1 ? ARGB.zebraBg : ARGB.white))
        const matRows = item.materialRows.length ? item.materialRows : [null]
        const startRow = ws.rowCount + 1

        matRows.forEach((mr, mi) => {
          const r = ws.rowCount + 1
          const matLines = mr ? Math.max(1, Math.ceil(String(mr.name || '').length / 36)) : 1
          ws.getRow(r).height = Math.max(16.5, matLines * 13.5)

          if (mi === 0) {
            const leftVals = [
              rowNo,
              item.pid || '—',
              item.target,
              item.actual,
              item.balance,
              item.target > 0 ? item.actual / item.target : '—',
            ]
            const leftAligns = ['center', 'left', 'right', 'right', 'right', 'right']
            leftVals.forEach((val, ci) => {
              const cell = ws.getCell(r, ci + 1)
              cell.value = val
              cell.fill = fill
              cell.border = boxBorder(ARGB.grid)
              const highlight = (ci === 3 || ci === 5) && isActual
              const muted = ci === 0 || (ci >= 3 && !isActual && ci !== 4)
              cell.font = {
                name: FONT_NAME,
                size: ci === 0 ? 8.5 : 9,
                bold: ci === 1 || highlight,
                color: { argb: highlight ? ARGB.actualText : (muted ? ARGB.textMuted : ARGB.textDark) },
              }
              cell.alignment = { horizontal: leftAligns[ci], vertical: 'middle', wrapText: ci === 1 }
              if (ci >= 2 && ci <= 4) cell.numFmt = '#,##0.00'
              if (ci === 5 && typeof val === 'number') cell.numFmt = '0.0%'
            })
          } else {
            for (let ci = 1; ci <= 6; ci++) {
              const cell = ws.getCell(r, ci)
              cell.fill = fill
              cell.border = boxBorder(ARGB.grid)
            }
          }

          if (!mr) {
            for (let ci = 7; ci <= 11; ci++) {
              const cell = ws.getCell(r, ci)
              cell.value = '—'
              cell.fill = fill
              cell.border = boxBorder(ARGB.grid)
              cell.font = { name: FONT_NAME, size: 8.5, color: { argb: ARGB.textSoft } }
              cell.alignment = { horizontal: ci === 7 ? 'center' : 'right', vertical: 'middle' }
            }
          } else {
            const mVals = [
              mr.name,
              mr.dose > 0 ? `${formatNumberId(mr.dose)} ${mr.shortUnit}` : '—',
              mr.planQty > 0 ? `${formatNumberId(mr.planQty)} ${mr.shortUnit}` : '—',
              mr.estQty > 0 ? `${formatNumberId(mr.estQty)} ${mr.shortUnit}` : (mr.dose > 0 ? `0,00 ${mr.shortUnit}` : '—'),
              mr.bkmKnown ? `${formatNumberId(mr.bkmQty)} ${mr.shortUnit}` : '—',
            ]
            const mAligns = ['left', 'right', 'right', 'right', 'right']
            mVals.forEach((val, offset) => {
              const col = 7 + offset
              const cell = ws.getCell(r, col)
              cell.value = val
              cell.fill = fill
              cell.border = boxBorder(ARGB.grid)
              const isEstHit = offset === 3 && mr.estQty > 0
              const isBkmHit = offset === 4 && mr.bkmKnown
              const isMuted = (offset === 3 && mr.estQty === 0) || (offset === 4 && !mr.bkmKnown) || ((offset === 1 || offset === 2) && mr.dose === 0)
              cell.font = {
                name: FONT_NAME,
                size: 8.5,
                bold: isEstHit || isBkmHit,
                color: { argb: (isEstHit || isBkmHit) ? ARGB.actualText : (isMuted ? ARGB.textMuted : ARGB.textDark) },
              }
              cell.alignment = { horizontal: mAligns[offset], vertical: 'middle', wrapText: offset === 0 }
            })
          }
        })

        const endRow = ws.rowCount
        if (endRow > startRow) {
          for (let col = 1; col <= 6; col++) {
            ws.mergeCells(startRow, col, endRow, col)
          }
        }
        rowNo += 1
      })

      // Subtotal per WO row
      const sr = ws.rowCount + 1
      ws.getRow(sr).height = 18
      ws.mergeCells(sr, 1, sr, 2)
      ws.getCell(sr, 1).value = `Subtotal ${group.wo}`
      styleRange(ws, sr, 1, 2, {
        fill: solidFill(ARGB.subtotalBg),
        border: boxBorder(ARGB.gridHeader),
        font: { name: FONT_NAME, size: 8.5, bold: true, color: { argb: ARGB.sageText } },
        alignment: { horizontal: 'right', vertical: 'middle' },
      })
      const subNums = [
        group.target,
        group.actual,
        group.balance,
        group.target > 0 ? group.actual / group.target : '—',
      ]
      subNums.forEach((val, i) => {
        const col = 3 + i
        const cell = ws.getCell(sr, col)
        cell.value = val
        cell.fill = solidFill(ARGB.subtotalBg)
        cell.border = boxBorder(ARGB.gridHeader)
        const hl = (i === 1 || i === 3) && group.actual > 0
        cell.font = { name: FONT_NAME, size: 8.5, bold: true, color: { argb: hl ? ARGB.actualText : ARGB.sageText } }
        cell.alignment = { horizontal: 'right', vertical: 'middle' }
        if (i <= 2) cell.numFmt = '#,##0.00'
        if (i === 3 && typeof val === 'number') cell.numFmt = '0.0%'
      })
      ws.mergeCells(sr, 7, sr, 10)
      ws.getCell(sr, 7).value = `Plan: ${compactMatSummary(group.materialTotals, 'plan')}`
      styleRange(ws, sr, 7, 10, {
        fill: solidFill(ARGB.subtotalBg),
        border: boxBorder(ARGB.gridHeader),
        font: { name: FONT_NAME, size: 8, color: { argb: ARGB.sageText } },
        alignment: { horizontal: 'left', vertical: 'middle', wrapText: true },
      })
      const bkmSubCell = ws.getCell(sr, 11)
      bkmSubCell.value = compactMatSummary(group.materialTotals, 'bkm')
      bkmSubCell.fill = solidFill(ARGB.subtotalBg)
      bkmSubCell.border = boxBorder(ARGB.gridHeader)
      const hasGroupBkm = group.materialTotals.some((m) => m.bkmKnown)
      bkmSubCell.font = { name: FONT_NAME, size: 8, bold: hasGroupBkm, color: { argb: hasGroupBkm ? ARGB.actualText : ARGB.sageText } }
      bkmSubCell.alignment = { horizontal: 'right', vertical: 'middle', wrapText: true }
    }

    // Week Subtotal Dark Emerald Bar
    const wr = ws.rowCount + 1
    ws.getRow(wr).height = 20
    ws.mergeCells(wr, 1, wr, 2)
    ws.getCell(wr, 1).value = `SUBTOTAL ${weekData.week} (${weekData.items.length} PID)`
    styleRange(ws, wr, 1, 2, {
      fill: solidFill(ARGB.emerald),
      border: boxBorder(ARGB.emeraldDark),
      font: { name: FONT_NAME, size: 8.5, bold: true, color: { argb: ARGB.white } },
      alignment: { horizontal: 'right', vertical: 'middle' },
    })
    const wkNums = [
      weekData.target,
      weekData.actual,
      weekData.balance,
      weekData.target > 0 ? weekData.actual / weekData.target : '—',
    ]
    wkNums.forEach((val, i) => {
      const col = 3 + i
      const cell = ws.getCell(wr, col)
      cell.value = val
      cell.fill = solidFill(ARGB.emerald)
      cell.border = boxBorder(ARGB.emeraldDark)
      cell.font = { name: FONT_NAME, size: 8.5, bold: true, color: { argb: ARGB.white } }
      cell.alignment = { horizontal: 'right', vertical: 'middle' }
      if (i <= 2) cell.numFmt = '#,##0.00'
      if (i === 3 && typeof val === 'number') cell.numFmt = '0.0%'
    })
    ws.mergeCells(wr, 7, wr, TOTAL_COLS)
    ws.getCell(wr, 7).value = 'Total kebutuhan & pemakaian bahan BKM ditampilkan lengkap pada Rekap Total Bahan di bawah.'
    styleRange(ws, wr, 7, TOTAL_COLS, {
      fill: solidFill(ARGB.emerald),
      border: boxBorder(ARGB.emeraldDark),
      font: { name: FONT_NAME, size: 8.5, color: { argb: ARGB.white } },
      alignment: { horizontal: 'left', vertical: 'middle', indent: 1 },
    })

    appendBlankRow(ws, 9)
  }

  // Section B — Rekap Total Pemakaian Bahan & Dosis
  const recapTitle = weeks.length === 1
    ? `B. REKAP TOTAL PEMAKAIAN BAHAN & DOSIS — ${weeks[0]} (${monthKey})`
    : `B. REKAP TOTAL PEMAKAIAN BAHAN & DOSIS — ${monthKey} (${weeks.join(', ')})`
  appendMaterialSummaryTable(ws, {
    sectionTitle: recapTitle,
    sectionRight: `${summary.usage.length} jenis material · Sumber aktual: Rekap BKM`,
    items: summary.usage,
    unitTotals: summary.unitTotals,
  })
  appendBlankRow(ws, 9)

  // Section C — Weekly Material Breakdown (ONLY when > 1 week is selected)
  if (weeks.length > 1 && summary.weeklyUsage.length > 0) {
    for (const wk of summary.weeklyUsage) {
      appendMaterialSummaryTable(ws, {
        sectionTitle: `C. RINCIAN PEMAKAIAN BAHAN — ${wk.week} (${formatWeekRange(monthKey, wk.week, weekConfigs, true)})`,
        sectionRight: `${wk.items.length} jenis material`,
        items: wk.items,
        unitTotals: wk.unitTotals,
      })
      appendBlankRow(ws, 8)
    }
  }

  // Footnote Box (NO signature block, matching PDF)
  const noteLines = [
    '• Total Plan Bahan = jumlah (Target Ha x Dosis/Ha) dari pekerjaan terpilih. Est. Terpakai = jumlah (Actual Ha x Dosis/Ha). Sisa Plan Bahan = Total Plan - Est. Terpakai.',
    '• Aktual BKM bersumber dari realisasi pemakaian bahan pada Rekap BKM (daily_reports BKM & fallback Rekap BKM). Selisih = Est. Terpakai - Aktual BKM.',
    '• Nilai kosong / belum ada pencatatan bahan di Rekap BKM ditampilkan sebagai "—" (bukan nol).',
  ]
  if (bkmError) {
    noteLines.push(`• PERINGATAN: Sebagian dokumen Rekap BKM mentah tidak dapat dibaca (${bkmError}); angka BKM memakai data yang tersinkronisasi.`)
  }

  const headNoteRow = ws.rowCount + 1
  ws.getRow(headNoteRow).height = 17
  ws.mergeCells(headNoteRow, 1, headNoteRow, TOTAL_COLS)
  ws.getCell(headNoteRow, 1).value = 'Catatan Perhitungan & Sumber Data:'
  styleRange(ws, headNoteRow, 1, TOTAL_COLS, {
    fill: solidFill(ARGB.zebraBg),
    border: (c) => ({
      top: thinEdge(ARGB.grid),
      left: c === 1 ? thinEdge(ARGB.grid) : undefined,
      right: c === TOTAL_COLS ? thinEdge(ARGB.grid) : undefined,
    }),
    font: { name: FONT_NAME, size: 8.5, bold: true, color: { argb: ARGB.textDark } },
    alignment: { horizontal: 'left', vertical: 'middle', indent: 1 },
  })

  noteLines.forEach((line, idx) => {
    const r = ws.rowCount + 1
    ws.getRow(r).height = 15.5
    ws.mergeCells(r, 1, r, TOTAL_COLS)
    ws.getCell(r, 1).value = line
    const isLast = idx === noteLines.length - 1
    styleRange(ws, r, 1, TOTAL_COLS, {
      fill: solidFill(ARGB.zebraBg),
      border: (c) => ({
        bottom: isLast ? thinEdge(ARGB.grid) : undefined,
        left: c === 1 ? thinEdge(ARGB.grid) : undefined,
        right: c === TOTAL_COLS ? thinEdge(ARGB.grid) : undefined,
      }),
      font: { name: FONT_NAME, size: 8.5, color: { argb: ARGB.textMuted } },
      alignment: { horizontal: 'left', vertical: 'middle', indent: 1, wrapText: true },
    })
  })

  return wb
}
