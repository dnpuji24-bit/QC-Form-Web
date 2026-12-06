/**
 * Unified governance for finalized records across QC, Plan/Actual, and BBM (PRD):
 * - Finalized records are locked for their creator.
 * - Editing or unfinalizing requires Owner or explicit `ubah_rekaman_final` permission.
 * - Every final-record edit logs column-level before/after values + reason to append-only `rekaman_ubah`.
 * - Deletions are soft deletes recorded in `rekaman_hapus` and can be restored by authorized roles.
 */
import { addDoc, collection, doc, serverTimestamp, updateDoc } from 'firebase/firestore'
import { canEditFinalRecord } from './accessControl'
import { firebaseAuth, firestoreDb } from './firebase'
import type { User } from './types'
import { formatWitTimestamp, witNowParts } from './witTime.mjs'

export type FieldDiff = {
  kolom: string
  nilai_lama: string
  nilai_baru: string
}

export type FinalEditAuditInput = {
  tabel: string
  idRekaman: string
  diffs: FieldDiff[]
  alasan: string
}

export type SoftDeleteInput = {
  tabel: string
  idRekaman: string
  alasan: string
  snapshot?: Record<string, unknown>
}

export function isRecordFinalized(record: { saveType?: unknown; status?: unknown }): boolean {
  const st = String(record.saveType || '').trim().toLowerCase()
  const status = String(record.status || '').trim().toLowerCase()
  return st === 'ready' || st === 'uploaded' || status === 'final' || status === 'finalized'
}

export function canModifyFinalRecord(user: Pick<User, 'role' | 'permissions'>): boolean {
  return canEditFinalRecord(user)
}

export function canUnfinalizeRecord(user: Pick<User, 'role' | 'permissions'>): boolean {
  return canEditFinalRecord(user)
}

function stringifyVal(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'object') {
    try {
      return JSON.stringify(value)
    } catch {
      return String(value)
    }
  }
  return String(value)
}

/**
 * Computes exact column-level before/after diffs for final record audit logging.
 */
export function diffRecordFields(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  keys?: string[],
): FieldDiff[] {
  const allKeys = keys ?? Array.from(new Set([...Object.keys(before), ...Object.keys(after)]))
  const diffs: FieldDiff[] = []
  for (const key of allKeys) {
    const oldVal = stringifyVal(before[key])
    const newVal = stringifyVal(after[key])
    if (oldVal !== newVal) {
      diffs.push({ kolom: key, nilai_lama: oldVal, nilai_baru: newVal })
    }
  }
  return diffs
}

/**
 * Appends immutable audit entries to `rekaman_ubah` (REKAMAN_UBAH).
 * Rules enforce append-only: no one (including Owner) can modify or delete these logs.
 */
export async function logFinalRecordChanges(
  user: User,
  input: FinalEditAuditInput,
): Promise<number> {
  if (!canModifyFinalRecord(user)) {
    throw new Error('Izin "Ubah Rekaman Final" diperlukan untuk mengubah rekaman yang sudah final.')
  }
  const reason = input.alasan.trim()
  if (reason.length < 3) {
    throw new Error('Alasan perubahan rekaman final wajib diisi (minimal 3 karakter).')
  }
  if (!input.diffs.length) return 0
  const db = firestoreDb
  if (!db) throw new Error('Firestore belum tersedia.')
  const uid = firebaseAuth?.currentUser?.uid || user.firebaseUid || ''
  const nowWit = witNowParts()
  const waktuWit = formatWitTimestamp(Date.now())

  for (const diff of input.diffs) {
    await addDoc(collection(db, 'rekaman_ubah'), {
      tabel: input.tabel,
      id_rekaman: input.idRekaman,
      kolom: diff.kolom,
      nilai_lama: diff.nilai_lama,
      nilai_baru: diff.nilai_baru,
      diubah_oleh: user.username || user.fullName,
      diubah_oleh_uid: uid,
      waktu_wit: waktuWit,
      tanggal_wit: nowWit.date,
      waktu: serverTimestamp(),
      alasan: reason,
    })
  }
  return input.diffs.length
}

/**
 * Records a soft deletion in `rekaman_hapus` (REKAMAN_HAPUS) so records are never permanently lost.
 */
export async function recordSoftDelete(
  user: User,
  input: SoftDeleteInput,
): Promise<string> {
  const reason = input.alasan.trim()
  if (reason.length < 3) {
    throw new Error('Alasan penghapusan wajib diisi (minimal 3 karakter).')
  }
  const db = firestoreDb
  if (!db) throw new Error('Firestore belum tersedia.')
  const uid = firebaseAuth?.currentUser?.uid || user.firebaseUid || ''
  const waktuWit = formatWitTimestamp(Date.now())
  const ref = await addDoc(collection(db, 'rekaman_hapus'), {
    tabel: input.tabel,
    id_rekaman: input.idRekaman,
    alasan: reason,
    dihapus_oleh: user.username || user.fullName,
    dihapus_oleh_uid: uid,
    waktu_wit: waktuWit,
    waktu: serverTimestamp(),
    dipulihkan_oleh: '',
    waktu_pulih: null,
    snapshot: input.snapshot || null,
  })
  return ref.id
}

export async function markSoftDeleteRestored(user: User, hapusDocId: string): Promise<void> {
  if (!canModifyFinalRecord(user)) {
    throw new Error('Hanya Owner atau peran dengan izin Ubah Rekaman Final yang dapat memulihkan rekaman.')
  }
  const db = firestoreDb
  if (!db) throw new Error('Firestore belum tersedia.')
  await updateDoc(doc(db, 'rekaman_hapus', hapusDocId), {
    dipulihkan_oleh: user.username || user.fullName,
    waktu_pulih_wit: formatWitTimestamp(Date.now()),
    waktu_pulih: serverTimestamp(),
  })
}
