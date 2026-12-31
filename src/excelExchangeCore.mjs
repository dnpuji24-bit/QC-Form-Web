/**
 * Pure runtime core for Bidirectional Excel Exchange (PRD: Ekspor = Impor & Penjaga Kesamaan Format).
 * Zero browser/Firebase dependencies so both Vite app and Node automated format-guard tests run identically.
 */
import * as XLSX from 'xlsx'
import { formatWitTimestamp } from './witTime.mjs'

const META_SHEET = '_META'
const GUIDE_SHEET = 'Panduan_Contoh'

const INVISIBLE_CHAR_RE = /[\u200B-\u200F\u202A-\u202E\u2060\uFEFF\u00AD]/g
const PROBLEMATIC_CELL_RE = /^(#N\/A|N\/A|#REF!|#VALUE!)$/i

function stripInvisible(value) {
  return String(value ?? '').replace(INVISIBLE_CHAR_RE, '')
}

function cleanStr(value) {
  return value === null || value === undefined ? '' : stripInvisible(value).trim()
}

function expandScientificInteger(text) {
  const m = /^(\d+)(?:\.(\d+))?[eE]\+(\d+)$/.exec(text)
  if (!m) return null
  const intPart = m[1]
  const fracPart = m[2] || ''
  const exp = Number(m[3])
  if (!Number.isInteger(exp) || exp < 0 || exp > 40) return null
  if (exp < fracPart.length) return null
  return intPart + fracPart + '0'.repeat(exp - fracPart.length)
}

/**
 * Single source of truth for normalizing and validating numeric employee NIKs (0-9).
 * - Preserves leading zeros ("00123" stays "00123", distinct from "123").
 * - Reads Excel numeric values as whole text (12345.0 -> "12345", no scientific notation).
 * - Strips spaces, invisible characters, dots, and hyphens before checking digits.
 * - Rejects letters or other symbols explicitly instead of stripping them silently.
 */
export function normalizeEmployeeNik(raw, label = 'NIK') {
  if (raw === null || raw === undefined) {
    return { nik: '', raw: '', empty: true, valid: false, problematic: false, reason: `${label} wajib diisi.` }
  }
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) {
      return { nik: '', raw: String(raw), empty: false, valid: false, problematic: false, reason: `${label} "${raw}" harus seluruhnya berupa angka (0–9).` }
    }
    if (raw < 0 || !Number.isInteger(raw)) {
      return { nik: '', raw: String(raw), empty: false, valid: false, problematic: false, reason: `${label} "${raw}" harus seluruhnya berupa angka bulat (0–9).` }
    }
    const str = String(raw)
    const expanded = /[eE]\+/.test(str) ? expandScientificInteger(str) : str
    if (!expanded || !/^[0-9]+$/.test(expanded)) {
      return { nik: '', raw: str, empty: false, valid: false, problematic: false, reason: `${label} "${str}" harus seluruhnya berupa angka (0–9).` }
    }
    return { nik: expanded, raw: str, empty: false, valid: true, problematic: false, reason: '' }
  }

  const trimmed = cleanStr(raw)
  if (!trimmed) {
    return { nik: '', raw: '', empty: true, valid: false, problematic: false, reason: `${label} wajib diisi.` }
  }
  if (PROBLEMATIC_CELL_RE.test(trimmed)) {
    return { nik: '', raw: trimmed, empty: false, valid: false, problematic: true, reason: `${label} berisi nilai bermasalah (${trimmed}) — perlu ditinjau dan diperbaiki.` }
  }

  const compact = trimmed.replace(/[\s\u00A0]+/g, '')
  const floatMatch = /^([1-9]\d*|0)\.0+$/.exec(compact)
  let candidate = floatMatch ? floatMatch[1] : compact
  const sciExpanded = expandScientificInteger(candidate)
  if (sciExpanded !== null) {
    candidate = sciExpanded
  } else {
    candidate = candidate.replace(/[.\-]+/g, '')
  }

  if (!candidate) {
    return { nik: '', raw: trimmed, empty: true, valid: false, problematic: false, reason: `${label} wajib diisi.` }
  }
  if (!/^[0-9]+$/.test(candidate)) {
    return { nik: '', raw: trimmed, empty: false, valid: false, problematic: false, reason: `${label} "${trimmed}" harus seluruhnya berupa angka (0–9).` }
  }
  return { nik: candidate, raw: trimmed, empty: false, valid: true, problematic: false, reason: '' }
}

export function extractWorksheetNikCellValue(sheet, rowIndex, colIndex, fallbackRaw) {
  if (!sheet || rowIndex < 0 || colIndex < 0) return fallbackRaw
  const cell = sheet[XLSX.utils.encode_cell({ r: rowIndex, c: colIndex })]
  if (!cell) return fallbackRaw
  if (cell.t === 's') return cell.v
  if (cell.t === 'n') {
    if (typeof cell.w === 'string') {
      const formatted = cleanStr(cell.w)
      if (/^0+[0-9]+$/.test(formatted)) return formatted
    }
    return cell.v
  }
  return cell.v !== undefined ? cell.v : fallbackRaw
}

/**
 * Unified employee row validation shared by both `validateImportWorkbook` and `parseResourceRows`.
 * Only NIK (digits 0-9, leading zeros preserved) and Nama are mandatory.
 * Missing optional fields (jabatan, atasan langsung, etc.) keep the row valid and mark `incomplete: true`.
 */
export function validateAndNormalizeEmployeeRecord(input) {
  const issues = []
  const warnings = []
  let invalid = false
  let needsReview = false

  const nikRes = normalizeEmployeeNik(input.employeeIdRaw, 'NIK')
  if (!nikRes.valid) {
    invalid = true
    issues.push({ column: 'nik', message: nikRes.reason })
    warnings.push(nikRes.reason)
    if (nikRes.problematic) needsReview = true
  }

  const fullNameRaw = cleanStr(input.fullNameRaw)
  let fullName = fullNameRaw
  if (!fullNameRaw) {
    invalid = true
    const msg = 'Kolom "nama" wajib diisi.'
    issues.push({ column: 'nama', message: msg })
    warnings.push(msg)
  } else if (PROBLEMATIC_CELL_RE.test(fullNameRaw)) {
    invalid = true
    needsReview = true
    fullName = ''
    const msg = `Nama Karyawan berisi nilai bermasalah (${fullNameRaw}) — perlu ditinjau dan diperbaiki.`
    issues.push({ column: 'nama', message: msg })
    warnings.push(msg)
  }

  const cleanOptional = (raw, label) => {
    const rawStr = cleanStr(raw)
    if (!rawStr) return { value: '', raw: '' }
    if (PROBLEMATIC_CELL_RE.test(rawStr)) {
      needsReview = true
      warnings.push(`${label} sumber ${rawStr} — perlu ditinjau`)
      return { value: '', raw: rawStr }
    }
    return { value: rawStr, raw: rawStr }
  }

  const job = cleanOptional(input.jobTitleRaw, 'Jabatan')
  const supName = cleanOptional(input.supervisorNameRaw, 'Nama Atasan')
  const unit = cleanOptional(input.unitCodeRaw, 'Kode Unit')
  const front = cleanOptional(input.frontRaw, 'Front')
  const shift = cleanOptional(input.shiftRaw, 'Shift')
  const reserve = cleanOptional(input.reserveStatusRaw, 'Status')

  let supervisorEmployeeId = ''
  const rawSupNik = input.supervisorEmployeeIdRaw
  const rawSupNikTrimmed = typeof rawSupNik === 'number' ? String(rawSupNik) : cleanStr(rawSupNik)
  if (rawSupNikTrimmed) {
    if (PROBLEMATIC_CELL_RE.test(rawSupNikTrimmed)) {
      needsReview = true
      warnings.push(`NIK Atasan sumber ${rawSupNikTrimmed} — perlu ditinjau`)
    } else {
      const supRes = normalizeEmployeeNik(rawSupNik, 'NIK Atasan')
      if (!supRes.valid) {
        invalid = true
        issues.push({ column: 'atasan_nik', message: supRes.reason })
        warnings.push(supRes.reason)
      } else {
        supervisorEmployeeId = supRes.nik
      }
    }
  }

  const missingOptionalFields = []
  if (!job.value) missingOptionalFields.push('jabatan')
  if (!supervisorEmployeeId && !supName.value) missingOptionalFields.push('atasan')
  const incomplete = missingOptionalFields.length > 0
  if (incomplete) {
    needsReview = true
    warnings.push(`Data belum lengkap (${missingOptionalFields.join(' & ')} kosong) — tetap disimpan`)
  }

  return {
    invalid,
    incomplete,
    needsReview,
    missingOptionalFields,
    issues,
    warnings,
    record: {
      employeeId: nikRes.valid ? nikRes.nik : '',
      fullName,
      jobTitle: job.value,
      supervisorEmployeeId,
      supervisorName: supName.value,
      unitCode: unit.value,
      front: front.value,
      frontRaw: front.raw,
      shift: shift.value,
      shiftRaw: shift.raw,
      reserveStatus: reserve.value,
    },
  }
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

  const sheetRange = dataSheet['!ref'] ? XLSX.utils.decode_range(dataSheet['!ref']) : { s: { r: 0, c: 0 } }
  const isEmployeeSchema = schema.pageKey === 'master_karyawan'

  let totalRows = 0
  for (let i = 1; i < aoa.length; i++) {
    const rawRow = aoa[i] || []
    const isEmpty = rawRow.every(cell => cleanStr(cell) === '')
    if (isEmpty) continue
    totalRows += 1
    const rowNumber = i + 1

    if (isEmployeeSchema) {
      const excelRowIndex = sheetRange.s.r + i
      const readCell = (headerName, isNikCol = false) => {
        const idx = headerIndex.get(headerName) ?? -1
        if (idx < 0) return ''
        const fallback = rawRow[idx] ?? ''
        return isNikCol
          ? extractWorksheetNikCellValue(dataSheet, excelRowIndex, sheetRange.s.c + idx, fallback)
          : fallback
      }
      const res = validateAndNormalizeEmployeeRecord({
        employeeIdRaw: readCell('nik', true),
        fullNameRaw: readCell('nama'),
        jobTitleRaw: readCell('jabatan'),
        supervisorEmployeeIdRaw: readCell('atasan_nik', true),
        supervisorNameRaw: readCell('nama_atasan'),
        unitCodeRaw: readCell('kode_unit'),
        frontRaw: readCell('front'),
        shiftRaw: readCell('shift'),
        reserveStatusRaw: readCell('status'),
      })
      if (res.invalid) {
        for (const issue of res.issues) {
          rowIssues.push({ rowNumber, column: issue.column, message: issue.message })
        }
      } else {
        validRows.push({
          rowNumber,
          employeeId: res.record.employeeId,
          fullName: res.record.fullName,
          jobTitle: res.record.jobTitle,
          supervisorEmployeeId: res.record.supervisorEmployeeId,
          supervisorName: res.record.supervisorName,
          unitCode: res.record.unitCode,
          front: res.record.front,
          shift: res.record.shift,
          reserveStatus: res.record.reserveStatus,
          incomplete: res.incomplete,
          needsReview: res.needsReview,
        })
      }
      continue
    }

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
      } else if (col.pattern && !col.pattern.test(strVal)) {
        rowIssues.push({
          rowNumber,
          column: col.header,
          message: col.patternMessage || `Nilai "${strVal}" tidak sesuai format yang diizinkan.`,
        })
        rowFailed = true
      } else {
        parsed[col.key] = col.uppercase ? strVal.toUpperCase() : strVal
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
    { key: 'employeeId', header: 'nik', type: 'string', required: true, example: '001001', note: 'Wajib; hanya angka (0–9), nol di depan dipertahankan' },
    { key: 'fullName', header: 'nama', type: 'string', required: true, example: 'Budi Santoso' },
    { key: 'jobTitle', header: 'jabatan', type: 'string', example: 'Mandor Spraying' },
    { key: 'supervisorEmployeeId', header: 'atasan_nik', type: 'string', example: '001000', note: 'Opsional; hanya angka (0–9)' },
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
    {
      key: 'week',
      header: 'week',
      type: 'string',
      required: true,
      pattern: /^W[1-9]\d*$/i,
      patternMessage: 'Kode Week harus berformat W1, W2, W3, W4, W5, dst.',
      uppercase: true,
      note: 'Kode Week, mis. W1, W2, W3, W4, W5, dst.',
      example: 'W1',
    },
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

export const SCHEMA_MATERIAL_WITHDRAWAL = {
  pageKey: 'pengambilan_material',
  pageTitle: 'Pengambilan Material',
  formatVersion: 'v1',
  sheetName: 'Pengambilan_Material',
  filePrefix: 'Pengambilan_Material_Standar',
  columns: [
    { key: 'tanggal', header: 'TANGGAL', type: 'date_wit', required: true, example: '2026-12-15' },
    { key: 'nama_material', header: 'NAMA MATERIAL', type: 'string', required: true, example: 'Roundup 486 SL', note: 'Diambil dari Master Bahan' },
    { key: 'kemasan', header: 'KEMASAN', type: 'string', example: 'Jerigen 20L', note: 'Diisi manual' },
    { key: 'uom', header: 'UOM', type: 'string', example: 'L', note: 'Otomatis dari Master Bahan' },
    { key: 'qty_request', header: 'QTY REQUEST', type: 'number', required: true, example: 40 },
    { key: 'qty_diambil', header: 'QTY DIAMBIL', type: 'number', example: 35 },
    { key: 'kekurangan_request', header: 'KEKURANGAN REQUEST', type: 'number', example: 5, note: 'Otomatis: max(0, QTY REQUEST - QTY DIAMBIL)' },
    { key: 'return_qty', header: 'Return', type: 'number', example: 3, note: 'Otomatis: QTY DIAMBIL - PEMAKAIAN MATERIAL (bisa minus)' },
    { key: 'uom_return', header: 'UOM RETURN', type: 'string', example: 'L', note: 'Mengikuti UOM Master Bahan' },
    { key: 'luas_plan', header: 'Luas Plan', type: 'number', example: 12.5, note: 'Diisi manual (Ha)' },
    { key: 'aktivitas', header: 'AKTIVITAS', type: 'string', example: 'SPRAYING HERBISIDA', note: 'Diambil dari Master Activity' },
    { key: 'lokasi', header: 'LOKASI', type: 'string', example: 'A01', note: 'Master Paddock atau ketik manual' },
    { key: 'nomor_wo', header: 'NOMOR WO', type: 'string', example: 'WO-2026-1201', note: 'Diambil dari Monthly Plan' },
    { key: 'no_yonyou_req_f1', header: 'NO. YONYOU REQ F1', type: 'string', example: 'F1-2026-001' },
    { key: 'status', header: 'STATUS', type: 'choice', choices: ['Belum', 'Selesai', 'Cancel'], required: true, example: 'Belum' },
    { key: 'pic', header: 'PIC', type: 'string', example: 'mandor_spray', note: 'Otomatis dari pengisi Form QC' },
    { key: 'keterangan', header: 'KETERANGAN', type: 'string', example: '' },
    { key: 'pemakaian_material', header: 'PEMAKAIAN MATERIAL', type: 'number', example: 32, note: 'Otomatis dari Form QC' },
    { key: 'luas_hasil', header: 'Luas Hasil', type: 'number', example: 12.2, note: 'Otomatis dari Form QC (Ha)' },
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
  SCHEMA_MATERIAL_WITHDRAWAL,
]
