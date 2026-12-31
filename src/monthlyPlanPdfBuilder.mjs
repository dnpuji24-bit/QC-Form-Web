import { formatNumberId, formatPercentId, formatWeekRange } from './monthlyPlanPdfModel.mjs'

const PAGE_W = 297
const PAGE_H = 210
const MARGIN_L = 9
const MARGIN_R = 9
const MARGIN_T = 10
const CONTENT_W = PAGE_W - MARGIN_L - MARGIN_R // 279 mm
const CONTENT_BOTTOM = 197

// Palette matching approved Semi-Excel preview
const COLOR = {
  emerald: [29, 74, 59],        // #1d4a3b
  emeraldDark: [20, 56, 44],    // #14382c
  sageBg: [230, 240, 236],      // #e6f0ec
  sageText: [18, 53, 40],       // #123528
  groupBg: [237, 245, 241],     // #edf5f1
  subtotalBg: [226, 237, 232],  // #e2ede8
  actualBg: [236, 253, 245],    // #ecfdf5
  actualText: [6, 95, 70],      // #065f46
  zebraBg: [248, 250, 252],     // #f8fafc
  kpiBg: [244, 248, 246],       // #f4f8f6
  white: [255, 255, 255],
  textDark: [15, 23, 42],       // #0f172a
  textMuted: [71, 85, 105],     // #475569
  textSoft: [148, 163, 184],    // #94a3b8
  grid: [203, 213, 225],        // #cbd5e1
  gridHeader: [159, 183, 172],  // #9fb7ac
}

// 11 columns summing strictly to 279 mm
const DETAIL_COLS = [
  { label: 'No', width: 9, align: 'center' },
  { label: 'PID / Paddock', width: 33, align: 'left' },
  { label: 'Target (Ha)', width: 20, align: 'right' },
  { label: 'Actual (Ha)', width: 20, align: 'right' },
  { label: 'Balance (Ha)', width: 20, align: 'right' },
  { label: '%', width: 14, align: 'right' },
  { label: 'Bahan / Material', width: 67, align: 'left' },
  { label: 'Dosis (/Ha)', width: 24, align: 'right' },
  { label: 'Plan Bahan', width: 24, align: 'right' },
  { label: 'Est. Pakai', width: 24, align: 'right' },
  { label: 'Aktual BKM', width: 24, align: 'right' },
]

// 11 columns summing strictly to 279 mm
const REKAP_COLS = [
  { label: 'No', width: 9, align: 'center' },
  { label: 'Nama Bahan / Material', width: 68, align: 'left' },
  { label: 'Satuan', width: 16, align: 'center' },
  { label: 'Dosis Ref.', width: 25, align: 'right' },
  { label: 'Luas Plan (Ha)', width: 22, align: 'right' },
  { label: 'Luas Act (Ha)', width: 22, align: 'right' },
  { label: 'Total Plan Bahan', width: 25, align: 'right' },
  { label: 'Est. Terpakai', width: 25, align: 'right' },
  { label: 'Sisa Plan Bahan', width: 23, align: 'right' },
  { label: 'Aktual BKM', width: 22, align: 'right' },
  { label: 'Selisih (Est-BKM)', width: 22, align: 'right' },
]

function setFill(doc, rgb) {
  doc.setFillColor(rgb[0], rgb[1], rgb[2])
}

function setStroke(doc, rgb) {
  doc.setDrawColor(rgb[0], rgb[1], rgb[2])
}

function setText(doc, rgb) {
  doc.setTextColor(rgb[0], rgb[1], rgb[2])
}

function drawCellText(doc, lines, x, y, w, h, align = 'left', padX = 1.4, lineH = 3.0) {
  const arr = Array.isArray(lines) ? lines : [String(lines ?? '')]
  const totalTextH = arr.length * lineH
  const baselineOffset = lineH * 0.72
  const startY = y + (h - totalTextH) / 2 + baselineOffset
  arr.forEach((line, idx) => {
    const ty = startY + idx * lineH
    if (align === 'right') {
      doc.text(line, x + w - padX, ty, { align: 'right' })
    } else if (align === 'center') {
      doc.text(line, x + w / 2, ty, { align: 'center' })
    } else {
      doc.text(line, x + padX, ty)
    }
  })
}

function drawCell(doc, { x, y, w, h, text = '', fill = null, border = COLOR.grid, textColor = COLOR.textDark, fontSize = 6.6, bold = false, align = 'left', lineH = 2.9, padX = 1.4, maxLines = 2 }) {
  if (fill) {
    setFill(doc, fill)
    doc.rect(x, y, w, h, 'FD')
  } else {
    doc.rect(x, y, w, h, 'S')
  }
  if (border) {
    setStroke(doc, border)
    doc.setLineWidth(0.18)
    doc.rect(x, y, w, h, 'S')
  }
  doc.setFont('helvetica', bold ? 'bold' : 'normal')
  doc.setFontSize(fontSize)
  setText(doc, textColor)
  const rawLines = doc.splitTextToSize(String(text ?? ''), Math.max(4, w - padX * 2))
  const lines = rawLines.slice(0, maxLines)
  drawCellText(doc, lines, x, y, w, h, align, padX, lineH)
}

function measureLines(doc, value, maxW, fontSize = 6.6, bold = false, maxLines = 2) {
  doc.setFont('helvetica', bold ? 'bold' : 'normal')
  doc.setFontSize(fontSize)
  const lines = doc.splitTextToSize(String(value ?? ''), Math.max(4, maxW))
  return lines.slice(0, maxLines)
}

function drawSectionBand(doc, y, leftText, rightText = '') {
  const h = 6.2
  setFill(doc, COLOR.emerald)
  doc.rect(MARGIN_L, y, CONTENT_W, h, 'F')
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(7.4)
  setText(doc, COLOR.white)
  doc.text(leftText, MARGIN_L + 2.4, y + 4.2)
  if (rightText) {
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(6.5)
    doc.text(rightText, MARGIN_L + CONTENT_W - 2.4, y + 4.2, { align: 'right' })
  }
  return y + h
}

function drawTableHeader(doc, y, cols, height = 7.4) {
  let x = MARGIN_L
  setStroke(doc, COLOR.gridHeader)
  doc.setLineWidth(0.22)
  for (const col of cols) {
    setFill(doc, COLOR.sageBg)
    doc.rect(x, y, col.width, height, 'FD')
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(6.2)
    setText(doc, COLOR.sageText)
    const lines = doc.splitTextToSize(col.label.toUpperCase(), Math.max(4, col.width - 2.0)).slice(0, 2)
    drawCellText(doc, lines, x, y, col.width, height, col.align, 1.0, 2.7)
    x += col.width
  }
  setStroke(doc, COLOR.emerald)
  doc.setLineWidth(0.45)
  doc.line(MARGIN_L, y + height, MARGIN_L + CONTENT_W, y + height)
  doc.setLineWidth(0.2)
  return y + height
}

function drawGroupBanner(doc, y, group, continued = false) {
  const h = 5.4
  setFill(doc, COLOR.groupBg)
  setStroke(doc, COLOR.gridHeader)
  doc.setLineWidth(0.2)
  doc.rect(MARGIN_L, y, CONTENT_W, h, 'FD')
  setStroke(doc, COLOR.emerald)
  doc.setLineWidth(0.5)
  doc.line(MARGIN_L, y, MARGIN_L + CONTENT_W, y)
  doc.setLineWidth(0.2)

  const descPart = group.description && group.description !== group.activity ? ` (${group.description})` : ''
  const leftLabel = `${group.wo}  |  ${group.activity}${descPart}${continued ? '  (lanjutan)' : ''}`
  const metaParts = []
  if (group.code) metaParts.push(`Opr: ${group.code}`)
  if (group.coa) metaParts.push(`CoA: ${group.coa}`)
  metaParts.push(`${group.items.length} PID`)
  const rightLabel = metaParts.join('  ·  ')

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(6.7)
  setText(doc, COLOR.sageText)
  const leftMaxW = 195
  const leftFitted = doc.splitTextToSize(leftLabel, leftMaxW)[0] || leftLabel
  doc.text(leftFitted, MARGIN_L + 2.2, y + 3.7)

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(6.2)
  setText(doc, COLOR.textMuted)
  doc.text(rightLabel, MARGIN_L + CONTENT_W - 2.2, y + 3.7, { align: 'right' })

  return y + h
}

function computePidHeight(doc, item) {
  const matRows = item.materialRows.length ? item.materialRows : [null]
  const lineHeights = matRows.map((mr) => {
    if (!mr) return 4.35
    const lines = measureLines(doc, mr.name, DETAIL_COLS[6].width - 2.8, 6.4, false, 2)
    return Math.max(4.35, lines.length * 2.75 + 1.55)
  })
  return {
    lineHeights,
    totalHeight: lineHeights.reduce((a, b) => a + b, 0),
  }
}

function compactMatSummary(materialTotals, kind) {
  if (!materialTotals || !materialTotals.length) return kind === 'plan' ? 'Tanpa bahan' : '—'
  if (kind === 'plan') {
    return materialTotals
      .map((m) => {
        const shortName = m.name.split(' ')[0]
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

function drawMaterialSummaryTable(doc, { startY, sectionTitle, sectionRight, items, unitTotals, ensureSpace, addNewPage }) {
  let y = startY
  if (y + 30 > CONTENT_BOTTOM) {
    y = addNewPage()
  }
  y = drawSectionBand(doc, y, sectionTitle, sectionRight)
  y = drawTableHeader(doc, y, REKAP_COLS, 7.6)

  if (!items.length) {
    drawCell(doc, {
      x: MARGIN_L,
      y,
      w: CONTENT_W,
      h: 7,
      text: 'Tidak ada data pemakaian bahan pada pilihan pekerjaan ini.',
      fill: COLOR.white,
      border: COLOR.grid,
      textColor: COLOR.textMuted,
      fontSize: 6.8,
      align: 'center',
    })
    return y + 7
  }

  items.forEach((m, idx) => {
    const nameLines = measureLines(doc, m.name, REKAP_COLS[1].width - 2.8, 6.6, true, 2)
    const h = Math.max(5.2, nameLines.length * 2.95 + 1.9)
    if (y + h > CONTENT_BOTTOM) {
      y = ensureSpace(h + 8)
      y = drawTableHeader(doc, y, REKAP_COLS, 7.6)
    }
    const hasActivity = m.estimated > 0 || m.bkmKnown
    const rowFill = hasActivity ? COLOR.actualBg : (idx % 2 === 1 ? COLOR.zebraBg : COLOR.white)
    const values = [
      String(idx + 1),
      m.name,
      m.unit,
      m.doseLabel,
      formatNumberId(m.targetHa),
      formatNumberId(m.actualHa),
      formatNumberId(m.planned),
      formatNumberId(m.estimated),
      formatNumberId(m.remainingPlan),
      m.bkmKnown ? formatNumberId(m.bkmActual) : '—',
      m.variance !== null ? formatNumberId(m.variance) : '—',
    ]
    let x = MARGIN_L
    REKAP_COLS.forEach((col, ci) => {
      const isHighlightVal = (ci === 5 && m.actualHa > 0) || (ci === 7 && m.estimated > 0) || (ci === 9 && m.bkmKnown)
      const isMutedVal = (ci === 5 && m.actualHa === 0) || (ci === 7 && m.estimated === 0) || ((ci === 9 || ci === 10) && !m.bkmKnown)
      drawCell(doc, {
        x,
        y,
        w: col.width,
        h,
        text: values[ci],
        fill: rowFill,
        border: COLOR.grid,
        textColor: isHighlightVal ? COLOR.actualText : (isMutedVal ? COLOR.textMuted : COLOR.textDark),
        fontSize: ci === 0 ? 6.2 : 6.5,
        bold: ci === 1 || ci === 6 || isHighlightVal,
        align: col.align,
        maxLines: ci === 1 ? 2 : 1,
      })
      x += col.width
    })
    y += h
  })

  // Unit total footer rows
  for (const u of unitTotals || []) {
    const h = 5.6
    if (y + h > CONTENT_BOTTOM) {
      y = ensureSpace(h + 8)
      y = drawTableHeader(doc, y, REKAP_COLS, 7.6)
    }
    const leftW = REKAP_COLS[0].width + REKAP_COLS[1].width + REKAP_COLS[2].width + REKAP_COLS[3].width + REKAP_COLS[4].width + REKAP_COLS[5].width
    drawCell(doc, {
      x: MARGIN_L,
      y,
      w: leftW,
      h,
      text: `Total Satuan ${u.unit.toUpperCase()} (${u.count} bahan)`,
      fill: COLOR.subtotalBg,
      border: COLOR.gridHeader,
      textColor: COLOR.sageText,
      fontSize: 6.5,
      bold: true,
      align: 'right',
    })
    let x = MARGIN_L + leftW
    const totalsCells = [
      `${formatNumberId(u.planned)} ${u.shortUnit}`,
      `${formatNumberId(u.estimated)} ${u.shortUnit}`,
      `${formatNumberId(u.remainingPlan)} ${u.shortUnit}`,
      u.bkmKnown ? `${formatNumberId(u.bkmActual)} ${u.shortUnit}` : '—',
      u.variance !== null ? `${formatNumberId(u.variance)} ${u.shortUnit}` : '—',
    ]
    for (let i = 0; i < 5; i++) {
      const col = REKAP_COLS[6 + i]
      drawCell(doc, {
        x,
        y,
        w: col.width,
        h,
        text: totalsCells[i],
        fill: COLOR.subtotalBg,
        border: COLOR.gridHeader,
        textColor: COLOR.sageText,
        fontSize: 6.5,
        bold: true,
        align: 'right',
      })
      x += col.width
    }
    y += h
  }

  return y
}

export function renderMonthlyPlanSemiExcelPdf(doc, {
  monthKey,
  cutoff,
  weeks,
  summary,
  bkmError = '',
  companyLabel = 'PT GLOBAL PAPUA ABADI',
  weekConfigs,
}) {
  const weeksLabel = weeks.length === 1
    ? `${weeks[0]} (${formatWeekRange(monthKey, weeks[0], weekConfigs, true)})`
    : weeks.map((w) => `${w} (${formatWeekRange(monthKey, w, weekConfigs, true)})`).join(' · ')

  let y = MARGIN_T
  const addNewPage = () => {
    doc.addPage()
    return MARGIN_T
  }
  const ensureSpace = (needed) => {
    if (y + needed > CONTENT_BOTTOM) {
      y = addNewPage()
    }
    return y
  }

  // Page 1 Top Banner
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(7.5)
  setText(doc, COLOR.emerald)
  doc.text(companyLabel, MARGIN_L, y + 3.0)

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(13.5)
  setText(doc, COLOR.textDark)
  doc.text('MONTHLY PLAN & ACTUAL REPORT', MARGIN_L, y + 8.6)

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(7.2)
  setText(doc, COLOR.textMuted)
  doc.text(`Periode: ${monthKey}  |  Cutoff Aktual: As of ${cutoff}  |  Week: ${weeksLabel}`, MARGIN_L, y + 12.8)

  // Compact badge box on top right
  const badgeW = 54
  const badgeX = MARGIN_L + CONTENT_W - badgeW
  setFill(doc, COLOR.zebraBg)
  setStroke(doc, COLOR.grid)
  doc.setLineWidth(0.22)
  doc.rect(badgeX, y, badgeW, 13.5, 'FD')
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(6.5)
  setText(doc, COLOR.emerald)
  doc.text('FORMAT SEMI-EXCEL · A4-L', badgeX + badgeW - 2.5, y + 4.3, { align: 'right' })
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(6.2)
  setText(doc, COLOR.textDark)
  doc.text('Grup per No. WO & Activity', badgeX + badgeW - 2.5, y + 8.1, { align: 'right' })
  setText(doc, COLOR.textMuted)
  doc.text('Sumber Bahan: Rekap BKM', badgeX + badgeW - 2.5, y + 11.6, { align: 'right' })

  y += 15.2
  setStroke(doc, COLOR.emerald)
  doc.setLineWidth(0.75)
  doc.line(MARGIN_L, y, MARGIN_L + CONTENT_W, y)
  doc.setLineWidth(0.2)
  y += 3.0

  // 4 Bordered KPI Summary Boxes in 1 Compact Strip
  const kpiGap = 3.0
  const kpiW = (CONTENT_W - kpiGap * 3) / 4
  const kpiH = 12.2
  const kpis = [
    { label: 'TOTAL PEKERJAAN', value: `${summary.rows.length} item`, sub: weeks.join(', '), highlight: false },
    { label: 'TARGET LUAS', value: `${formatNumberId(summary.target)} Ha`, sub: `Periode ${monthKey}`, highlight: false },
    { label: 'ACTUAL LUAS', value: `${formatNumberId(summary.actual)} Ha`, sub: formatPercentId(summary.actual, summary.target), highlight: true },
    { label: 'BALANCE (SISA)', value: `${formatNumberId(summary.balance)} Ha`, sub: 'Target - Actual', highlight: false },
  ]
  kpis.forEach((k, idx) => {
    const kx = MARGIN_L + idx * (kpiW + kpiGap)
    setFill(doc, k.highlight ? COLOR.actualBg : COLOR.kpiBg)
    setStroke(doc, k.highlight ? COLOR.emerald : COLOR.gridHeader)
    doc.setLineWidth(k.highlight ? 0.35 : 0.22)
    doc.rect(kx, y, kpiW, kpiH, 'FD')
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(5.9)
    setText(doc, k.highlight ? COLOR.emerald : COLOR.textMuted)
    doc.text(k.label, kx + 2.6, y + 3.8)

    doc.setFont('helvetica', 'bold')
    doc.setFontSize(10.0)
    setText(doc, k.highlight ? COLOR.actualText : COLOR.textDark)
    doc.text(k.value, kx + 2.6, y + 9.2)

    doc.setFont('helvetica', k.highlight ? 'bold' : 'normal')
    doc.setFontSize(6.4)
    setText(doc, k.highlight ? COLOR.actualText : COLOR.textMuted)
    doc.text(k.sub, kx + kpiW - 2.6, y + 9.2, { align: 'right' })
  })
  y += kpiH + 3.5

  // Weekly Summary Mini-Table ONLY when > 1 week is selected
  if (weeks.length > 1) {
    y = drawSectionBand(doc, y, 'RINGKASAN PER WEEK', `${weeks.length} week dipilih`)
    const wkCols = [
      { label: 'Week / Rentang Tanggal', width: 99, align: 'left' },
      { label: 'Pekerjaan', width: 32, align: 'center' },
      { label: 'Target (Ha)', width: 40, align: 'right' },
      { label: 'Actual (Ha)', width: 40, align: 'right' },
      { label: 'Balance (Ha)', width: 40, align: 'right' },
      { label: 'Progress', width: 28, align: 'right' },
    ]
    y = drawTableHeader(doc, y, wkCols, 6.4)
    summary.byWeek.forEach((w, idx) => {
      const h = 5.0
      const fill = idx % 2 === 1 ? COLOR.zebraBg : COLOR.white
      const vals = [
        `${w.week}  ·  ${formatWeekRange(monthKey, w.week, weekConfigs, true)}`,
        `${w.items.length} PID`,
        formatNumberId(w.target),
        formatNumberId(w.actual),
        formatNumberId(w.balance),
        formatPercentId(w.actual, w.target),
      ]
      let x = MARGIN_L
      wkCols.forEach((col, ci) => {
        drawCell(doc, {
          x,
          y,
          w: col.width,
          h,
          text: vals[ci],
          fill,
          border: COLOR.grid,
          textColor: ci === 3 && w.actual > 0 ? COLOR.actualText : COLOR.textDark,
          fontSize: 6.5,
          bold: ci === 0 || (ci === 3 && w.actual > 0),
          align: col.align,
        })
        x += col.width
      })
      y += h
    })
    y += 3.5
  }

  // Section A — Detail Pekerjaan & Pemakaian Bahan (Option B: Grouped by No. WO & Activity)
  const sectionALabel = weeks.length === 1
    ? `A. DETAIL PEKERJAAN & PEMAKAIAN BAHAN — ${weeks[0]} (${formatWeekRange(monthKey, weeks[0], weekConfigs, true)})`
    : `A. DETAIL PEKERJAAN & PEMAKAIAN BAHAN — ${monthKey}`
  y = drawSectionBand(doc, y, sectionALabel, 'Baris hijau = Actual > 0 Ha · Header berulang di tiap halaman')

  let rowNo = 1
  for (const weekData of summary.byWeek) {
    if (weeks.length > 1) {
      if (y + 18 > CONTENT_BOTTOM) y = addNewPage()
      y = drawSectionBand(doc, y, `${weekData.week}  |  ${formatWeekRange(monthKey, weekData.week, weekConfigs, true)}`, `${weekData.items.length} PID`)
    }
    y = drawTableHeader(doc, y, DETAIL_COLS, 7.2)

    for (let gIdx = 0; gIdx < weekData.groups.length; gIdx++) {
      const group = weekData.groups[gIdx]
      const isLastGroupOfWeek = gIdx === weekData.groups.length - 1
      const firstMeasure = group.items.length ? computePidHeight(doc, group.items[0]) : { totalHeight: 4.5 }
      const minNeeded = 5.4 + firstMeasure.totalHeight + (group.items.length === 1 ? 5.1 : 0)
      if (y + minNeeded > CONTENT_BOTTOM) {
        y = addNewPage()
        y = drawTableHeader(doc, y, DETAIL_COLS, 7.2)
      }
      y = drawGroupBanner(doc, y, group, false)

      group.items.forEach((item, idx) => {
        const { lineHeights, totalHeight } = computePidHeight(doc, item)
        const isLastItem = idx === group.items.length - 1
        const reserveAfter = isLastItem ? 5.1 + (isLastGroupOfWeek ? 5.8 : 0) : 0
        if (y + totalHeight + reserveAfter > CONTENT_BOTTOM) {
          y = addNewPage()
          y = drawTableHeader(doc, y, DETAIL_COLS, 7.2)
          y = drawGroupBanner(doc, y, group, true)
        }

        const isActual = item.actual > 0
        const rowFill = isActual ? COLOR.actualBg : (idx % 2 === 1 ? COLOR.zebraBg : COLOR.white)

        // Merged left 6 columns
        let x = MARGIN_L
        const leftVals = [
          String(rowNo),
          item.pid || '—',
          formatNumberId(item.target),
          formatNumberId(item.actual),
          formatNumberId(item.balance),
          formatPercentId(item.actual, item.target),
        ]
        for (let ci = 0; ci < 6; ci++) {
          const col = DETAIL_COLS[ci]
          drawCell(doc, {
            x,
            y,
            w: col.width,
            h: totalHeight,
            text: leftVals[ci],
            fill: rowFill,
            border: COLOR.grid,
            textColor: (ci === 3 || ci === 5) && isActual
              ? COLOR.actualText
              : (ci === 0 || (ci >= 3 && !isActual && ci !== 4) ? COLOR.textMuted : COLOR.textDark),
            fontSize: ci === 0 ? 6.0 : 6.4,
            bold: ci === 1 || ((ci === 3 || ci === 5) && isActual),
            align: col.align,
            maxLines: ci === 1 ? 2 : 1,
          })
          x += col.width
        }

        // Right 5 stacked material columns
        const matStartX = x
        const matRows = item.materialRows.length ? item.materialRows : [null]
        let my = y
        matRows.forEach((mr, mi) => {
          const mh = lineHeights[mi]
          let mx = matStartX
          if (!mr) {
            for (let ci = 6; ci < 11; ci++) {
              const col = DETAIL_COLS[ci]
              drawCell(doc, {
                x: mx,
                y: my,
                w: col.width,
                h: mh,
                text: '—',
                fill: rowFill,
                border: COLOR.grid,
                textColor: COLOR.textSoft,
                fontSize: 6.2,
                align: ci === 6 ? 'center' : 'right',
              })
              mx += col.width
            }
          } else {
            const mVals = [
              mr.name,
              mr.dose > 0 ? `${formatNumberId(mr.dose)} ${mr.shortUnit}` : '—',
              mr.planQty > 0 ? `${formatNumberId(mr.planQty)} ${mr.shortUnit}` : '—',
              mr.estQty > 0 ? `${formatNumberId(mr.estQty)} ${mr.shortUnit}` : (mr.dose > 0 ? `0,00 ${mr.shortUnit}` : '—'),
              mr.bkmKnown ? `${formatNumberId(mr.bkmQty)} ${mr.shortUnit}` : '—',
            ]
            for (let ci = 6; ci < 11; ci++) {
              const col = DETAIL_COLS[ci]
              const isEstHit = ci === 9 && mr.estQty > 0
              const isBkmHit = ci === 10 && mr.bkmKnown
              const isMuted = (ci === 9 && mr.estQty === 0) || (ci === 10 && !mr.bkmKnown) || ((ci === 7 || ci === 8) && mr.dose === 0)
              drawCell(doc, {
                x: mx,
                y: my,
                w: col.width,
                h: mh,
                text: mVals[ci - 6],
                fill: rowFill,
                border: COLOR.grid,
                textColor: (isEstHit || isBkmHit) ? COLOR.actualText : (isMuted ? COLOR.textMuted : COLOR.textDark),
                fontSize: 6.3,
                bold: isEstHit || isBkmHit,
                align: col.align,
                maxLines: ci === 6 ? 2 : 1,
                lineH: 2.8,
              })
              mx += col.width
            }
          }
          my += mh
        })

        y += totalHeight
        rowNo += 1
      })

      // Subtotal per WO row
      const subH = 5.1
      if (y + subH > CONTENT_BOTTOM) {
        y = addNewPage()
        y = drawTableHeader(doc, y, DETAIL_COLS, 7.2)
      }
      const lblW = DETAIL_COLS[0].width + DETAIL_COLS[1].width
      drawCell(doc, {
        x: MARGIN_L,
        y,
        w: lblW,
        h: subH,
        text: `Subtotal ${group.wo}`,
        fill: COLOR.subtotalBg,
        border: COLOR.gridHeader,
        textColor: COLOR.sageText,
        fontSize: 6.1,
        bold: true,
        align: 'right',
        maxLines: 1,
      })
      let sx = MARGIN_L + lblW
      const subNums = [
        formatNumberId(group.target),
        formatNumberId(group.actual),
        formatNumberId(group.balance),
        formatPercentId(group.actual, group.target),
      ]
      for (let ci = 2; ci < 6; ci++) {
        const col = DETAIL_COLS[ci]
        drawCell(doc, {
          x: sx,
          y,
          w: col.width,
          h: subH,
          text: subNums[ci - 2],
          fill: COLOR.subtotalBg,
          border: COLOR.gridHeader,
          textColor: (ci === 3 || ci === 5) && group.actual > 0 ? COLOR.actualText : COLOR.sageText,
          fontSize: 6.2,
          bold: true,
          align: 'right',
        })
        sx += col.width
      }
      const planSpanW = DETAIL_COLS[6].width + DETAIL_COLS[7].width + DETAIL_COLS[8].width + DETAIL_COLS[9].width
      drawCell(doc, {
        x: sx,
        y,
        w: planSpanW,
        h: subH,
        text: `Plan: ${compactMatSummary(group.materialTotals, 'plan')}`,
        fill: COLOR.subtotalBg,
        border: COLOR.gridHeader,
        textColor: COLOR.sageText,
        fontSize: 5.9,
        bold: false,
        align: 'left',
        maxLines: 1,
      })
      sx += planSpanW
      drawCell(doc, {
        x: sx,
        y,
        w: DETAIL_COLS[10].width,
        h: subH,
        text: compactMatSummary(group.materialTotals, 'bkm'),
        fill: COLOR.subtotalBg,
        border: COLOR.gridHeader,
        textColor: group.materialTotals.some((m) => m.bkmKnown) ? COLOR.actualText : COLOR.sageText,
        fontSize: 5.9,
        bold: group.materialTotals.some((m) => m.bkmKnown),
        align: 'right',
        maxLines: 1,
      })
      y += subH
    }

    // Week subtotal dark emerald bar
    const wkSubH = 5.8
    if (y + wkSubH > CONTENT_BOTTOM) {
      y = addNewPage()
    }
    const wkLblW = DETAIL_COLS[0].width + DETAIL_COLS[1].width
    drawCell(doc, {
      x: MARGIN_L,
      y,
      w: wkLblW,
      h: wkSubH,
      text: `SUBTOTAL ${weekData.week} (${weekData.items.length} PID)`,
      fill: COLOR.emerald,
      border: COLOR.emeraldDark,
      textColor: COLOR.white,
      fontSize: 6.3,
      bold: true,
      align: 'right',
    })
    let wx = MARGIN_L + wkLblW
    const wkNums = [
      formatNumberId(weekData.target),
      formatNumberId(weekData.actual),
      formatNumberId(weekData.balance),
      formatPercentId(weekData.actual, weekData.target),
    ]
    for (let ci = 2; ci < 6; ci++) {
      const col = DETAIL_COLS[ci]
      drawCell(doc, {
        x: wx,
        y,
        w: col.width,
        h: wkSubH,
        text: wkNums[ci - 2],
        fill: COLOR.emerald,
        border: COLOR.emeraldDark,
        textColor: COLOR.white,
        fontSize: 6.4,
        bold: true,
        align: 'right',
      })
      wx += col.width
    }
    const noteW = CONTENT_W - (wx - MARGIN_L)
    drawCell(doc, {
      x: wx,
      y,
      w: noteW,
      h: wkSubH,
      text: 'Total kebutuhan & pemakaian bahan BKM ditampilkan lengkap pada Rekap Total Bahan di bawah.',
      fill: COLOR.emerald,
      border: COLOR.emeraldDark,
      textColor: COLOR.white,
      fontSize: 6.1,
      bold: false,
      align: 'left',
    })
    y += wkSubH + 4.0
  }

  // Section B — Rekap Total Pemakaian Bahan & Dosis (never duplicated when 1 week selected!)
  if (y + 52 > CONTENT_BOTTOM) {
    y = addNewPage()
  }
  const recapTitle = weeks.length === 1
    ? `B. REKAP TOTAL PEMAKAIAN BAHAN & DOSIS — ${weeks[0]} (${monthKey})`
    : `B. REKAP TOTAL PEMAKAIAN BAHAN & DOSIS — ${monthKey} (${weeks.join(', ')})`
  y = drawMaterialSummaryTable(doc, {
    startY: y,
    sectionTitle: recapTitle,
    sectionRight: `${summary.usage.length} jenis material · Sumber aktual: Rekap BKM`,
    items: summary.usage,
    unitTotals: summary.unitTotals,
    ensureSpace,
    addNewPage,
  })
  y += 3.5

  // Only show separate weekly material breakdown when MORE than 1 week is selected
  if (weeks.length > 1 && summary.weeklyUsage.length > 0) {
    for (const wk of summary.weeklyUsage) {
      if (y + 38 > CONTENT_BOTTOM) y = addNewPage()
      y = drawMaterialSummaryTable(doc, {
        startY: y,
        sectionTitle: `C. RINCIAN PEMAKAIAN BAHAN — ${wk.week} (${formatWeekRange(monthKey, wk.week, weekConfigs, true)})`,
        sectionRight: `${wk.items.length} jenis material`,
        items: wk.items,
        unitTotals: wk.unitTotals,
        ensureSpace,
        addNewPage,
      })
      y += 3.0
    }
  }

  // Compact Footnote Box (always stays on same page as summary when possible; NO signature block!)
  const noteLines = [
    '• Total Plan Bahan = jumlah (Target Ha x Dosis/Ha) dari pekerjaan terpilih. Est. Terpakai = jumlah (Actual Ha x Dosis/Ha). Sisa Plan Bahan = Total Plan - Est. Terpakai.',
    '• Aktual BKM bersumber dari realisasi pemakaian bahan pada Rekap BKM (daily_reports BKM & fallback Rekap BKM). Selisih = Est. Terpakai - Aktual BKM.',
    '• Nilai kosong / belum ada pencatatan bahan di Rekap BKM ditampilkan sebagai "—" (bukan nol).',
  ]
  if (bkmError) {
    noteLines.push(`• PERINGATAN: Sebagian dokumen Rekap BKM mentah tidak dapat dibaca (${bkmError}); angka BKM memakai data yang tersinkronisasi.`)
  }
  const noteH = noteLines.length * 3.4 + 6.5
  if (y + noteH > CONTENT_BOTTOM) {
    y = addNewPage()
  }
  setFill(doc, COLOR.zebraBg)
  setStroke(doc, COLOR.grid)
  doc.setLineWidth(0.2)
  doc.rect(MARGIN_L, y, CONTENT_W, noteH, 'FD')
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(6.4)
  setText(doc, COLOR.textDark)
  doc.text('Catatan Perhitungan & Sumber Data:', MARGIN_L + 2.5, y + 4.0)
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(6.0)
  setText(doc, COLOR.textMuted)
  noteLines.forEach((line, idx) => {
    doc.text(line, MARGIN_L + 2.5, y + 7.4 + idx * 3.4)
  })

  // Running Footer across all pages
  const totalPages = doc.getNumberOfPages()
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i)
    setStroke(doc, COLOR.grid)
    doc.setLineWidth(0.2)
    doc.line(MARGIN_L, PAGE_H - 9.5, MARGIN_L + CONTENT_W, PAGE_H - 9.5)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(6.4)
    setText(doc, COLOR.textMuted)
    doc.text(`${companyLabel}  |  Monthly Plan & Actual Report  |  As of ${cutoff}`, MARGIN_L, PAGE_H - 5.8)
    doc.setFont('helvetica', 'bold')
    doc.text(`Periode ${monthKey}  |  ${weeks.join(', ')}  |  Halaman ${i} / ${totalPages}`, MARGIN_L + CONTENT_W, PAGE_H - 5.8, { align: 'right' })
  }
}
