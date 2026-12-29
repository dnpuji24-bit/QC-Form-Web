import assert from 'node:assert/strict'
import { test } from 'node:test'
import { jsPDF } from 'jspdf'
import {
  BKM_MAT_COL_WEIGHTS,
  BKM_OP_COL_WEIGHTS,
  BKM_PDF_RULES,
  buildBkmPdfDocument,
  computeBkmColumnWidthsMm,
  sanitizePdfText,
} from '../src/bkmPdfBuilder.mjs'
import { DEFAULT_BKM_PDF_LAYOUT } from '../src/bkmPdfLayout.mjs'

function makeSampleRecaps() {
  const longNote = 'Driver support Booster Manual · Supervisi · Monitoring pengangkutan pupuk dari gudang ke blok · HK aktual tidak lengkap (QC otomatis tidak mencatat HK) · perlu cek ulang mandor.'
  const opRow = (idx, overrides = {}) => ({
    cells: [
      String(idx + 1),
      overrides.code ?? '107241',
      overrides.desc ?? 'Top Dressing C & Support',
      overrides.pid ?? `JAGF-2-J-${String(idx + 1).padStart(3, '0')}`,
      overrides.area ?? '25,5',
      overrides.hk ?? '4',
      overrides.uom ?? 'Ha',
      overrides.target ?? '20',
      overrides.hi ?? '5',
      overrides.shi ?? '12',
      overrides.pct ?? '60%',
      overrides.wo ?? 'GPA_RFPS_0003',
      overrides.bkm ?? `BKM-18-${String(idx + 1).padStart(2, '0')}`,
      overrides.shift ?? (idx % 2 === 0 ? '1' : '2'),
      overrides.note ?? 'Selesai sesuai target harian',
      ...(overrides.extra ?? []),
    ],
    isEmpty: Boolean(overrides.isEmpty),
  })
  const blankOpRow = (idx, extraLen = 0) => ({
    cells: [String(idx + 1), ...Array(14 + extraLen).fill('')],
    isEmpty: true,
  })
  const matRow = (idx, overrides = {}) => ({
    cells: [
      String(idx + 1),
      overrides.pid ?? `JAGF-2-J-${String(idx + 1).padStart(3, '0')}`,
      overrides.code ?? `MAT-00${idx + 1}`,
      overrides.name ?? (idx % 2 === 0 ? 'Primaxone 276 SL (Herbisida)' : 'Pupuk NPK 15-15-15 Granul'),
      overrides.uom ?? (idx % 2 === 0 ? 'L' : 'Kg'),
      overrides.hi ?? '12',
      overrides.shi ?? '36',
      overrides.wo ?? 'GPA_RFPS_0003',
      overrides.bkm ?? `BKM-18-${String(idx + 1).padStart(2, '0')}`,
      overrides.note ?? 'Pengambilan YF1-2026-0091 − sesuai BKM',
      ...(overrides.extra ?? []),
    ],
    isEmpty: Boolean(overrides.isEmpty),
  })
  const blankMatRow = (idx, extraLen = 0) => ({
    cells: [String(idx + 1), ...Array(9 + extraLen).fill('')],
    isEmpty: true,
  })

  return [
    // Recap 1: 10 op rows + 3 mat rows + 7 blank mat rows
    {
      sheetTitle: 'REKAP BUKU KERJA MANDOR',
      number: 'BKM/GPA/12/001',
      company: 'GPA',
      division: 'UnM',
      date: '2026-12-18',
      inputtedByLabel: 'Budi Santoso',
      operationColumns: [],
      materialColumns: [],
      operationRows: Array.from({ length: 10 }, (_, i) => opRow(i)),
      materialRows: [
        ...Array.from({ length: 3 }, (_, i) => matRow(i)),
        ...Array.from({ length: 7 }, (_, i) => blankMatRow(i + 3)),
      ],
      totals: { hk: '40', unit: 'Ha', target: '200', hi: '50', shi: '120' },
    },
    // Recap 2: 3 op rows with ~160-char note + 7 blank ops + 1 mat row + 9 blank mats -> MUST fit on 1 page!
    {
      sheetTitle: 'REKAP BUKU KERJA MANDOR',
      number: 'BKM/GPA/12/002',
      company: 'GPA',
      division: 'UnM',
      date: '2026-12-18',
      inputtedByLabel: 'Siti Rahma',
      operationColumns: [],
      materialColumns: [],
      operationRows: [
        ...Array.from({ length: 3 }, (_, i) => opRow(i, { note: longNote })),
        ...Array.from({ length: 7 }, (_, i) => blankOpRow(i + 3)),
      ],
      materialRows: [
        matRow(0, { name: 'Urea Prill Subsidi 50kg', uom: 'Kg', hi: '250', shi: '750' }),
        ...Array.from({ length: 9 }, (_, i) => blankMatRow(i + 1)),
      ],
      totals: { hk: '12', unit: 'Ha', target: '60', hi: '15', shi: '36' },
    },
    // Recap 3: 24 op rows + 4 mat rows + 6 blank mats -> multi-page with repeated headers
    {
      sheetTitle: 'REKAP BUKU KERJA MANDOR',
      number: 'BKM/GPA/12/003',
      company: 'GPA',
      division: 'UnM',
      date: '2026-12-18',
      inputtedByLabel: 'Puji Hartono',
      operationColumns: [],
      materialColumns: [],
      operationRows: Array.from({ length: 24 }, (_, i) => opRow(i, {
        note: i % 3 === 0 ? longNote : `Baris ${i + 1} kondisi normal · shift ${i % 2 === 0 ? 1 : 2}`,
      })),
      materialRows: [
        ...Array.from({ length: 4 }, (_, i) => matRow(i, { wo: 'GPA_RFPS_0003' })),
        ...Array.from({ length: 6 }, (_, i) => blankMatRow(i + 4)),
      ],
      totals: { hk: '96', unit: 'Ha', target: '480', hi: '120', shi: '288' },
    },
    // Recap 4: 12 op rows + 2 extra op cols + 3 mat rows + 1 extra mat col
    {
      sheetTitle: 'REKAP BUKU KERJA MANDOR',
      number: 'BKM/GPA/12/004',
      company: 'MNM',
      division: 'UnM 2',
      date: '2026-12-18',
      inputtedByLabel: 'Agus Setiawan',
      operationColumns: ['Mandor', 'Cuaca'],
      materialColumns: ['No Yonyou'],
      operationRows: Array.from({ length: 12 }, (_, i) => opRow(i, {
        extra: [i % 2 === 0 ? 'Mandor A' : 'Mandor B', i % 3 === 0 ? 'Hujan ringan' : 'Cerah'],
      })),
      materialRows: Array.from({ length: 3 }, (_, i) => matRow(i, {
        extra: [`YF1-2026-01${i}`],
      })),
      totals: { hk: '48', unit: 'Ha', target: '240', hi: '60', shi: '144' },
    },
  ]
}

test('sanitizePdfText replaces non-WinAnsi glyphs with safe ASCII equivalents', () => {
  assert.equal(sanitizePdfText('Return: 10 − 3 × 2 — OK…'), 'Return: 10 - 3 x 2 - OK...')
  assert.equal(sanitizePdfText('“Shift 1” · ‘Pagi’'), '"Shift 1" - \'Pagi\'')
  assert.equal(sanitizePdfText('Baris 1\nBaris 2\t3'), 'Baris 1 Baris 2 3')
  assert.equal(sanitizePdfText('Emoji test ✅🔥'), 'Emoji test')
  assert.equal(sanitizePdfText(null), '')
})

test('computeBkmColumnWidthsMm sums exactly to printableWidthMm including extra columns', () => {
  const opWeightSum = BKM_OP_COL_WEIGHTS.reduce((a, b) => a + b, 0)
  const matWeightSum = BKM_MAT_COL_WEIGHTS.reduce((a, b) => a + b, 0)
  assert.equal(Math.round(opWeightSum * 100) / 100, 100)
  assert.equal(Math.round(matWeightSum * 100) / 100, 100)

  for (const extra of [0, 2, 8]) {
    const opWidths = computeBkmColumnWidthsMm(BKM_OP_COL_WEIGHTS, extra, 277)
    const matWidths = computeBkmColumnWidthsMm(BKM_MAT_COL_WEIGHTS, extra, 277)
    assert.equal(opWidths.length, 15 + extra)
    assert.equal(matWidths.length, 10 + extra)
    assert.ok(Math.abs(opWidths.reduce((a, b) => a + b, 0) - 277) < 1e-6)
    assert.ok(Math.abs(matWidths.reduce((a, b) => a + b, 0) - 277) < 1e-6)
    // No WO wide enough on default A4 landscape
    if (extra === 0) {
      assert.ok(opWidths[11] >= 24, `Operation No WO width should fit GPA_RFPS_0003 on 1 line, got ${opWidths[11]}`)
      assert.ok(matWidths[7] >= 28, `Material No WO width should fit GPA_RFPS_0003 on 1 line, got ${matWidths[7]}`)
      assert.ok(opWidths[14] >= 55, `Operation Keterangan width should be roomy, got ${opWidths[14]}`)
    }
  }
})

test('buildBkmPdfDocument keeps 4-recap bulk PDF neat with zero orphan signature pages and repeated headers', () => {
  assert.equal(DEFAULT_BKM_PDF_LAYOUT.hideEmptyRows, true)
  assert.equal(BKM_PDF_RULES.preventRowSplit, true)
  assert.equal(BKM_PDF_RULES.repeatHeadersOnPageBreak, true)
  assert.equal(BKM_PDF_RULES.preventOrphanSignature, true)

  const recaps = makeSampleRecaps()
  const progressCalls = []
  const res = buildBkmPdfDocument(jsPDF, recaps, DEFAULT_BKM_PDF_LAYOUT, {
    bulkMode: true,
    onProgress: (idx, total) => progressCalls.push(`${idx}/${total}`),
  })

  assert.equal(res.cancelled, false)
  assert.equal(res.recapCount, 4)
  assert.deepEqual(progressCalls, ['1/4', '2/4', '3/4', '4/4'])
  assert.equal(res.recapPageCounts.length, 4)

  // Recap 2 (3 op rows with 160-char note + 1 mat row) MUST fit neatly on 1 single page!
  assert.equal(res.recapPageCounts[1], 1, `Recap 2 must fit on 1 page without orphan signature, got ${res.recapPageCounts[1]} pages`)

  // Recap 3 (24 op rows + 4 mat rows) must span >= 2 pages and repeat headers on continuation page
  assert.ok(res.recapPageCounts[2] >= 2, `Recap 3 should paginate cleanly across multiple pages`)
  assert.ok(res.continuationPages.length >= 1, 'Multi-page recap must record continuation pages')
  assert.ok(res.repeatedHeaders.some(h => h.recapIndex === 2), 'Recap 3 continuation page must repeat table headers')

  const pdfBytes = res.pdf.output('arraybuffer')
  assert.ok(pdfBytes.byteLength > 5000, 'Generated PDF must be non-empty')
})

test('buildBkmPdfDocument supports paper sizes, orientations, toggles, single mode empty rows, and cancel', () => {
  const recaps = makeSampleRecaps()

  // Paper size & orientation checks
  const combos = [
    { paperSize: 'a4', orientation: 'landscape', w: 297, h: 210 },
    { paperSize: 'a4', orientation: 'portrait', w: 210, h: 297 },
    { paperSize: 'f4', orientation: 'landscape', w: 330, h: 215 },
    { paperSize: 'letter', orientation: 'landscape', w: 279.4, h: 215.9 },
  ]
  for (const c of combos) {
    const out = buildBkmPdfDocument(jsPDF, [recaps[0]], {
      ...DEFAULT_BKM_PDF_LAYOUT,
      paperSize: c.paperSize,
      orientation: c.orientation,
    }, { bulkMode: false })
    const pw = out.pdf.internal.pageSize.getWidth()
    const ph = out.pdf.internal.pageSize.getHeight()
    assert.ok(Math.abs(pw - c.w) < 0.5, `${c.paperSize}/${c.orientation} width expected ${c.w}, got ${pw}`)
    assert.ok(Math.abs(ph - c.h) < 0.5, `${c.paperSize}/${c.orientation} height expected ${c.h}, got ${ph}`)
  }

  // Toggle showMaterialTable: false & showSignature: false
  const stripped = buildBkmPdfDocument(jsPDF, [recaps[1]], {
    ...DEFAULT_BKM_PDF_LAYOUT,
    showMaterialTable: false,
    showSignature: false,
  }, { bulkMode: false })
  assert.equal(stripped.pageCount, 1)

  // Empty material placeholder in bulk mode
  const emptyMatRecap = {
    ...recaps[0],
    materialRows: Array.from({ length: 5 }, (_, i) => ({ cells: [String(i + 1), ...Array(9).fill('')], isEmpty: true })),
  }
  const emptyMatRes = buildBkmPdfDocument(jsPDF, [emptyMatRecap], DEFAULT_BKM_PDF_LAYOUT, { bulkMode: true })
  assert.equal(emptyMatRes.pageCount, 1)

  // Single mode with hideEmptyRows: false keeps blank rows
  const singleWithEmpty = buildBkmPdfDocument(jsPDF, [recaps[1]], {
    ...DEFAULT_BKM_PDF_LAYOUT,
    hideEmptyRows: false,
  }, { bulkMode: false })
  assert.ok(singleWithEmpty.pageCount >= 1)

  // Cancellation stops immediately
  let calls = 0
  const cancelledRes = buildBkmPdfDocument(jsPDF, recaps, DEFAULT_BKM_PDF_LAYOUT, {
    bulkMode: true,
    isCancelled: () => ++calls > 1,
  })
  assert.equal(cancelledRes.cancelled, true)
  assert.ok(cancelledRes.recapCount < recaps.length)
})
