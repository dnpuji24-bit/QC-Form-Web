import { collection, doc, getDocsFromServer, query, runTransaction, serverTimestamp, where } from 'firebase/firestore'
import { getUserProfileDoc } from './userRepository'
import { canEditAccess } from './accessControl'
import { firebaseAuth, firestoreDb } from './firebase'
import { planText } from './planInputUtils'
import type { User } from './types'

export const cancellationReasonLimit = 500

export type DailyPlanCancellation = { reason: string; by: string; at: Date | null }
export type DailyCancellationTarget = { id: string; workGroupId: string; date: string; activity: string }

export function dailyPlanCancellation(data: Record<string, unknown>): DailyPlanCancellation | null {
  const saved = data.workCancellation as { reason?: unknown; by?: unknown; at?: { toDate?: () => Date } } | undefined
  const reason = planText(saved?.reason)
  return reason ? { reason, by: planText(saved?.by), at: saved?.at?.toDate?.() ?? null } : null
}

export async function cancelDailyActivity(user: User, target: DailyCancellationTarget, input: string) {
  const reason = input.trim()
  if (!reason || reason.length > cancellationReasonLimit) throw new Error('Isi alasan pembatalan (maksimal 500 karakter).')
  if (!canEditAccess(user, 'data_plan_daily')) throw new Error('Hak akses Edit Daily Plan diperlukan.')
  const db = firestoreDb
  const current = firebaseAuth?.currentUser
  if (!db || !current) throw new Error('Sesi Firebase belum aktif.')
  const profile = await getUserProfileDoc(current.uid,{db:db})
  if (profile.data()?.active !== true) throw new Error('Profil pengguna tidak aktif.')
  const username = planText(profile.data()?.username) || user.username

  const plans = collection(db, 'daily_plans')
  const candidates = target.workGroupId
    ? (await getDocsFromServer(query(plans, where('workGroupId', '==', target.workGroupId)))).docs
        .filter(row => row.data().date === target.date).map(row => row.ref)
    : [doc(plans, target.id)]
  if (!candidates.some(ref => ref.id === target.id)) throw new Error('Kegiatan berubah. Muat ulang Daily Plan.')

  await runTransaction(db, async transaction => {
    const rows = await Promise.all(candidates.map(ref => transaction.get(ref)))
    const planIds = new Set<string>()
    for (const row of rows) {
      const data = row.data()
      if (!data || data.date !== target.date || planText(data.workGroupId) !== target.workGroupId) {
        throw new Error('Kegiatan berubah. Muat ulang Daily Plan.')
      }
      if (dailyPlanCancellation(data)) throw new Error('Kegiatan ini sudah dibatalkan. Muat ulang untuk melihat alasannya.')
      planIds.add(planText(data.dailyPlanId) || row.id)
    }
    const ids = [...planIds]
    for (let offset = 0; offset < ids.length; offset += 30) {
      const actual = await getDocsFromServer(query(collection(db, 'daily_reports'),
        where('dailyPlanId', 'in', ids.slice(offset, offset + 30))))
      if (!actual.empty) throw new Error('Kegiatan ini sudah memiliki laporan Actual yang terhubung.')
    }
    for (const row of rows) {
      transaction.update(row.ref, {
        workCancellation: { reason, by: username, uid: current.uid, at: serverTimestamp() },
        lastModifiedSource: 'WEB', updatedBy: username, updatedAt: serverTimestamp(),
      })
    }
  })
}
