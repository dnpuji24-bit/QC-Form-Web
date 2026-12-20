/**
 * Pure domain module for Rekap BKM -> Material auto-pull & HI/SHI reconciliation
 * sourced from "Pengambilan Material" (`material_withdrawals`) and prior BKM
 * Actual Plan usage (`daily_reports` where `sourceOrigin === 'BKM'`).
 * Zero browser/Firebase dependencies so both Vite app and Node tests share identical logic.
 */

const cleanText = value => String(value ?? '').replace(/\s+/g, ' ').trim()
const keyText = value => cleanText(value).toUpperCase()

const toNum = value => {
  if (value === null || value === undefined || value === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

const roundQty = value => {
  const n = toNum(value) ?? 0
  const rounded = Math.round(n * 1000) / 1000
  return Object.is(rounded, -0) ? 0 : rounded
}

const CANCELLED_STATUSES = new Set(['cancel', 'cancelled', 'canceled', 'batal', 'dibatalkan'])

function isCancelledWithdrawal(w) {
  if (!w || typeof w !== 'object') return true
  if (w.deleted === true) return true
  return CANCELLED_STATUSES.has(cleanText(w.status).toLowerCase())
}

function isActiveWithdrawal(w, asOfDate) {
  if (!w || typeof w !== 'object') return false
  if (isCancelledWithdrawal(w)) return false
  const tanggal = cleanText(w.tanggal)
  if (!tanggal) return false
  if (asOfDate && tanggal > asOfDate) return false
  const qtyDiambil = toNum(w.qtyDiambil) ?? 0
  if (qtyDiambil <= 0) return false
  if (!cleanText(w.namaMaterial)) return false
  return true
}

function isActivePriorBkmActual(rec, asOfDate, excludeBkmDocId) {
  if (!rec || typeof rec !== 'object') return false
  const isBkm = keyText(rec.sourceOrigin) === 'BKM' || Boolean(cleanText(rec.bkmDocId))
  if (!isBkm) return false
  if (rec.deleted === true || rec.archived === true) return false
  const status = cleanText(rec.status).toLowerCase()
  if (status === 'deleted' || status === 'archived') return false
  const recDate = cleanText(rec.date)
  if (!recDate) return false
  if (asOfDate && recDate > asOfDate) return false
  const excluded = cleanText(excludeBkmDocId)
  if (excluded && cleanText(rec.bkmDocId) === excluded) return false
  return true
}

function withdrawalMatchesTarget(w, targetPid, targetWo) {
  if (!targetPid) return false
  const wPid = keyText(w.kodePaddock || w.lokasi)
  const wWo = keyText(w.nomorWo)
  const isLuar = Boolean(w.luarPaddock) && !cleanText(w.kodePaddock)
  if (targetWo) {
    if (wWo) {
      return wWo === targetWo && (wPid === targetPid || !wPid || isLuar)
    }
    return wPid === targetPid
  }
  return wPid === targetPid
}

function computePriorBkmMaterialUsage({
  bkmActuals = [],
  date = '',
  pid = '',
  wo = '',
  materialName = '',
  excludeBkmDocId = '',
}) {
  const targetPid = keyText(pid)
  const targetWo = keyText(wo)
  const targetMat = keyText(materialName)
  const asOfDate = cleanText(date)
  if (!targetPid || !targetMat) return 0

  let total = 0
  for (const rec of bkmActuals || []) {
    if (!isActivePriorBkmActual(rec, asOfDate, excludeBkmDocId)) continue
    const recPid = keyText(rec.pid || rec.paddockRaw || rec.paddock)
    if (recPid !== targetPid) continue
    const recWo = keyText(rec.woNumber)
    if (targetWo && recWo && recWo !== targetWo) continue
    const mats = Array.isArray(rec.materials) ? rec.materials : []
    for (const m of mats) {
      if (keyText(m?.material || m?.name) === targetMat) {
        total += Math.max(0, toNum(m?.totalMaterial ?? m?.qty ?? m?.hi) ?? 0)
      }
    }
  }
  return roundQty(total)
}

function findMasterMaterial(masterMaterials, matKey) {
  const matches = (masterMaterials || []).filter(
    m => keyText(m?.materialName || m?.name) === matKey,
  )
  if (!matches.length) return { code: '', unit: '' }
  const first = matches[0]
  return {
    code: cleanText(first.materialCode || first.materialNumber || first.noMaterial || first.code),
    unit: cleanText(first.unit || first.uom),
  }
}

function rowMatchesSheetGroup(other, targetPid, targetWo, targetMat) {
  if (!other || typeof other !== 'object') return false
  if (keyText(other.pid) !== targetPid) return false
  if (keyText(other.name) !== targetMat) return false
  const otherWo = keyText(other.wo)
  if (targetWo && otherWo && otherWo !== targetWo) return false
  return true
}

/**
 * Builds candidate material rows for a paddock/WO from `material_withdrawals`
 * and prior BKM usage (`daily_reports` where `sourceOrigin === 'BKM'`).
 */
export function buildCandidateMaterialsFromWithdrawals({
  date = '',
  pid = '',
  wo = '',
  withdrawals = [],
  bkmActuals = [],
  masterMaterials = [],
  excludeBkmDocId = '',
} = {}) {
  const targetPid = keyText(pid)
  const targetWo = keyText(wo)
  const asOfDate = cleanText(date)
  if (!targetPid) return []

  const grouped = new Map()
  for (const w of withdrawals || []) {
    if (!isActiveWithdrawal(w, asOfDate)) continue
    if (!withdrawalMatchesTarget(w, targetPid, targetWo)) continue

    const matName = cleanText(w.namaMaterial)
    const matKey = keyText(matName)
    if (!matKey) continue

    const qtyDiambil = toNum(w.qtyDiambil) ?? 0
    const wDate = cleanText(w.tanggal)
    const yonyou = cleanText(w.noYonyouReqF1)
    const isSelesai = cleanText(w.status).toLowerCase() === 'selesai'

    let entry = grouped.get(matKey)
    if (!entry) {
      const master = findMasterMaterial(masterMaterials, matKey)
      entry = {
        matKey,
        name: matName,
        unit: cleanText(w.uom) || master.unit,
        code: master.code,
        withdrawnToday: 0,
        withdrawnToDate: 0,
        hasOpenStatus: false,
        yonyouSet: new Set(),
        dateSet: new Set(),
        withdrawalCount: 0,
      }
      grouped.set(matKey, entry)
    } else if (!entry.unit && cleanText(w.uom)) {
      entry.unit = cleanText(w.uom)
    }

    if (wDate === asOfDate) {
      entry.withdrawnToday += qtyDiambil
    }
    entry.withdrawnToDate += qtyDiambil
    if (!isSelesai) entry.hasOpenStatus = true
    if (yonyou) entry.yonyouSet.add(yonyou)
    if (wDate) entry.dateSet.add(wDate)
    entry.withdrawalCount += 1
  }

  const results = []
  for (const item of grouped.values()) {
    const priorUsed = computePriorBkmMaterialUsage({
      bkmActuals,
      date: asOfDate,
      pid: targetPid,
      wo: targetWo,
      materialName: item.name,
      excludeBkmDocId,
    })
    const withdrawnToday = roundQty(item.withdrawnToday)
    const withdrawnToDate = roundQty(item.withdrawnToDate)

    if (withdrawnToday <= 0 && !item.hasOpenStatus && priorUsed >= withdrawnToDate) {
      continue
    }

    const hi = withdrawnToday > 0 ? withdrawnToday : null
    const shi = roundQty(priorUsed + (hi ?? 0))
    const remaining = roundQty(withdrawnToDate - shi)

    results.push({
      code: item.code,
      name: item.name,
      unit: item.unit,
      hi,
      shi,
      priorUsed,
      withdrawnToday,
      withdrawnToDate,
      remaining,
      yonyouNumbers: [...item.yonyouSet],
      withdrawalDates: [...item.dateSet].sort(),
      withdrawalCount: item.withdrawalCount,
    })
  }

  return results.sort((a, b) => a.name.localeCompare(b.name, 'id'))
}

/**
 * Reconciles a single Rekap BKM Material row against total withdrawals up to `date`
 * and cumulative BKM usage (prior BKM docs + rows in the current BKM sheet).
 */
export function reconcileBkmMaterialRow({
  row,
  allRows = [],
  rowIndex = -1,
  date = '',
  withdrawals = [],
  bkmActuals = [],
  excludeBkmDocId = '',
} = {}) {
  const targetPid = keyText(row?.pid)
  const targetWo = keyText(row?.wo)
  const targetMat = keyText(row?.name)
  const asOfDate = cleanText(date)

  if (!targetPid || !targetMat) {
    return {
      matched: false,
      status: 'empty',
      withdrawnToday: 0,
      withdrawnToDate: 0,
      priorUsed: 0,
      earlierSheetHi: 0,
      totalSheetHi: 0,
      expectedShi: null,
      effectiveShi: null,
      totalUsedToDate: 0,
      remaining: 0,
      shiMismatch: false,
      yonyouNumbers: [],
      withdrawalDates: [],
      withdrawalCount: 0,
    }
  }

  let withdrawnToday = 0
  let withdrawnToDate = 0
  let withdrawalCount = 0
  const yonyouSet = new Set()
  const dateSet = new Set()

  for (const w of withdrawals || []) {
    if (!isActiveWithdrawal(w, asOfDate)) continue
    if (!withdrawalMatchesTarget(w, targetPid, targetWo)) continue
    if (keyText(w.namaMaterial) !== targetMat) continue

    const qtyDiambil = toNum(w.qtyDiambil) ?? 0
    const wDate = cleanText(w.tanggal)
    if (wDate === asOfDate) withdrawnToday += qtyDiambil
    withdrawnToDate += qtyDiambil
    withdrawalCount += 1
    const yonyou = cleanText(w.noYonyouReqF1)
    if (yonyou) yonyouSet.add(yonyou)
    if (wDate) dateSet.add(wDate)
  }

  withdrawnToday = roundQty(withdrawnToday)
  withdrawnToDate = roundQty(withdrawnToDate)

  const priorUsed = computePriorBkmMaterialUsage({
    bkmActuals,
    date: asOfDate,
    pid: targetPid,
    wo: targetWo,
    materialName: row?.name,
    excludeBkmDocId,
  })

  let earlierSheetHi = 0
  let totalSheetHi = 0
  const currentHi = Math.max(0, toNum(row?.hi) ?? 0)

  if (rowIndex >= 0 && Array.isArray(allRows) && allRows.length > 0) {
    allRows.forEach((other, idx) => {
      if (!rowMatchesSheetGroup(other, targetPid, targetWo, targetMat)) return
      const qty = Math.max(0, toNum(other?.hi) ?? 0)
      if (idx < rowIndex) earlierSheetHi += qty
      totalSheetHi += qty
    })
  } else {
    totalSheetHi = currentHi
  }

  earlierSheetHi = roundQty(earlierSheetHi)
  totalSheetHi = roundQty(totalSheetHi)

  const expectedShi = roundQty(priorUsed + earlierSheetHi + currentHi)
  const explicitShi = toNum(row?.shi)
  const effectiveShi = explicitShi !== null ? roundQty(explicitShi) : expectedShi
  const totalUsedToDate = roundQty(priorUsed + totalSheetHi)
  const remaining = roundQty(withdrawnToDate - totalUsedToDate)
  const shiMismatch = explicitShi !== null && Math.abs(explicitShi - expectedShi) > 0.001

  let status = 'under'
  if (withdrawnToDate <= 0) status = 'no_withdrawal'
  else if (remaining < 0) status = 'over'
  else if (remaining === 0) status = 'exact'

  return {
    matched: withdrawalCount > 0,
    status,
    withdrawnToday,
    withdrawnToDate,
    priorUsed,
    earlierSheetHi,
    totalSheetHi,
    expectedShi,
    effectiveShi,
    totalUsedToDate,
    remaining,
    shiMismatch,
    yonyouNumbers: [...yonyouSet],
    withdrawalDates: [...dateSet].sort(),
    withdrawalCount,
  }
}

/**
 * Recomputes running cumulative SHI for each filled row in a Material sheet
 * (`priorUsed + earlierSheetHi + currentHi`). Leaves `preserveManualIndex` untouched.
 */
export function recomputeMaterialSheetShi(
  rows = [],
  {
    date = '',
    withdrawals = [],
    bkmActuals = [],
    excludeBkmDocId = '',
    preserveManualIndex = -1,
  } = {},
) {
  const list = Array.isArray(rows) ? rows : []
  const asOfDate = cleanText(date)
  const runningByKey = new Map()
  const priorCache = new Map()

  return list.map((row, idx) => {
    const targetPid = keyText(row?.pid)
    const targetWo = keyText(row?.wo)
    const targetMat = keyText(row?.name)
    if (!targetPid || !targetMat) return row

    const groupKey = JSON.stringify([targetPid, targetWo, targetMat])
    const fallbackPriorKey = JSON.stringify([targetPid, '', targetMat])
    let priorUsed
    if (priorCache.has(groupKey)) {
      priorUsed = priorCache.get(groupKey)
    } else {
      priorUsed = computePriorBkmMaterialUsage({
        bkmActuals,
        date: asOfDate,
        pid: targetPid,
        wo: targetWo,
        materialName: row?.name,
        excludeBkmDocId,
      })
      priorCache.set(groupKey, priorUsed)
    }

    const earlier = runningByKey.get(groupKey) ?? (targetWo ? 0 : (runningByKey.get(fallbackPriorKey) ?? 0))
    const currentHi = Math.max(0, toNum(row?.hi) ?? 0)
    const nextRunning = roundQty(earlier + currentHi)
    runningByKey.set(groupKey, nextRunning)

    if (idx === preserveManualIndex) return row
    if (priorUsed === 0 && (row?.hi === null || row?.hi === undefined || row?.hi === '')) {
      return { ...row, shi: null }
    }
    return { ...row, shi: roundQty(priorUsed + nextRunning) }
  })
}

/**
 * Generates the Material entry grid rows for Rekap BKM from Pengambilan Material
 * across all unique `(pid, wo)` pairs present in the Operation rows.
 */
export function buildBkmWithdrawalMaterialGrid({
  date = '',
  bkmDocId = '',
  operationRows = [],
  materialColumnsCount = 0,
  minRows = 10,
  withdrawals = [],
  bkmActuals = [],
  masterMaterials = [],
  fallbackBkmNumber = '',
} = {}) {
  const colCount = Math.max(0, Number(materialColumnsCount) || 0)
  const makeBlank = () => ({
    pid: '',
    code: '',
    name: '',
    unit: '',
    hi: null,
    shi: null,
    wo: '',
    bkm: '',
    note: '',
    extra: Array(colCount).fill(''),
  })

  const seenPairs = new Set()
  const pairs = []
  for (const op of operationRows || []) {
    const pid = keyText(op?.pid)
    const wo = keyText(op?.wo)
    if (!pid) continue
    const pairKey = JSON.stringify([pid, wo])
    if (seenPairs.has(pairKey)) continue
    seenPairs.add(pairKey)
    pairs.push({
      pid,
      wo: cleanText(op?.wo),
      bkm: cleanText(op?.bkm),
    })
  }

  const out = []
  for (const pair of pairs) {
    const items = buildCandidateMaterialsFromWithdrawals({
      date,
      pid: pair.pid,
      wo: pair.wo,
      withdrawals,
      bkmActuals,
      masterMaterials,
      excludeBkmDocId: bkmDocId,
    })
    for (const item of items) {
      out.push({
        pid: pair.pid,
        code: item.code,
        name: item.name,
        unit: item.unit,
        hi: item.hi,
        shi: item.shi,
        wo: pair.wo,
        bkm: pair.bkm || cleanText(fallbackBkmNumber),
        note: item.yonyouNumbers.length
          ? `Pengambilan ${item.yonyouNumbers.join(', ')}`
          : 'Dari Pengambilan Material',
        extra: Array(colCount).fill(''),
      })
    }
  }

  const targetLen = Math.max(Math.max(0, Number(minRows) || 0), out.length)
  while (out.length < targetLen) out.push(makeBlank())
  return out
}
