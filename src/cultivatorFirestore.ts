/**
 * Firestore persistence for QC Cultivator (`record_cultivator` / RECORD_CULTIVATOR).
 * Supports saving draft, finalizing (locks for creator), unfinalizing (requires Owner / ubah_rekaman_final),
 * and soft-deleting via REKAMAN_HAPUS so Cultivator joins Data QC & Dashboard QC cleanly.
 */
import { collection, doc, getDocs, orderBy, query, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore'
import { firebaseAuth, firestoreDb } from './firebase'
import { canModifyFinalRecord, logFinalRecordChanges, recordSoftDelete } from './finalRecordGovernance'
import { reportRows, type CultivatorDraft } from './qcCultivator'
import type { User } from './types'
import { witToday } from './witTime.mjs'

export type CultivatorRecordDoc = {
  id: string
  formType: 'cultivator'
  date: string
  paddock: string
  blok: string
  noUnit: string
  activity: string
  actualAreaHa: number
  bkm: string
  mandor: string
  asisten: string
  shift: string
  notes: string
  saveType: 'draft' | 'uploaded'
  deleted: boolean
  ownerUid: string
  inputtedBy: string
  rowsCount: number
  draftSnapshot: CultivatorDraft
  updatedAt?: string
}

export const CULTIVATOR_COLLECTION = 'record_cultivator'

export async function saveCultivatorToFirestore(
  user: User,
  draft: CultivatorDraft,
  mode: 'draft' | 'uploaded',
  editReason = '',
  existingRecord?: CultivatorRecordDoc | null,
): Promise<CultivatorRecordDoc> {
  const db = firestoreDb
  const uid = firebaseAuth?.currentUser?.uid || user.firebaseUid || ''
  if (!db || !uid) throw new Error('Koneksi dan sesi Firebase diperlukan untuk menyimpan ke server.')

  const isEditingFinal = existingRecord && existingRecord.saveType === 'uploaded'
  if (isEditingFinal && !canModifyFinalRecord(user)) {
    throw new Error('Rekaman QC Cultivator yang sudah final terkunci bagi pembuatnya. Diperlukan izin Ubah Rekaman Final.')
  }

  const recordId = draft.id || `QC-CULT-${Date.now().toString(36)}`
  const date = draft.meta.date || witToday()
  const paddock = (draft.meta.paddock || '').trim().toUpperCase()
  const blok = paddock.split('-')[0] || paddock
  const rows = reportRows(draft)
  const units = [...new Set(rows.map(r => r.unit.trim()).filter(Boolean))]
  const noUnit = units.join(', ')

  // Strip inline base64 photo data so Firestore doc stays lightweight (<1MB)
  const safeSnapshot: CultivatorDraft = {
    ...draft,
    photos: draft.photos.map(p => ({ ...p, data: '' })),
  }

  const payload = {
    id: recordId,
    formType: 'cultivator' as const,
    date,
    paddock,
    blok,
    noUnit,
    activity: 'QC Cultivator',
    actualAreaHa: rows.length,
    bkm: (draft.meta.bkm || '').trim(),
    mandor: (draft.meta.mandor || '').trim(),
    asisten: (draft.meta.asisten || '').trim(),
    shift: (draft.meta.shift || '').trim(),
    notes: (draft.meta.notes || '').trim(),
    saveType: mode,
    deleted: false,
    ownerUid: existingRecord?.ownerUid || uid,
    inputtedBy: existingRecord?.inputtedBy || user.username || user.fullName,
    rowsCount: rows.length,
    draftSnapshot: safeSnapshot,
    updatedBy: user.username || user.fullName,
    updatedAt: serverTimestamp(),
  }

  if (isEditingFinal && existingRecord) {
    await logFinalRecordChanges(user, {
      tabel: CULTIVATOR_COLLECTION,
      idRekaman: recordId,
      alasan: editReason || 'Perubahan rekaman final QC Cultivator',
      diffs: [
        ...(existingRecord.paddock !== paddock ? [{ kolom: 'paddock', nilai_lama: existingRecord.paddock, nilai_baru: paddock }] : []),
        ...(existingRecord.noUnit !== noUnit ? [{ kolom: 'unit_alat', nilai_lama: existingRecord.noUnit, nilai_baru: noUnit }] : []),
        ...(existingRecord.rowsCount !== rows.length ? [{ kolom: 'jumlah_pemeriksaan', nilai_lama: String(existingRecord.rowsCount), nilai_baru: String(rows.length) }] : []),
        ...(existingRecord.saveType !== mode ? [{ kolom: 'status', nilai_lama: existingRecord.saveType, nilai_baru: mode }] : []),
      ],
    })
  }

  await setDoc(doc(db, CULTIVATOR_COLLECTION, recordId), payload, { merge: true })
  return { ...payload, updatedAt: new Date().toISOString() }
}

export async function unfinalizeCultivatorRecord(
  user: User,
  record: CultivatorRecordDoc,
  reason: string,
): Promise<void> {
  if (!canModifyFinalRecord(user)) {
    throw new Error('Membatalkan finalisasi memerlukan izin Ubah Rekaman Final.')
  }
  const db = firestoreDb
  if (!db) throw new Error('Firestore belum tersedia.')
  await logFinalRecordChanges(user, {
    tabel: CULTIVATOR_COLLECTION,
    idRekaman: record.id,
    alasan: reason,
    diffs: [{ kolom: 'status', nilai_lama: 'uploaded', nilai_baru: 'draft' }],
  })
  await updateDoc(doc(db, CULTIVATOR_COLLECTION, record.id), {
    saveType: 'draft',
    updatedBy: user.username || user.fullName,
    updatedAt: serverTimestamp(),
  })
}

export async function softDeleteCultivatorRecord(
  user: User,
  record: CultivatorRecordDoc,
  reason: string,
): Promise<void> {
  if (record.saveType === 'uploaded' && !canModifyFinalRecord(user)) {
    throw new Error('Menghapus rekaman final memerlukan izin Ubah Rekaman Final.')
  }
  const db = firestoreDb
  if (!db) throw new Error('Firestore belum tersedia.')
  await recordSoftDelete(user, {
    tabel: CULTIVATOR_COLLECTION,
    idRekaman: record.id,
    alasan: reason,
    snapshot: { date: record.date, paddock: record.paddock, noUnit: record.noUnit, rowsCount: record.rowsCount },
  })
  await updateDoc(doc(db, CULTIVATOR_COLLECTION, record.id), {
    deleted: true,
    deletedReason: reason.trim(),
    deletedBy: user.username || user.fullName,
    updatedAt: serverTimestamp(),
  })
}

export async function loadCultivatorRecords(): Promise<CultivatorRecordDoc[]> {
  const db = firestoreDb
  if (!db) return []
  try {
    const snap = await getDocs(query(collection(db, CULTIVATOR_COLLECTION), orderBy('date', 'desc')))
    return snap.docs
      .map(d => ({ ...(d.data() as CultivatorRecordDoc), id: d.id, formType: 'cultivator' as const }))
      .filter(r => r.deleted !== true)
  } catch {
    return []
  }
}
