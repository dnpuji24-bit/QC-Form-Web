/**
 * Quick-action handlers for "Pekerjaan Belum Jelas" (PRD Fase 3):
 * - Isi alasan / keterangan (daily_plans / daily_reports)
 * - Tandai batal dengan alasan wajib (delegates to cancelDailyActivity)
 * - Tandai sudah diperiksa / selesai (Firestore + local ledger fallback)
 */
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore'
import { canEditAccess } from './accessControl'
import { cancelDailyActivity } from './dailyPlanCancellation'
import { firebaseAuth, firestoreDb } from './firebase'
import type { User } from './types'
import {
  saveLocalResolvedId,
  UNCLEAR_WORK_EVENT,
  type UnclearWorkItem,
} from './unclearWorkModel'

function userScope(user: User): string {
  return user.firebaseUid || user.username || 'default'
}

function notifyChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(UNCLEAR_WORK_EVENT))
  }
}

export async function submitUnclearClarification(
  user: User,
  item: UnclearWorkItem,
  reasonInput: string,
): Promise<string> {
  const note = reasonInput.trim()
  if (!note) throw new Error('Isi alasan atau keterangan terlebih dahulu.')
  if (note.length > 500) throw new Error('Keterangan maksimal 500 karakter.')

  const db = firestoreDb
  const uid = firebaseAuth?.currentUser?.uid || user.firebaseUid || ''
  const actor = user.username || user.fullName

  if (item.entityType === 'daily_plan' && db && canEditAccess(user, 'data_plan_daily')) {
    const patch: Record<string, unknown> = {
      clarificationNote: note,
      notes: note,
      unclearResolution: {
        status: 'clarified',
        note,
        by: actor,
        uid,
        at: serverTimestamp(),
      },
      lastModifiedSource: 'WEB',
      updatedBy: actor,
      updatedAt: serverTimestamp(),
    }
    if (item.kind === 'cancelled_without_reason') {
      patch.workCancellation = {
        reason: note,
        by: actor,
        uid,
        at: serverTimestamp(),
      }
    }
    await updateDoc(doc(db, 'daily_plans', item.entityId), patch)
    notifyChanged()
    return 'Keterangan berhasil disimpan ke Daily Plan.'
  }

  if (item.entityType === 'daily_report' && db && canEditAccess(user, 'data_plan_actual')) {
    const patch: Record<string, unknown> = {
      clarificationNote: note,
      notes: note,
      unclearResolution: {
        status: 'clarified',
        note,
        by: actor,
        uid,
        at: serverTimestamp(),
      },
      lastModifiedSource: 'WEB',
      updatedBy: actor,
      updatedAt: serverTimestamp(),
    }
    if (item.kind === 'cancelled_without_reason') {
      patch.workCancellation = {
        reason: note,
        by: actor,
        uid,
        at: serverTimestamp(),
      }
    }
    await updateDoc(doc(db, 'daily_reports', item.entityId), patch)
    notifyChanged()
    return 'Keterangan berhasil disimpan ke Actual Plan.'
  }

  // Fallback for locked QC records or view-only offline follow-ups
  saveLocalResolvedId(userScope(user), item.id, note)
  return 'Keterangan dicatat secara lokal pada perangkat ini.'
}

export async function markUnclearItemResolved(
  user: User,
  item: UnclearWorkItem,
  status: 'reviewed' | 'completed',
  noteInput = '',
): Promise<string> {
  const note = noteInput.trim()
  const db = firestoreDb
  const uid = firebaseAuth?.currentUser?.uid || user.firebaseUid || ''
  const actor = user.username || user.fullName
  const label = status === 'completed' ? 'selesai' : 'sudah diperiksa'

  if (item.entityType === 'daily_plan' && db && canEditAccess(user, 'data_plan_daily')) {
    await updateDoc(doc(db, 'daily_plans', item.entityId), {
      unclearResolution: {
        status,
        note: note || `Ditandai ${label}`,
        by: actor,
        uid,
        at: serverTimestamp(),
      },
      ...(note ? { clarificationNote: note } : {}),
      lastModifiedSource: 'WEB',
      updatedBy: actor,
      updatedAt: serverTimestamp(),
    })
    notifyChanged()
    return `Baris Daily Plan ditandai ${label}.`
  }

  if (item.entityType === 'daily_report' && db && canEditAccess(user, 'data_plan_actual')) {
    await updateDoc(doc(db, 'daily_reports', item.entityId), {
      unclearResolution: {
        status,
        note: note || `Ditandai ${label}`,
        by: actor,
        uid,
        at: serverTimestamp(),
      },
      ...(note ? { clarificationNote: note } : {}),
      lastModifiedSource: 'WEB',
      updatedBy: actor,
      updatedAt: serverTimestamp(),
    })
    notifyChanged()
    return `Baris Actual Plan ditandai ${label}.`
  }

  saveLocalResolvedId(userScope(user), item.id, note || `Ditandai ${label}`)
  return `Rekaman ditandai ${label} pada perangkat ini.`
}

export async function cancelUnclearOverduePlan(
  user: User,
  item: UnclearWorkItem,
  reasonInput: string,
): Promise<string> {
  if (item.entityType !== 'daily_plan') {
    throw new Error('Pembatalan transaksi hanya berlaku untuk baris Daily Plan.')
  }
  await cancelDailyActivity(
    user,
    {
      id: item.entityId,
      workGroupId: item.workGroupId,
      date: item.date,
      activity: item.activity,
    },
    reasonInput,
  )
  notifyChanged()
  return `Rencana ${item.activity} (${item.pid}) dibatalkan dengan alasan tercatat.`
}
