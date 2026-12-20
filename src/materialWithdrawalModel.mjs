/**
 * Pure domain model for "Pengambilan Material" (Material Withdrawal & BKM Usage Reconciliation).
 * Zero browser/Firebase dependencies so both Vite app and Node unit tests share identical logic.
 *
 * Formulas confirmed by Product Owner:
 * - Kekurangan Request = max(0, qtyRequest - qtyDiambil)
 * - Return = qtyDiambil - pemakaianMaterial (signed; displays negative numbers when usage exceeds withdrawn qty)
 * - BKM Auto-Pull (100% dari Rekapan BKM):
 *   Priority 1 (`wo_pid`): NOMOR WO + LOKASI/PID + NAMA MATERIAL (lintas tanggal) — mencegah dobel hitung antar PID.
 *   Priority 2 (`wo`): NOMOR WO + NAMA MATERIAL (lintas tanggal) — bila Lokasi kosong atau Luar Paddock manual.
 *   Priority 3 (`date_location`): TANGGAL + LOKASI/PADDOCK + NAMA MATERIAL — fallback bila Nomor WO kosong.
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

function lookupDisplayName(raw, userDisplayMap) {
  const cleaned = cleanText(raw)
  if (!cleaned) return ''
  if (userDisplayMap && typeof userDisplayMap === 'object') {
    const mapped = userDisplayMap[cleaned] || userDisplayMap[cleaned.toLowerCase()]
    if (mapped && cleanText(mapped)) return cleanText(mapped)
  }
  return cleaned
}

function isActiveRecord(record) {
  if (!record || typeof record !== 'object') return false
  if (record.deleted === true || record.archived === true) return false
  const status = cleanText(record.status).toLowerCase()
  if (status === 'archived' || status === 'deleted') return false
  return true
}

function isRawBkmRecapDoc(record) {
  if (!record || typeof record !== 'object') return false
  if (record.sourceKind === 'bkm_recap') return true
  if (cleanText(record.sourceOrigin).toUpperCase() === 'BKM') return false
  return Array.isArray(record.rows) || Array.isArray(record.materialEntries)
}

function isSyncedBkmActualDoc(record) {
  if (!record || typeof record !== 'object') return false
  return cleanText(record.sourceOrigin).toUpperCase() === 'BKM'
}

function extractBkmOperationRows(rec) {
  const headerBkm = cleanText(rec.number)
  const rawRows = Array.isArray(rec.rows) ? rec.rows : []
  const out = []
  for (const opRow of rawRows) {
    const cand = opRow?.candidate && typeof opRow.candidate === 'object' ? opRow.candidate : {}
    const opFields = opRow?.operationFields && typeof opRow.operationFields === 'object' ? opRow.operationFields : {}
    const pid = cleanText(opFields.pid ?? cand.pid ?? opRow?.pid)
    const wo = cleanText(opFields.wo ?? cand.wo ?? opRow?.wo ?? opRow?.filterWo)
    const bkmNo = cleanText(opRow?.bkm || headerBkm)
    const description = cleanText(opFields.description ?? cand.description ?? cand.activity ?? opRow?.description ?? opRow?.activity)
    const foreman = cleanText(cand.foreman ?? opRow?.foreman)
    const hiOverride = opRow?.hiOverride
    const hiRaw = hiOverride !== undefined && hiOverride !== null
      ? toFiniteNumber(hiOverride, 0)
      : (opRow?.hiManual ? 0 : toFiniteNumber(cand.hi ?? opRow?.hi, 0))
    const hi = Math.max(0, hiRaw)
    if (!pid && !wo && !description) continue
    out.push({
      pid,
      pidKey: normalizeKeyText(pid),
      wo,
      woKey: normalizeKeyText(wo),
      bkmNo,
      bkmKey: normalizeKeyText(bkmNo),
      description,
      foreman,
      hi,
      candidateMaterials: Array.isArray(cand.material) ? cand.material : [],
    })
  }
  return out
}

function extractRawBkmMaterialEntries(rec, opRows) {
  const headerBkm = cleanText(rec.number)
  if (Array.isArray(rec.materialEntries)) {
    return rec.materialEntries.map((entry, idx) => ({
      idx,
      pid: cleanText(entry?.pid),
      code: cleanText(entry?.code),
      name: cleanText(entry?.name || entry?.material),
      unit: cleanText(entry?.unit),
      qty: Math.max(0, toFiniteNumber(entry?.hi ?? entry?.totalMaterial ?? entry?.qty, 0)),
      wo: cleanText(entry?.wo),
      bkmNo: cleanText(entry?.bkm || headerBkm),
      note: cleanText(entry?.note),
    }))
  }
  // Legacy BKM snapshots before explicit materialEntries carried material allocations on candidate.material
  const legacy = []
  let idx = 0
  for (const op of opRows) {
    for (const mat of op.candidateMaterials) {
      legacy.push({
        idx: idx++,
        pid: op.pid,
        code: cleanText(mat?.code),
        name: cleanText(mat?.name || mat?.material),
        unit: cleanText(mat?.unit),
        qty: Math.max(0, toFiniteNumber(mat?.hi ?? mat?.totalMaterial ?? mat?.qty, 0)),
        wo: op.wo,
        bkmNo: op.bkmNo,
        note: '',
      })
    }
  }
  return legacy
}

function matchesMaterialKey(matName, matCode, targetMaterial, targetMaterialCode) {
  const nameKey = normalizeKeyText(matName)
  const codeKey = normalizeKeyText(matCode)
  if (nameKey && nameKey === targetMaterial) return true
  if (codeKey && codeKey === targetMaterial) return true
  if (targetMaterialCode && codeKey && codeKey === targetMaterialCode) return true
  return false
}

/**
 * Reconciles a material withdrawal row exclusively with BKM recap records
 * (`foreman_work_recaps` + synced BKM rows in `daily_reports` where `sourceOrigin === 'BKM'`,
 * deduplicated by `bkmDocId` so unsynced/synced BKM docs are never double-counted):
 * - Priority 1 (`wo_pid`): NOMOR WO + LOKASI/PID + NAMA MATERIAL (lintas tanggal) — mencegah
 *   dobel hitung ketika 1 Nomor WO mencakup banyak PID.
 * - Priority 2 (`wo`): NOMOR WO + NAMA MATERIAL (lintas tanggal) — dipakai bila Lokasi kosong,
 *   atau bila Lokasi manual (Luar Paddock) tidak cocok dengan PID mana pun di BKM.
 * - Priority 3 (`date_location`): TANGGAL + LOKASI/PADDOCK + NAMA MATERIAL — fallback bila Nomor WO kosong.
 */
export function reconcileWithdrawalWithBkm(row, bkmRecords = [], options = {}) {
  const targetMaterial = normalizeKeyText(row?.namaMaterial)
  const targetMaterialCode = normalizeKeyText(row?.materialCode || '')
  if (!targetMaterial) {
    return {
      pemakaianMaterial: 0,
      luasHasil: 0,
      pic: '',
      matchedCount: 0,
      matchedDetails: [],
      matchedBkmCount: 0,
      matchedBkmDetails: [],
      matchBasis: 'none',
    }
  }

  const targetWo = normalizeKeyText(row?.nomorWo)
  const targetDate = cleanText(row?.tanggal)
  const targetLokasi = normalizeKeyText(row?.kodePaddock || row?.lokasi)
  const isLuarPaddock = Boolean(row?.luarPaddock) && !cleanText(row?.kodePaddock)
  const userDisplayMap = options.userDisplayMap

  // Identify raw foreman_work_recaps doc IDs so synced daily_reports mirrors of the same BKM doc
  // are never counted twice.
  const loadedBkmDocIds = new Set()
  for (const rec of bkmRecords || []) {
    if (!isActiveRecord(rec)) continue
    if (isRawBkmRecapDoc(rec)) {
      const id = cleanText(rec.id)
      if (id) loadedBkmDocIds.add(id)
    }
  }

  function collect(basis) {
    let totalUsage = 0
    let totalArea = 0
    const pics = []
    const picSeen = new Set()
    const details = []

    const pushPic = value => {
      const resolved = lookupDisplayName(value, userDisplayMap)
      if (!resolved) return
      const key = resolved.toLowerCase()
      if (!picSeen.has(key)) {
        picSeen.add(key)
        pics.push(resolved)
      }
    }

    for (const rec of bkmRecords || []) {
      if (!isActiveRecord(rec)) continue

      if (isRawBkmRecapDoc(rec)) {
        const docId = cleanText(rec.id)
        const recDate = cleanText(rec.date)
        const company = cleanText(rec.company)
        const division = cleanText(rec.division)
        const headerBkm = cleanText(rec.number)
        const syncedBy = cleanText(rec.actualSync?.syncedBy)
        const ownerMapped = rec.ownerUid && userDisplayMap
          ? (userDisplayMap[cleanText(rec.ownerUid)] || userDisplayMap[cleanText(rec.ownerUid).toLowerCase()] || '')
          : ''
        const docFallbackPic = lookupDisplayName(
          syncedBy || cleanText(rec.updatedBy) || cleanText(rec.createdBy) || ownerMapped,
          userDisplayMap,
        )
        const opRows = extractBkmOperationRows(rec)
        const matEntries = extractRawBkmMaterialEntries(rec, opRows)
        const countedAreaKeys = new Set()

        for (const entry of matEntries) {
          if (entry.qty <= 0) continue
          if (!matchesMaterialKey(entry.name, entry.code, targetMaterial, targetMaterialCode)) continue

          const entryPidKey = normalizeKeyText(entry.pid)
          const entryBkmKey = normalizeKeyText(entry.bkmNo)
          let effectiveWo = entry.wo
          let effectiveWoKey = normalizeKeyText(effectiveWo)

          // If material entry omitted WO, inherit from matching operation row(s) in the same BKM doc
          if (!effectiveWoKey && entryPidKey) {
            const matchingOps = opRows.filter(op => op.pidKey === entryPidKey && (!entryBkmKey || !op.bkmKey || op.bkmKey === entryBkmKey))
            const uniqueWos = [...new Set(matchingOps.map(op => op.wo).filter(Boolean))]
            if (uniqueWos.length === 1) {
              effectiveWo = uniqueWos[0]
              effectiveWoKey = normalizeKeyText(effectiveWo)
            }
          }

          const matchesKey = basis === 'wo_pid'
            ? Boolean(effectiveWoKey && effectiveWoKey === targetWo && entryPidKey && entryPidKey === targetLokasi)
            : basis === 'wo'
              ? Boolean(effectiveWoKey && effectiveWoKey === targetWo)
              : Boolean(recDate === targetDate && entryPidKey && entryPidKey === targetLokasi)
          if (!matchesKey) continue

          // Resolve matching operation row(s) in this BKM for Luas Hasil (HI), Activity, and Foreman/PIC
          const matchedOps = opRows.filter(op => {
            if (entryPidKey && op.pidKey !== entryPidKey) return false
            if (effectiveWoKey && op.woKey && op.woKey !== effectiveWoKey) return false
            if (entryBkmKey && op.bkmKey && op.bkmKey !== entryBkmKey) return false
            return true
          })
          const areaKey = `${docId}::${effectiveWoKey}::${entryPidKey}::${entryBkmKey}`
          let rowAreaHa = 0
          if (!countedAreaKeys.has(areaKey)) {
            countedAreaKeys.add(areaKey)
            rowAreaHa = matchedOps.reduce((sum, op) => sum + op.hi, 0)
          }

          const opForemen = [...new Set(matchedOps.map(op => op.foreman).filter(Boolean))]
          const rowPic = opForemen.length > 0
            ? opForemen.map(f => lookupDisplayName(f, userDisplayMap)).join(', ')
            : (docFallbackPic || (entry.bkmNo ? `BKM ${entry.bkmNo}` : ''))
          if (opForemen.length > 0) {
            opForemen.forEach(pushPic)
          } else if (docFallbackPic) {
            pushPic(docFallbackPic)
          }

          const activityLabel = [...new Set(matchedOps.map(op => op.description).filter(Boolean))].join(', ')
          totalUsage += entry.qty
          totalArea += rowAreaHa
          details.push({
            id: docId,
            workId: `bkm-mat-${entry.idx}`,
            date: recDate,
            bkmNumber: entry.bkmNo || headerBkm,
            company,
            division,
            woNumber: effectiveWo,
            paddock: entry.pid,
            activity: activityLabel,
            pic: rowPic,
            qtyUsed: roundQty(entry.qty),
            areaHa: roundQty(rowAreaHa),
            sourceLabel: rec.actualSync ? 'Rekap BKM (Tersinkron)' : 'Rekap BKM',
          })
        }
        continue
      }

      if (isSyncedBkmActualDoc(rec)) {
        const bkmDocId = cleanText(rec.bkmDocId)
        if (bkmDocId && loadedBkmDocIds.has(bkmDocId)) continue

        const recDate = cleanText(rec.date)
        const recWo = normalizeKeyText(rec.woNumber)
        const recPid = normalizeKeyText(rec.pid || rec.paddockRaw)
        const matchesKey = basis === 'wo_pid'
          ? Boolean(recWo && recWo === targetWo && recPid && recPid === targetLokasi)
          : basis === 'wo'
            ? Boolean(recWo && recWo === targetWo)
            : Boolean(recDate === targetDate && recPid && recPid === targetLokasi)
        if (!matchesKey) continue

        const materials = Array.isArray(rec.materials) ? rec.materials : []
        let qtyUsed = 0
        let matched = false
        for (const mat of materials) {
          if (matchesMaterialKey(mat?.material || mat?.name, mat?.code, targetMaterial, targetMaterialCode)) {
            const q = Math.max(0, toFiniteNumber(mat?.totalMaterial ?? mat?.hi ?? mat?.qty, 0))
            if (q > 0) {
              matched = true
              qtyUsed += q
            }
          }
        }
        if (!matched || qtyUsed <= 0) continue

        const areaHa = Math.max(0, toFiniteNumber(rec.actualAreaHa, 0))
        const rawPic = cleanText(rec.foreman) || cleanText(rec.updatedBy) || cleanText(rec.createdBy)
        const pic = lookupDisplayName(rawPic, userDisplayMap)
        if (pic) pushPic(pic)

        totalUsage += qtyUsed
        totalArea += areaHa
        details.push({
          id: bkmDocId || cleanText(rec.id),
          workId: cleanText(rec.bkmRowKey || rec.id),
          date: recDate,
          bkmNumber: cleanText(rec.bkmNumber),
          company: cleanText(rec.companyCode),
          division: cleanText(rec.department),
          woNumber: cleanText(rec.woNumber),
          paddock: cleanText(rec.pid || rec.paddockRaw),
          activity: cleanText(rec.activity || rec.description),
          pic,
          qtyUsed: roundQty(qtyUsed),
          areaHa: roundQty(areaHa),
          sourceLabel: 'Rekap BKM → Actual',
        })
      }
    }

    const roundedUsage = roundQty(totalUsage)
    const roundedArea = roundQty(totalArea)
    return {
      pemakaianMaterial: roundedUsage,
      luasHasil: roundedArea,
      pic: pics.join(', '),
      matchedCount: details.length,
      matchedDetails: details,
      matchedBkmCount: details.length,
      matchedBkmDetails: details,
      matchBasis: basis,
    }
  }

  if (targetWo) {
    if (targetLokasi) {
      const exactWoPid = collect('wo_pid')
      if (exactWoPid.matchedBkmCount > 0 || !isLuarPaddock) {
        return exactWoPid
      }
      // For manual "Luar Paddock" labels that never appear as a BKM PID, fall back to WO + Material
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
    matchedCount: 0,
    matchedDetails: [],
    matchedBkmCount: 0,
    matchedBkmDetails: [],
    matchBasis: 'none',
  }
}

export function computeWithdrawalRow(row, bkmRecords = [], options = {}) {
  const qtyRequest = roundQty(Math.max(0, toFiniteNumber(row?.qtyRequest, 0)))
  const qtyDiambil = roundQty(Math.max(0, toFiniteNumber(row?.qtyDiambil, 0)))
  const luasPlan = roundQty(Math.max(0, toFiniteNumber(row?.luasPlan, 0)))
  const uom = cleanText(row?.uom)
  const kekuranganRequest = calculateKekuranganRequest(qtyRequest, qtyDiambil)
  const bkmLink = reconcileWithdrawalWithBkm(row, bkmRecords, options)
  const pemakaianMaterial = bkmLink.pemakaianMaterial
  const luasHasil = bkmLink.luasHasil
  const pic = bkmLink.pic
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
    bkmLink,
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
      `   Pakai BKM: ${formatQty(r.pemakaianMaterial)}${unit} | Return: ${formatQty(r.returnQty)}${unit} | Luas: ${formatQty(r.luasHasil)}/${formatQty(r.luasPlan)} Ha`,
      `   Status: ${r.status} | PIC BKM: ${r.pic || '-'}`,
    )
  })
  return lines.join('\n')
}
