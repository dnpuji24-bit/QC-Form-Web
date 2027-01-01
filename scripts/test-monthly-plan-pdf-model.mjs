import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import ExcelJS from 'exceljs'
import { jsPDF } from 'jspdf'
import {
  buildMonthlyPlanPdfSummary,
  canonicalUnitDisplay,
  formatNumberId,
  normalizeUnitKey,
  parseActualFromDailyReport,
  parsePlanFromDoc,
} from '../src/monthlyPlanPdfModel.mjs'
import { renderMonthlyPlanSemiExcelPdf } from '../src/monthlyPlanPdfBuilder.mjs'
import { buildMonthlyPlanSemiExcelWorkbook } from '../src/monthlyPlanExcelBuilder.mjs'

test('unit normalization & canonical display handle L/Liter and Kg aliases', () => {
  assert.equal(normalizeUnitKey('L'), 'liter')
  assert.equal(normalizeUnitKey('ltr.'), 'liter')
  assert.equal(normalizeUnitKey('LITER'), 'liter')
  assert.equal(canonicalUnitDisplay('L'), 'Liter')
  assert.equal(canonicalUnitDisplay('kilogram'), 'Kg')
  assert.equal(formatNumberId(787.85), '787,85')
})

test('Option B grouping builds WO subtotals, multi-material rows, and zero-material rows', () => {
  const plans = [
    parsePlanFromDoc('p1', {
      planLineId: 'L1',
      week: 'W4',
      woNumber: 'GPA_RMWD_0007',
      pid: 'JAGF-1-B-004',
      activity: 'Manual Weeding',
      description: 'Weeding',
      operationCode: '10721170',
      coaCode: '60100201',
      targetAreaHa: 20.98,
    }),
    parsePlanFromDoc('p2', {
      planLineId: 'L2',
      week: 'W4',
      woNumber: 'GPA_RFPS_0006',
      pid: 'JAGF-1-D-055',
      activity: 'First Post Emergent Herbicide',
      description: 'Post Emergent A 1',
      operationCode: '10721184',
      coaCode: '60100207',
      targetAreaHa: 15,
      materialsPreview: [
        { material: 'Flumioksazin 50%', dosePerHa: 0.56, doseUnit: 'Kg' },
        { material: 'Parakuat diklorida 135 g/l', dosePerHa: 1, doseUnit: 'L' },
      ],
    }),
    parsePlanFromDoc('p3', {
      planLineId: 'L3',
      week: 'W4',
      woNumber: 'GPA_RFPS_0006',
      pid: 'JAGF-1-D-056',
      activity: 'First Post Emergent Herbicide',
      description: 'Post Emergent A 1',
      operationCode: '10721184',
      coaCode: '60100207',
      targetAreaHa: 37,
      materialsPreview: [
        { material: 'Flumioksazin 50%', dosePerHa: 0.56, doseUnit: 'Kg' },
        { material: 'Parakuat diklorida 135 g/l', dosePerHa: 1, doseUnit: 'L' },
      ],
    }),
  ]

  const actuals = [
    parseActualFromDailyReport('a1', {
      monthlyPlanLineId: 'L2',
      woNumber: 'GPA_RFPS_0006',
      pid: 'JAGF-1-D-055',
      activity: 'First Post Emergent Herbicide',
      actualAreaHa: 15,
      areaUnit: 'Ha',
      date: '2026-12-26',
      sourceOrigin: 'BKM',
      bkmDocId: 'bkm-1',
      materials: [
        { material: 'Flumioksazin 50%', unit: 'kg', totalMaterial: 8.5 },
        { material: 'Parakuat diklorida 135 g/l', unit: 'Liter', totalMaterial: 14.5 },
      ],
    }),
  ]

  // Include raw recap for SAME bkmDocId (must NOT double count!) and a second unsynced recap
  const bkmRecaps = [
    {
      id: 'bkm-1',
      date: '2026-12-26',
      materialEntries: [
        { pid: 'JAGF-1-D-055', wo: 'GPA_RFPS_0006', name: 'Flumioksazin 50%', unit: 'Kg', hi: 8.5 },
      ],
    },
    {
      id: 'bkm-2',
      date: '2026-12-27',
      materialEntries: [
        { pid: 'JAGF-1-D-056', wo: 'GPA_RFPS_0006', name: 'Parakuat diklorida 135 g/l', unit: 'L', hi: 3.0 },
      ],
    },
  ]

  const summary = buildMonthlyPlanPdfSummary({
    plans,
    chosen: plans,
    actuals,
    bkmRecaps,
    weeks: ['W4'],
    cutoff: '2026-12-28',
  })

  assert.equal(summary.byWeek.length, 1)
  assert.equal(summary.byWeek[0].groups.length, 2)
  const rfpsGroup = summary.byWeek[0].groups[1]
  assert.equal(rfpsGroup.wo, 'GPA_RFPS_0006')
  assert.equal(rfpsGroup.target, 52)
  assert.equal(rfpsGroup.actual, 15)
  assert.equal(rfpsGroup.balance, 37)

  // Check BKM material totals (no double count on bkm-1, fallback included for bkm-2, L <-> Liter matched)
  const flumi = summary.usage.find((m) => m.name === 'Flumioksazin 50%')
  const parakuat = summary.usage.find((m) => m.name === 'Parakuat diklorida 135 g/l')
  assert.ok(flumi)
  assert.ok(parakuat)
  assert.equal(flumi.unit, 'Kg')
  assert.equal(flumi.bkmKnown, true)
  assert.equal(flumi.bkmActual, 8.5)
  assert.equal(Number(flumi.estimated.toFixed(2)), 8.4)
  assert.equal(Number(flumi.variance.toFixed(2)), -0.1)

  assert.equal(parakuat.unit, 'Liter')
  assert.equal(parakuat.bkmKnown, true)
  assert.equal(parakuat.bkmActual, 17.5) // 14.5 from bkm-1 + 3.0 from unsynced bkm-2
  assert.equal(Number(parakuat.estimated.toFixed(2)), 15)
  assert.equal(Number(parakuat.variance.toFixed(2)), -2.5)
})

test('secondary BKM daily_reports fallback & non-recipe BKM material preservation', () => {
  const plans = [
    parsePlanFromDoc('p1', {
      planLineId: 'L1',
      week: 'W4',
      woNumber: 'GPA_RSSP_0001',
      pid: 'JAGF-1-D-007',
      activity: 'Spot Spraying',
      targetAreaHa: 8,
      materialsPreview: [{ material: 'Isopropilamina glifosat 480 g/l', dosePerHa: 3.5, doseUnit: 'Liter' }],
    }),
  ]
  const actuals = [
    // BKM record missing monthlyPlanLineId, matched by WO + PID
    parseActualFromDailyReport('a-unlinked', {
      monthlyPlanLineId: '',
      woNumber: 'GPA_RSSP_0001',
      pid: 'JAGF-1-D-007',
      activity: 'Spot Spraying',
      actualAreaHa: 3.6,
      date: '2026-12-27',
      sourceOrigin: 'BKM',
      bkmDocId: 'bkm-u1',
      materials: [
        { material: 'Isopropilamina glifosat 480 g/l', unit: 'L', totalMaterial: 12.2 },
        { material: 'Adjuvant Non-Ionik', unit: 'Liter', totalMaterial: 0.5 },
      ],
    }),
  ]
  const summary = buildMonthlyPlanPdfSummary({
    plans,
    chosen: plans,
    actuals,
    weeks: ['W4'],
    cutoff: '2026-12-28',
  })
  assert.equal(summary.usage.length, 2)
  const glifosat = summary.usage.find((m) => m.name.includes('glifosat'))
  const adjuvant = summary.usage.find((m) => m.name.includes('Adjuvant'))
  assert.equal(glifosat.bkmActual, 12.2)
  assert.equal(adjuvant.bkmActual, 0.5)
  assert.equal(adjuvant.planned, 0)
  assert.equal(adjuvant.doseLabel, '—')
})

test('full realistic 81-row W4 Semi-Excel PDF renders compactly (<= 6 pages) with zero duplication', () => {
  const plans = []
  const make = (prefix, wo, activity, description, code, coa, count, baseTarget, mats) => {
    for (let i = 1; i <= count; i++) {
      plans.push(parsePlanFromDoc(`${wo}-${i}`, {
        planLineId: `${wo}-line-${i}`,
        week: 'W4',
        woNumber: wo,
        pid: `${prefix}-${String(i).padStart(3, '0')}`,
        activity,
        description,
        operationCode: code,
        coaCode: coa,
        targetAreaHa: Number((baseTarget + (i % 5) * 0.4).toFixed(2)),
        materialsPreview: mats,
      }))
    }
  }
  make('JAGF-1-B', 'GPA_RMWD_0007', 'Manual Weeding', 'Weeding', '10721170', '60100201', 4, 5.5, [])
  make('JAGF-2-J', 'GPA_PMWD_0003', 'Manual Weeding', 'Manual Weeding PC', '10617170', '60100201', 4, 5.0, [])
  make('JAGF-1-D', 'GPA_RSSP_0001', 'Spot Spraying', 'Spot Spray RC', '10721171', '60100202', 11, 3.0, [
    { material: 'Isopropilamina glifosat 480 g/l', dosePerHa: 3.5, doseUnit: 'Liter' },
  ])
  make('JAGF-2-J', 'GPA_PFPS_0003', 'First Post Emergent Herbicide', 'Post Emergent A RC', '10721184', '60100207', 2, 15.0, [
    { material: 'Ametrin 500 g/l', dosePerHa: 2.0, doseUnit: 'Liter' },
    { material: 'Diuron 80%', dosePerHa: 1.0, doseUnit: 'Kg' },
  ])
  make('JAGF-1-D', 'GPA_RFPS_0006', 'First Post Emergent Herbicide', 'Post Emergent A 1', '10721184', '60100207', 11, 11.5, [
    { material: 'Flumioksazin 50%', dosePerHa: 0.56, doseUnit: 'Kg' },
    { material: 'Parakuat diklorida 135 g/l', dosePerHa: 1.0, doseUnit: 'Liter' },
  ])
  make('JAGF-2-H', 'GPA_RFPS_0006', 'First Post Emergent Herbicide', 'Post Emergent A 1', '10721184', '60100207', 1, 10.6, [
    { material: 'Isoxaflutole 75%', dosePerHa: 0.06, doseUnit: 'Kg' },
    { material: 'Parakuat diklorida 135 g/l', dosePerHa: 1.0, doseUnit: 'Liter' },
  ])
  make('JAGF-1-E', 'GPA_PINS_0004', 'Pesticide Spraying', 'Insecticide C', '10616166', '60100101', 5, 24.5, [
    { material: 'Fipronil 50 g/l', dosePerHa: 1.4, doseUnit: 'Liter' },
  ])
  make('JAGF-3-N', 'GPA_PINS_0004', 'Pesticide Spraying', 'Insecticide A', '10616166', '60100101', 3, 28.0, [
    { material: 'Isosikloseram 200 g/l (18,1% SC)', dosePerHa: 0.7, doseUnit: 'Liter' },
  ])
  make('JAGF-1-C', 'GPA_RINS_0002', 'Pesticide Spraying', 'Insecticide A', '10616166', '60100101', 1, 62.6, [
    { material: 'Isosikloseram 200 g/l (18,1% SC)', dosePerHa: 0.7, doseUnit: 'Liter' },
  ])
  make('JAGF-2-I', 'GPA_RFPS_0006', 'First Post Emergent Herbicide', 'Post Emergent E RC', '10721184', '60100207', 19, 1.1, [
    { material: '2,4-D Dimetil amina 865 g/l', dosePerHa: 1.2, doseUnit: 'Liter' },
    { material: 'Fluroksipir-meptil 288 g/l', dosePerHa: 1.8, doseUnit: 'Liter' },
  ])
  make('JAGF-1-A', 'GPA_PRPR_0001', 'Growth Regulators Spraying', 'Rippener PC', '10620181', '60100501', 4, 0.5, [
    { material: 'Etefon 480 g/l', dosePerHa: 1.65, doseUnit: 'Liter' },
  ])
  make('JAGF-1-F', 'GPA_PRPR_0001', 'Growth Regulators Spraying', 'Rippener RC', '10723181', '60100501', 13, 0.5, [
    { material: 'Etefon 480 g/l', dosePerHa: 1.65, doseUnit: 'Liter' },
  ])
  make('JAGF-2-L', 'GPA_RRPR_0001', 'Growth Regulators Spraying', 'Rippener RC', '10723181', '60100501', 3, 0.5, [
    { material: 'Etefon 480 g/l', dosePerHa: 1.65, doseUnit: 'Liter' },
  ])

  assert.equal(plans.length, 81)
  const actuals = [
    parseActualFromDailyReport('a1', {
      monthlyPlanLineId: 'GPA_RSSP_0001-line-1',
      woNumber: 'GPA_RSSP_0001',
      pid: 'JAGF-1-D-001',
      activity: 'Spot Spraying',
      actualAreaHa: 3.4,
      date: '2026-12-26',
      sourceOrigin: 'BKM',
      bkmDocId: 'bkm-real-1',
      materials: [{ material: 'Isopropilamina glifosat 480 g/l', unit: 'Liter', totalMaterial: 12.0 }],
    }),
    parseActualFromDailyReport('a2', {
      monthlyPlanLineId: 'GPA_RFPS_0006-line-5',
      woNumber: 'GPA_RFPS_0006',
      pid: 'JAGF-1-D-005',
      activity: 'First Post Emergent Herbicide',
      actualAreaHa: 11.9,
      date: '2026-12-27',
      sourceOrigin: 'BKM',
      bkmDocId: 'bkm-real-2',
      materials: [
        { material: 'Flumioksazin 50%', unit: 'Kg', totalMaterial: 6.7 },
        { material: 'Parakuat diklorida 135 g/l', unit: 'Liter', totalMaterial: 12.0 },
      ],
    }),
  ]

  const summary = buildMonthlyPlanPdfSummary({
    plans,
    chosen: plans,
    actuals,
    weeks: ['W4'],
    cutoff: '2026-12-28',
  })
  assert.equal(summary.usage.length, 11)

  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' })
  renderMonthlyPlanSemiExcelPdf(doc, {
    monthKey: '2026-12',
    cutoff: '2026-12-28',
    weeks: ['W4'],
    summary,
  })
  const pageCount = doc.getNumberOfPages()
  assert.ok(pageCount <= 6, `Expected <= 6 pages, got ${pageCount}`)
  assert.ok(pageCount >= 3, `Expected >= 3 pages, got ${pageCount}`)

  const scratchPath = process.env.VERIFY_PDF_OUT
  if (scratchPath) {
    fs.mkdirSync(path.dirname(scratchPath), { recursive: true })
    const out = Buffer.from(doc.output('arraybuffer'))
    fs.writeFileSync(scratchPath, out)
  }
})

test('MonthlyPlanPdfReport BKM daily_reports query matches Firestore composite indexes (ASC & DESC)', () => {
  const reportSrc = fs.readFileSync(new URL('../src/MonthlyPlanPdfReport.tsx', import.meta.url), 'utf8')
  assert.match(reportSrc, /where\('sourceOrigin',\s*'==',\s*'BKM'\)[\s\S]{0,180}orderBy\('date',\s*'desc'\)/)
  assert.match(reportSrc, /function formatBkmLoadError\b/)

  const indexes = JSON.parse(fs.readFileSync(new URL('../firestore.indexes.json', import.meta.url), 'utf8'))
  const hasOrder = (order) => indexes.indexes.some((idx) =>
    idx.collectionGroup === 'daily_reports' &&
    idx.queryScope === 'COLLECTION' &&
    idx.fields.length === 2 &&
    idx.fields[0].fieldPath === 'sourceOrigin' &&
    idx.fields[0].order === 'ASCENDING' &&
    idx.fields[1].fieldPath === 'date' &&
    idx.fields[1].order === order,
  )
  assert.equal(hasOrder('DESCENDING'), true, 'Expected daily_reports (sourceOrigin ASC, date DESC) index')
  assert.equal(hasOrder('ASCENDING'), true, 'Expected daily_reports (sourceOrigin ASC, date ASC) index')
})

test('buildMonthlyPlanSemiExcelWorkbook mirrors PDF semi-Excel format for single-week and multi-week round-trips', async () => {
  const plans = [
    parsePlanFromDoc('p1', {
      monthKey: '2026-12',
      week: 'W1',
      woNumber: 'GPA_RFPS_0001',
      pid: 'JAGF-1-A-001',
      activity: 'First Post Emergent Herbicide',
      description: 'Post Emergent',
      operationCode: 'OP-1',
      coaCode: '6101',
      targetAreaHa: 10,
      componentsSnapshot: [
        { activeIngredient: 'Parakuat diklorida 135 g/l', unit: 'Liter', dosePerHa: 2 },
        { activeIngredient: 'Flumioksazin 50%', unit: 'Kg', dosePerHa: 0.5 },
      ],
    }),
    parsePlanFromDoc('p2', {
      monthKey: '2026-12',
      week: 'W2',
      woNumber: 'GPA_RFPS_0002',
      pid: 'JAGF-1-A-002',
      activity: 'Manual Weeding',
      targetAreaHa: 5,
      componentsSnapshot: [],
    }),
  ]
  const actuals = [
    parseActualFromDailyReport('a1', {
      monthlyPlanLineId: 'p1',
      woNumber: 'GPA_RFPS_0001',
      pid: 'JAGF-1-A-001',
      activity: 'First Post Emergent Herbicide',
      actualAreaHa: 6,
      date: '2026-12-05',
      sourceOrigin: 'BKM',
      bkmDocId: 'bkm-1',
      materials: [
        { material: 'Parakuat diklorida 135 g/l', unit: 'L', totalMaterial: 12.5 },
      ],
    }),
  ]

  // Single week: no weekly summary mini-table and no Section C breakdown
  const singleSummary = buildMonthlyPlanPdfSummary({
    plans,
    chosen: [plans[0]],
    actuals,
    weeks: ['W1'],
    cutoff: '2026-12-07',
  })
  const singleWb = await buildMonthlyPlanSemiExcelWorkbook({
    monthKey: '2026-12',
    cutoff: '2026-12-07',
    weeks: ['W1'],
    summary: singleSummary,
  })
  const singleBuf = await singleWb.xlsx.writeBuffer()
  const singleReloaded = new ExcelJS.Workbook()
  await singleReloaded.xlsx.load(singleBuf)
  const singleWs = singleReloaded.getWorksheet('Monthly Plan & Actual')
  assert.ok(singleWs, 'Expected Monthly Plan & Actual worksheet')
  assert.equal(singleWs.pageSetup.orientation, 'landscape')
  assert.equal(singleWs.columnCount, 11)

  const singleTexts = []
  singleWs.eachRow((row) => {
    row.eachCell((cell) => {
      if (cell.value !== null && cell.value !== undefined) singleTexts.push(String(cell.value))
    })
  })
  assert.ok(singleTexts.some((t) => t.includes('MONTHLY PLAN & ACTUAL REPORT')))
  assert.ok(singleTexts.some((t) => t.includes('TOTAL PEKERJAAN')))
  assert.ok(singleTexts.some((t) => t.includes('A. DETAIL PEKERJAAN & PEMAKAIAN BAHAN — W1')))
  assert.ok(singleTexts.some((t) => t.includes('GPA_RFPS_0001')))
  assert.ok(singleTexts.some((t) => t.includes('Subtotal GPA_RFPS_0001')))
  assert.ok(singleTexts.some((t) => t.includes('SUBTOTAL W1 (1 PID)')))
  assert.ok(singleTexts.some((t) => t.includes('B. REKAP TOTAL PEMAKAIAN BAHAN & DOSIS — W1')))
  assert.ok(singleTexts.some((t) => t.includes('Total Satuan LITER')))
  assert.ok(singleTexts.some((t) => t.includes('Catatan Perhitungan & Sumber Data:')))
  assert.equal(singleTexts.some((t) => t.includes('RINGKASAN PER WEEK')), false)
  assert.equal(singleTexts.some((t) => t.includes('C. RINCIAN PEMAKAIAN BAHAN')), false)

  // Verify vertical merge on multi-material PID row (columns A..F merged across 2 rows)
  const hasPidVerticalMerge = singleWs.model.merges.some((ref) => /^B(\d+):B(\d+)$/.test(ref))
  assert.equal(hasPidVerticalMerge, true, 'Expected vertical merge on column B for multi-material PID')

  // Multi week: includes weekly summary mini-table and Section C weekly breakdown
  const multiSummary = buildMonthlyPlanPdfSummary({
    plans,
    chosen: plans,
    actuals,
    weeks: ['W1', 'W2'],
    cutoff: '2026-12-15',
  })
  const multiWb = await buildMonthlyPlanSemiExcelWorkbook({
    monthKey: '2026-12',
    cutoff: '2026-12-15',
    weeks: ['W1', 'W2'],
    summary: multiSummary,
    bkmError: 'Partial BKM fallback warning',
  })
  const multiBuf = await multiWb.xlsx.writeBuffer()
  const multiReloaded = new ExcelJS.Workbook()
  await multiReloaded.xlsx.load(multiBuf)
  const multiWs = multiReloaded.getWorksheet('Monthly Plan & Actual')
  assert.ok(multiWs)

  const multiTexts = []
  multiWs.eachRow((row) => {
    row.eachCell((cell) => {
      if (cell.value !== null && cell.value !== undefined) multiTexts.push(String(cell.value))
    })
  })
  assert.ok(multiTexts.some((t) => t.includes('RINGKASAN PER WEEK')))
  assert.ok(multiTexts.some((t) => t.includes('C. RINCIAN PEMAKAIAN BAHAN — W1')))
  assert.ok(multiTexts.some((t) => t.includes('Partial BKM fallback warning')))
})

test('MonthlyPlanPdfReport exposes Export Excel button matching PDF and keeps mobile CSS isolated', () => {
  const reportSrc = fs.readFileSync(new URL('../src/MonthlyPlanPdfReport.tsx', import.meta.url), 'utf8')
  assert.match(reportSrc, /buildMonthlyPlanSemiExcelWorkbook/)
  assert.match(reportSrc, /↓ Export Excel/)
  assert.match(reportSrc, /↓ Export PDF/)
  assert.match(reportSrc, /monthly-pdf-export-actions/)

  const cssSrc = fs.readFileSync(new URL('../src/monthly-plan-modern.css', import.meta.url), 'utf8')
  assert.doesNotMatch(cssSrc, /@media\s*\(\s*max-width\s*:/i)
})
