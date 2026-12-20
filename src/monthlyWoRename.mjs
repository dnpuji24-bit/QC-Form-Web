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
