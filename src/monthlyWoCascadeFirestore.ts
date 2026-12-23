import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
  type Firestore,
} from 'firebase/firestore'
import { firebaseAuth } from './firebase'
import { diffRecordFields, logFinalRecordChanges } from './finalRecordGovernance'
import {
  buildDailyPlanCascadePatch,
  buildMaterialsPreviewForArea,
  buildMonthlyActivityPatch,
  buildMonthlySiblingCascadePatch,
  canCreateWorkOrderHeader,
  filterActualReportsForMonthlyCascade,
  filterDailyPlansForMonthlyCascade,
  filterWithdrawalsForMonthlyCascade,
  formatComponentsAuditValue,
  isValidMonthlyWo,
  monthlyWoDocId,
  normalizeMonthlyWo,
  normalizePlanComponents,
  patchBkmSnapshotMonthlyCascade,
  selectSiblingPlansForWoRename,
  type MonthlyActivityPatch,
  type MonthlyPlanComponentItem,
  type MonthlyWoPlanLike,
} from './monthlyWoRename.mjs'
import type { User } from './types'

export interface WoCascadePreview {
  siblingCount: number
  targetMonthlyCount: number
  dailyCount: number
  actualCount: number
  skippedQcCount: number
  withdrawalCount: number
  bkmCount: number
  workOrderConflictCompany: string
}

export interface WoCascadeResult {
  oldWo: string
  newWo: string
  woChanged: boolean
  oldActivity: string
  newActivity: string
  activityChanged: boolean
  materialsChanged: boolean
  materialCount: number
  counts: {
    monthly: number
    daily: number
    actual: number
    withdrawal: number
    bkm: number
  }
  skipped: string[]
}

type RawDoc = Record<string, unknown> & { id: string }

function text(v: unknown) {
  return String(v ?? '').trim()
}

function chunks<T>(list: T[], size = 30): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

function dedupeDocs(docs: RawDoc[]): RawDoc[] {
  return [...new Map(docs.map(d => [d.id, d])).values()]
}

async function fetchMonthlyPlansByWo(db: Firestore, rawWo: string, normWo: string): Promise<RawDoc[]> {
  if (!normWo) return []
  const values = [...new Set([rawWo.trim(), normWo].filter(Boolean))]
  const snaps = await Promise.all(
    values.map(val => getDocs(query(collection(db, 'monthly_plans'), where('woNumber', '==', val)))),
  )
  return dedupeDocs(
    snaps.flatMap(s => s.docs.map(d => ({ ...(d.data() as Record<string, unknown>), id: d.id }))),
  )
}

async function fetchWithdrawalsByWo(db: Firestore, rawWo: string, normWo: string): Promise<RawDoc[]> {
  if (!normWo) return []
  const values = [...new Set([rawWo.trim(), normWo].filter(Boolean))]
  const snaps = await Promise.all(
    values.map(val => getDocs(query(collection(db, 'material_withdrawals'), where('nomorWo', '==', val)))),
  )
  return dedupeDocs(
    snaps.flatMap(s => s.docs.map(d => ({ ...(d.data() as Record<string, unknown>), id: d.id }))),
  )
}

async function fetchByPlanLineIds(db: Firestore, colName: string, planLineIds: string[]): Promise<RawDoc[]> {
  const ids = [...new Set(planLineIds.map(text).filter(Boolean))]
  if (!ids.length) return []
  const all: RawDoc[] = []
  for (const part of chunks(ids, 30)) {
    const snap = await getDocs(query(collection(db, colName), where('monthlyPlanLineId', 'in', part)))
    all.push(...snap.docs.map(d => ({ ...(d.data() as Record<string, unknown>), id: d.id })))
  }
  return dedupeDocs(all)
}

async function commitResilientUpdates(
  db: Firestore,
  colName: string,
  ids: string[],
  patch: Record<string, unknown>,
  skipped: string[],
  label: string,
): Promise<number> {
  if (!ids.length) return 0
  let updated = 0
  for (const part of chunks(ids, 400)) {
    try {
      const batch = writeBatch(db)
      part.forEach(id => batch.set(doc(db, colName, id), patch, { merge: true }))
      await batch.commit()
      updated += part.length
    } catch {
      // Retry per document so a single locked/forbidden doc never blocks valid ones
      for (const id of part) {
        try {
          await setDoc(doc(db, colName, id), patch, { merge: true })
          updated += 1
        } catch (err) {
          const reason = err instanceof Error ? err.message : 'ditolak'
          skipped.push(`${label} ${id}: ${reason}`)
        }
      }
    }
  }
  return updated
}

async function commitResilientPerDocUpdates(
  db: Firestore,
  colName: string,
  items: Array<{ id: string; patch: Record<string, unknown> }>,
  skipped: string[],
  label: string,
): Promise<number> {
  if (!items.length) return 0
  let updated = 0
  for (const part of chunks(items, 400)) {
    try {
      const batch = writeBatch(db)
      part.forEach(item => batch.set(doc(db, colName, item.id), item.patch, { merge: true }))
      await batch.commit()
      updated += part.length
    } catch {
      for (const item of part) {
        try {
          await setDoc(doc(db, colName, item.id), item.patch, { merge: true })
          updated += 1
        } catch (err) {
          const reason = err instanceof Error ? err.message : 'ditolak'
          skipped.push(`${label} ${item.id}: ${reason}`)
        }
      }
    }
  }
  return updated
}

async function collectCandidateBkmIds(
  db: Firestore,
  user: User,
  actualDocs: RawDoc[],
  dailyDocs: RawDoc[],
  includeDateScan: boolean,
): Promise<string[]> {
  const idSet = new Set<string>()
  for (const r of actualDocs) {
    const bkmId = text(r.bkmDocId)
    if (bkmId) idSet.add(bkmId)
  }

  if (includeDateScan) {
    const uid = firebaseAuth?.currentUser?.uid || user.firebaseUid || ''
    const dates = [...new Set([...dailyDocs, ...actualDocs].map(d => text(d.date)).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)))]
    for (const dateVal of dates) {
      try {
        const q = user.role === 'owner'
          ? query(collection(db, 'foreman_work_recaps'), where('date', '==', dateVal), limit(200))
          : uid
            ? query(collection(db, 'foreman_work_recaps'), where('ownerUid', '==', uid), where('date', '==', dateVal), limit(200))
            : null
        if (!q) continue
        const snap = await getDocs(q)
        snap.docs.forEach(d => idSet.add(d.id))
      } catch {
        // Ignore if user lacks BKM read access
      }
    }
  }

  return [...idSet]
}

async function checkWorkOrderConflict(db: Firestore, editingPlan: MonthlyWoPlanLike, newWo: string) {
  const nextWo = normalizeMonthlyWo(newWo)
  if (!isValidMonthlyWo(nextWo)) return { exists: false, conflictCompany: '' }
  const woSnap = await getDoc(doc(db, 'work_orders', monthlyWoDocId(nextWo)))
  if (!woSnap.exists()) return { exists: false, conflictCompany: '' }
  const existingCompany = normalizeMonthlyWo(woSnap.data().companyCode)
  const planCompany = normalizeMonthlyWo(editingPlan.companyCode)
  if (existingCompany && planCompany && existingCompany !== planCompany) {
    return { exists: true, conflictCompany: existingCompany }
  }
  return { exists: true, conflictCompany: '' }
}

export async function previewMonthlyWoCascade({
  db,
  user,
  editingPlan,
  newWo,
  applyToSiblingPlans,
  activityChanged = false,
  activityPatch,
  materialsChanged = false,
  componentsSnapshot,
}: {
  db: Firestore
  user: User
  editingPlan: MonthlyWoPlanLike
  newWo: string
  applyToSiblingPlans: boolean
  activityChanged?: boolean
  activityPatch?: Partial<MonthlyActivityPatch>
  materialsChanged?: boolean
  componentsSnapshot?: MonthlyPlanComponentItem[]
}): Promise<WoCascadePreview> {
  const oldWoNorm = normalizeMonthlyWo(editingPlan.woNumber)
  const nextWo = normalizeMonthlyWo(newWo)
  const woChanged = Boolean(nextWo !== oldWoNorm)
  const normActivity = buildMonthlyActivityPatch(activityPatch || editingPlan)
  const normComponents = normalizePlanComponents(componentsSnapshot ?? editingPlan.componentsSnapshot ?? [])

  const [allSameWoPlans, rawWithdrawals, woCheck] = await Promise.all([
    fetchMonthlyPlansByWo(db, editingPlan.woNumber || '', oldWoNorm),
    woChanged || activityChanged
      ? fetchWithdrawalsByWo(db, editingPlan.woNumber || '', oldWoNorm)
      : Promise.resolve([]),
    woChanged
      ? checkWorkOrderConflict(db, editingPlan, nextWo)
      : Promise.resolve({ exists: false, conflictCompany: '' }),
  ])

  const monthlySelection = selectSiblingPlansForWoRename(
    allSameWoPlans.map(p => ({ ...p, planLineId: text(p.planLineId || p.planCode || p.id) })),
    editingPlan,
    applyToSiblingPlans,
  )

  const [dailyDocs, actualDocs] = await Promise.all([
    fetchByPlanLineIds(db, 'daily_plans', monthlySelection.targetPlanLineIds),
    woChanged || activityChanged
      ? fetchByPlanLineIds(db, 'daily_reports', monthlySelection.targetPlanLineIds)
      : Promise.resolve([]),
  ])

  const dailyTargets = filterDailyPlansForMonthlyCascade(dailyDocs, monthlySelection.targetPlanLineIds, {
    woChanged,
    newWo: nextWo,
    activityChanged,
    activityPatch: normActivity,
    materialsChanged,
    componentsSnapshot: normComponents,
  })
  const actualSplit = filterActualReportsForMonthlyCascade(actualDocs, monthlySelection.targetPlanLineIds, {
    woChanged,
    newWo: nextWo,
    activityChanged,
    activityPatch: normActivity,
  })
  const withdrawalTargets = filterWithdrawalsForMonthlyCascade(rawWithdrawals, {
    oldWo: oldWoNorm,
    newWo: nextWo,
    woChanged,
    activityChanged,
    nextActivity: normActivity.activity || normActivity.description,
    targetPids: monthlySelection.targetPids,
    applyToSiblingPlans,
  })

  let bkmCount = 0
  if (woChanged || activityChanged) {
    const candidateBkmIds = await collectCandidateBkmIds(db, user, actualDocs, dailyDocs, false)
    for (const bkmId of candidateBkmIds) {
      try {
        const snap = await getDoc(doc(db, 'foreman_work_recaps', bkmId))
        if (!snap.exists()) continue
        const patched = patchBkmSnapshotMonthlyCascade(snap.data() as Record<string, unknown>, {
          targetPlanLineIds: monthlySelection.targetPlanLineIds,
          targetPids: monthlySelection.targetPids,
          oldWo: oldWoNorm,
          newWo: nextWo,
          woChanged,
          activityChanged,
          nextActivity: normActivity.activity,
          nextDescription: normActivity.description,
          nextOperationCode: normActivity.operationCode,
          nextCoaCode: normActivity.coaCode,
          nextDepartment: normActivity.department,
          applyToSiblingPlans,
        })
        if (patched.changed) bkmCount += 1
      } catch {
        // Skip BKM doc if unreadable by current role
      }
    }
  }

  return {
    siblingCount: monthlySelection.siblingPlans.length,
    targetMonthlyCount: monthlySelection.targetPlans.length,
    dailyCount: dailyTargets.length,
    actualCount: actualSplit.eligible.length,
    skippedQcCount: actualSplit.skippedQc.length,
    withdrawalCount: withdrawalTargets.length,
    bkmCount,
    workOrderConflictCompany: woCheck.conflictCompany,
  }
}

export async function executeMonthlyWoCascade({
  db,
  user,
  username,
  editingPlan,
  monthlyPatch,
  newWo,
  applyToSiblingPlans,
  activityChanged = false,
  activityPatch,
  materialsChanged = false,
  componentsSnapshot,
}: {
  db: Firestore
  user: User
  username: string
  editingPlan: MonthlyWoPlanLike
  monthlyPatch: Record<string, unknown>
  newWo: string
  applyToSiblingPlans: boolean
  activityChanged?: boolean
  activityPatch?: Partial<MonthlyActivityPatch>
  materialsChanged?: boolean
  componentsSnapshot?: MonthlyPlanComponentItem[]
}): Promise<WoCascadeResult> {
  const oldWoNorm = normalizeMonthlyWo(editingPlan.woNumber)
  const nextWo = normalizeMonthlyWo(newWo)
  const woChanged = Boolean(nextWo !== oldWoNorm)
  const normActivity = buildMonthlyActivityPatch(activityPatch || editingPlan)
  const normComponents = normalizePlanComponents(componentsSnapshot ?? editingPlan.componentsSnapshot ?? [])
  const skipped: string[] = []

  const woCheck = woChanged
    ? await checkWorkOrderConflict(db, editingPlan, nextWo)
    : { exists: true, conflictCompany: '' }
  if (woChanged && woCheck.conflictCompany) {
    throw new Error(`Nomor WO ${nextWo} sudah digunakan oleh Company lain (${woCheck.conflictCompany}).`)
  }

  const [allSameWoPlans, rawWithdrawals] = await Promise.all([
    fetchMonthlyPlansByWo(db, editingPlan.woNumber || '', oldWoNorm),
    woChanged || activityChanged
      ? fetchWithdrawalsByWo(db, editingPlan.woNumber || '', oldWoNorm)
      : Promise.resolve([]),
  ])

  const monthlySelection = selectSiblingPlansForWoRename(
    allSameWoPlans.map(p => ({ ...p, planLineId: text(p.planLineId || p.planCode || p.id) })),
    editingPlan,
    applyToSiblingPlans,
  )

  const [dailyDocs, actualDocs] = await Promise.all([
    fetchByPlanLineIds(db, 'daily_plans', monthlySelection.targetPlanLineIds),
    woChanged || activityChanged
      ? fetchByPlanLineIds(db, 'daily_reports', monthlySelection.targetPlanLineIds)
      : Promise.resolve([]),
  ])

  const dailyTargets = filterDailyPlansForMonthlyCascade(dailyDocs, monthlySelection.targetPlanLineIds, {
    woChanged,
    newWo: nextWo,
    activityChanged,
    activityPatch: normActivity,
    materialsChanged,
    componentsSnapshot: normComponents,
  })
  const actualSplit = filterActualReportsForMonthlyCascade(actualDocs, monthlySelection.targetPlanLineIds, {
    woChanged,
    newWo: nextWo,
    activityChanged,
    activityPatch: normActivity,
  })
  const withdrawalTargets = filterWithdrawalsForMonthlyCascade(rawWithdrawals, {
    oldWo: oldWoNorm,
    newWo: nextWo,
    woChanged,
    activityChanged,
    nextActivity: normActivity.activity || normActivity.description,
    targetPids: monthlySelection.targetPids,
    applyToSiblingPlans,
  })

  // Step A: Primary Monthly Plan + optional immutable work_orders header (create-only when WO changed)
  const primaryArea = Number(monthlyPatch.targetAreaHa ?? editingPlan.targetAreaHa ?? 0)
  const primaryPayload: Record<string, unknown> = {
    ...monthlyPatch,
    lastModifiedSource: 'WEB',
    updatedAt: serverTimestamp(),
    updatedBy: username,
  }
  if (woChanged) {
    primaryPayload.woNumber = nextWo
  }
  if (activityChanged) {
    Object.assign(primaryPayload, normActivity)
  }
  if (materialsChanged || componentsSnapshot !== undefined) {
    primaryPayload.componentsSnapshot = normComponents
    primaryPayload.materialsPreview = buildMaterialsPreviewForArea(normComponents, primaryArea)
  }

  const effectivePlanForHeader: MonthlyWoPlanLike = activityChanged
    ? { ...editingPlan, ...normActivity }
    : editingPlan

  const primaryBatch = writeBatch(db)
  primaryBatch.set(doc(db, 'monthly_plans', editingPlan.id), primaryPayload, { merge: true })
  if (woChanged && !woCheck.exists && canCreateWorkOrderHeader(effectivePlanForHeader, editingPlan.id, nextWo)) {
    primaryBatch.set(doc(db, 'work_orders', monthlyWoDocId(nextWo)), {
      woNumber: nextWo,
      planLineId: effectivePlanForHeader.planLineId,
      companyCode: effectivePlanForHeader.companyCode || '',
      pid: effectivePlanForHeader.pid || '',
      activity: effectivePlanForHeader.activity || effectivePlanForHeader.description || '',
      description: effectivePlanForHeader.description || effectivePlanForHeader.activity || '',
      coaCode: effectivePlanForHeader.coaCode || '',
      operationCode: effectivePlanForHeader.operationCode || '',
      department: effectivePlanForHeader.department || '',
      plannedShift: effectivePlanForHeader.plannedShift || '1',
      monthKey: String(monthlyPatch.monthKey || effectivePlanForHeader.monthKey || ''),
      week: String(monthlyPatch.week || effectivePlanForHeader.week || 'W1'),
      targetAreaHa: Number(monthlyPatch.targetAreaHa ?? effectivePlanForHeader.targetAreaHa ?? 0),
      status: effectivePlanForHeader.storedStatus || 'PLANNED',
      createdAt: serverTimestamp(),
      createdBy: username,
    })
  }
  await primaryBatch.commit()

  let monthlyUpdated = 1

  // Step B: Sibling Monthly Plans (each recalculates materialsPreview using its own targetAreaHa)
  if (
    applyToSiblingPlans
    && monthlySelection.siblingPlans.length > 0
    && (woChanged || activityChanged || materialsChanged)
  ) {
    const siblingItems = monthlySelection.siblingPlans
      .map(sibling => ({
        id: sibling.id,
        patch: {
          ...buildMonthlySiblingCascadePatch(sibling, {
            woChanged,
            newWo: nextWo,
            activityChanged,
            activityPatch: normActivity,
            materialsChanged,
            componentsSnapshot: normComponents,
          }),
          lastModifiedSource: 'WEB',
          updatedAt: serverTimestamp(),
          updatedBy: username,
        },
      }))
    monthlyUpdated += await commitResilientPerDocUpdates(
      db,
      'monthly_plans',
      siblingItems,
      skipped,
      'Monthly Plan',
    )
  }

  // Step C: Connected Daily Plans (recalculated per each daily plan's areaHa)
  const dailyItems = dailyTargets.map(d => ({
    id: d.id,
    patch: {
      ...buildDailyPlanCascadePatch(d, {
        woChanged,
        newWo: nextWo,
        activityChanged,
        activityPatch: normActivity,
        materialsChanged,
        componentsSnapshot: normComponents,
      }),
      updatedAt: serverTimestamp(),
      updatedBy: username,
    },
  }))
  const dailyUpdated = await commitResilientPerDocUpdates(
    db,
    'daily_plans',
    dailyItems,
    skipped,
    'Daily Plan',
  )

  // Connected Actual Plans (WO/Activity metadata only — NEVER overwrite actual materials)
  let actualUpdated = 0
  if (woChanged || activityChanged) {
    const actualPatch: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
      updatedBy: username,
    }
    if (woChanged) actualPatch.woNumber = nextWo
    if (activityChanged) {
      actualPatch.activity = normActivity.activity
      actualPatch.description = normActivity.description
      actualPatch.coaCode = normActivity.coaCode
      actualPatch.operationCode = normActivity.operationCode
      actualPatch.department = normActivity.department
    }
    actualUpdated = await commitResilientUpdates(
      db,
      'daily_reports',
      actualSplit.eligible.map(r => r.id),
      actualPatch,
      skipped,
      'Actual Plan',
    )
    if (actualSplit.skippedQc.length > 0) {
      skipped.push(`${actualSplit.skippedQc.length} Actual Plan berasal dari QC (terkunci)`)
    }
  }

  // Connected Material Withdrawals
  let withdrawalUpdated = 0
  if (woChanged || activityChanged) {
    const withdrawalPatch: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
      updatedBy: username,
    }
    if (woChanged) withdrawalPatch.nomorWo = nextWo
    if (activityChanged) withdrawalPatch.aktivitas = normActivity.activity || normActivity.description
    withdrawalUpdated = await commitResilientUpdates(
      db,
      'material_withdrawals',
      withdrawalTargets.map(w => w.id),
      withdrawalPatch,
      skipped,
      'Pengambilan Material',
    )
  }

  // Step D: Connected Rekap BKM snapshots (transactional revision increment; never changes actual material quantities)
  let bkmUpdated = 0
  if (woChanged || activityChanged) {
    const candidateBkmIds = await collectCandidateBkmIds(db, user, actualDocs, dailyDocs, true)
    for (const bkmId of candidateBkmIds) {
      try {
        const updated = await runTransaction(db, async tx => {
          const ref = doc(db, 'foreman_work_recaps', bkmId)
          const snap = await tx.get(ref)
          if (!snap.exists()) return false
          const prev = snap.data() as Record<string, unknown>
          const patched = patchBkmSnapshotMonthlyCascade(prev, {
            targetPlanLineIds: monthlySelection.targetPlanLineIds,
            targetPids: monthlySelection.targetPids,
            oldWo: oldWoNorm,
            newWo: nextWo,
            woChanged,
            activityChanged,
            nextActivity: normActivity.activity,
            nextDescription: normActivity.description,
            nextOperationCode: normActivity.operationCode,
            nextCoaCode: normActivity.coaCode,
            nextDepartment: normActivity.department,
            applyToSiblingPlans,
          })
          if (!patched.changed) return false
          const nextPayload: Record<string, unknown> = {
            ...prev,
            rows: patched.rows,
            revision: Number(prev.revision || 0) + 1,
            updatedAt: serverTimestamp(),
          }
          if (patched.materialEntries !== undefined) {
            nextPayload.materialEntries = patched.materialEntries
          }
          tx.set(ref, nextPayload)
          return true
        })
        if (updated) bkmUpdated += 1
      } catch (err) {
        const reason = err instanceof Error ? err.message : 'ditolak'
        skipped.push(`Rekap BKM ${bkmId}: ${reason}`)
      }
    }
  }

  // Step E: Record WO/Activity/Bahan changes in audit log (best effort)
  const beforeAudit: Record<string, unknown> = {}
  const afterAudit: Record<string, unknown> = {}
  const reasonParts: string[] = []
  if (woChanged) {
    beforeAudit.woNumber = editingPlan.woNumber || ''
    afterAudit.woNumber = nextWo
    reasonParts.push(`WO ${editingPlan.woNumber || '(kosong)'} → ${nextWo}`)
  }
  if (activityChanged) {
    beforeAudit.activity = editingPlan.activity || ''
    afterAudit.activity = normActivity.activity
    beforeAudit.description = editingPlan.description || ''
    afterAudit.description = normActivity.description
    beforeAudit.coaCode = editingPlan.coaCode || ''
    afterAudit.coaCode = normActivity.coaCode
    beforeAudit.operationCode = editingPlan.operationCode || ''
    afterAudit.operationCode = normActivity.operationCode
    beforeAudit.department = editingPlan.department || ''
    afterAudit.department = normActivity.department
    reasonParts.push(`Activity ${editingPlan.activity || editingPlan.description || '(kosong)'} → ${normActivity.activity || normActivity.description}`)
  }
  if (materialsChanged) {
    beforeAudit.materials = formatComponentsAuditValue(editingPlan.componentsSnapshot || [])
    afterAudit.materials = formatComponentsAuditValue(normComponents)
    reasonParts.push(`Bahan & Dosis (${normComponents.length} bahan)`)
  }
  const auditDiffs = diffRecordFields(beforeAudit, afterAudit)
  if (auditDiffs.length > 0) {
    await logFinalRecordChanges(user, {
      tabel: 'monthly_plans',
      idRekaman: editingPlan.id,
      alasan: `Ubah ${reasonParts.join(' · ')}${applyToSiblingPlans && monthlySelection.siblingPlans.length > 0 ? ' (semua baris WO sama)' : ''}`,
      diffs: auditDiffs,
    }).catch(() => {})
  }

  return {
    oldWo: editingPlan.woNumber || '',
    newWo: nextWo,
    woChanged,
    oldActivity: editingPlan.activity || editingPlan.description || '',
    newActivity: normActivity.activity || normActivity.description || '',
    activityChanged,
    materialsChanged,
    materialCount: normComponents.length,
    counts: {
      monthly: monthlyUpdated,
      daily: dailyUpdated,
      actual: actualUpdated,
      withdrawal: withdrawalUpdated,
      bkm: bkmUpdated,
    },
    skipped,
  }
}
