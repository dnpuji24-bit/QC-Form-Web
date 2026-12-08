/**
 * Pure runtime core for Bidirectional Excel Exchange (PRD: Ekspor = Impor & Penjaga Kesamaan Format).
 * Zero browser/Firebase dependencies so both Vite app and Node automated format-guard tests run identically.
 */
import * as XLSX from 'xlsx'
import { formatWitTimestamp } from './witTime.mjs'

const META_SHEET = '_META'
const GUIDE_SHEET = 'Panduan_Contoh'

function cleanStr(value) {
  return value === null || value === undefined ? '' : String(value).trim()
}

function parseStrictNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  const raw = cleanStr(value)
  if (!raw) return null
  if (!/^-?\d+(\.\d+)?$/.test(raw)) return null
  const n = Number(raw)
  return Number.isFinite(n) ? n : null
}

function parseWitDate(value) {
  const raw = cleanStr(value)
  if (!raw) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw
  return null
}

function formatCellValue(col, value) {
  if (value === null || value === undefined || value === '') return ''
  if (col.type === 'number') {
    const n = Number(value)
    return Number.isFinite(n) ? n : ''
  }
  if (col.type === 'boolean') {
    return value === true || String(value).toUpperCase() === 'AKTIF' || String(value).toUpperCase() === 'TRUE'
      ? 'AKTIF'
      : 'NONAKTIF'
  }
  return String(value).trim()
}

export function buildPageWorkbook(schema, rows, includeGuide = true) {
  const wb = XLSX.utils.book_new()
  const headers = schema.columns.map(c => c.header)
  const dataMatrix = rows.map(row => schema.columns.map(col => formatCellValue(col, row[col.key])))
  const dataSheet = XLSX.utils.aoa_to_sheet([headers, ...dataMatrix])
  XLSX.utils.book_append_sheet(wb, dataSheet, schema.sheetName)

  const metaRows = [
    ['key', 'value'],
    ['pageKey', schema.pageKey],
    ['pageTitle', schema.pageTitle],
    ['formatVersion', schema.formatVersion],
    ['timezone', 'Asia/Jayapura'],
    ['exportedAtWit', formatWitTimestamp(Date.now())],
  ]
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(metaRows), META_SHEET)

  if (includeGuide) {
    const guideRows = [
      ['Kolom', 'Tipe', 'Wajib', 'Contoh', 'Nilai Sah / Catatan'],
      ...schema.columns.map(col => [
        col.header,
        col.type === 'date_wit'
          ? 'Tanggal WIT (YYYY-MM-DD)'
          : col.type === 'number'
            ? 'Angka (desimal titik .)'
            : col.type === 'boolean'
              ? 'AKTIF / NONAKTIF'
              : col.type === 'choice'
                ? 'Pilihan'
                : 'Teks',
        col.required ? 'Ya' : 'Opsional',
        col.example,
        [col.choices?.length ? `Pilihan: ${col.choices.join(', ')}` : '', col.note || ''].filter(Boolean).join(' · '),
      ]),
    ]
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(guideRows), GUIDE_SHEET)
  }

  return wb
}

export function validateImportWorkbook(buffer, schema) {
  const errors = []
  const rowIssues = []
  const validRows = []

  const wb = XLSX.read(buffer, { type: 'array', raw: true })
  const metaSheet = wb.Sheets[META_SHEET]
  let detectedVersion = ''
  let detectedPage = ''

  if (!metaSheet) {
    errors.push(
      `Berkas tidak memiliki penanda format (${META_SHEET}). Unduh templat terbaru atau hasil ekspor resmi dari halaman "${schema.pageTitle}" lalu isi tanpa menghapus sheet ${META_SHEET}.`,
    )
  } else {
    const metaRows = XLSX.utils.sheet_to_json(metaSheet, { defval: '' })
    const metaMap = new Map(metaRows.map(r => [cleanStr(r.key), cleanStr(r.value)]))
    detectedVersion = metaMap.get('formatVersion') || ''
    detectedPage = metaMap.get('pageKey') || ''
    if (detectedPage !== schema.pageKey) {
      errors.push(
        `Berkas ini berasal dari halaman "${detectedPage || 'tidak dikenal'}", bukan "${schema.pageKey}" (${schema.pageTitle}). Unggah berkas di halaman yang sesuai atau unduh templat dari halaman ini.`,
      )
    }
    if (detectedVersion !== schema.formatVersion) {
      errors.push(
        `Versi format berkas (${detectedVersion || 'kosong'}) tidak cocok dengan versi aktif (${schema.formatVersion}). Unduh templat / ekspor terbaru dari halaman "${schema.pageTitle}" dan salin datanya ke sana.`,
      )
    }
  }

  const dataSheet = wb.Sheets[schema.sheetName] || wb.Sheets[wb.SheetNames[0]]
  if (!dataSheet) {
    errors.push(`Sheet data "${schema.sheetName}" tidak ditemukan di dalam berkas.`)
    return { ok: false, errors, rowIssues, validRows, totalRows: 0, formatVersion: detectedVersion, pageKey: detectedPage }
  }

  const aoa = XLSX.utils.sheet_to_json(dataSheet, { header: 1, defval: '', raw: true })
  const headerRow = (aoa[0] || []).map(cleanStr).filter(Boolean)
  const expectedHeaders = schema.columns.map(c => c.header)
  const expectedSet = new Set(expectedHeaders)

  const unknownCols = headerRow.filter(h => !expectedSet.has(h))
  if (unknownCols.length) {
    errors.push(
      `Ditemukan kolom tak dikenal: ${unknownCols.join(', ')}. Kolom yang seharusnya ada: ${expectedHeaders.join(', ')}.`,
    )
  }

  const missingCols = schema.columns.filter(c => c.required && !headerRow.includes(c.header)).map(c => c.header)
  if (missingCols.length) {
    errors.push(
      `Kolom wajib tidak ditemukan: ${missingCols.join(', ')}. Pastikan nama kolom wajib sama dengan templat / hasil ekspor.`,
    )
  }

  if (errors.length) {
    return {
      ok: false,
      errors,
      rowIssues,
      validRows,
      totalRows: Math.max(0, aoa.length - 1),
      formatVersion: detectedVersion,
      pageKey: detectedPage,
    }
  }

  const headerIndex = new Map()
  ;(aoa[0] || []).forEach((cell, idx) => {
    const name = cleanStr(cell)
    if (name) headerIndex.set(name, idx)
  })

  let totalRows = 0
  for (let i = 1; i < aoa.length; i++) {
    const rawRow = aoa[i] || []
    const isEmpty = rawRow.every(cell => cleanStr(cell) === '')
    if (isEmpty) continue
    totalRows += 1
    const rowNumber = i + 1
    const parsed = {}
    let rowFailed = false

    for (const col of schema.columns) {
      const idx = headerIndex.get(col.header) ?? -1
      const rawVal = idx >= 0 ? rawRow[idx] : ''
      const strVal = cleanStr(rawVal)

      if (col.required && !strVal) {
        rowIssues.push({ rowNumber, column: col.header, message: `Kolom "${col.header}" wajib diisi.` })
        rowFailed = true
        continue
      }

      if (!strVal) {
        parsed[col.key] = col.type === 'number' ? 0 : col.type === 'boolean' ? false : ''
        continue
      }

      if (col.type === 'number') {
        const n = parseStrictNumber(rawVal)
        if (n === null) {
          rowIssues.push({
            rowNumber,
            column: col.header,
            message: `Nilai "${strVal}" bukan angka valid (gunakan titik "." sebagai pemisah desimal).`,
          })
          rowFailed = true
        } else {
          parsed[col.key] = n
        }
      } else if (col.type === 'date_wit') {
        const dt = parseWitDate(rawVal)
        if (!dt) {
          rowIssues.push({
            rowNumber,
            column: col.header,
            message: `Tanggal "${strVal}" harus berformat YYYY-MM-DD (WIT).`,
          })
          rowFailed = true
        } else {
          parsed[col.key] = dt
        }
      } else if (col.type === 'boolean') {
        const upper = strVal.toUpperCase()
        if (['AKTIF', 'ACTIVE', 'TRUE', 'YA', '1'].includes(upper)) parsed[col.key] = true
        else if (['NONAKTIF', 'INACTIVE', 'FALSE', 'TIDAK', '0'].includes(upper)) parsed[col.key] = false
        else {
          rowIssues.push({
            rowNumber,
            column: col.header,
            message: `Status "${strVal}" harus AKTIF atau NONAKTIF.`,
          })
          rowFailed = true
        }
      } else if (col.type === 'choice' && col.choices?.length) {
        if (!col.choices.includes(strVal)) {
          rowIssues.push({
            rowNumber,
            column: col.header,
            message: `Nilai "${strVal}" tidak sah. Pilihan yang diizinkan: ${col.choices.join(', ')}.`,
          })
          rowFailed = true
        } else {
          parsed[col.key] = strVal
        }
      } else {
        parsed[col.key] = strVal
      }
    }

    if (!rowFailed) validRows.push(parsed)
  }

  return {
    ok: errors.length === 0 && rowIssues.length === 0,
    errors,
    rowIssues,
    validRows,
    totalRows,
    formatVersion: detectedVersion,
    pageKey: detectedPage,
  }
}

export function assertSchemaRoundTrip(schema, sampleRows) {
  const rows =
    sampleRows && sampleRows.length
      ? sampleRows
      : [Object.fromEntries(schema.columns.map(c => [c.key, c.example]))]
  const wb = buildPageWorkbook(schema, rows, true)
  const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' })
  return validateImportWorkbook(buf, schema)
}

export const SCHEMA_MASTER_PADDOCK = {
  pageKey: 'master_paddock',
  pageTitle: 'Master Paddock',
  formatVersion: 'v1',
  sheetName: 'Master_Paddock',
  filePrefix: 'Master_Paddock',
  columns: [
    { key: 'pid', header: 'kode_paddock', type: 'string', required: true, example: 'GPA-A01', note: 'Kode unik paddock (PID)' },
    { key: 'companyCode', header: 'company', type: 'string', required: true, example: 'GPA' },
    { key: 'farm', header: 'farm', type: 'string', example: 'Farm 1' },
    { key: 'block', header: 'blok', type: 'string', required: true, example: 'A' },
    { key: 'paddock', header: 'nama', type: 'string', example: 'A01' },
    { key: 'areaPlantedHa', header: 'luas', type: 'number', required: true, example: 12.5, note: 'Luas dalam Ha' },
    { key: 'variety', header: 'varietas', type: 'string', example: 'PS-881' },
    { key: 'currentStage', header: 'stage', type: 'string', example: 'PC' },
    { key: 'active', header: 'status', type: 'boolean', required: true, example: 'AKTIF' },
  ],
}

export const SCHEMA_MASTER_RESOURCE = {
  pageKey: 'master_resource',
  pageTitle: 'Master Resource',
  formatVersion: 'v1',
  sheetName: 'Master_Resource',
  filePrefix: 'Master_Resource',
  columns: [
    { key: 'kind', header: 'jenis', type: 'string', required: true, example: 'unit' },
    { key: 'name', header: 'nama', type: 'string', required: true, example: 'Boom Sprayer' },
    { key: 'parentUnitName', header: 'unit_induk', type: 'string', example: 'Tractor' },
    { key: 'brand', header: 'brand', type: 'string', example: 'John Deere' },
    { key: 'model', header: 'model', type: 'string', example: '6120M' },
    { key: 'implement', header: 'implement', type: 'string', example: 'Boom Sprayer' },
    { key: 'active', header: 'status', type: 'boolean', required: true, example: 'AKTIF' },
  ],
}

export const SCHEMA_MASTER_KARYAWAN = {
  pageKey: 'master_karyawan',
  pageTitle: 'Master Karyawan',
  formatVersion: 'v1',
  sheetName: 'Master_Karyawan',
  filePrefix: 'Master_Karyawan',
  columns: [
    { key: 'employeeId', header: 'nik', type: 'string', required: true, example: 'EMP-001' },
    { key: 'fullName', header: 'nama', type: 'string', required: true, example: 'Budi Santoso' },
    { key: 'jobTitle', header: 'jabatan', type: 'string', example: 'Mandor Spraying' },
    { key: 'supervisorEmployeeId', header: 'atasan_nik', type: 'string', example: 'EMP-000' },
    { key: 'supervisorName', header: 'nama_atasan', type: 'string', example: 'Andi Wijaya' },
    { key: 'unitCode', header: 'kode_unit', type: 'string', example: 'TR-01' },
    { key: 'front', header: 'front', type: 'string', example: 'F1' },
    { key: 'shift', header: 'shift', type: 'string', example: '1' },
    { key: 'reserveStatus', header: 'status', type: 'string', example: 'AKTIF' },
  ],
}

export const SCHEMA_COMPANY_PREFIX = {
  pageKey: 'company_prefix',
  pageTitle: 'Company & Prefix',
  formatVersion: 'v1',
  sheetName: 'Company_Prefix',
  filePrefix: 'Company_Prefix',
  columns: [
    { key: 'code', header: 'kode_perusahaan', type: 'string', required: true, example: 'GPA' },
    { key: 'name', header: 'nama_perusahaan', type: 'string', required: true, example: 'PT Global Papua Abadi' },
    { key: 'prefixesText', header: 'prefix', type: 'string', required: true, example: 'GPA, JAGF' },
    { key: 'active', header: 'status', type: 'boolean', required: true, example: 'AKTIF' },
  ],
}

export const SCHEMA_MASTER_UNIT = {
  pageKey: 'master_unit',
  pageTitle: 'Master Unit',
  formatVersion: 'v1',
  sheetName: 'Master_Unit',
  filePrefix: 'Master_Unit',
  columns: [
    { key: 'code', header: 'kode_unit', type: 'string', required: true, example: 'TR-01' },
    { key: 'kind', header: 'jenis', type: 'string', required: true, example: 'Tractor' },
    { key: 'implement', header: 'implement', type: 'string', example: 'Stool Splitter' },
    { key: 'brand', header: 'brand', type: 'string', example: 'John Deere' },
    { key: 'model', header: 'model', type: 'string', example: '6120M' },
    { key: 'year', header: 'year', type: 'string', example: '2024' },
    { key: 'serialNo', header: 'serial_no', type: 'string', example: 'SN-2024-001' },
    { key: 'status', header: 'status', type: 'choice', required: true, choices: ['READY', 'BREAKDOWN', 'MAINTENANCE', 'OUT_OF_SERVICE'], example: 'READY' },
    { key: 'notes', header: 'keterangan', type: 'string', example: 'Unit siap operasi' },
  ],
}

export const SCHEMA_UNIT_DISPATCH = {
  pageKey: 'unit_dispatch',
  pageTitle: 'Unit Dispatch',
  formatVersion: 'v1',
  sheetName: 'Unit_Dispatch',
  filePrefix: 'Unit_Dispatch',
  columns: [
    { key: 'date', header: 'tanggal', type: 'date_wit', required: true, example: '2026-12-05' },
    { key: 'shift', header: 'shift', type: 'string', required: true, example: '1' },
    { key: 'unitCode', header: 'kode_unit', type: 'string', required: true, example: 'TR-01' },
    { key: 'pidsText', header: 'kode_paddock', type: 'string', required: true, example: 'A01, A02' },
    { key: 'activity', header: 'activity', type: 'string', example: 'Spraying' },
    { key: 'woNumber', header: 'no_wo', type: 'string', example: 'WO-001' },
    { key: 'startTime', header: 'jam_mulai', type: 'string', example: '08:00' },
    { key: 'endTime', header: 'jam_selesai', type: 'string', example: '12:00' },
    { key: 'status', header: 'status', type: 'string', required: true, example: 'ASSIGNED' },
  ],
}

export const SCHEMA_REKONSILIASI = {
  pageKey: 'rekonsiliasi',
  pageTitle: 'Rekonsiliasi',
  formatVersion: 'v1',
  sheetName: 'Rekonsiliasi',
  filePrefix: 'Rekonsiliasi',
  columns: [
    { key: 'monthKey', header: 'periode', type: 'string', required: true, example: '2026-12' },
    { key: 'companyCode', header: 'company', type: 'string', example: 'GPA' },
    { key: 'farm', header: 'farm', type: 'string', example: 'Farm 1' },
    { key: 'pid', header: 'kode_paddock', type: 'string', required: true, example: 'A01' },
    { key: 'activity', header: 'activity', type: 'string', required: true, example: 'Spraying' },
    { key: 'targetAreaHa', header: 'target', type: 'number', required: true, example: 15.0 },
    { key: 'dailyAreaHa', header: 'daily_plan', type: 'number', example: 15.0 },
    { key: 'actualAreaHa', header: 'realisasi', type: 'number', required: true, example: 14.5 },
    { key: 'actualVarianceHa', header: 'selisih', type: 'number', required: true, example: -0.5 },
    { key: 'status', header: 'status', type: 'string', required: true, example: 'SELISIH' },
  ],
}

export const SCHEMA_DAILY_PLAN = {
  pageKey: 'daily_plan',
  pageTitle: 'Daily Plan',
  formatVersion: 'v1',
  sheetName: 'Daily_Plan',
  filePrefix: 'Daily_Plan',
  columns: [
    { key: 'dailyPlanId', header: 'id_plan', type: 'string', example: 'DP-20261205-0001' },
    { key: 'date', header: 'tanggal', type: 'date_wit', required: true, example: '2026-12-05' },
    { key: 'shift', header: 'shift', type: 'string', required: true, example: '1' },
    { key: 'companyCode', header: 'company', type: 'string', example: 'GPA' },
    { key: 'farm', header: 'farm', type: 'string', example: 'Farm 1' },
    { key: 'pid', header: 'kode_paddock', type: 'string', required: true, example: 'A01' },
    { key: 'woNumber', header: 'no_wo', type: 'string', example: 'WO-001' },
    { key: 'operationCode', header: 'operation_code', type: 'string', example: '107241' },
    { key: 'activity', header: 'activity', type: 'string', required: true, example: 'Spraying' },
    { key: 'description', header: 'deskripsi', type: 'string', example: 'Post Emergence A' },
    { key: 'areaHa', header: 'target_ha', type: 'number', required: true, example: 12.5 },
    { key: 'manpower', header: 'hk', type: 'number', example: 4 },
    { key: 'unitName', header: 'unit', type: 'string', example: 'Boom Sprayer' },
    { key: 'foreman', header: 'mandor', type: 'string', example: 'Mandor A' },
    { key: 'statusKerja', header: 'status_kerja', type: 'choice', choices: ['rencana', 'dikerjakan', 'sebagian', 'selesai', 'batal'], example: 'rencana' },
    { key: 'cancelReason', header: 'alasan_batal', type: 'string', example: '' },
    { key: 'notes', header: 'catatan', type: 'string', example: '' },
  ],
}

export const SCHEMA_ACTUAL_PLAN = {
  pageKey: 'actual_plan',
  pageTitle: 'Actual Plan',
  formatVersion: 'v1',
  sheetName: 'Actual_Plan',
  filePrefix: 'Actual_Plan',
  columns: [
    { key: 'actualReportId', header: 'id_actual', type: 'string', example: 'AR-20261205-0001' },
    { key: 'dailyPlanId', header: 'id_plan_daily', type: 'string', example: 'DP-20261205-0001' },
    { key: 'date', header: 'tanggal', type: 'date_wit', required: true, example: '2026-12-05' },
    { key: 'shift', header: 'shift', type: 'string', required: true, example: '1' },
    { key: 'companyCode', header: 'company', type: 'string', example: 'GPA' },
    { key: 'farm', header: 'farm', type: 'string', example: 'Farm 1' },
    { key: 'pid', header: 'kode_paddock', type: 'string', required: true, example: 'A01' },
    { key: 'woNumber', header: 'no_wo', type: 'string', example: 'WO-001' },
    { key: 'activity', header: 'activity', type: 'string', required: true, example: 'Spraying' },
    { key: 'actualAreaHa', header: 'realisasi_ha', type: 'number', required: true, example: 12.0 },
    { key: 'plannedDailyAreaHa', header: 'target_daily_ha', type: 'number', example: 12.5 },
    { key: 'dailyVarianceHa', header: 'selisih_ha', type: 'number', example: 0.5 },
    { key: 'manpower', header: 'hk', type: 'number', example: 4 },
    { key: 'unitName', header: 'unit', type: 'string', example: 'Boom Sprayer' },
    { key: 'foreman', header: 'mandor', type: 'string', example: 'Mandor A' },
    { key: 'sumber', header: 'sumber', type: 'choice', choices: ['manual', 'impor', 'QC'], example: 'manual' },
    { key: 'notes', header: 'alasan', type: 'string', example: '' },
  ],
}

export const SCHEMA_MASTER_ACTIVITY = {
  pageKey: 'master_activity',
  pageTitle: 'Master Activity',
  formatVersion: 'v1',
  sheetName: 'Master_Activity',
  filePrefix: 'Master_Activity',
  columns: [
    { key: 'activityCode', header: 'kode_activity', type: 'string', example: 'ACT-001' },
    { key: 'description', header: 'deskripsi', type: 'string', required: true, example: 'Post Emergence A' },
    { key: 'activity', header: 'nama', type: 'string', required: true, example: 'Post Emergence' },
    { key: 'type', header: 'jenis', type: 'string', required: true, example: 'SPRAY' },
    { key: 'activityCategory', header: 'kategori', type: 'string', example: 'HERBICIDE' },
    { key: 'companyScope', header: 'scope', type: 'string', example: 'GLOBAL' },
    { key: 'componentsText', header: 'komposisi_bahan', type: 'string', example: 'Glyphosate 2 L/Ha' },
    { key: 'active', header: 'status', type: 'boolean', required: true, example: 'AKTIF' },
  ],
}

export const SCHEMA_MONTHLY_PLAN = {
  pageKey: 'monthly_plan',
  pageTitle: 'Monthly Plan',
  formatVersion: 'v1',
  sheetName: 'Monthly_Plan',
  filePrefix: 'Monthly_Plan',
  columns: [
    { key: 'planLineId', header: 'id_plan', type: 'string', required: true, example: 'MP-202612-0001' },
    { key: 'monthKey', header: 'periode', type: 'string', required: true, example: '2026-12', note: 'Format YYYY-MM' },
    { key: 'week', header: 'week', type: 'choice', required: true, choices: ['W1', 'W2', 'W3', 'W4'], example: 'W1' },
    { key: 'pid', header: 'kode_paddock', type: 'string', required: true, example: 'A01' },
    { key: 'description', header: 'deskripsi', type: 'string', required: true, example: 'Post Emergence A' },
    { key: 'activity', header: 'activity', type: 'string', required: true, example: 'Spraying' },
    { key: 'targetAreaHa', header: 'target_ha', type: 'number', required: true, example: 15.5 },
    { key: 'woNumber', header: 'no_wo', type: 'string', example: 'WO-001' },
    { key: 'operationCode', header: 'operation_code', type: 'string', example: '10724488' },
    { key: 'coaCode', header: 'coa', type: 'string', example: '60100209' },
    { key: 'department', header: 'department', type: 'string', example: 'Weed Control - Ratoon' },
    { key: 'plannedShift', header: 'shift_rencana', type: 'string', example: 'ALL' },
    { key: 'plannedDate', header: 'tanggal_rencana', type: 'date_wit', example: '2026-12-05' },
    { key: 'variety', header: 'variety', type: 'string', example: 'R570' },
    { key: 'stage', header: 'stage', type: 'string', example: 'R1' },
    { key: 'farm', header: 'farm', type: 'string', example: 'Farm 1' },
    { key: 'notes', header: 'keterangan', type: 'string', example: '' },
  ],
}

export const SCHEMA_BBM_REQUEST = {
  pageKey: 'permintaan_bbm',
  pageTitle: 'Permintaan Pengisian BBM',
  formatVersion: 'v1',
  sheetName: 'Permintaan_BBM',
  filePrefix: 'Permintaan_BBM_Standar',
  columns: [
    { key: 'tanggal', header: 'tanggal', type: 'date_wit', required: true, example: '2026-12-06' },
    { key: 'kode_paddock', header: 'kode_paddock', type: 'string', example: 'A01', note: 'Kosongkan bila pengisian di luar paddock' },
    { key: 'lokasi_lain', header: 'lokasi_lain', type: 'string', example: '', note: 'Isi manual bila pengisian di luar paddock' },
    { key: 'pengisian_luar', header: 'pengisian_luar', type: 'boolean', required: true, example: 'TIDAK' },
    { key: 'kode_unit', header: 'kode_unit', type: 'string', required: true, example: 'TR-01' },
    { key: 'jam', header: 'jam', type: 'string', example: '08:00' },
    { key: 'liter_diminta', header: 'liter_diminta', type: 'number', required: true, example: 80 },
    { key: 'liter_aktual', header: 'liter_aktual', type: 'number', example: 75 },
    { key: 'harga_saat_itu', header: 'harga_saat_itu', type: 'number', example: 13500 },
    { key: 'biaya', header: 'biaya', type: 'number', example: 1012500 },
    { key: 'keterangan', header: 'keterangan', type: 'string', example: '' },
    { key: 'catatan', header: 'catatan', type: 'string', example: '' },
  ],
}

export const ALL_EXCEL_SCHEMAS = [
  SCHEMA_MASTER_PADDOCK,
  SCHEMA_MASTER_ACTIVITY,
  SCHEMA_MASTER_RESOURCE,
  SCHEMA_MASTER_KARYAWAN,
  SCHEMA_COMPANY_PREFIX,
  SCHEMA_MASTER_UNIT,
  SCHEMA_UNIT_DISPATCH,
  SCHEMA_MONTHLY_PLAN,
  SCHEMA_DAILY_PLAN,
  SCHEMA_ACTUAL_PLAN,
  SCHEMA_REKONSILIASI,
  SCHEMA_BBM_REQUEST,
]
