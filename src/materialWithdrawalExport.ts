/**
 * Excel (.xlsx) & OpenDocument (.ods) Export + Import parser for Pengambilan Material.
 * - Export produces the EXACT 19-column layout of `Template_Pengambilan_Barang.ods`.
 * - Import accepts BOTH the standardized `SCHEMA_MATERIAL_WITHDRAWAL` workbook AND the raw
 *   19-column `Template_Pengambilan_Barang.ods` / `.xlsx` (including duplicate `UOM` header at col 9).
 */
import * as XLSX from 'xlsx'
import {
  cleanText,
  normalizeKeyText,
  normalizeWithdrawalStatus,
  resolveWithdrawalLocation,
  roundQty,
  TEMPLATE_EXPORT_HEADERS,
  toFiniteNumber,
  toTemplateExportValues,
  type ComputedMaterialWithdrawalRow,
  type MaterialWithdrawalDoc,
} from './materialWithdrawalModel.mjs'
import { logExcelExchangeAudit } from './excelExchange'
import type { User } from './types'
import { witToday } from './witTime.mjs'

export interface ParsedWithdrawalImportRow {
  rowNumber: number
  doc: MaterialWithdrawalDoc
}

export interface WithdrawalImportParseResult {
  ok: boolean
  errors: string[]
  warnings: string[]
  rows: ParsedWithdrawalImportRow[]
  totalRows: number
}

function normalizeDateCell(raw: unknown): string {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 20000 && raw < 80000) {
    const parsed = XLSX.SSF.parse_date_code(raw)
    if (parsed && parsed.y && parsed.m && parsed.d) {
      return `${String(parsed.y).padStart(4, '0')}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`
    }
  }
  const text = cleanText(raw)
  if (!text) return ''
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text
  const dmy = /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/.exec(text)
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`
  }
  const parsed = Date.parse(text)
  if (Number.isFinite(parsed)) {
    const d = new Date(parsed)
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`
  }
  return ''
}

function normalizeHeaderToken(value: unknown): string {
  return cleanText(value).toUpperCase().replace(/[._]/g, ' ').replace(/\s+/g, ' ').trim()
}

export async function exportMaterialWithdrawalTemplate(
  rows: ComputedMaterialWithdrawalRow[],
  options: {
    format?: 'xlsx' | 'ods'
    scope: 'all' | 'filtered'
    user?: Pick<User, 'username' | 'fullName' | 'firebaseUid'>
  },
): Promise<string> {
  const format = options.format || 'xlsx'
  const aoa: Array<Array<string | number>> = [
    [...TEMPLATE_EXPORT_HEADERS],
    ...rows.map(toTemplateExportValues),
  ]
  const ws = XLSX.utils.aoa_to_sheet(aoa)
  ws['!cols'] = [
    { wch: 13 }, { wch: 24 }, { wch: 15 }, { wch: 8 },
    { wch: 13 }, { wch: 13 }, { wch: 18 }, { wch: 11 },
    { wch: 8 }, { wch: 11 }, { wch: 24 }, { wch: 16 },
    { wch: 18 }, { wch: 20 }, { wch: 11 }, { wch: 18 },
    { wch: 24 }, { wch: 18 }, { wch: 12 },
  ]
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, 'Pengambilan_Material')
  const suffix = options.scope === 'filtered' ? 'tersaring' : 'semua'
  const fileName = `Pengambilan_Material_${suffix}_${witToday()}.${format}`
  XLSX.writeFile(wb, fileName, { bookType: format })

  await logExcelExchangeAudit({
    user: options.user,
    modul: 'pengambilan_material',
    jenis: 'ekspor',
    berkas: fileName,
    versiFormat: 'v1',
    jumlahBaris: rows.length,
    jumlahGagal: 0,
    status: 'BERHASIL',
  })
  return fileName
}

export function parseMaterialWithdrawalWorkbook(
  buffer: ArrayBuffer,
  options: {
    materialUnitByName?: Map<string, { id: string; materialName: string; unit: string }>
    paddockCodes?: string[]
    actor?: { uid?: string; username?: string; fullName?: string }
  } = {},
): WithdrawalImportParseResult {
  const wb = XLSX.read(buffer, { type: 'array' })
  const preferredSheet = wb.SheetNames.find(name => !name.startsWith('_') && !/panduan/i.test(name)) || wb.SheetNames[0]
  if (!preferredSheet) {
    return { ok: false, errors: ['Berkas tidak memiliki sheet data.'], warnings: [], rows: [], totalRows: 0 }
  }
  const sheet = wb.Sheets[preferredSheet]
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: '' })

  // Find header row (first row containing TANGGAL and NAMA MATERIAL)
  let headerRowIdx = -1
  for (let r = 0; r < Math.min(matrix.length, 10); r++) {
    const tokens = (matrix[r] || []).map(normalizeHeaderToken)
    if (tokens.includes('TANGGAL') && (tokens.includes('NAMA MATERIAL') || tokens.includes('MATERIAL'))) {
      headerRowIdx = r
      break
    }
  }
  if (headerRowIdx < 0) {
    return {
      ok: false,
      errors: ['Header tidak dikenali. Pastikan berkas mengikuti Template_Pengambilan_Barang (memiliki kolom TANGGAL dan NAMA MATERIAL).'],
      warnings: [],
      rows: [],
      totalRows: 0,
    }
  }

  const headerTokens = (matrix[headerRowIdx] || []).map(normalizeHeaderToken)
  const findCol = (...candidates: string[]) => headerTokens.findIndex(tok => candidates.includes(tok))

  const colIdx = {
    tanggal: findCol('TANGGAL'),
    namaMaterial: findCol('NAMA MATERIAL', 'MATERIAL'),
    kemasan: findCol('KEMASAN'),
    uom: findCol('UOM', 'SATUAN'),
    qtyRequest: findCol('QTY REQUEST', 'QTY REQ'),
    qtyDiambil: findCol('QTY DIAMBIL'),
    luasPlan: findCol('LUAS PLAN'),
    aktivitas: findCol('AKTIVITAS', 'ACTIVITY'),
    lokasi: findCol('LOKASI', 'PADDOCK'),
    nomorWo: findCol('NOMOR WO', 'NO WO', 'WO'),
    noYonyouReqF1: findCol('NO YONYOU REQ F1', 'NO YONYOU', 'YONYOU REQ F1'),
    status: findCol('STATUS'),
    keterangan: findCol('KETERANGAN', 'CATATAN'),
  }

  const errors: string[] = []
  const warnings: string[] = []
  const rows: ParsedWithdrawalImportRow[] = []
  const batchGroupId = `mwimp_${Date.now().toString(36)}`
  const materialMap = options.materialUnitByName || new Map()
  const paddockCodes = options.paddockCodes || []
  const actor = options.actor || {}

  for (let r = headerRowIdx + 1; r < matrix.length; r++) {
    const cells = matrix[r] || []
    const hasAnyValue = cells.some(v => cleanText(v) !== '')
    if (!hasAnyValue) continue

    const rowNumber = r + 1
    const getCell = (idx: number) => (idx >= 0 ? cells[idx] : '')
    const tanggal = normalizeDateCell(getCell(colIdx.tanggal))
    const rawMaterial = cleanText(getCell(colIdx.namaMaterial))
    if (!tanggal) {
      errors.push(`Baris ${rowNumber}: TANGGAL kosong atau format tidak valid.`)
      continue
    }
    if (!rawMaterial) {
      errors.push(`Baris ${rowNumber}: NAMA MATERIAL wajib diisi.`)
      continue
    }

    const masterHit = materialMap.get(normalizeKeyText(rawMaterial))
    if (!masterHit && materialMap.size > 0) {
      warnings.push(`Baris ${rowNumber}: "${rawMaterial}" belum terdaftar di Master Bahan — tetap disimpan dengan UoM dari berkas.`)
    }

    const namaMaterial = masterHit?.materialName || rawMaterial
    const uom = masterHit?.unit || cleanText(getCell(colIdx.uom))
    const qtyRequest = roundQty(Math.max(0, toFiniteNumber(getCell(colIdx.qtyRequest), 0)))
    const qtyDiambil = roundQty(Math.max(0, toFiniteNumber(getCell(colIdx.qtyDiambil), 0)))
    const luasPlan = roundQty(Math.max(0, toFiniteNumber(getCell(colIdx.luasPlan), 0)))
    const loc = resolveWithdrawalLocation(getCell(colIdx.lokasi), paddockCodes)

    const id = `mw_${tanggal.replace(/-/g, '')}_${Date.now().toString(36)}_${rows.length + 1}_${Math.random().toString(36).slice(2, 5)}`
    rows.push({
      rowNumber,
      doc: {
        id,
        batchGroupId,
        tanggal,
        namaMaterial,
        materialId: masterHit?.id || '',
        kemasan: cleanText(getCell(colIdx.kemasan)),
        uom,
        qtyRequest,
        qtyDiambil,
        kekuranganRequest: roundQty(Math.max(0, qtyRequest - qtyDiambil)),
        luasPlan,
        aktivitas: cleanText(getCell(colIdx.aktivitas)),
        lokasi: loc.lokasi,
        kodePaddock: loc.kodePaddock,
        luarPaddock: loc.luarPaddock,
        nomorWo: cleanText(getCell(colIdx.nomorWo)),
        noYonyouReqF1: cleanText(getCell(colIdx.noYonyouReqF1)),
        status: normalizeWithdrawalStatus(getCell(colIdx.status)),
        keterangan: cleanText(getCell(colIdx.keterangan)),
        ownerUid: cleanText(actor.uid),
        createdBy: cleanText(actor.username || actor.fullName),
        updatedBy: cleanText(actor.username || actor.fullName),
        deleted: false,
      },
    })
  }

  return {
    ok: errors.length === 0 && rows.length > 0,
    errors: rows.length === 0 && errors.length === 0 ? ['Tidak ada baris data yang ditemukan pada berkas.'] : errors,
    warnings,
    rows,
    totalRows: rows.length + errors.length,
  }
}
