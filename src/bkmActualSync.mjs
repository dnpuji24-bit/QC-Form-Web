// Pure mapping from Rekap BKM rows to Actual Plan (daily_reports) payloads.
export const BKM_SHIFT_VALUES = ['1', '2']

const text = value => String(value ?? '').trim()
const key = value => text(value).toUpperCase()
const num = value => {
  if (value === null || value === undefined || value === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}
const cleanId = value => text(value).replace(/[^A-Za-z0-9_-]/g, '_')
const validRowKey = value => /^[A-Za-z0-9_-]{1,64}$/.test(text(value))

export function normalizeBkmShift(value) {
  const raw = text(value)
  if (!raw) return ''
  const upper = raw.toUpperCase().replace(/\s+/g, ' ')
  if (upper === '1' || upper === 'SHIFT 1' || upper === 'S1') return '1'
  if (upper === '2' || upper === 'SHIFT 2' || upper === 'S2') return '2'
  return raw.slice(0, 16)
}

export function isAreaUnit(unit) {
  const norm = text(unit).toLowerCase().replace(/\.+$/, '')
  return !norm || norm === 'ha' || norm === 'hektar' || norm === 'hektare'
}

export function resolveActualQuantity(record) {
  const rawUnit = text(record?.actualOutputUnit ?? record?.areaUnit) || 'Ha'
  const isArea = isAreaUnit(rawUnit)
  const rawArea = num(record?.actualAreaHa) ?? 0
  const rawOutput = num(record?.actualOutputQty)
  if (isArea) {
    return {
      isArea: true,
      areaHa: rawArea,
      outputQty: rawOutput ?? rawArea,
      outputUnit: 'Ha',
    }
  }
  // Also protects against legacy BKM-synced docs that stored Kg inside actualAreaHa with areaUnit='Kg'
  return {
    isArea: false,
    areaHa: 0,
    outputQty: rawOutput ?? rawArea,
    outputUnit: rawUnit,
  }
}

export function bkmActualDocId(bkmDocId, rowKey) {
  const docPart = cleanId(bkmDocId) || 'bkm'
  const rowPart = cleanId(rowKey) || 'row'
  return `bkmactual_${docPart}__${rowPart}`
}

export function ensureBkmRowKeys(rows = [], generateKey) {
  const nextKey = generateKey || (() => {
    const uuid = globalThis.crypto?.randomUUID?.()
    if (uuid) return uuid.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24)
    return 'r_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8)
  })
  const used = new Set()
  return (Array.isArray(rows) ? rows : []).map(row => {
    let candidate = validRowKey(row?.rowKey) ? text(row.rowKey) : ''
    if (!candidate || used.has(candidate)) {
      do {
        candidate = cleanId(nextKey()).slice(0, 64) || ('r_' + (used.size + 1))
      } while (used.has(candidate))
    }
    used.add(candidate)
    return { ...row, rowKey: candidate }
  })
}

export function matchBkmMaterialsForRows(eligibleRows = [], materialEntries = []) {
  const byRowIndex = new Map(eligibleRows.map(item => [item.rowIndex, []]))
  for (const entry of Array.isArray(materialEntries) ? materialEntries : []) {
    const pid = key(entry?.pid)
    const name = text(entry?.name)
    const unit = text(entry?.unit)
    const qty = num(entry?.hi)
    if (!pid || !name || !unit || qty === null || qty <= 0) continue

    const entryWo = key(entry?.wo)
    const entryBkm = key(entry?.bkm)
    const pidMatches = eligibleRows.filter(item => key(item.candidate?.pid) === pid)
    if (!pidMatches.length) continue

    let best = pidMatches[0]
    let bestScore = -1
    for (const candidateRow of pidMatches) {
      const rowWo = key(candidateRow.candidate?.wo)
      const rowBkm = key(candidateRow.bkm)
      let score = 0
      if (entryBkm && rowBkm) {
        if (entryBkm === rowBkm) score += 4
        else score -= 2
      }
      if (entryWo && rowWo) {
        if (entryWo === rowWo) score += 2
        else score -= 1
      }
      if (score > bestScore) {
        bestScore = score
        best = candidateRow
      }
    }
    byRowIndex.get(best.rowIndex)?.push({
      code: text(entry?.code),
      material: name,
      unit,
      totalMaterial: qty,
    })
  }

  const out = new Map()
  for (const item of eligibleRows) {
    const rawList = byRowIndex.get(item.rowIndex) || []
    const merged = new Map()
    for (const mat of rawList) {
      const matKey = JSON.stringify([key(mat.material), key(mat.unit)])
      const prev = merged.get(matKey)
      if (prev) {
        prev.totalMaterial = Number((prev.totalMaterial + mat.totalMaterial).toFixed(4))
        if (!prev.code && mat.code) prev.code = mat.code
      } else {
        merged.set(matKey, { ...mat })
      }
    }
    const isArea = item.isArea !== undefined ? Boolean(item.isArea) : isAreaUnit(item.candidate?.uom)
    const areaHa = isArea ? Number(item.hi || 0) : 0
    out.set(
      item.rowIndex,
      [...merged.values()].map(mat => ({
        material: mat.material,
        ...(mat.code ? { code: mat.code } : {}),
        dosePerHa: areaHa > 0 ? Number((mat.totalMaterial / areaHa).toFixed(4)) : 0,
        doseUnit: mat.unit,
        totalMaterial: mat.totalMaterial,
        unit: mat.unit,
      })),
    )
  }
  return out
}

export function buildBkmActualPlan({
  bkmDocId,
  revision = 1,
  date,
  company = '',
  number = '',
  resolvedRows = [],
  materialEntries = [],
  username = '',
  existingSyncedIds = [],
}) {
  const docId = text(bkmDocId)
  const dateStr = text(date)
  const companyCode = key(company)
  const headerBkm = text(number)
  const year = /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? Number(dateStr.slice(0, 4)) : 0
  const monthKey = /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? dateStr.slice(0, 7) : ''

  const eligible = []
  const skipped = []
  const usedRowKeys = new Set()

  for (let rowIndex = 0; rowIndex < resolvedRows.length; rowIndex++) {
    const row = resolvedRows[rowIndex]
    const candidate = row?.candidate
    if (!candidate) continue
    const pid = key(candidate.pid)
    const description = text(candidate.description || candidate.activity)
    if (!pid || !description) {
      skipped.push({ rowIndex, pid, description, reason: 'Paddock atau deskripsi belum lengkap' })
      continue
    }
    if (candidate.conflict) {
      skipped.push({ rowIndex, pid, description, reason: 'Sumber Actual tumpang tindih; rekonsiliasi dahulu' })
      continue
    }
    const hi = num(row?.realization?.hi)
    if (hi === null || hi <= 0) {
      skipped.push({ rowIndex, pid, description, reason: 'HI kosong atau 0' })
      continue
    }
    let rowKey = validRowKey(row?.rowKey) ? text(row.rowKey) : `row-${rowIndex + 1}`
    if (usedRowKeys.has(rowKey)) rowKey = `${rowKey}-${rowIndex + 1}`
    usedRowKeys.add(rowKey)

    const uom = text(candidate.uom) || 'Ha'
    const isArea = isAreaUnit(uom)

    eligible.push({
      rowIndex,
      rowKey,
      row,
      candidate,
      hi,
      uom,
      isArea,
      bkm: text(row?.bkm || headerBkm),
    })
  }

  const materialMap = matchBkmMaterialsForRows(eligible, materialEntries)
  const existingSet = new Set((existingSyncedIds || []).map(text).filter(Boolean))

  const entries = eligible.map(item => {
    const { rowIndex, rowKey, row, candidate, hi, uom, isArea, bkm } = item
    const actualDocId = bkmActualDocId(docId, rowKey)
    const dailyPlanId = text(candidate.dailyPlanId)
    const monthlyPlanLineId = text(candidate.monthlyPlanLineId)
    const plannedDailyAreaHa = num(candidate.plannedDailyAreaHa) ?? 0
    const hkRaw = row?.hkOverride !== undefined && row?.hkOverride !== null ? num(row.hkOverride) : num(candidate.hk)
    const manpower = hkRaw !== null && hkRaw >= 0 ? hkRaw : 0
    const shiftValue = normalizeBkmShift(row?.shift || candidate.shift) || '1'
    const actualAreaHa = isArea ? hi : 0
    const dailyVarianceHa = isArea && plannedDailyAreaHa > 0 ? Number((plannedDailyAreaHa - hi).toFixed(4)) : 0
    const notes = [bkm ? `BKM ${bkm}` : '', text(row?.note)].filter(Boolean).join(' · ')
    const isUpdate = existingSet.has(actualDocId)

    return {
      docId: actualDocId,
      rowKey,
      rowIndex,
      isUpdate,
      payload: {
        actualReportId: actualDocId,
        workGroupId: `BKM-${cleanId(docId)}`,
        planningOrder: rowIndex + 1,
        dailySourcePlanIdRaw: dailyPlanId,
        sourceType: text(candidate.sourceType) || (monthlyPlanLineId ? 'MONTHLY' : 'ADHOC'),
        dailyPlanId,
        dailyLinkStatus: dailyPlanId ? 'LINKED' : 'NOT_FOUND',
        monthlyPlanLineId,
        monthlyLinkStatus: monthlyPlanLineId ? 'LINKED' : 'NOT_APPLICABLE',
        date: dateStr,
        year,
        monthKey,
        shift: shiftValue,
        dailyShift: text(candidate.shift),
        plannedShift: text(candidate.plannedShift),
        woNumber: text(candidate.wo),
        operationCode: text(candidate.operationCode),
        coaCode: text(candidate.coaCode),
        department: text(candidate.department),
        activity: text(candidate.activity || candidate.description),
        description: text(candidate.description),
        paddockRaw: key(candidate.pid),
        pid: key(candidate.pid),
        actualAreaHa,
        areaUnit: uom,
        actualOutputQty: hi,
        actualOutputUnit: uom,
        manpower,
        unitName: '',
        unitReady: 0,
        unitStandby: 0,
        unitBreakdown: 0,
        foreman: text(candidate.foreman),
        assistant: '',
        notes,
        materials: materialMap.get(rowIndex) || [],
        plannedDailyAreaHa,
        dailyVarianceHa,
        companyCode: companyCode || key(candidate.company),
        farm: text(candidate.farm),
        masterPending: false,
        sourceOrigin: 'BKM',
        lastModifiedSource: 'BKM',
        bkmDocId: docId,
        bkmNumber: bkm,
        bkmRowKey: rowKey,
        bkmRevision: Number(revision) || 1,
        status: 'final',
        finalized: true,
        deleted: false,
        ...(username ? { updatedBy: username } : {}),
      },
    }
  })

  const activeIds = entries.map(entry => entry.docId)
  const activeSet = new Set(activeIds)
  const toCreate = entries.filter(entry => !entry.isUpdate)
  const toUpdate = entries.filter(entry => entry.isUpdate)
  const toSoftDelete = [...existingSet].filter(id => !activeSet.has(id))

  return {
    entries,
    toCreate,
    toUpdate,
    toSoftDelete,
    skipped,
    activeIds,
  }
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/

const BKM_ROLE_LABELS = {
  owner: 'Owner',
  asisten: 'Asisten',
  manager: 'Manager',
  admin: 'Admin',
  mandor_spraying: 'Mandor Spraying',
  mandor_fertilizer: 'Mandor Fertilizer',
}

function formatBkmRole(rawRole) {
  const value = text(rawRole)
  if (!value) return ''
  const lower = value.toLowerCase()
  if (BKM_ROLE_LABELS[lower]) return BKM_ROLE_LABELS[lower]
  return value
    .replaceAll('_', ' ')
    .replace(/\b\w/g, char => char.toUpperCase())
}

export function normalizeBkmDateRange(dateFrom, dateTo) {
  const from = text(dateFrom)
  const to = text(dateTo) || from
  if (!ISO_DATE_RE.test(from) || !ISO_DATE_RE.test(to)) {
    return {
      valid: false,
      from,
      to,
      error: 'Format tanggal tidak valid. Gunakan YYYY-MM-DD.',
    }
  }
  if (from > to) {
    return {
      valid: false,
      from,
      to,
      error: 'Tanggal Dari tidak boleh lebih besar dari Tanggal Sampai.',
    }
  }
  return { valid: true, from, to, error: '' }
}

export function resolveBkmInputterAccount({ ownerUid = '', profile = null, fallbackUsername = '' } = {}) {
  const uid = text(ownerUid)
  const fullName = text(profile?.fullName)
  const username = text(profile?.username)
  const email = text(profile?.email)
  const role = formatBkmRole(profile?.role)
  const fallback = text(fallbackUsername)

  const label = fullName || username || email || fallback || (uid ? `UID ${uid.slice(0, 8)}` : '—')
  let handle = ''
  if (username && username.toLowerCase() !== label.toLowerCase()) {
    handle = username
  } else if (fullName && !username && email && email.toLowerCase() !== label.toLowerCase()) {
    handle = email
  }

  return { label, username: handle, role }
}

export function sortBkmRecapsForList(docs = []) {
  return [...(Array.isArray(docs) ? docs : [])].sort((a, b) => {
    const dateCmp = text(b?.date).localeCompare(text(a?.date))
    if (dateCmp !== 0) return dateCmp
    const companyCmp = text(a?.company).localeCompare(text(b?.company), 'id', { numeric: true })
    if (companyCmp !== 0) return companyCmp
    return text(a?.number).localeCompare(text(b?.number), 'id', { numeric: true })
  })
}

export function buildCleanedBkmDocument({
  current = {},
  format = {},
  createBlankRow,
  createBlankMaterial,
  rowCount = 10,
} = {}) {
  const safeRowCount = Math.max(1, Math.floor(Number(rowCount) || 10))
  const opCols = Array.isArray(format?.operationColumns) ? [...format.operationColumns] : []
  const matCols = Array.isArray(format?.materialColumns) ? [...format.materialColumns] : []
  const sheetTitle = text(format?.sheetTitle) || text(current?.sheetTitle) || 'REKAP BUKU KERJA MANDOR'

  return {
    id: '',
    revision: 0,
    date: text(current?.date),
    company: text(current?.company),
    division: text(current?.division) || 'UnM',
    number: '',
    sheetTitle,
    actualSync: undefined,
    operationTotal: undefined,
    ownerUid: undefined,
    inputtedByLabel: undefined,
    inputtedByUsername: undefined,
    inputtedByRole: undefined,
    rows: Array.from({ length: safeRowCount }, () => createBlankRow(opCols.length)),
    operationColumns: opCols,
    materialColumns: matCols,
    materialEntries: matCols.length
      ? Array.from({ length: safeRowCount }, () => createBlankMaterial(matCols.length))
      : undefined,
  }
}

export function shouldAutoSyncBkmSource({
  view = '',
  serverAvailable = false,
  uid = '',
  editable = false,
  reportId = '',
  date = '',
  loadedDate = '',
} = {}) {
  if (view !== 'input') return false
  if (!serverAvailable) return false
  if (!text(uid)) return false
  if (!editable) return false
  if (text(reportId)) return false
  const targetDate = text(date)
  if (!ISO_DATE_RE.test(targetDate)) return false
  return targetDate !== text(loadedDate)
}

function addWithUpper(set, rawValue) {
  const cleaned = text(rawValue)
  if (!cleaned) return
  set.add(cleaned)
  const upper = cleaned.toUpperCase()
  if (upper !== cleaned) set.add(upper)
}

export function extractBkmDateScope({ daily = [], actual = [] } = {}) {
  const lineSet = new Set()
  const woSet = new Set()
  const pidSet = new Set()
  for (const row of [...(Array.isArray(daily) ? daily : []), ...(Array.isArray(actual) ? actual : [])]) {
    if (!row || typeof row !== 'object') continue
    const lineId = text(row.monthlyPlanLineId)
    if (lineId) lineSet.add(lineId)
    addWithUpper(woSet, row.woNumber)
    addWithUpper(pidSet, row.pid || row.paddockRaw)
  }
  return {
    lines: [...lineSet],
    activeWos: [...woSet],
    activePids: [...pidSet],
  }
}

export function mergeScopedBkmSources({
  date = '',
  actual = [],
  history = [],
  bkmActualsByWo = [],
  withdrawalsToday = [],
  withdrawalsByWo = [],
  withdrawalsByPid = [],
} = {}) {
  const asOfDate = text(date)
  const withdrawalMap = new Map()
  for (const w of [
    ...(Array.isArray(withdrawalsToday) ? withdrawalsToday : []),
    ...(Array.isArray(withdrawalsByWo) ? withdrawalsByWo : []),
    ...(Array.isArray(withdrawalsByPid) ? withdrawalsByPid : []),
  ]) {
    if (!w || !text(w.id)) continue
    const tanggal = text(w.tanggal)
    if (asOfDate && tanggal && tanggal > asOfDate) continue
    withdrawalMap.set(w.id, w)
  }

  const bkmActualMap = new Map()
  for (const r of [
    ...(Array.isArray(actual) ? actual : []),
    ...(Array.isArray(history) ? history : []),
    ...(Array.isArray(bkmActualsByWo) ? bkmActualsByWo : []),
  ]) {
    if (!r || !text(r.id)) continue
    const isBkm = text(r.sourceOrigin).toUpperCase() === 'BKM' || Boolean(text(r.bkmDocId))
    if (!isBkm) continue
    const recDate = text(r.date)
    if (asOfDate && recDate && recDate > asOfDate) continue
    bkmActualMap.set(r.id, r)
  }

  return {
    withdrawals: [...withdrawalMap.values()],
    bkmActuals: [...bkmActualMap.values()],
  }
}

export function summarizeBkmRecapJobs({
  resolvedRows = [],
  bkmDocId = '',
  syncedActualIds = [],
} = {}) {
  const rows = Array.isArray(resolvedRows) ? resolvedRows : []
  const syncedSet = new Set(Array.isArray(syncedActualIds) ? syncedActualIds.map(id => text(id)).filter(Boolean) : [])
  const hasSyncedList = syncedSet.size > 0 && Boolean(text(bkmDocId))
  const groups = new Map()
  let totalRows = 0

  for (const row of rows) {
    if (!row || typeof row !== 'object') continue
    const cand = row.candidate
    const wo = text(cand?.wo || row?.operationFields?.wo)
    const pid = text(cand?.pid || row?.operationFields?.pid)
    const activity = text(cand?.description || cand?.activity || row?.operationFields?.description)
    if (!cand && !pid && !activity) continue

    totalRows += 1
    const upperWo = wo.toUpperCase()
    const upperPid = pid.toUpperCase()
    const upperActivity = activity.toUpperCase()
    const key = upperWo
      ? `WO|${upperWo}|${upperPid}`
      : `MANUAL|${upperPid}|${upperActivity}`

    let group = groups.get(key)
    if (!group) {
      group = {
        key,
        wo,
        pid: pid || '—',
        activitySet: new Set(),
        shiftSet: new Set(),
        rowCount: 0,
        syncedRowCount: 0,
        hkSum: 0,
        hasHk: false,
        unitMap: new Map(),
      }
      groups.set(key, group)
    }

    group.rowCount += 1
    if (activity) group.activitySet.add(activity)
    const shift = normalizeBkmShift(row.shift || cand?.shift)
    if (shift) group.shiftSet.add(shift)

    const hkVal = num(row.hkOverride ?? cand?.hk)
    if (hkVal !== null) {
      group.hkSum += hkVal
      group.hasHk = true
    }

    const hiVal = num(row.realization?.hi ?? row.hiOverride)
    const unitLabel = text(cand?.uom || row?.operationFields?.uom)
    if (hiVal !== null && hiVal > 0) {
      const unitKey = (unitLabel || 'Unit').toLowerCase()
      const existing = group.unitMap.get(unitKey)
      if (existing) {
        existing.total += hiVal
      } else {
        group.unitMap.set(unitKey, { unit: unitLabel || 'Unit', total: hiVal })
      }
    }

    const rowKey = text(row.rowKey)
    if (hasSyncedList && rowKey && syncedSet.has(bkmActualDocId(bkmDocId, rowKey))) {
      group.syncedRowCount += 1
    } else if (!hasSyncedList && hiVal !== null && hiVal > 0) {
      group.syncedRowCount += 1
    }
  }

  const roundNum = val => Math.round(val * 10000) / 10000
  const items = [...groups.values()]
    .map(g => ({
      key: g.key,
      wo: g.wo,
      pid: g.pid,
      activities: [...g.activitySet],
      rowCount: g.rowCount,
      syncedRowCount: g.syncedRowCount,
      shifts: [...g.shiftSet].sort((a, b) => a.localeCompare(b, 'id', { numeric: true })),
      totalHk: g.hasHk ? roundNum(g.hkSum) : null,
      outputsByUnit: [...g.unitMap.values()].map(o => ({ unit: o.unit, total: roundNum(o.total) })),
    }))
    .sort((a, b) => {
      const aHasWo = a.wo ? 0 : 1
      const bHasWo = b.wo ? 0 : 1
      if (aHasWo !== bHasWo) return aHasWo - bHasWo
      const woCmp = a.wo.localeCompare(b.wo, 'id', { numeric: true })
      if (woCmp !== 0) return woCmp
      return a.pid.localeCompare(b.pid, 'id', { numeric: true })
    })

  return {
    totalRows,
    uniqueGroups: items.length,
    items,
  }
}

export function extractBkmRecapWoNumbers(doc = {}) {
  const seen = new Map()
  const addWo = raw => {
    const val = text(raw)
    if (!val) return
    const upper = val.toUpperCase()
    if (!seen.has(upper)) seen.set(upper, val)
  }
  const rows = Array.isArray(doc?.rows) ? doc.rows : []
  for (const r of rows) {
    if (!r || typeof r !== 'object') continue
    addWo(r.candidate?.wo)
    addWo(r.operationFields?.wo)
    addWo(r.filterWo)
  }
  const mats = Array.isArray(doc?.materialEntries) ? doc.materialEntries : []
  for (const m of mats) {
    if (!m || typeof m !== 'object') continue
    addWo(m.wo)
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b, 'id', { numeric: true }))
}

export function sortAndFilterBkmRecaps(
  docs = [],
  { sortBy = 'date', sortDir = 'desc', query = '' } = {},
) {
  const list = Array.isArray(docs) ? docs : []
  const q = text(query).toLowerCase()
  const dir = sortDir === 'asc' ? 1 : -1

  const filtered = q
    ? list.filter(doc => {
        if (!doc || typeof doc !== 'object') return false
        const wos = extractBkmRecapWoNumbers(doc)
        const haystackParts = [
          doc.number,
          doc.company,
          doc.division,
          doc.date,
          doc.inputtedByLabel,
          doc.inputtedByUsername,
          doc.inputtedByRole,
          ...wos,
        ]
        const rows = Array.isArray(doc.rows) ? doc.rows : []
        for (const r of rows) {
          if (!r || typeof r !== 'object') continue
          haystackParts.push(
            r.candidate?.pid,
            r.candidate?.description,
            r.candidate?.activity,
            r.operationFields?.pid,
            r.operationFields?.description,
          )
        }
        return haystackParts.some(part => text(part).toLowerCase().includes(q))
      })
    : [...list]

  const isEmptyLabel = v => {
    const t = text(v)
    return !t || t === '—' || t === '-'
  }

  return filtered.sort((a, b) => {
    const aWos = extractBkmRecapWoNumbers(a)
    const bWos = extractBkmRecapWoNumbers(b)
    const aWo = aWos[0] || ''
    const bWo = bWos[0] || ''
    const aDate = text(a?.date)
    const bDate = text(b?.date)
    const aInput = text(a?.inputtedByLabel)
    const bInput = text(b?.inputtedByLabel)

    const idTie = text(a?.id).localeCompare(text(b?.id))

    if (sortBy === 'inputter') {
      const aEmpty = isEmptyLabel(aInput)
      const bEmpty = isEmptyLabel(bInput)
      if (aEmpty !== bEmpty) return aEmpty ? 1 : -1
      if (!aEmpty && !bEmpty) {
        const cmp = aInput.localeCompare(bInput, 'id', { numeric: true })
        if (cmp !== 0) return cmp * dir
      }
      const dCmp = bDate.localeCompare(aDate)
      if (dCmp !== 0) return dCmp
      if (aWo || bWo) {
        if (!aWo) return 1
        if (!bWo) return -1
        const woCmp = aWo.localeCompare(bWo, 'id', { numeric: true })
        if (woCmp !== 0) return woCmp
      }
      return idTie
    }

    if (sortBy === 'wo') {
      const aEmpty = !aWo
      const bEmpty = !bWo
      if (aEmpty !== bEmpty) return aEmpty ? 1 : -1
      if (!aEmpty && !bEmpty) {
        const cmp = aWo.localeCompare(bWo, 'id', { numeric: true })
        if (cmp !== 0) return cmp * dir
      }
      const dCmp = bDate.localeCompare(aDate)
      if (dCmp !== 0) return dCmp
      const inCmp = aInput.localeCompare(bInput, 'id', { numeric: true })
      if (inCmp !== 0) return inCmp
      return idTie
    }

    // Default: sort by date
    const dateCmp = aDate.localeCompare(bDate)
    if (dateCmp !== 0) return dateCmp * dir
    const companyCmp = text(a?.company).localeCompare(text(b?.company), 'id', { numeric: true })
    if (companyCmp !== 0) return companyCmp
    const numCmp = text(a?.number).localeCompare(text(b?.number), 'id', { numeric: true })
    if (numCmp !== 0) return numCmp
    if (aWo || bWo) {
      if (!aWo) return 1
      if (!bWo) return -1
      const woCmp = aWo.localeCompare(bWo, 'id', { numeric: true })
      if (woCmp !== 0) return woCmp
    }
    return idTie
  })
}


