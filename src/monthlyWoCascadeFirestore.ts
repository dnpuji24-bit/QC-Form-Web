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
  canCreateWorkOrderHeader,
  filterActualReportsForWoRename,
  filterDailyPlansForWoRename,
  filterWithdrawalsForWoRename,
  isValidMonthlyWo,
  monthlyWoDocId,
  normalizeMonthlyWo,
  patchBkmSnapshotWo,
  selectSiblingPlansForWoRename,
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
}: {
  db: Firestore
  user: User
  editingPlan: MonthlyWoPlanLike
  newWo: string
  applyToSiblingPlans: boolean
}): Promise<WoCascadePreview> {
  const oldWoNorm = normalizeMonthlyWo(editingPlan.woNumber)
  const nextWo = normalizeMonthlyWo(newWo)

  const [allSameWoPlans, rawWithdrawals, woCheck] = await Promise.all([
    fetchMonthlyPlansByWo(db, editingPlan.woNumber || '', oldWoNorm),
    fetchWithdrawalsByWo(db, editingPlan.woNumber || '', oldWoNorm),
    checkWorkOrderConflict(db, editingPlan, nextWo),
  ])

  const monthlySelection = selectSiblingPlansForWoRename(
    allSameWoPlans.map(p => ({ ...p, planLineId: text(p.planLineId || p.planCode || p.id) })),
    editingPlan,
    applyToSiblingPlans,
  )

  const [dailyDocs, actualDocs] = await Promise.all([
    fetchByPlanLineIds(db, 'daily_plans', monthlySelection.targetPlanLineIds),
    fetchByPlanLineIds(db, 'daily_reports', monthlySelection.targetPlanLineIds),
  ])

  const dailyTargets = filterDailyPlansForWoRename(dailyDocs, monthlySelection.targetPlanLineIds, nextWo)
  const actualSplit = filterActualReportsForWoRename(actualDocs, monthlySelection.targetPlanLineIds, nextWo)
  const withdrawalTargets = filterWithdrawalsForWoRename(rawWithdrawals, {
    oldWo: oldWoNorm,
    newWo: nextWo,
    targetPids: monthlySelection.targetPids,
    applyToSiblingPlans,
  })

  const candidateBkmIds = await collectCandidateBkmIds(db, user, actualDocs, dailyDocs, false)
  let bkmCount = 0
  for (const bkmId of candidateBkmIds) {
    try {
      const snap = await getDoc(doc(db, 'foreman_work_recaps', bkmId))
      if (!snap.exists()) continue
      const patched = patchBkmSnapshotWo(snap.data() as Record<string, unknown>, {
        targetPlanLineIds: monthlySelection.targetPlanLineIds,
        targetPids: monthlySelection.targetPids,
        oldWo: oldWoNorm,
        newWo: nextWo,
        applyToSiblingPlans,
      })
      if (patched.changed) bkmCount += 1
    } catch {
      // Skip BKM doc if unreadable by current role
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
}: {
  db: Firestore
  user: User
  username: string
  editingPlan: MonthlyWoPlanLike
  monthlyPatch: Record<string, unknown>
  newWo: string
  applyToSiblingPlans: boolean
}): Promise<WoCascadeResult> {
  const oldWoNorm = normalizeMonthlyWo(editingPlan.woNumber)
  const nextWo = normalizeMonthlyWo(newWo)
  const skipped: string[] = []

  const woCheck = await checkWorkOrderConflict(db, editingPlan, nextWo)
  if (woCheck.conflictCompany) {
    throw new Error(`Nomor WO ${nextWo} sudah digunakan oleh Company lain (${woCheck.conflictCompany}).`)
  }

  const [allSameWoPlans, rawWithdrawals] = await Promise.all([
    fetchMonthlyPlansByWo(db, editingPlan.woNumber || '', oldWoNorm),
    fetchWithdrawalsByWo(db, editingPlan.woNumber || '', oldWoNorm),
  ])

  const monthlySelection = selectSiblingPlansForWoRename(
    allSameWoPlans.map(p => ({ ...p, planLineId: text(p.planLineId || p.planCode || p.id) })),
    editingPlan,
    applyToSiblingPlans,
  )

  const [dailyDocs, actualDocs] = await Promise.all([
    fetchByPlanLineIds(db, 'daily_plans', monthlySelection.targetPlanLineIds),
    fetchByPlanLineIds(db, 'daily_reports', monthlySelection.targetPlanLineIds),
  ])

  const dailyTargets = filterDailyPlansForWoRename(dailyDocs, monthlySelection.targetPlanLineIds, nextWo)
  const actualSplit = filterActualReportsForWoRename(actualDocs, monthlySelection.targetPlanLineIds, nextWo)
  const withdrawalTargets = filterWithdrawalsForWoRename(rawWithdrawals, {
    oldWo: oldWoNorm,
    newWo: nextWo,
    targetPids: monthlySelection.targetPids,
    applyToSiblingPlans,
  })

  // Step A: Primary Monthly Plan + optional immutable work_orders header (create-only)
  const primaryBatch = writeBatch(db)
  primaryBatch.set(
    doc(db, 'monthly_plans', editingPlan.id),
    {
      ...monthlyPatch,
      woNumber: nextWo,
      lastModifiedSource: 'WEB',
      updatedAt: serverTimestamp(),
      updatedBy: username,
    },
    { merge: true },
  )
  if (!woCheck.exists && canCreateWorkOrderHeader(editingPlan, editingPlan.id, nextWo)) {
    primaryBatch.set(doc(db, 'work_orders', monthlyWoDocId(nextWo)), {
      woNumber: nextWo,
      planLineId: editingPlan.planLineId,
      companyCode: editingPlan.companyCode || '',
      pid: editingPlan.pid || '',
      activity: editingPlan.activity || editingPlan.description || '',
      description: editingPlan.description || editingPlan.activity || '',
      coaCode: editingPlan.coaCode || '',
      operationCode: editingPlan.operationCode || '',
      department: editingPlan.department || '',
      plannedShift: editingPlan.plannedShift || '1',
      monthKey: String(monthlyPatch.monthKey || editingPlan.monthKey || ''),
      week: String(monthlyPatch.week || editingPlan.week || 'W1'),
      targetAreaHa: Number(monthlyPatch.targetAreaHa ?? editingPlan.targetAreaHa ?? 0),
      status: editingPlan.storedStatus || 'PLANNED',
      createdAt: serverTimestamp(),
      createdBy: username,
    })
  }
  await primaryBatch.commit()

  let monthlyUpdated = 1

  // Step B: Sibling Monthly Plans (when checkbox is enabled)
  if (applyToSiblingPlans && monthlySelection.siblingPlans.length > 0) {
    monthlyUpdated += await commitResilientUpdates(
      db,
      'monthly_plans',
      monthlySelection.siblingPlans.map(p => p.id),
      {
        woNumber: nextWo,
        lastModifiedSource: 'WEB',
        updatedAt: serverTimestamp(),
        updatedBy: username,
      },
      skipped,
      'Monthly Plan',
    )
  }

  // Step C: Connected Daily Plans, Actual Plans, Material Withdrawals
  const commonPatch = {
    woNumber: nextWo,
    updatedAt: serverTimestamp(),
    updatedBy: username,
  }
  const dailyUpdated = await commitResilientUpdates(
    db,
    'daily_plans',
    dailyTargets.map(d => d.id),
    commonPatch,
    skipped,
    'Daily Plan',
  )
  const actualUpdated = await commitResilientUpdates(
    db,
    'daily_reports',
    actualSplit.eligible.map(r => r.id),
    commonPatch,
    skipped,
    'Actual Plan',
  )
  if (actualSplit.skippedQc.length > 0) {
    skipped.push(`${actualSplit.skippedQc.length} Actual Plan berasal dari QC (terkunci)`)
  }
  const withdrawalUpdated = await commitResilientUpdates(
    db,
    'material_withdrawals',
    withdrawalTargets.map(w => w.id),
    {
      nomorWo: nextWo,
      updatedAt: serverTimestamp(),
      updatedBy: username,
    },
    skipped,
    'Pengambilan Material',
  )

  // Step D: Connected Rekap BKM snapshots (transactional revision increment)
  const candidateBkmIds = await collectCandidateBkmIds(db, user, actualDocs, dailyDocs, true)
  let bkmUpdated = 0
  for (const bkmId of candidateBkmIds) {
    try {
      const updated = await runTransaction(db, async tx => {
        const ref = doc(db, 'foreman_work_recaps', bkmId)
        const snap = await tx.get(ref)
        if (!snap.exists()) return false
        const prev = snap.data() as Record<string, unknown>
        const patched = patchBkmSnapshotWo(prev, {
          targetPlanLineIds: monthlySelection.targetPlanLineIds,
          targetPids: monthlySelection.targetPids,
          oldWo: oldWoNorm,
          newWo: nextWo,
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

  // Step E: Record WO change in audit log (best effort)
  const woDiffs = diffRecordFields(
    { woNumber: editingPlan.woNumber || '' },
    { woNumber: nextWo },
  )
  if (woDiffs.length > 0) {
    await logFinalRecordChanges(user, {
      tabel: 'monthly_plans',
      idRekaman: editingPlan.id,
      alasan: `Ubah Nomor WO ${editingPlan.woNumber || '(kosong)'} → ${nextWo}${applyToSiblingPlans ? ' (semua baris WO sama)' : ''}`,
      diffs: woDiffs,
    }).catch(() => {})
  }

  return {
    oldWo: editingPlan.woNumber || '',
    newWo: nextWo,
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
