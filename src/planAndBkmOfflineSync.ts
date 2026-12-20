/**
 * Unified Offline Outbox & Auto-Sync for Daily Plan, Actual Plan, and Rekap BKM
 * (completing PRD_(1) & revisi-PRD full offline auto-sync across all work modules).
 */
import { doc, serverTimestamp, writeBatch } from 'firebase/firestore'
import { firebaseAuth, firestoreDb } from './firebase'
import { flushBbmOfflineQueue } from './bbmFirestore'
import { saveBkm, type BkmDocument } from './bkmFirestore'
import { flushCultivatorOfflineQueue } from './cultivatorFirestore'
import {
  enqueueOfflineMutation,
  flushOfflineMutations,
  listOfflineMutations,
} from './offlineCacheAndQueue.mjs'
import type { User } from './types'

export type QueuedPlanRow = {
  docId: string
  payload: Record<string, unknown>
}

type QueuedPlanBatchPayload = {
  date: string
  rows: QueuedPlanRow[]
  username: string
}

type QueuedBkmPayload = {
  report: BkmDocument
}

function resolveUid(user: User): string {
  return firebaseAuth?.currentUser?.uid || user.firebaseUid || ''
}

export function queueDailyPlanBatchOffline(
  user: User,
  date: string,
  rows: QueuedPlanRow[],
): { batchId: string; count: number } {
  const ownerUid = resolveUid(user)
  if (!ownerUid) throw new Error('Sesi akun aktif diperlukan untuk antrean Daily Plan.')
  const batchId = `dp_batch_${date}_${rows.map(r => r.docId).join('_').slice(0, 64)}`
  enqueueOfflineMutation<QueuedPlanBatchPayload>({
    kind: 'plan_daily',
    ownerUid,
    recordId: batchId,
    revision: 'final',
    status: 'final',
    lockedForCreator: true,
    label: `Daily Plan ${date} (${rows.length} baris)`,
    dateWit: date,
    payload: {
      date,
      rows,
      username: user.username || user.fullName || 'user',
    },
  })
  return { batchId, count: rows.length }
}

export async function flushDailyPlanOfflineQueue(user: User) {
  const ownerUid = resolveUid(user)
  if (!ownerUid || !firestoreDb || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return { sent: 0, left: ownerUid ? listOfflineMutations(ownerUid, { kind: 'plan_daily' }).length : 0, failures: [] }
  }
  const db = firestoreDb
  return flushOfflineMutations<QueuedPlanBatchPayload>(
    ownerUid,
    async entry => {
      const batch = writeBatch(db)
      for (const row of entry.payload.rows || []) {
        batch.set(
          doc(db, 'daily_plans', row.docId),
          {
            ...row.payload,
            status: 'final',
            finalized: true,
            deleted: false,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
          { merge: true },
        )
      }
      await batch.commit()
    },
    { kind: 'plan_daily' },
  )
}

export function queueActualPlanBatchOffline(
  user: User,
  date: string,
  rows: QueuedPlanRow[],
): { batchId: string; count: number } {
  const ownerUid = resolveUid(user)
  if (!ownerUid) throw new Error('Sesi akun aktif diperlukan untuk antrean Actual Plan.')
  const batchId = `ap_batch_${date}_${rows.map(r => r.docId).join('_').slice(0, 64)}`
  enqueueOfflineMutation<QueuedPlanBatchPayload>({
    kind: 'plan_actual',
    ownerUid,
    recordId: batchId,
    revision: 'final',
    status: 'final',
    lockedForCreator: true,
    label: `Actual Plan ${date} (${rows.length} baris)`,
    dateWit: date,
    payload: {
      date,
      rows,
      username: user.username || user.fullName || 'user',
    },
  })
  return { batchId, count: rows.length }
}

export async function flushActualPlanOfflineQueue(user: User) {
  const ownerUid = resolveUid(user)
  if (!ownerUid || !firestoreDb || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return { sent: 0, left: ownerUid ? listOfflineMutations(ownerUid, { kind: 'plan_actual' }).length : 0, failures: [] }
  }
  const db = firestoreDb
  return flushOfflineMutations<QueuedPlanBatchPayload>(
    ownerUid,
    async entry => {
      const batch = writeBatch(db)
      for (const row of entry.payload.rows || []) {
        batch.set(
          doc(db, 'daily_reports', row.docId),
          {
            ...row.payload,
            status: 'final',
            finalized: true,
            deleted: false,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
          { merge: true },
        )
      }
      await batch.commit()
    },
    { kind: 'plan_actual' },
  )
}

export function queueBkmRecapOffline(user: User, report: BkmDocument): { recordId: string } {
  const ownerUid = resolveUid(user)
  if (!ownerUid) throw new Error('Sesi akun aktif diperlukan untuk antrean Rekap BKM.')
  const recordId = report.id || `bkm_${report.date}_${Date.now().toString(36)}`
  enqueueOfflineMutation<QueuedBkmPayload>({
    kind: 'bkm_recap',
    ownerUid,
    recordId,
    revision: String(report.revision || 1),
    status: 'final',
    lockedForCreator: false,
    allowOverwriteFinal: true,
    label: `Rekap BKM ${report.date} · ${report.company || report.division || recordId}`,
    dateWit: report.date,
    payload: { report },
  })
  return { recordId }
}

export async function flushBkmOfflineQueue(user: User) {
  const ownerUid = resolveUid(user)
  if (!ownerUid || !firestoreDb || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return { sent: 0, left: ownerUid ? listOfflineMutations(ownerUid, { kind: 'bkm_recap' }).length : 0, failures: [] }
  }
  return flushOfflineMutations<QueuedBkmPayload>(
    ownerUid,
    async entry => {
      await saveBkm(entry.payload.report)
    },
    { kind: 'bkm_recap' },
  )
}

export async function flushAllExtraOfflineQueues(user: User) {
  const [bbm, cultivator, daily, actual, bkm] = await Promise.all([
    flushBbmOfflineQueue(user),
    flushCultivatorOfflineQueue(user),
    flushDailyPlanOfflineQueue(user),
    flushActualPlanOfflineQueue(user),
    flushBkmOfflineQueue(user),
  ])
  return {
    sent: bbm.sent + cultivator.sent + daily.sent + actual.sent + bkm.sent,
    left: bbm.left + cultivator.left + daily.left + actual.left + bkm.left,
    details: { bbm, cultivator, daily, actual, bkm },
  }
}
