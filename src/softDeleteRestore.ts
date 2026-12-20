import {
  collection,
  doc,
  getDocsFromServer,
  limit,
  orderBy,
  query,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore'
import { firebaseAuth, firestoreDb } from './firebase'
import { readApprovedFirebaseSession } from './qcFirebaseSession'
import {
  buildRestoreAuditPayload,
  buildRestoreMarkPayload,
  canOwnerRestoreSoftDelete,
  filterPendingSoftDeleteRows,
  formatSoftDeleteSnapshotSummary,
  isRestorableSoftDeleteTable,
  validateRestoreReason,
  type PendingSoftDeleteItem,
  type RestorableSoftDeleteTable,
} from './softDeleteRestoreCore.mjs'
import type { User } from './types'

export async function loadPendingSoftDeletedRecords(
  user: User | undefined,
  table: RestorableSoftDeleteTable,
): Promise<PendingSoftDeleteItem[]> {
  if (!canOwnerRestoreSoftDelete(user)) {
    throw new Error('Hanya Owner yang dapat melihat dan memulihkan rekaman terhapus.')
  }
  if (!isRestorableSoftDeleteTable(table)) {
    throw new Error('Tabel tidak mendukung pemulihan dari modul ini.')
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error('Pemulihan rekaman terhapus memerlukan koneksi internet.')
  }
  if (!firestoreDb) {
    throw new Error('Firestore belum tersedia.')
  }

  const session = await readApprovedFirebaseSession()
  if (session.role !== 'owner' || firebaseAuth?.currentUser?.uid !== session.firebaseUid) {
    throw new Error('Sesi Owner aktif diperlukan untuk membaca rekaman terhapus.')
  }

  const snap = await getDocsFromServer(
    query(collection(firestoreDb, 'rekaman_hapus'), orderBy('waktu', 'desc'), limit(150)),
  )

  const rawRows = snap.docs.map(d => {
    const x = d.data() as Record<string, unknown>
    return {
      id: d.id,
      tabel: String(x.tabel || '') as RestorableSoftDeleteTable,
      idRekaman: String(x.id_rekaman || ''),
      alasan: String(x.alasan || ''),
      dihapusOleh: String(x.dihapus_oleh || '-'),
      waktuWit: String(x.waktu_wit || '-'),
      snapshotSummary: formatSoftDeleteSnapshotSummary(x.snapshot),
      dipulihkanOleh: String(x.dipulihkan_oleh || ''),
      waktuPulihWit: String(x.waktu_pulih_wit || ''),
      waktuPulih: x.waktu_pulih ?? null,
    }
  })

  return filterPendingSoftDeleteRows(rawRows, table)
}

/**
 * Atomically restores one soft-deleted document in its owning collection,
 * marks `rekaman_hapus/{id}` once (Owner-only, 3 restore columns only),
 * and appends a `deleted: true -> false` audit entry to `rekaman_ubah`.
 */
export async function restoreSoftDeletedRecord(
  user: User | undefined,
  item: PendingSoftDeleteItem,
  reason: string,
): Promise<void> {
  if (!canOwnerRestoreSoftDelete(user)) {
    throw new Error('Hanya Owner yang dapat memulihkan rekaman terhapus.')
  }
  if (!isRestorableSoftDeleteTable(item.tabel)) {
    throw new Error('Tabel tidak mendukung pemulihan dari modul ini.')
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error('Pemulihan rekaman terhapus memerlukan koneksi internet.')
  }
  const checkedReason = validateRestoreReason(reason)
  if (!checkedReason.ok) {
    throw new Error(checkedReason.error)
  }
  if (!firestoreDb) {
    throw new Error('Firestore belum tersedia.')
  }

  const session = await readApprovedFirebaseSession()
  if (session.role !== 'owner' || !session.firebaseUid || firebaseAuth?.currentUser?.uid !== session.firebaseUid) {
    throw new Error('Sesi Owner aktif diperlukan untuk memulihkan rekaman.')
  }

  const actorName = String(session.username || session.fullName || user?.username || user?.fullName || 'owner').trim()
  const nowMs = Date.now()
  const batch = writeBatch(firestoreDb)

  // 1. Restore the target document in its owning collection
  batch.set(
    doc(firestoreDb, item.tabel, item.idRekaman),
    {
      deleted: false,
      restoredBy: actorName,
      restoredAt: serverTimestamp(),
      restoreReason: checkedReason.reason,
      updatedAt: serverTimestamp(),
      updatedBy: actorName,
    },
    { merge: true },
  )

  // 2. Mark rekaman_hapus once (exact 3 restore columns enforced by firestore.rules)
  batch.update(
    doc(firestoreDb, 'rekaman_hapus', item.id),
    buildRestoreMarkPayload(actorName, serverTimestamp(), nowMs),
  )

  // 3. Append immutable audit entry to rekaman_ubah
  const auditRef = doc(collection(firestoreDb, 'rekaman_ubah'))
  batch.set(
    auditRef,
    buildRestoreAuditPayload({
      tabel: item.tabel,
      idRekaman: item.idRekaman,
      actorName,
      actorUid: session.firebaseUid,
      alasan: checkedReason.reason,
      serverTimeSentinel: serverTimestamp(),
      nowMs,
    }),
  )

  await batch.commit()
}
