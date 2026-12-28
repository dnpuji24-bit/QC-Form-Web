import { resolveActualQuantity } from './bkmActualSync.mjs'

export const WEEKS = ['W1', 'W2', 'W3', 'W4']

const str = (v) => String(v ?? '').trim()
const num = (v) => {
  if (v === null || v === undefined || v === '') return 0
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}
const norm = (v) => str(v).toLocaleLowerCase('id-ID').replace(/\s+/g, ' ')

export function formatNumberId(value, decimals = 2) {
  const n = Number(value)
  if (!Number.isFinite(n)) return '0,00'
  return n.toLocaleString('id-ID', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })
}

export function formatPercentId(actual, target) {
  if (!Number.isFinite(target) || target <= 0) return '—'
  return (actual / target * 100).toLocaleString('id-ID', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }) + '%'
}

export function formatWeekRange(monthKey, week) {
  const [year, m] = str(monthKey).split('-').map(Number)
  if (!year || !m) return str(week)
  const last = new Date(year, m, 0).getDate()
  const bounds = { W1: [1, 7], W2: [8, 15], W3: [16, 22], W4: [23, last] }
  const [a, b] = bounds[week] || [1, last]
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']
  const monLabel = monthNames[m - 1] || String(m).padStart(2, '0')
  return `${String(a).padStart(2, '0')}–${String(b).padStart(2, '0')} ${monLabel} ${year}`
}

export function normalizeUnitKey(unit) {
  const u = norm(unit).replace(/\.+$/, '')
  if (u === 'l' || u === 'lt' || u === 'ltr' || u === 'liter' || u === 'litre') return 'liter'
  if (u === 'kg' || u === 'kgs' || u === 'kilogram') return 'kg'
  if (u === 'g' || u === 'gr' || u === 'gram') return 'gram'
  if (u === 'ml' || u === 'mililiter' || u === 'milliliter') return 'ml'
  if (u === 'ha' || u === 'hektar' || u === 'hektare') return 'ha'
  return u
}

export function canonicalUnitDisplay(unit) {
  const key = normalizeUnitKey(unit)
  if (key === 'liter') return 'Liter'
  if (key === 'kg') return 'Kg'
  if (key === 'gram') return 'Gram'
  if (key === 'ml') return 'mL'
  if (key === 'ha') return 'Ha'
  return str(unit) || '—'
}

export function shortUnitLabel(unit) {
  const key = normalizeUnitKey(unit)
  if (key === 'liter') return 'L'
  if (key === 'kg') return 'Kg'
  if (key === 'gram') return 'g'
  if (key === 'ml') return 'mL'
  if (key === 'ha') return 'Ha'
  return str(unit) || ''
}

function unitSortRank(unitKey) {
  if (unitKey === 'liter') return 0
  if (unitKey === 'kg') return 1
  if (unitKey === 'ml') return 2
  if (unitKey === 'gram') return 3
  return 9
}

function parsePlanMaterials(raw) {
  const values = Array.isArray(raw?.materialsPreview)
    ? raw.materialsPreview
    : Array.isArray(raw?.materials)
      ? raw.materials
      : Array.isArray(raw?.materialLines)
        ? raw.materialLines
        : Array.isArray(raw?.componentsSnapshot)
          ? raw.componentsSnapshot
          : []
  return values
    .map((value) => {
      const v = value && typeof value === 'object' ? value : {}
      return {
        name: str(v.material || v.materialName || v.activeIngredient || v.label),
        unit: canonicalUnitDisplay(v.doseUnit || v.unit),
        dose: num(v.dosePerHa ?? v.dosage),
      }
    })
    .filter((m) => m.name && m.dose > 0)
}

export function parsePlanFromDoc(id, raw) {
  const r = raw && typeof raw === 'object' ? raw : {}
  return {
    id: str(r.planLineId || r.planCode || id),
    week: str(r.week).toUpperCase(),
    wo: str(r.woNumber),
    pid: str(r.pid).toUpperCase(),
    activity: str(r.activity || r.description),
    description: str(r.description || r.activity),
    code: str(r.operationCode || r.activityCode),
    coa: str(r.coaCode),
    target: num(r.targetAreaHa),
    materials: parsePlanMaterials(r),
  }
}

export function isActiveBkmDailyReport(raw) {
  if (!raw || typeof raw !== 'object') return false
  if (raw.deleted === true || raw.archived === true) return false
  const status = str(raw.status).toLowerCase()
  if (status === 'deleted' || status === 'archived') return false
  return str(raw.sourceOrigin).toUpperCase() === 'BKM' || Boolean(str(raw.bkmDocId))
}

export function parseActualFromDailyReport(id, raw) {
  const r = raw && typeof raw === 'object' ? raw : {}
  const matsRaw = Array.isArray(r.materials) ? r.materials : []
  const materials = matsRaw
    .map((value) => {
      const m = value && typeof value === 'object' ? value : {}
      const totalMaterial = num(m.totalMaterial ?? m.qty ?? m.hi)
      return {
        name: str(m.material || m.name),
        unit: canonicalUnitDisplay(m.unit || m.doseUnit),
        totalMaterial,
      }
    })
    .filter((m) => m.name && m.totalMaterial > 0)

  return {
    id: str(id),
    line: str(r.monthlyPlanLineId),
    wo: str(r.woNumber),
    pid: str(r.pid || r.paddockRaw || r.paddock).toUpperCase(),
    activity: str(r.activity || r.description),
    description: str(r.description || r.activity),
    area: resolveActualQuantity(r).areaHa,
    date: str(r.date),
    isBkm: isActiveBkmDailyReport(r),
    bkmDocId: str(r.bkmDocId),
    materials,
  }
}

export function sameWork(plan, actual, plans) {
  if (!actual.line || norm(actual.line) !== norm(plan.id) || norm(actual.pid) !== norm(plan.pid)) return false
  const siblings = (plans || []).filter((p) => norm(p.id) === norm(plan.id) && norm(p.pid) === norm(plan.pid))
  return siblings.length === 1 || norm(actual.activity) === norm(plan.activity) || norm(actual.activity) === norm(plan.description)
}

function makeMaterialKey(name, unit) {
  return `${norm(name)}|${normalizeUnitKey(unit)}`
}

function formatDoseLabel(doses, shortUnit) {
  if (!doses || !doses.length) return '—'
  const sorted = [...new Set(doses.filter((d) => d > 0).map((d) => Number(d.toFixed(4))))].sort((a, b) => a - b)
  if (!sorted.length) return '—'
  const suffix = shortUnit ? ` ${shortUnit}/Ha` : '/Ha'
  if (sorted.length === 1) return `${formatNumberId(sorted[0])}${suffix}`
  return `${formatNumberId(sorted[0])}–${formatNumberId(sorted[sorted.length - 1])}${suffix}`
}

function findBestRowCandidate(candidates, { activity = '', description = '', materialNames = [] } = {}) {
  if (!candidates.length) return null
  if (candidates.length === 1) return candidates[0]
  const actNorm = norm(activity)
  const descNorm = norm(description)
  const matSet = new Set(materialNames.map(norm).filter(Boolean))

  let best = candidates[0]
  let bestScore = -1
  for (const row of candidates) {
    let score = 0
    if (actNorm && (norm(row.activity) === actNorm || norm(row.description) === actNorm)) score += 4
    if (descNorm && (norm(row.description) === descNorm || norm(row.activity) === descNorm)) score += 2
    if (matSet.size > 0 && row.materials.some((m) => matSet.has(norm(m.name)))) score += 3
    if (score > bestScore) {
      bestScore = score
      best = row
    }
  }
  return best
}

function finalizeUnitTotals(usageList) {
  const byUnit = new Map()
  for (const item of usageList) {
    const unitKey = normalizeUnitKey(item.unit)
    const entry = byUnit.get(unitKey) || {
      unitKey,
      unit: canonicalUnitDisplay(item.unit),
      shortUnit: shortUnitLabel(item.unit),
      count: 0,
      planned: 0,
      estimated: 0,
      remainingPlan: 0,
      bkmActual: 0,
      bkmKnown: false,
      variance: null,
    }
    entry.count += 1
    entry.planned += item.planned
    entry.estimated += item.estimated
    entry.remainingPlan += item.remainingPlan
    if (item.bkmKnown) {
      entry.bkmActual += item.bkmActual
      entry.bkmKnown = true
    }
    byUnit.set(unitKey, entry)
  }
  return [...byUnit.values()]
    .map((u) => ({
      ...u,
      variance: u.bkmKnown ? u.estimated - u.bkmActual : null,
    }))
    .sort((a, b) => {
      const rankDiff = unitSortRank(a.unitKey) - unitSortRank(b.unitKey)
      return rankDiff !== 0 ? rankDiff : a.unit.localeCompare(b.unit, 'id')
    })
}

function finalizeUsageMap(map) {
  return [...map.values()]
    .map((u) => {
      const remainingPlan = u.planned - u.estimated
      return {
        key: u.key,
        name: u.name,
        unit: u.unit,
        shortUnit: u.shortUnit,
        doses: [...u.doses].sort((a, b) => a - b),
        doseLabel: formatDoseLabel(u.doses, u.shortUnit),
        targetHa: u.targetHa,
        actualHa: u.actualHa,
        planned: u.planned,
        estimated: u.estimated,
        remainingPlan,
        bkmActual: u.bkmActual,
        bkmKnown: u.bkmKnown,
        variance: u.bkmKnown ? u.estimated - u.bkmActual : null,
      }
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'id'))
}

function addMaterialContribution(rowState, matName, unit, qty) {
  const cleanQty = num(qty)
  if (cleanQty <= 0 || !str(matName)) return
  const key = makeMaterialKey(matName, unit)
  const prev = rowState.bkmByMaterial.get(key)
  if (prev) {
    prev.qty += cleanQty
  } else {
    rowState.bkmByMaterial.set(key, {
      name: str(matName),
      unit: canonicalUnitDisplay(unit),
      qty: cleanQty,
    })
  }
}

export function buildMonthlyPlanPdfSummary({
  plans = [],
  chosen = [],
  actuals = [],
  bkmRecaps = [],
  weeks = WEEKS,
  cutoff = '',
}) {
  const seenActualForArea = new Set()
  const usedActualIdsForMat = new Set()
  const bkmDocIdsWithSyncedMaterials = new Set()

  const rows = chosen.map((p) => {
    const related = actuals.filter((a) => (!cutoff || a.date <= cutoff) && sameWork(p, a, plans) && !seenActualForArea.has(a.id))
    related.forEach((a) => seenActualForArea.add(a.id))
    const actualHa = related.reduce((sum, a) => sum + num(a.area), 0)
    const rowState = {
      ...p,
      actual: actualHa,
      balance: p.target - actualHa,
      progressPct: p.target > 0 ? (actualHa / p.target) * 100 : null,
      bkmByMaterial: new Map(),
      materialRows: [],
    }

    // Source 1 (Primary): matched BKM daily_reports linked to this plan line
    for (const a of related) {
      if (a.isBkm && Array.isArray(a.materials) && a.materials.length > 0) {
        usedActualIdsForMat.add(a.id)
        if (a.bkmDocId) bkmDocIdsWithSyncedMaterials.add(a.bkmDocId)
        for (const m of a.materials) {
          addMaterialContribution(rowState, m.name, m.unit, m.totalMaterial)
        }
      }
    }
    return rowState
  })

  // Source 2 (Secondary fallback): unmatched active BKM daily_reports matched by WO + PID
  for (const a of actuals) {
    if (!a.isBkm || (cutoff && a.date > cutoff) || usedActualIdsForMat.has(a.id)) continue
    if (!Array.isArray(a.materials) || !a.materials.length) continue
    const woNorm = norm(a.wo)
    const pidNorm = norm(a.pid)
    if (!woNorm || !pidNorm) continue
    const candidates = rows.filter((r) => norm(r.wo) === woNorm && norm(r.pid) === pidNorm)
    const targetRow = findBestRowCandidate(candidates, {
      activity: a.activity,
      description: a.description,
      materialNames: a.materials.map((m) => m.name),
    })
    if (!targetRow) continue
    usedActualIdsForMat.add(a.id)
    if (a.bkmDocId) bkmDocIdsWithSyncedMaterials.add(a.bkmDocId)
    for (const m of a.materials) {
      addMaterialContribution(targetRow, m.name, m.unit, m.totalMaterial)
    }
  }

  // Source 3 (Fallback): unsynced foreman_work_recaps materialEntries
  for (const recap of bkmRecaps || []) {
    if (!recap || typeof recap !== 'object') continue
    const recapId = str(recap.id)
    const recapDate = str(recap.date)
    if (cutoff && recapDate > cutoff) continue
    if (recapId && bkmDocIdsWithSyncedMaterials.has(recapId)) continue
    const entries = Array.isArray(recap.materialEntries) ? recap.materialEntries : []
    for (const entry of entries) {
      const hi = num(entry?.hi)
      const pidNorm = norm(entry?.pid)
      const matName = str(entry?.name)
      const unit = canonicalUnitDisplay(entry?.unit)
      if (hi <= 0 || !pidNorm || !matName) continue
      const woNorm = norm(entry?.wo)
      let candidates = []
      if (woNorm) {
        candidates = rows.filter((r) => norm(r.wo) === woNorm && norm(r.pid) === pidNorm)
      } else {
        const pidRows = rows.filter((r) => norm(r.pid) === pidNorm)
        if (pidRows.length === 1) {
          candidates = pidRows
        } else {
          const matchingMat = pidRows.filter((r) => r.materials.some((m) => norm(m.name) === norm(matName)))
          if (matchingMat.length === 1) candidates = matchingMat
        }
      }
      const targetRow = findBestRowCandidate(candidates, { materialNames: [matName] })
      if (!targetRow) continue
      addMaterialContribution(targetRow, matName, unit, hi)
    }
  }

  // Build row.materialRows + aggregate monthly & weekly usage maps
  const usageMap = new Map()
  const weeklyUsageMaps = new Map()

  const ensureUsageEntry = (map, key, name, unit) => {
    let entry = map.get(key)
    if (!entry) {
      entry = {
        key,
        name,
        unit: canonicalUnitDisplay(unit),
        shortUnit: shortUnitLabel(unit),
        doses: [],
        targetHa: 0,
        actualHa: 0,
        planned: 0,
        estimated: 0,
        bkmActual: 0,
        bkmKnown: false,
      }
      map.set(key, entry)
    }
    return entry
  }

  for (const row of rows) {
    let weekMap = weeklyUsageMaps.get(row.week)
    if (!weekMap) {
      weekMap = new Map()
      weeklyUsageMaps.set(row.week, weekMap)
    }
    const consumedBkmKeys = new Set()
    const seenAreaKeys = new Set()
    const materialRows = []

    for (const m of row.materials) {
      const key = makeMaterialKey(m.name, m.unit)
      const planQty = m.dose * row.target
      const estQty = m.dose * row.actual
      const bkmItem = !consumedBkmKeys.has(key) ? row.bkmByMaterial.get(key) : undefined
      if (bkmItem) consumedBkmKeys.add(key)
      const bkmQty = bkmItem ? bkmItem.qty : 0
      const bkmKnown = Boolean(bkmItem && bkmItem.qty > 0)

      materialRows.push({
        key,
        name: m.name,
        unit: canonicalUnitDisplay(m.unit),
        shortUnit: shortUnitLabel(m.unit),
        dose: m.dose,
        planQty,
        estQty,
        bkmQty,
        bkmKnown,
      })

      const uAll = ensureUsageEntry(usageMap, key, m.name, m.unit)
      const uWeek = ensureUsageEntry(weekMap, key, m.name, m.unit)
      uAll.doses.push(m.dose)
      uWeek.doses.push(m.dose)
      uAll.planned += planQty
      uWeek.planned += planQty
      uAll.estimated += estQty
      uWeek.estimated += estQty
      if (!seenAreaKeys.has(key)) {
        seenAreaKeys.add(key)
        uAll.targetHa += row.target
        uAll.actualHa += row.actual
        uWeek.targetHa += row.target
        uWeek.actualHa += row.actual
      }
      if (bkmKnown) {
        uAll.bkmActual += bkmQty
        uAll.bkmKnown = true
        uWeek.bkmActual += bkmQty
        uWeek.bkmKnown = true
      }
    }

    // Preserve any BKM material usage not listed in the plan's recipe
    for (const [key, bkmItem] of row.bkmByMaterial.entries()) {
      if (consumedBkmKeys.has(key)) continue
      materialRows.push({
        key,
        name: bkmItem.name,
        unit: canonicalUnitDisplay(bkmItem.unit),
        shortUnit: shortUnitLabel(bkmItem.unit),
        dose: 0,
        planQty: 0,
        estQty: 0,
        bkmQty: bkmItem.qty,
        bkmKnown: true,
      })
      const uAll = ensureUsageEntry(usageMap, key, bkmItem.name, bkmItem.unit)
      const uWeek = ensureUsageEntry(weekMap, key, bkmItem.name, bkmItem.unit)
      if (!seenAreaKeys.has(key)) {
        seenAreaKeys.add(key)
        uAll.targetHa += row.target
        uAll.actualHa += row.actual
        uWeek.targetHa += row.target
        uWeek.actualHa += row.actual
      }
      uAll.bkmActual += bkmItem.qty
      uAll.bkmKnown = true
      uWeek.bkmActual += bkmItem.qty
      uWeek.bkmKnown = true
    }

    row.materialRows = materialRows
  }

  // Group rows per week (Option B: WO + Activity + Description + Operation Code + CoA)
  const orderedWeeks = WEEKS.filter((w) => weeks.includes(w))
  const byWeek = orderedWeeks.map((week) => {
    const items = rows.filter((r) => r.week === week)
    const groupMap = new Map()
    for (const item of items) {
      const gKey = [norm(item.wo), norm(item.activity), norm(item.description), norm(item.code), norm(item.coa)].join('|')
      let group = groupMap.get(gKey)
      if (!group) {
        group = {
          key: gKey,
          wo: item.wo || 'LEGACY / NO WO',
          activity: item.activity || '—',
          description: item.description || '',
          code: item.code || '',
          coa: item.coa || '',
          items: [],
          target: 0,
          actual: 0,
          balance: 0,
          progressPct: null,
          materialTotals: [],
          _matMap: new Map(),
        }
        groupMap.set(gKey, group)
      }
      group.items.push(item)
      group.target += item.target
      group.actual += item.actual
      for (const mr of item.materialRows) {
        const prev = group._matMap.get(mr.key) || {
          key: mr.key,
          name: mr.name,
          unit: mr.unit,
          shortUnit: mr.shortUnit,
          planQty: 0,
          estQty: 0,
          bkmQty: 0,
          bkmKnown: false,
        }
        prev.planQty += mr.planQty
        prev.estQty += mr.estQty
        if (mr.bkmKnown) {
          prev.bkmQty += mr.bkmQty
          prev.bkmKnown = true
        }
        group._matMap.set(mr.key, prev)
      }
    }

    const groups = [...groupMap.values()].map((g) => {
      const balance = g.target - g.actual
      return {
        key: g.key,
        wo: g.wo,
        activity: g.activity,
        description: g.description,
        code: g.code,
        coa: g.coa,
        items: g.items,
        target: g.target,
        actual: g.actual,
        balance,
        progressPct: g.target > 0 ? (g.actual / g.target) * 100 : null,
        materialTotals: [...g._matMap.values()],
      }
    })

    const target = items.reduce((sum, r) => sum + r.target, 0)
    const actual = items.reduce((sum, r) => sum + r.actual, 0)
    return {
      week,
      items,
      groups,
      target,
      actual,
      balance: target - actual,
      progressPct: target > 0 ? (actual / target) * 100 : null,
    }
  })

  const usage = finalizeUsageMap(usageMap)
  const unitTotals = finalizeUnitTotals(usage)
  const weeklyUsage = orderedWeeks
    .filter((w) => weeklyUsageMaps.has(w))
    .map((week) => {
      const items = finalizeUsageMap(weeklyUsageMaps.get(week))
      return {
        week,
        items,
        unitTotals: finalizeUnitTotals(items),
      }
    })

  const target = rows.reduce((sum, r) => sum + r.target, 0)
  const actual = rows.reduce((sum, r) => sum + r.actual, 0)

  return {
    rows,
    byWeek,
    usage,
    unitTotals,
    weeklyUsage,
    target,
    actual,
    balance: target - actual,
    progressPct: target > 0 ? (actual / target) * 100 : null,
  }
}
