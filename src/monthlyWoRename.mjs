/**
 * Pure domain helpers for renaming a Monthly Plan's WO number (`woNumber`)
 * and determining every connected document that should cascade-update.
 * Zero browser/Firebase dependencies so Vite app and Node unit tests share identical logic.
 */

const text = value => String(value ?? '').trim()

export function normalizeMonthlyWo(value) {
  return text(value).toUpperCase()
}

export function isValidMonthlyWo(value) {
  return /^[A-Z0-9][A-Z0-9._/-]{0,79}$/.test(normalizeMonthlyWo(value))
}

export function monthlyWoDocId(wo) {
  return encodeURIComponent(normalizeMonthlyWo(wo).replaceAll('/', '-')).slice(0, 1400)
}

/**
 * Checks Firestore `work_orders/{woKey}` create rules (firestore.rules L1017-1028):
 * - Doc ID of monthly_plans must equal `planLineId` (`existsAfter(monthly_plans/{planLineId})`)
 * - `coaCode` numeric 1..20 chars
 * - `plannedShift` in ['1', '2', 'ALL']
 */
export function canCreateWorkOrderHeader(plan, planDocId, newWo) {
  if (!plan || typeof plan !== 'object') return false
  if (!isValidMonthlyWo(newWo)) return false
  const planLineId = text(plan.planLineId)
  if (!planLineId || text(planDocId) !== planLineId) return false
  if (!/^[0-9]{1,20}$/.test(text(plan.coaCode))) return false
  if (!['1', '2', 'ALL'].includes(text(plan.plannedShift))) return false
  if (!text(plan.pid)) return false
  if (!text(plan.activity || plan.description)) return false
  return true
}

export function selectSiblingPlansForWoRename(allMonthlyPlans = [], editingPlan, applyToSiblingPlans = false) {
  if (!editingPlan || typeof editingPlan !== 'object') {
    return { targetPlans: [], siblingPlans: [], targetPlanLineIds: [], targetPids: [] }
  }
  const oldWo = normalizeMonthlyWo(editingPlan.woNumber)
  const company = normalizeMonthlyWo(editingPlan.companyCode)

  const siblingPlans = oldWo
    ? (Array.isArray(allMonthlyPlans) ? allMonthlyPlans : []).filter(p => {
        if (!p || typeof p !== 'object') return false
        if (p.deleted === true) return false
        if (p.id === editingPlan.id) return false
        if (normalizeMonthlyWo(p.woNumber) !== oldWo) return false
        const pCompany = normalizeMonthlyWo(p.companyCode)
        if (company && pCompany && pCompany !== company) return false
        return true
      })
    : []

  const targetPlans = applyToSiblingPlans ? [editingPlan, ...siblingPlans] : [editingPlan]
  const targetPlanLineIds = [...new Set(targetPlans.map(p => text(p.planLineId)).filter(Boolean))]
  const targetPids = [...new Set(targetPlans.map(p => normalizeMonthlyWo(p.pid)).filter(Boolean))]

  return { targetPlans, siblingPlans, targetPlanLineIds, targetPids }
}

export function filterDailyPlansForWoRename(dailyPlans = [], targetPlanLineIds = [], newWo = '') {
  const nextWo = normalizeMonthlyWo(newWo)
  const idSet = new Set((targetPlanLineIds || []).map(x => text(x)).filter(Boolean))
  return (Array.isArray(dailyPlans) ? dailyPlans : []).filter(d => {
    if (!d || typeof d !== 'object') return false
    if (d.deleted === true) return false
    if (!idSet.has(text(d.monthlyPlanLineId))) return false
    return normalizeMonthlyWo(d.woNumber) !== nextWo
  })
}

export function filterActualReportsForWoRename(actualReports = [], targetPlanLineIds = [], newWo = '') {
  const nextWo = normalizeMonthlyWo(newWo)
  const idSet = new Set((targetPlanLineIds || []).map(x => text(x)).filter(Boolean))
  const eligible = []
  const skippedQc = []

  for (const r of Array.isArray(actualReports) ? actualReports : []) {
    if (!r || typeof r !== 'object') continue
    if (r.deleted === true) continue
    if (!idSet.has(text(r.monthlyPlanLineId))) continue
    if (normalizeMonthlyWo(r.woNumber) === nextWo) continue

    const isQc = normalizeMonthlyWo(r.sourceOrigin) === 'QC' || Boolean(text(r.qcRecordId))
    if (isQc) skippedQc.push(r)
    else eligible.push(r)
  }

  return { eligible, skippedQc }
}

export function filterWithdrawalsForWoRename(
  withdrawals = [],
  { oldWo = '', newWo = '', targetPids = [], applyToSiblingPlans = false } = {},
) {
  const prevWo = normalizeMonthlyWo(oldWo)
  const nextWo = normalizeMonthlyWo(newWo)
  if (!prevWo || prevWo === nextWo) return []
  const pidSet = new Set((targetPids || []).map(p => normalizeMonthlyWo(p)).filter(Boolean))

  return (Array.isArray(withdrawals) ? withdrawals : []).filter(w => {
    if (!w || typeof w !== 'object') return false
    if (w.deleted === true) return false
    if (normalizeMonthlyWo(w.nomorWo) !== prevWo) return false
    if (applyToSiblingPlans) return true
    const wPid = normalizeMonthlyWo(w.kodePaddock || w.lokasi)
    return pidSet.has(wPid)
  })
}

export function patchBkmSnapshotWo(
  bkmDoc,
  { targetPlanLineIds = [], targetPids = [], oldWo = '', newWo = '', applyToSiblingPlans = false } = {},
) {
  const idSet = new Set((targetPlanLineIds || []).map(x => text(x)).filter(Boolean))
  const pidSet = new Set((targetPids || []).map(p => normalizeMonthlyWo(p)).filter(Boolean))
  const prevWo = normalizeMonthlyWo(oldWo)
  const nextWo = normalizeMonthlyWo(newWo)
  let changed = false

  const rawRows = Array.isArray(bkmDoc?.rows) ? bkmDoc.rows : []
  const nextRows = rawRows.map(row => {
    if (!row || typeof row !== 'object') return row
    const lineId = text(row.candidate?.monthlyPlanLineId)
    const rowWo = normalizeMonthlyWo(row.candidate?.wo || row.filterWo || row.operationFields?.wo)
    const rowPid = normalizeMonthlyWo(row.candidate?.pid || row.operationFields?.pid)
    const matchedByLine = Boolean(lineId && idSet.has(lineId))
    const matchedByWo = Boolean(prevWo && rowWo === prevWo && (applyToSiblingPlans || pidSet.has(rowPid)))
    if (!matchedByLine && !matchedByWo) return row

    let rowChanged = false
    const updated = { ...row }

    if (row.candidate && typeof row.candidate === 'object' && normalizeMonthlyWo(row.candidate.wo) !== nextWo) {
      updated.candidate = { ...row.candidate, wo: nextWo }
      rowChanged = true
    }
    if (text(row.filterWo) && normalizeMonthlyWo(row.filterWo) !== nextWo) {
      updated.filterWo = nextWo
      rowChanged = true
    }
    if (
      row.operationFields
      && typeof row.operationFields === 'object'
      && 'wo' in row.operationFields
      && normalizeMonthlyWo(row.operationFields.wo) !== nextWo
    ) {
      updated.operationFields = { ...row.operationFields, wo: nextWo }
      rowChanged = true
    }

    if (rowChanged) changed = true
    return rowChanged ? updated : row
  })

  let nextMaterialEntries
  if (Array.isArray(bkmDoc?.materialEntries)) {
    nextMaterialEntries = bkmDoc.materialEntries.map(m => {
      if (!m || typeof m !== 'object' || !prevWo) return m
      const mWo = normalizeMonthlyWo(m.wo)
      const mPid = normalizeMonthlyWo(m.pid)
      if (mWo !== prevWo) return m
      if (!applyToSiblingPlans && !pidSet.has(mPid)) return m
      if (mWo === nextWo) return m
      changed = true
      return { ...m, wo: nextWo }
    })
  }

  return { changed, rows: nextRows, materialEntries: nextMaterialEntries }
}

export function formatWoCascadeSummary({ oldWo = '', newWo = '', counts = {}, skipped = [] } = {}) {
  const fromLabel = text(oldWo) || '(kosong)'
  const toLabel = normalizeMonthlyWo(newWo) || '(kosong)'
  const parts = []
  if ((counts.monthly || 0) > 0) parts.push(`${counts.monthly} Monthly Plan`)
  if ((counts.daily || 0) > 0) parts.push(`${counts.daily} Daily Plan`)
  if ((counts.actual || 0) > 0) parts.push(`${counts.actual} Actual Plan`)
  if ((counts.withdrawal || 0) > 0) parts.push(`${counts.withdrawal} Pengambilan Material`)
  if ((counts.bkm || 0) > 0) parts.push(`${counts.bkm} Rekap BKM`)

  const lines = [
    `Nomor WO diubah: ${fromLabel} → ${toLabel}.`,
    parts.length
      ? `Data tersambung ikut diperbarui: ${parts.join(', ')}.`
      : 'Tidak ada data tersambung tambahan yang perlu diubah.',
  ]
  if (Array.isArray(skipped) && skipped.length > 0) {
    lines.push(`Dilewati (${skipped.length}): ${skipped.slice(0, 4).join('; ')}${skipped.length > 4 ? '; …' : ''}.`)
  }
  return lines.join('\n')
}

function posNum(value) {
  const n = Number(String(value ?? '').replace(',', '.'))
  return Number.isFinite(n) && n > 0 ? n : 0
}

function nonNegNum(value) {
  const n = Number(String(value ?? '').replace(',', '.'))
  return Number.isFinite(n) && n > 0 ? n : 0
}

function lowerKey(value) {
  return text(value).toLowerCase().replace(/\s+/g, ' ')
}

export function normalizePlanComponents(items = []) {
  if (!Array.isArray(items)) return []
  const out = []
  for (let i = 0; i < items.length; i += 1) {
    const raw = items[i]
    if (!raw || typeof raw !== 'object') continue
    const name = text(raw.activeIngredient || raw.material || raw.name || raw.label)
    const dosePerHa = posNum(raw.dosePerHa ?? raw.dosage ?? raw.dose)
    if (!name || dosePerHa <= 0) continue
    const unit = text(raw.unit || raw.uom || raw.doseUnit)
    out.push({
      sequence: out.length + 1,
      label: text(raw.label) || `Bahan ${out.length + 1}`,
      activeIngredient: name,
      material: name,
      dosePerHa,
      unit,
    })
  }
  return out
}

export function buildMaterialsPreviewForArea(components = [], areaHa = 0) {
  const norm = normalizePlanComponents(components)
  const safeArea = nonNegNum(areaHa)
  return norm.map(item => ({
    material: item.material,
    dosePerHa: item.dosePerHa,
    doseUnit: item.unit,
    totalMaterial: Number((item.dosePerHa * safeArea).toFixed(4)),
    unit: item.unit,
  }))
}

export function componentsSignature(components = []) {
  return normalizePlanComponents(components)
    .map(item => `${lowerKey(item.material)}|${item.dosePerHa.toFixed(4)}|${lowerKey(item.unit)}`)
    .sort()
    .join(';;')
}

export function arePlanComponentsEqual(a = [], b = []) {
  return componentsSignature(a) === componentsSignature(b)
}

export function formatComponentsAuditValue(components = []) {
  const norm = normalizePlanComponents(components)
  if (!norm.length) return '(tanpa bahan)'
  return norm
    .map(item => `${item.material} ${item.dosePerHa}${item.unit ? ` ${item.unit}` : ''}/Ha`)
    .join('; ')
}

export function buildMonthlyActivityPatch(input = {}) {
  const activity = text(input?.activity)
  const description = text(input?.description) || activity
  return {
    activity,
    description,
    masterActivityId: text(input?.masterActivityId),
    catalogActivityId: text(input?.catalogActivityId),
    activityCode: text(input?.activityCode),
    coaCode: text(input?.coaCode),
    operationCode: text(input?.operationCode),
    department: text(input?.department),
    type: text(input?.type),
    activityCategory: text(input?.activityCategory),
  }
}

export function hasMonthlyActivityChange(editingPlan = {}, nextPatch = {}) {
  if (!editingPlan || typeof editingPlan !== 'object') return false
  const next = buildMonthlyActivityPatch(nextPatch)
  const fields = [
    'activity',
    'description',
    'coaCode',
    'operationCode',
    'department',
    'activityCode',
    'masterActivityId',
    'catalogActivityId',
  ]
  return fields.some(field => text(editingPlan[field]) !== text(next[field]))
}

export function buildMonthlySiblingCascadePatch(
  siblingPlan = {},
  {
    woChanged = false,
    newWo = '',
    activityChanged = false,
    activityPatch = {},
    materialsChanged = false,
    componentsSnapshot = [],
  } = {},
) {
  const patch = {}
  if (woChanged) {
    patch.woNumber = normalizeMonthlyWo(newWo)
  }
  if (activityChanged) {
    const act = buildMonthlyActivityPatch(activityPatch)
    Object.assign(patch, act)
  }
  if (materialsChanged) {
    const norm = normalizePlanComponents(componentsSnapshot)
    patch.componentsSnapshot = norm
    patch.materialsPreview = buildMaterialsPreviewForArea(norm, nonNegNum(siblingPlan?.targetAreaHa))
  }
  return patch
}

export function buildDailyPlanCascadePatch(
  dailyDoc = {},
  {
    woChanged = false,
    newWo = '',
    activityChanged = false,
    activityPatch = {},
    materialsChanged = false,
    componentsSnapshot = [],
  } = {},
) {
  const patch = {}
  if (woChanged) {
    patch.woNumber = normalizeMonthlyWo(newWo)
  }
  if (activityChanged) {
    const act = buildMonthlyActivityPatch(activityPatch)
    Object.assign(patch, act)
  }
  if (materialsChanged) {
    const norm = normalizePlanComponents(componentsSnapshot)
    patch.componentsSnapshot = norm
    patch.materials = buildMaterialsPreviewForArea(norm, nonNegNum(dailyDoc?.areaHa))
  }
  return patch
}

export function filterDailyPlansForMonthlyCascade(
  dailyPlans = [],
  targetPlanLineIds = [],
  {
    woChanged = false,
    newWo = '',
    activityChanged = false,
    activityPatch = {},
    materialsChanged = false,
    componentsSnapshot = [],
  } = {},
) {
  if (!woChanged && !activityChanged && !materialsChanged) return []
  const nextWo = normalizeMonthlyWo(newWo)
  const nextAct = buildMonthlyActivityPatch(activityPatch)
  const nextCompSig = componentsSignature(componentsSnapshot)
  const idSet = new Set((targetPlanLineIds || []).map(x => text(x)).filter(Boolean))

  return (Array.isArray(dailyPlans) ? dailyPlans : []).filter(d => {
    if (!d || typeof d !== 'object') return false
    if (d.deleted === true) return false
    if (!idSet.has(text(d.monthlyPlanLineId))) return false
    if (woChanged && normalizeMonthlyWo(d.woNumber) !== nextWo) return true
    if (activityChanged) {
      if (
        text(d.activity) !== nextAct.activity
        || text(d.description) !== nextAct.description
        || text(d.coaCode) !== nextAct.coaCode
        || text(d.operationCode) !== nextAct.operationCode
        || text(d.department) !== nextAct.department
        || text(d.activityCode) !== nextAct.activityCode
        || text(d.catalogActivityId) !== nextAct.catalogActivityId
      ) return true
    }
    if (materialsChanged && componentsSignature(d.componentsSnapshot) !== nextCompSig) return true
    return false
  })
}

export function filterActualReportsForMonthlyCascade(
  actualReports = [],
  targetPlanLineIds = [],
  {
    woChanged = false,
    newWo = '',
    activityChanged = false,
    activityPatch = {},
  } = {},
) {
  const eligible = []
  const skippedQc = []
  if (!woChanged && !activityChanged) return { eligible, skippedQc }

  const nextWo = normalizeMonthlyWo(newWo)
  const nextAct = buildMonthlyActivityPatch(activityPatch)
  const idSet = new Set((targetPlanLineIds || []).map(x => text(x)).filter(Boolean))

  for (const r of Array.isArray(actualReports) ? actualReports : []) {
    if (!r || typeof r !== 'object') continue
    if (r.deleted === true) continue
    if (!idSet.has(text(r.monthlyPlanLineId))) continue

    const needsWo = woChanged && normalizeMonthlyWo(r.woNumber) !== nextWo
    const needsAct = activityChanged && (
      text(r.activity) !== nextAct.activity
      || text(r.description) !== nextAct.description
      || text(r.coaCode) !== nextAct.coaCode
      || text(r.operationCode) !== nextAct.operationCode
      || text(r.department) !== nextAct.department
    )
    if (!needsWo && !needsAct) continue

    const isQc = normalizeMonthlyWo(r.sourceOrigin) === 'QC' || Boolean(text(r.qcRecordId))
    if (isQc) skippedQc.push(r)
    else eligible.push(r)
  }

  return { eligible, skippedQc }
}

export function filterWithdrawalsForMonthlyCascade(
  withdrawals = [],
  {
    oldWo = '',
    newWo = '',
    woChanged = false,
    activityChanged = false,
    nextActivity = '',
    targetPids = [],
    applyToSiblingPlans = false,
  } = {},
) {
  const prevWo = normalizeMonthlyWo(oldWo)
  const nextWo = normalizeMonthlyWo(newWo)
  const targetAct = text(nextActivity)
  const shouldWo = Boolean(woChanged && prevWo && prevWo !== nextWo)
  const shouldAct = Boolean(activityChanged && prevWo && targetAct)
  if (!shouldWo && !shouldAct) return []
  const pidSet = new Set((targetPids || []).map(p => normalizeMonthlyWo(p)).filter(Boolean))

  return (Array.isArray(withdrawals) ? withdrawals : []).filter(w => {
    if (!w || typeof w !== 'object') return false
    if (w.deleted === true) return false
    if (normalizeMonthlyWo(w.nomorWo) !== prevWo) return false
    if (!applyToSiblingPlans) {
      const wPid = normalizeMonthlyWo(w.kodePaddock || w.lokasi)
      if (!pidSet.has(wPid)) return false
    }
    const needsWo = shouldWo && normalizeMonthlyWo(w.nomorWo) !== nextWo
    const needsAct = shouldAct && text(w.aktivitas) !== targetAct
    return needsWo || needsAct
  })
}

export function patchBkmSnapshotMonthlyCascade(
  bkmDoc,
  {
    targetPlanLineIds = [],
    targetPids = [],
    oldWo = '',
    newWo = '',
    woChanged = false,
    activityChanged = false,
    nextActivity = '',
    nextDescription = '',
    nextOperationCode = '',
    nextCoaCode = '',
    nextDepartment = '',
    applyToSiblingPlans = false,
  } = {},
) {
  const idSet = new Set((targetPlanLineIds || []).map(x => text(x)).filter(Boolean))
  const pidSet = new Set((targetPids || []).map(p => normalizeMonthlyWo(p)).filter(Boolean))
  const prevWo = normalizeMonthlyWo(oldWo)
  const nextWo = normalizeMonthlyWo(newWo)
  const nextAct = text(nextActivity)
  const nextDesc = text(nextDescription) || nextAct
  const nextOp = text(nextOperationCode)
  const nextCoa = text(nextCoaCode)
  const nextDept = text(nextDepartment)
  let changed = false

  if (!woChanged && !activityChanged) {
    return { changed: false, rows: Array.isArray(bkmDoc?.rows) ? bkmDoc.rows : [], materialEntries: bkmDoc?.materialEntries }
  }

  const rawRows = Array.isArray(bkmDoc?.rows) ? bkmDoc.rows : []
  const nextRows = rawRows.map(row => {
    if (!row || typeof row !== 'object') return row
    const lineId = text(row.candidate?.monthlyPlanLineId)
    const rowWo = normalizeMonthlyWo(row.candidate?.wo || row.filterWo || row.operationFields?.wo)
    const rowPid = normalizeMonthlyWo(row.candidate?.pid || row.operationFields?.pid)
    const matchedByLine = Boolean(lineId && idSet.has(lineId))
    const matchedByWo = Boolean(prevWo && rowWo === prevWo && (applyToSiblingPlans || pidSet.has(rowPid)))
    if (!matchedByLine && !matchedByWo) return row

    let rowChanged = false
    const updated = { ...row }
    let nextCandidate = row.candidate && typeof row.candidate === 'object' ? { ...row.candidate } : null
    let candidateChanged = false
    let nextOpFields = row.operationFields && typeof row.operationFields === 'object' ? { ...row.operationFields } : null
    let opFieldsChanged = false

    if (woChanged) {
      if (nextCandidate && normalizeMonthlyWo(nextCandidate.wo) !== nextWo) {
        nextCandidate.wo = nextWo
        candidateChanged = true
      }
      if (text(row.filterWo) && normalizeMonthlyWo(row.filterWo) !== nextWo) {
        updated.filterWo = nextWo
        rowChanged = true
      }
      if (nextOpFields && 'wo' in nextOpFields && normalizeMonthlyWo(nextOpFields.wo) !== nextWo) {
        nextOpFields.wo = nextWo
        opFieldsChanged = true
      }
    }

    if (activityChanged) {
      if (nextCandidate) {
        if (text(nextCandidate.activity) !== nextAct) {
          nextCandidate.activity = nextAct
          candidateChanged = true
        }
        if (text(nextCandidate.description) !== nextDesc) {
          nextCandidate.description = nextDesc
          candidateChanged = true
        }
        if (text(nextCandidate.operationCode) !== nextOp) {
          nextCandidate.operationCode = nextOp
          candidateChanged = true
        }
        if (text(nextCandidate.coaCode) !== nextCoa) {
          nextCandidate.coaCode = nextCoa
          candidateChanged = true
        }
        if (text(nextCandidate.department) !== nextDept) {
          nextCandidate.department = nextDept
          candidateChanged = true
        }
      }
      if (nextOpFields && 'description' in nextOpFields && text(nextOpFields.description) !== nextDesc) {
        nextOpFields.description = nextDesc
        opFieldsChanged = true
      }
    }

    if (candidateChanged && nextCandidate) {
      updated.candidate = nextCandidate
      rowChanged = true
    }
    if (opFieldsChanged && nextOpFields) {
      updated.operationFields = nextOpFields
      rowChanged = true
    }

    if (rowChanged) changed = true
    return rowChanged ? updated : row
  })

  let nextMaterialEntries
  if (Array.isArray(bkmDoc?.materialEntries)) {
    nextMaterialEntries = bkmDoc.materialEntries.map(m => {
      if (!woChanged || !m || typeof m !== 'object' || !prevWo) return m
      const mWo = normalizeMonthlyWo(m.wo)
      const mPid = normalizeMonthlyWo(m.pid)
      if (mWo !== prevWo) return m
      if (!applyToSiblingPlans && !pidSet.has(mPid)) return m
      if (mWo === nextWo) return m
      changed = true
      return { ...m, wo: nextWo }
    })
  }

  return { changed, rows: nextRows, materialEntries: nextMaterialEntries }
}

export function formatMonthlyCascadeSummary({
  oldWo = '',
  newWo = '',
  woChanged = false,
  oldActivity = '',
  newActivity = '',
  activityChanged = false,
  materialsChanged = false,
  materialCount = 0,
  counts = {},
  skipped = [],
} = {}) {
  const changes = []
  if (woChanged) {
    changes.push(`Nomor WO: ${text(oldWo) || '(kosong)'} → ${normalizeMonthlyWo(newWo) || '(kosong)'}`)
  }
  if (activityChanged) {
    changes.push(`Activity: ${text(oldActivity) || '(kosong)'} → ${text(newActivity) || '(kosong)'}`)
  }
  if (materialsChanged) {
    changes.push(`Bahan & Dosis: ${materialCount > 0 ? `${materialCount} bahan diperbarui` : 'dikosongkan'}`)
  }

  const parts = []
  if ((counts.monthly || 0) > 0) parts.push(`${counts.monthly} Monthly Plan`)
  if ((counts.daily || 0) > 0) parts.push(`${counts.daily} Daily Plan`)
  if ((counts.actual || 0) > 0) parts.push(`${counts.actual} Actual Plan`)
  if ((counts.withdrawal || 0) > 0) parts.push(`${counts.withdrawal} Pengambilan Material`)
  if ((counts.bkm || 0) > 0) parts.push(`${counts.bkm} Rekap BKM`)

  const lines = [
    changes.length ? `Perubahan disimpan (${changes.join(' · ')}).` : 'Perubahan Monthly Plan disimpan.',
    parts.length
      ? `Data tersambung ikut diperbarui: ${parts.join(', ')}.`
      : 'Tidak ada data tersambung tambahan yang perlu diubah.',
  ]
  if (Array.isArray(skipped) && skipped.length > 0) {
    lines.push(`Dilewati (${skipped.length}): ${skipped.slice(0, 4).join('; ')}${skipped.length > 4 ? '; …' : ''}.`)
  }
  return lines.join('\n')
}

