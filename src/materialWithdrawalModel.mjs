/**
 * Pure domain model for "Pengambilan Material" (Material Withdrawal & QC Usage Reconciliation).
 * Zero browser/Firebase dependencies so both Vite app and Node unit tests share identical logic.
 *
 * Formulas confirmed by Product Owner:
 * - Kekurangan Request = max(0, qtyRequest - qtyDiambil)
 * - Return = qtyDiambil - pemakaianMaterial (signed; displays negative numbers when usage exceeds withdrawn qty)
 * - QC Auto-Pull (Option A):
 *   Priority 1: NOMOR WO + NAMA MATERIAL (aggregates across dates/units/sessions, including multi-paddock)
 *   Fallback (when NOMOR WO empty): TANGGAL + LOKASI/PADDOCK + NAMA MATERIAL
 */

import { witToday } from './witTime.mjs'

export const MATERIAL_WITHDRAWAL_STATUSES = Object.freeze(['Belum', 'Selesai', 'Cancel'])

export const TEMPLATE_EXPORT_HEADERS = Object.freeze([
  'TANGGAL',
  'NAMA MATERIAL',
  'KEMASAN',
  'UOM',
  'QTY REQUEST',
  'QTY DIAMBIL',
  'KEKURANGAN REQUEST',
  'Return',
  'UOM',
  'Luas Plan',
  'AKTIVITAS',
  'LOKASI',
  'NOMOR WO',
  'NO. YONYOU REQ F1',
  'STATUS',
  'PIC',
  'KETERANGAN',
  'PEMAKAIAN MATERIAL',
  'Luas Hasil',
])

export function cleanText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim()
}

export function normalizeKeyText(value) {
  return cleanText(value).toUpperCase()
}

export function toFiniteNumber(value, fallback = 0) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : fallback
  const raw = String(value ?? '').trim()
  if (!raw) return fallback
  const normalized = raw.includes(',') && !raw.includes('.')
    ? raw.replace(',', '.')
    : raw.replace(/,/g, '')
  const parsed = Number(normalized)
  return Number.isFinite(parsed) ? parsed : fallback
}

export function roundQty(value) {
  const n = toFiniteNumber(value, 0)
  const rounded = Math.round(n * 1000) / 1000
  return Object.is(rounded, -0) ? 0 : rounded
}

export function normalizeWithdrawalStatus(value) {
  const raw = cleanText(value).toLowerCase()
  if (raw === 'selesai' || raw === 'done' || raw === 'completed') return 'Selesai'
  if (raw === 'cancel' || raw === 'cancelled' || raw === 'canceled' || raw === 'batal' || raw === 'dibatalkan') {
    return 'Cancel'
  }
  return 'Belum'
}

export function calculateKekuranganRequest(qtyRequest, qtyDiambil) {
  return roundQty(Math.max(0, toFiniteNumber(qtyRequest, 0) - toFiniteNumber(qtyDiambil, 0)))
}

/**
 * Signed Return formula: Return = Qty Diambil - Pemakaian Material.
 * Negative values are preserved intentionally to flag over-consumption / unrecorded withdrawals.
 */
export function calculateReturnQty(qtyDiambil, pemakaianMaterial) {
  return roundQty(toFiniteNumber(qtyDiambil, 0) - toFiniteNumber(pemakaianMaterial, 0))
}

export function resolveWithdrawalLocation(rawInput, paddockCodes = []) {
  const cleaned = cleanText(rawInput)
  if (!cleaned) {
    return { lokasi: '', kodePaddock: '', luarPaddock: false }
  }
  const target = normalizeKeyText(cleaned)
  const match = (paddockCodes || []).find(code => normalizeKeyText(code) === target)
  if (match) {
    const canonical = cleanText(match)
    return { lokasi: canonical, kodePaddock: canonical, luarPaddock: false }
  }
  return { lokasi: cleaned, kodePaddock: '', luarPaddock: true }
}

function resolvePicName(record, userDisplayMap) {
  const raw = cleanText(record?.inputtedBy) || cleanText(record?.name)
  if (!raw) return ''
  if (userDisplayMap && typeof userDisplayMap === 'object') {
    const mapped = userDisplayMap[raw] || userDisplayMap[raw.toLowerCase()]
    if (mapped && cleanText(mapped)) return cleanText(mapped)
  }
  return raw
}

function isActiveQcRecord(record) {
  if (!record || typeof record !== 'object') return false
  if (record.deleted === true || record.archived === true) return false
  const status = cleanText(record.status).toLowerCase()
  if (status === 'archived' || status === 'deleted') return false
  return true
}

function extractSinglePaddockUsage(record, targetMaterial) {
  const formType = cleanText(record.formType).toLowerCase()
  if (formType === 'fertilizer') {
    const fillings = Array.isArray(record.pengisianList) ? record.pengisianList : []
    if (fillings.length > 0) {
      let matched = false
      let qtyUsed = 0
      let areaHa = 0
      for (const f of fillings) {
        if (normalizeKeyText(f?.jenisPupuk) === targetMaterial) {
          matched = true
          qtyUsed += Math.max(0, toFiniteNumber(f?.jumlah, 0))
          areaHa += Math.max(0, toFiniteNumber(f?.hasilKerja, 0))
        }
      }
      if (!matched) return { matched: false, qtyUsed: 0, areaHa: 0 }
      if (areaHa <= 0 && fillings.every(f => normalizeKeyText(f?.jenisPupuk) === targetMaterial)) {
        areaHa = Math.max(0, toFiniteNumber(record.actualAreaHa ?? record.area ?? record.resultArea, 0))
      }
      return { matched: true, qtyUsed: roundQty(qtyUsed), areaHa: roundQty(areaHa) }
    }
    if (normalizeKeyText(record.jenisPupuk) === targetMaterial) {
      return {
        matched: true,
        qtyUsed: roundQty(Math.max(0, toFiniteNumber(record.totalKg ?? record.jumlah, 0))),
        areaHa: roundQty(Math.max(0, toFiniteNumber(record.actualAreaHa ?? record.area ?? record.resultArea, 0))),
      }
    }
    return { matched: false, qtyUsed: 0, areaHa: 0 }
  }

  // Spray (default)
  let matched = false
  let qtyUsed = 0
  for (let i = 1; i <= 4; i++) {
    const matName = normalizeKeyText(record[`pesticide${i}`])
    if (matName && matName === targetMaterial) {
      matched = true
      qtyUsed += Math.max(0, toFiniteNumber(record[`actUsagePesticide${i}`], 0))
    }
  }
  if (normalizeKeyText(record.adjuvant) === targetMaterial) {
    matched = true
    qtyUsed += Math.max(0, toFiniteNumber(record.actUsageAdjuvant, 0))
  }
  if (!matched) return { matched: false, qtyUsed: 0, areaHa: 0 }
  const areaHa = Math.max(0, toFiniteNumber(record.actualAreaHa ?? record.area ?? record.resultArea, 0))
  return { matched: true, qtyUsed: roundQty(qtyUsed), areaHa: roundQty(areaHa) }
}

function extractMultiPaddockUsage(work, sources, targetMaterial) {
  const sourceList = Array.isArray(sources) ? sources : []
  const sourceById = new Map()
  for (const s of sourceList) {
    const id = cleanText(s?.id)
    if (id) sourceById.set(id, s)
  }
  const allocations = work?.materialAllocations && typeof work.materialAllocations === 'object'
    ? work.materialAllocations
    : {}
  let matched = false
  let qtyUsed = 0
  for (const [sourceId, val] of Object.entries(allocations)) {
    const src = sourceById.get(cleanText(sourceId))
    const srcName = normalizeKeyText(src?.material || sourceId)
    if (srcName === targetMaterial) {
      matched = true
      qtyUsed += Math.max(0, toFiniteNumber(val, 0))
    }
  }
  if (!matched) return { matched: false, qtyUsed: 0, areaHa: 0 }
  return {
    matched: true,
    qtyUsed: roundQty(qtyUsed),
    areaHa: roundQty(Math.max(0, toFiniteNumber(work?.areaHa, 0))),
  }
}

/**
 * Reconciles a material withdrawal row with live Form QC records using Option A
 * (multi-PID & multi-WO aware):
 * - Priority 1 (`wo_pid`): NOMOR WO + LOKASI/PID + NAMA MATERIAL (lintas tanggal) — mencegah
 *   dobel hitung ketika 1 Nomor WO mencakup banyak PID.
 * - Priority 2 (`wo`): NOMOR WO + NAMA MATERIAL (lintas tanggal) — dipakai bila Lokasi kosong,
 *   atau bila Lokasi manual (Luar Paddock) tidak cocok dengan PID mana pun di QC.
 * - Priority 3 (`date_location`): TANGGAL + LOKASI/PADDOCK + NAMA MATERIAL — fallback bila Nomor WO kosong.
 */
export function reconcileWithdrawalWithQc(row, qcRecords = [], options = {}) {
  const targetMaterial = normalizeKeyText(row?.namaMaterial)
  if (!targetMaterial) {
    return {
      pemakaianMaterial: 0,
      luasHasil: 0,
      pic: '',
      matchedQcCount: 0,
      matchedQcDetails: [],
      matchBasis: 'none',
    }
  }

  const targetWo = normalizeKeyText(row?.nomorWo)
  const targetDate = cleanText(row?.tanggal)
  const targetLokasi = normalizeKeyText(row?.kodePaddock || row?.lokasi)
  const isLuarPaddock = Boolean(row?.luarPaddock) && !cleanText(row?.kodePaddock)
  const userDisplayMap = options.userDisplayMap

  function collect(basis) {
    let totalUsage = 0
    let totalArea = 0
    const pics = []
    const picSeen = new Set()
    const details = []

    for (const rec of qcRecords || []) {
      if (!isActiveQcRecord(rec)) continue
      const recDate = cleanText(rec.date)
      const pic = resolvePicName(rec, userDisplayMap)
      const unitLabel = [cleanText(rec.unit), cleanText(rec.noUnit)].filter(Boolean).join(' ')
      const isMulti = Boolean(rec.multiPaddockMode) && Array.isArray(rec.paddockWorks) && rec.paddockWorks.length > 0

      if (isMulti) {
        for (const work of rec.paddockWorks) {
          const workWo = normalizeKeyText(work?.woNumber || rec.woNumber)
          const workPid = normalizeKeyText(work?.pid)
          const matchesKey = basis === 'wo_pid'
            ? Boolean(workWo && workWo === targetWo && workPid && workPid === targetLokasi)
            : basis === 'wo'
              ? Boolean(workWo && workWo === targetWo)
              : Boolean(recDate === targetDate && workPid && workPid === targetLokasi)
          if (!matchesKey) continue

          const extracted = extractMultiPaddockUsage(work, rec.multiMaterialSources, targetMaterial)
          if (!extracted.matched) continue

          totalUsage += extracted.qtyUsed
          totalArea += extracted.areaHa
          if (pic && !picSeen.has(pic.toLowerCase())) {
            picSeen.add(pic.toLowerCase())
            pics.push(pic)
          }
          details.push({
            id: cleanText(rec.id),
            workId: cleanText(work?.workId),
            date: recDate,
            formType: cleanText(rec.formType) || 'spray',
            woNumber: cleanText(work?.woNumber || rec.woNumber),
            paddock: cleanText(work?.pid || rec.paddock),
            unit: unitLabel,
            pic,
            qtyUsed: extracted.qtyUsed,
            areaHa: extracted.areaHa,
            saveType: cleanText(rec.saveType),
          })
        }
        continue
      }

      // Single-paddock QC record
      const recWo = normalizeKeyText(rec.woNumber)
      const recPid = normalizeKeyText(rec.paddock)
      const matchesKey = basis === 'wo_pid'
        ? Boolean(recWo && recWo === targetWo && recPid && recPid === targetLokasi)
        : basis === 'wo'
          ? Boolean(recWo && recWo === targetWo)
          : Boolean(recDate === targetDate && recPid && recPid === targetLokasi)
      if (!matchesKey) continue

      const extracted = extractSinglePaddockUsage(rec, targetMaterial)
      if (!extracted.matched) continue

      totalUsage += extracted.qtyUsed
      totalArea += extracted.areaHa
      if (pic && !picSeen.has(pic.toLowerCase())) {
        picSeen.add(pic.toLowerCase())
        pics.push(pic)
      }
      details.push({
        id: cleanText(rec.id),
        workId: '',
        date: recDate,
        formType: cleanText(rec.formType) || 'spray',
        woNumber: cleanText(rec.woNumber),
        paddock: cleanText(rec.paddock),
        unit: unitLabel,
        pic,
        qtyUsed: extracted.qtyUsed,
        areaHa: extracted.areaHa,
        saveType: cleanText(rec.saveType),
      })
    }

    return {
      pemakaianMaterial: roundQty(totalUsage),
      luasHasil: roundQty(totalArea),
      pic: pics.join(', '),
      matchedQcCount: details.length,
      matchedQcDetails: details,
      matchBasis: basis,
    }
  }

  if (targetWo) {
    if (targetLokasi) {
      const exactWoPid = collect('wo_pid')
      if (exactWoPid.matchedQcCount > 0 || !isLuarPaddock) {
        return exactWoPid
      }
      // For manual "Luar Paddock" labels that never appear as a QC PID, fall back to WO + Material
      return collect('wo')
    }
    return collect('wo')
  }

  if (targetDate && targetLokasi) {
    return collect('date_location')
  }

  return {
    pemakaianMaterial: 0,
    luasHasil: 0,
    pic: '',
    matchedQcCount: 0,
    matchedQcDetails: [],
    matchBasis: 'none',
  }
}

export function computeWithdrawalRow(row, qcRecords = [], options = {}) {
  const qtyRequest = roundQty(Math.max(0, toFiniteNumber(row?.qtyRequest, 0)))
  const qtyDiambil = roundQty(Math.max(0, toFiniteNumber(row?.qtyDiambil, 0)))
  const luasPlan = roundQty(Math.max(0, toFiniteNumber(row?.luasPlan, 0)))
  const uom = cleanText(row?.uom)
  const kekuranganRequest = calculateKekuranganRequest(qtyRequest, qtyDiambil)
  const qcLink = reconcileWithdrawalWithQc(row, qcRecords, options)
  const pemakaianMaterial = qcLink.pemakaianMaterial
  const luasHasil = qcLink.luasHasil
  const pic = qcLink.pic
  const returnQty = calculateReturnQty(qtyDiambil, pemakaianMaterial)

  return {
    ...row,
    tanggal: cleanText(row?.tanggal) || witToday(),
    namaMaterial: cleanText(row?.namaMaterial),
    kemasan: cleanText(row?.kemasan),
    uom,
    uomReturn: uom,
    qtyRequest,
    qtyDiambil,
    kekuranganRequest,
    returnQty,
    luasPlan,
    aktivitas: cleanText(row?.aktivitas),
    lokasi: cleanText(row?.lokasi),
    kodePaddock: cleanText(row?.kodePaddock),
    luarPaddock: Boolean(row?.luarPaddock),
    nomorWo: cleanText(row?.nomorWo),
    noYonyouReqF1: cleanText(row?.noYonyouReqF1),
    status: normalizeWithdrawalStatus(row?.status),
    pic,
    keterangan: cleanText(row?.keterangan),
    pemakaianMaterial,
    luasHasil,
    qcLink,
  }
}

export function validateWithdrawalBatchInput(header, items) {
  const errors = []
  const headerTanggal = cleanText(header?.tanggal)
  const list = Array.isArray(items) ? items : []
  const filled = list.filter(item =>
    cleanText(item?.namaMaterial)
    || cleanText(item?.nomorWo)
    || cleanText(item?.lokasi)
    || cleanText(item?.aktivitas)
    || cleanText(item?.kemasan)
    || toFiniteNumber(item?.qtyRequest, 0) > 0
    || toFiniteNumber(item?.qtyDiambil, 0) > 0,
  )
  if (filled.length === 0) {
    if (headerTanggal && !/^\d{4}-\d{2}-\d{2}$/.test(headerTanggal)) {
      errors.push('Tanggal wajib diisi dengan format YYYY-MM-DD.')
    }
    errors.push('Isi minimal satu baris pengambilan material sebelum menyimpan.')
    return { ok: false, errors, filledItems: [] }
  }
  filled.forEach((item, idx) => {
    const label = `Baris ${idx + 1}`
    const rowTanggal = cleanText(item?.tanggal) || headerTanggal
    if (!/^\d{4}-\d{2}-\d{2}$/.test(rowTanggal)) {
      errors.push(`${label}: Tanggal wajib diisi dengan format YYYY-MM-DD.`)
    }
    if (!cleanText(item?.namaMaterial)) {
      errors.push(`${label}: Nama Material wajib dipilih dari Master Bahan.`)
    }
    const req = toFiniteNumber(item?.qtyRequest, NaN)
    const taken = toFiniteNumber(item?.qtyDiambil, NaN)
    if (!Number.isFinite(req) || req < 0) {
      errors.push(`${label}: Qty Request harus angka ≥ 0.`)
    }
    if (!Number.isFinite(taken) || taken < 0) {
      errors.push(`${label}: Qty Diambil harus angka ≥ 0.`)
    }
  })
  return { ok: errors.length === 0, errors, filledItems: filled }
}

/**
 * Excel-style Fill-Down helper for spreadsheet input columns (`tanggal`, `noYonyouReqF1`, `nomorWo`, `namaMaterial`, etc.):
 * - If `options.value` is provided: applies that value to all rows (or only empty rows if `options.onlyEmpty`).
 * - Otherwise: fills each empty row from the nearest non-empty row above; if no rows are empty, copies row 1 down to all rows.
 * - For `namaMaterial`, also syncs `uom` and `materialId` automatically.
 */
export function fillDownSheetColumn(items = [], field, options = {}) {
  const list = Array.isArray(items) ? items : []
  if (list.length === 0) return []
  const hasExplicitValue = options.value !== undefined
  const onlyEmpty = Boolean(options.onlyEmpty)

  if (hasExplicitValue) {
    const val = cleanText(options.value)
    return list.map(row => {
      if (onlyEmpty && cleanText(row?.[field])) return row
      const next = { ...row, [field]: val }
      if (field === 'namaMaterial') {
        if (options.uom !== undefined) next.uom = cleanText(options.uom)
        if (options.materialId !== undefined) next.materialId = cleanText(options.materialId)
      }
      return next
    })
  }

  const hasEmptyAfterFilled = (() => {
    let seenNonEmpty = false
    for (const row of list) {
      if (cleanText(row?.[field])) seenNonEmpty = true
      else if (seenNonEmpty) return true
    }
    return false
  })()

  if (hasEmptyAfterFilled) {
    let carryVal = ''
    let carryUom = ''
    let carryMatId = ''
    return list.map(row => {
      const current = cleanText(row?.[field])
      if (current) {
        carryVal = current
        if (field === 'namaMaterial') {
          carryUom = cleanText(row?.uom)
          carryMatId = cleanText(row?.materialId)
        }
        return row
      }
      if (!carryVal) return row
      const next = { ...row, [field]: carryVal }
      if (field === 'namaMaterial') {
        next.uom = carryUom
        next.materialId = carryMatId
      }
      return next
    })
  }

  // All rows filled (or only row 1 filled): propagate first non-empty row across all rows
  const sourceRow = list.find(row => cleanText(row?.[field]))
  if (!sourceRow) return list
  const seedVal = cleanText(sourceRow[field])
  return list.map(row => {
    const next = { ...row, [field]: seedVal }
    if (field === 'namaMaterial') {
      next.uom = cleanText(sourceRow.uom)
      next.materialId = cleanText(sourceRow.materialId)
    }
    return next
  })
}

/**
 * Creates the next blank Excel input row while auto-carrying checked sticky fields
 * (`tanggal`, `noYonyouReqF1`, `nomorWo`, `namaMaterial`) from the previous row.
 */
export function buildNextSheetRow(previousRow, stickyFlags = {}, fallbackDate = witToday(), fallbackStatus = 'Belum') {
  const prev = previousRow && typeof previousRow === 'object' ? previousRow : {}
  const carryMat = Boolean(stickyFlags.namaMaterial) && Boolean(cleanText(prev.namaMaterial))
  return {
    tanggal: stickyFlags.tanggal !== false ? (cleanText(prev.tanggal) || fallbackDate) : fallbackDate,
    noYonyouReqF1: stickyFlags.noYonyouReqF1 !== false ? cleanText(prev.noYonyouReqF1) : '',
    nomorWo: stickyFlags.nomorWo ? cleanText(prev.nomorWo) : '',
    lokasi: '',
    aktivitas: stickyFlags.nomorWo ? cleanText(prev.aktivitas) : '',
    luasPlan: '',
    namaMaterial: carryMat ? cleanText(prev.namaMaterial) : '',
    materialId: carryMat ? cleanText(prev.materialId) : '',
    kemasan: carryMat ? cleanText(prev.kemasan) : '',
    uom: carryMat ? cleanText(prev.uom) : '',
    qtyRequest: '',
    qtyDiambil: '',
    status: normalizeWithdrawalStatus(prev.status || fallbackStatus),
    keterangan: '',
  }
}

/**
 * Expands a multi-row withdrawal slip (shared Tanggal & No. Yonyou Req F1 + N independent rows,
 * each able to carry its own Nomor WO, Lokasi/PID, Aktivitas, Luas Plan, Nama Material, Qty, Status)
 * into N flat documents ready to save into Firestore `material_withdrawals`.
 */
export function expandWithdrawalBatchInput(header, items, paddockCodes = [], actor = {}) {
  const check = validateWithdrawalBatchInput(header, items)
  if (!check.ok) {
    return { ok: false, errors: check.errors, docs: [] }
  }
  const defaultStatus = normalizeWithdrawalStatus(header?.status)
  const batchGroupId = cleanText(header?.batchGroupId) || `mwgrp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
  const defaultTanggal = cleanText(header?.tanggal) || witToday()

  const docs = check.filledItems.map((item, idx) => {
    const tanggal = cleanText(item.tanggal) || defaultTanggal
    const rawLokasi = item.lokasi !== undefined ? item.lokasi : header?.lokasi
    const loc = resolveWithdrawalLocation(rawLokasi, paddockCodes)
    const rawLuas = item.luasPlan !== undefined && item.luasPlan !== '' ? item.luasPlan : header?.luasPlan
    const luasPlan = roundQty(Math.max(0, toFiniteNumber(rawLuas, 0)))
    const nomorWo = cleanText(item.nomorWo !== undefined ? item.nomorWo : header?.nomorWo)
    const aktivitas = cleanText(item.aktivitas !== undefined ? item.aktivitas : header?.aktivitas)
    const noYonyouReqF1 = cleanText(item.noYonyouReqF1 !== undefined && cleanText(item.noYonyouReqF1) ? item.noYonyouReqF1 : header?.noYonyouReqF1)
    const status = item.status ? normalizeWithdrawalStatus(item.status) : defaultStatus
    const qtyRequest = roundQty(Math.max(0, toFiniteNumber(item.qtyRequest, 0)))
    const qtyDiambil = roundQty(Math.max(0, toFiniteNumber(item.qtyDiambil, 0)))
    const uom = cleanText(item.uom)
    const id = cleanText(item.id) || `mw_${tanggal.replace(/-/g, '')}_${Date.now().toString(36)}_${idx + 1}_${Math.random().toString(36).slice(2, 5)}`
    return {
      id,
      batchGroupId,
      tanggal,
      namaMaterial: cleanText(item.namaMaterial),
      materialId: cleanText(item.materialId),
      kemasan: cleanText(item.kemasan),
      uom,
      qtyRequest,
      qtyDiambil,
      kekuranganRequest: calculateKekuranganRequest(qtyRequest, qtyDiambil),
      luasPlan,
      aktivitas,
      lokasi: loc.lokasi,
      kodePaddock: loc.kodePaddock,
      luarPaddock: loc.luarPaddock,
      nomorWo,
      noYonyouReqF1,
      status,
      keterangan: cleanText(item.keterangan) || cleanText(header?.keterangan),
      ownerUid: cleanText(item.ownerUid || header?.ownerUid || actor?.uid),
      createdBy: cleanText(item.createdBy || actor?.username || actor?.fullName),
      updatedBy: cleanText(actor?.username || actor?.fullName),
      deleted: false,
    }
  })

  return { ok: true, errors: [], docs }
}

/**
 * Maps a computed row to the standardized SCHEMA_MATERIAL_WITHDRAWAL keys (for ExcelExportMenu round-trip).
 */
export function toSchemaExchangeRow(row) {
  return {
    tanggal: row.tanggal || '',
    nama_material: row.namaMaterial || '',
    kemasan: row.kemasan || '',
    uom: row.uom || '',
    qty_request: roundQty(row.qtyRequest),
    qty_diambil: roundQty(row.qtyDiambil),
    kekurangan_request: roundQty(row.kekuranganRequest),
    return_qty: roundQty(row.returnQty),
    uom_return: row.uom || '',
    luas_plan: roundQty(row.luasPlan),
    aktivitas: row.aktivitas || '',
    lokasi: row.lokasi || '',
    nomor_wo: row.nomorWo || '',
    no_yonyou_req_f1: row.noYonyouReqF1 || '',
    status: normalizeWithdrawalStatus(row.status),
    pic: row.pic || '',
    keterangan: row.keterangan || '',
    pemakaian_material: roundQty(row.pemakaianMaterial),
    luas_hasil: roundQty(row.luasHasil),
  }
}

/**
 * Maps a computed row into an ordered 19-cell array matching Template_Pengambilan_Barang.ods verbatim.
 */
export function toTemplateExportValues(row) {
  return [
    row.tanggal || '',
    row.namaMaterial || '',
    row.kemasan || '',
    row.uom || '',
    roundQty(row.qtyRequest),
    roundQty(row.qtyDiambil),
    roundQty(row.kekuranganRequest),
    roundQty(row.returnQty),
    row.uom || '',
    roundQty(row.luasPlan),
    row.aktivitas || '',
    row.lokasi || '',
    row.nomorWo || '',
    row.noYonyouReqF1 || '',
    normalizeWithdrawalStatus(row.status),
    row.pic || '',
    row.keterangan || '',
    roundQty(row.pemakaianMaterial),
    roundQty(row.luasHasil),
  ]
}

export function calculateWithdrawalSummary(computedRows = []) {
  let totalRequest = 0
  let totalDiambil = 0
  let totalKekurangan = 0
  let totalPemakaian = 0
  let totalReturn = 0
  let totalLuasPlan = 0
  let totalLuasHasil = 0
  let minusReturnCount = 0
  let belumCount = 0
  let selesaiCount = 0
  let cancelCount = 0

  for (const r of computedRows || []) {
    totalRequest += toFiniteNumber(r.qtyRequest, 0)
    totalDiambil += toFiniteNumber(r.qtyDiambil, 0)
    totalKekurangan += toFiniteNumber(r.kekuranganRequest, 0)
    totalPemakaian += toFiniteNumber(r.pemakaianMaterial, 0)
    totalReturn += toFiniteNumber(r.returnQty, 0)
    totalLuasPlan += toFiniteNumber(r.luasPlan, 0)
    totalLuasHasil += toFiniteNumber(r.luasHasil, 0)
    if (toFiniteNumber(r.returnQty, 0) < 0) minusReturnCount++
    const st = normalizeWithdrawalStatus(r.status)
    if (st === 'Selesai') selesaiCount++
    else if (st === 'Cancel') cancelCount++
    else belumCount++
  }

  return {
    totalRows: (computedRows || []).length,
    totalRequest: roundQty(totalRequest),
    totalDiambil: roundQty(totalDiambil),
    totalKekurangan: roundQty(totalKekurangan),
    totalPemakaian: roundQty(totalPemakaian),
    totalReturn: roundQty(totalReturn),
    totalLuasPlan: roundQty(totalLuasPlan),
    totalLuasHasil: roundQty(totalLuasHasil),
    minusReturnCount,
    belumCount,
    selesaiCount,
    cancelCount,
  }
}

export function formatQty(value, maxDecimals = 3) {
  const n = roundQty(value)
  return n.toLocaleString('id-ID', { minimumFractionDigits: 0, maximumFractionDigits: maxDecimals })
}

export function formatWithdrawalWhatsappText(rows = [], options = {}) {
  const list = Array.isArray(rows) ? rows : []
  const title = cleanText(options.title) || 'REKAP PENGAMBILAN MATERIAL'
  const lines = [
    `*${title}*`,
    options.periodLabel ? `Periode: ${cleanText(options.periodLabel)}` : '',
    `Jumlah item: ${list.length}`,
    '',
  ].filter(Boolean)

  list.forEach((r, idx) => {
    const unit = r.uom ? ` ${r.uom}` : ''
    lines.push(
      `${idx + 1}. *${r.namaMaterial}* (${r.tanggal})`,
      `   WO: ${r.nomorWo || '-'} · Yonyou F1: ${r.noYonyouReqF1 || '-'}`,
      `   Aktivitas: ${r.aktivitas || '-'} · Lokasi: ${r.lokasi || '-'}${r.luarPaddock ? ' (Luar Paddock)' : ''}`,
      `   Req: ${formatQty(r.qtyRequest)}${unit} | Diambil: ${formatQty(r.qtyDiambil)}${unit} | Kurang: ${formatQty(r.kekuranganRequest)}${unit}`,
      `   Pakai QC: ${formatQty(r.pemakaianMaterial)}${unit} | Return: ${formatQty(r.returnQty)}${unit} | Luas: ${formatQty(r.luasHasil)}/${formatQty(r.luasPlan)} Ha`,
      `   Status: ${r.status} | PIC QC: ${r.pic || '-'}`,
    )
  })
  return lines.join('\n')
}
