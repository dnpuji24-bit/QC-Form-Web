/**
 * Firestore persistence for Permintaan Pengisian BBM:
 * - `bbm_harga` (BBM_HARGA): single active fuel price managed by Admin/Owner
 * - `bbm_requests` (BBM_REQUEST) + `bbm_request_items` (BBM_REQUEST_ITEM)
 * - Enforces PRD final-record lock, audit logging (`rekaman_ubah`), and soft delete (`rekaman_hapus`).
 */
import {
  collection,
  doc,
  getDocs,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore'
import { firebaseAuth, firestoreDb } from './firebase'
import {
  canModifyFinalRecord,
  diffRecordFields,
  logFinalRecordChanges,
  recordSoftDelete,
} from './finalRecordGovernance'
import {
  calculateBbmItemCost,
  calculateBbmTotals,
  snapshotPriceOnFinalize,
  validateBbmRequest,
  type BbmHargaDoc,
  type BbmRequestDoc,
} from './bbmModel.mjs'
import type { User } from './types'
import { witToday } from './witTime.mjs'

export const BBM_HARGA_COLLECTION = 'bbm_harga'
export const BBM_REQUEST_COLLECTION = 'bbm_requests'
export const BBM_ITEM_COLLECTION = 'bbm_request_items'

export function canManageBbmPrice(user: Pick<User, 'role'>): boolean {
  return user.role === 'owner' || user.role === 'admin'
}

export async function loadBbmPrices(): Promise<BbmHargaDoc[]> {
  const db = firestoreDb
  if (!db) return []
  try {
    const snap = await getDocs(query(collection(db, BBM_HARGA_COLLECTION), orderBy('berlaku_mulai', 'desc')))
    return snap.docs.map(d => {
      const raw = d.data() as Record<string, unknown>
      return {
        id_harga: d.id,
        berlaku_mulai: String(raw.berlaku_mulai || ''),
        harga_per_liter: Number(raw.harga_per_liter || 0),
        status: raw.status === 'aktif' ? 'aktif' : 'nonaktif',
        ditetapkan_oleh: String(raw.ditetapkan_oleh || ''),
        ditetapkan_oleh_uid: String(raw.ditetapkan_oleh_uid || ''),
      }
    })
  } catch {
    return []
  }
}

/**
 * Sets a single new active fuel price (Admin/Owner only) and deactivates any previous active rows atomically.
 * Existing finalized BBM requests keep their own `harga_saat_itu` snapshot unchanged.
 */
export async function setActiveBbmPrice(
  user: User,
  hargaPerLiter: number,
  berlakuMulai: string = witToday(),
): Promise<BbmHargaDoc> {
  if (!canManageBbmPrice(user)) {
    throw new Error('Hanya Admin atau Owner yang berwenang menetapkan harga BBM aktif.')
  }
  if (!Number.isFinite(hargaPerLiter) || hargaPerLiter <= 0) {
    throw new Error('Harga BBM per liter harus lebih dari 0.')
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(berlakuMulai.trim())) {
    throw new Error('Tanggal berlaku mulai harus berformat YYYY-MM-DD (WIT).')
  }
  const db = firestoreDb
  const uid = firebaseAuth?.currentUser?.uid || user.firebaseUid || ''
  if (!db || !uid) throw new Error('Sesi Firebase aktif diperlukan.')

  const existing = await getDocs(collection(db, BBM_HARGA_COLLECTION))
  const batch = writeBatch(db)
  existing.docs.forEach(item => {
    if (item.data().status === 'aktif') {
      batch.update(item.ref, { status: 'nonaktif', updatedAt: serverTimestamp() })
    }
  })

  const idHarga = `bbm_harga_${Date.now().toString(36)}`
  const docData: BbmHargaDoc = {
    id_harga: idHarga,
    berlaku_mulai: berlakuMulai.trim(),
    harga_per_liter: Math.round(hargaPerLiter),
    status: 'aktif',
    ditetapkan_oleh: user.username || user.fullName,
    ditetapkan_oleh_uid: uid,
  }
  batch.set(doc(db, BBM_HARGA_COLLECTION, idHarga), {
    ...docData,
    createdAt: serverTimestamp(),
  })
  await batch.commit()
  return docData
}

export async function loadBbmRequests(): Promise<BbmRequestDoc[]> {
  const db = firestoreDb
  if (!db) return []
  try {
    const snap = await getDocs(query(collection(db, BBM_REQUEST_COLLECTION), orderBy('tanggal', 'desc')))
    return snap.docs
      .map(d => {
        const raw = d.data() as Record<string, unknown>
        return {
          id_permintaan: d.id,
          tanggal: String(raw.tanggal || ''),
          kode_paddock: String(raw.kode_paddock || ''),
          lokasi_lain: String(raw.lokasi_lain || ''),
          pengisian_luar: raw.pengisian_luar === true,
          username: String(raw.username || ''),
          ownerUid: String(raw.ownerUid || ''),
          status: raw.status === 'final' ? 'final' : 'draft',
          deleted: raw.deleted === true,
          catatan: String(raw.catatan || ''),
          harga_saat_itu: Number(raw.harga_saat_itu || 0),
          total_liter_diminta: Number(raw.total_liter_diminta || 0),
          total_liter_aktual: Number(raw.total_liter_aktual || 0),
          total_biaya: Number(raw.total_biaya || 0),
          items: Array.isArray(raw.items) ? (raw.items as BbmRequestDoc['items']) : [],
        } as BbmRequestDoc
      })
      .filter(r => r.deleted !== true)
  } catch {
    return []
  }
}

export async function saveBbmRequest(
  user: User,
  draft: BbmRequestDoc,
  mode: 'draft' | 'final',
  activePricePerLiter: number,
  editReason = '',
  existingRecord?: BbmRequestDoc | null,
): Promise<BbmRequestDoc> {
  const db = firestoreDb
  const uid = firebaseAuth?.currentUser?.uid || user.firebaseUid || ''
  if (!db || !uid) throw new Error('Sesi Firebase aktif diperlukan untuk menyimpan permintaan BBM.')

  const isEditingFinal = existingRecord && existingRecord.status === 'final'
  if (isEditingFinal && !canModifyFinalRecord(user)) {
    throw new Error('Permintaan BBM yang sudah final terkunci bagi pembuatnya. Diperlukan izin Ubah Rekaman Final.')
  }

  const check = validateBbmRequest(draft, activePricePerLiter)
  if (!check.ok) throw new Error(check.errors.join(' '))

  const idPermintaan = draft.id_permintaan || `bbm_${draft.tanggal}_${Date.now().toString(36)}`
  const baseDraft: BbmRequestDoc = {
    ...draft,
    id_permintaan: idPermintaan,
    username: existingRecord?.username || user.username || user.fullName,
    ownerUid: existingRecord?.ownerUid || uid,
    kode_paddock: draft.pengisian_luar ? '' : draft.kode_paddock.trim().toUpperCase(),
    lokasi_lain: draft.pengisian_luar ? draft.lokasi_lain.trim() : '',
    catatan: draft.catatan.trim(),
  }

  let prepared: BbmRequestDoc
  if (mode === 'final') {
    const priceToLock = isEditingFinal && existingRecord.harga_saat_itu > 0 ? existingRecord.harga_saat_itu : activePricePerLiter
    prepared = snapshotPriceOnFinalize(baseDraft, priceToLock)
  } else {
    const items = check.validItems.map((item, idx) => {
      const biaya = calculateBbmItemCost(item, activePricePerLiter)
      return {
        ...item,
        id_item: item.id_item || `${idPermintaan}_i${idx + 1}`,
        harga_saat_itu: activePricePerLiter,
        biaya,
      }
    })
    const totals = calculateBbmTotals(items, activePricePerLiter)
    prepared = {
      ...baseDraft,
      status: 'draft',
      harga_saat_itu: activePricePerLiter,
      items,
      total_liter_diminta: totals.totalLiterDiminta,
      total_liter_aktual: totals.totalLiterAktual,
      total_biaya: totals.totalBiaya,
    }
  }

  if (isEditingFinal && existingRecord) {
    const diffs = diffRecordFields(
      {
        tanggal: existingRecord.tanggal,
        kode_paddock: existingRecord.kode_paddock,
        lokasi_lain: existingRecord.lokasi_lain,
        total_liter_diminta: existingRecord.total_liter_diminta,
        total_liter_aktual: existingRecord.total_liter_aktual,
        total_biaya: existingRecord.total_biaya,
        status: existingRecord.status,
      },
      {
        tanggal: prepared.tanggal,
        kode_paddock: prepared.kode_paddock,
        lokasi_lain: prepared.lokasi_lain,
        total_liter_diminta: prepared.total_liter_diminta,
        total_liter_aktual: prepared.total_liter_aktual,
        total_biaya: prepared.total_biaya,
        status: prepared.status,
      },
    )
    if (diffs.length) {
      await logFinalRecordChanges(user, {
        tabel: BBM_REQUEST_COLLECTION,
        idRekaman: idPermintaan,
        alasan: editReason || 'Perubahan rekaman final Permintaan BBM',
        diffs,
      })
    }
  }

  const batch = writeBatch(db)
  batch.set(
    doc(db, BBM_REQUEST_COLLECTION, idPermintaan),
    {
      ...prepared,
      deleted: false,
      updatedBy: user.username || user.fullName,
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  )
  for (const item of prepared.items) {
    batch.set(
      doc(db, BBM_ITEM_COLLECTION, item.id_item),
      {
        ...item,
        id_permintaan: idPermintaan,
        tanggal: prepared.tanggal,
        ownerUid: prepared.ownerUid,
        status: prepared.status,
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    )
  }
  await batch.commit()
  return prepared
}

export async function unfinalizeBbmRequest(user: User, record: BbmRequestDoc, reason: string): Promise<void> {
  if (!canModifyFinalRecord(user)) {
    throw new Error('Membatalkan finalisasi membutuhkan izin Ubah Rekaman Final.')
  }
  const db = firestoreDb
  if (!db) throw new Error('Firestore belum tersedia.')
  await logFinalRecordChanges(user, {
    tabel: BBM_REQUEST_COLLECTION,
    idRekaman: record.id_permintaan,
    alasan: reason,
    diffs: [{ kolom: 'status', nilai_lama: 'final', nilai_baru: 'draft' }],
  })
  await updateDoc(doc(db, BBM_REQUEST_COLLECTION, record.id_permintaan), {
    status: 'draft',
    updatedBy: user.username || user.fullName,
    updatedAt: serverTimestamp(),
  })
}

export async function softDeleteBbmRequest(user: User, record: BbmRequestDoc, reason: string): Promise<void> {
  if (record.status === 'final' && !canModifyFinalRecord(user)) {
    throw new Error('Menghapus rekaman final membutuhkan izin Ubah Rekaman Final.')
  }
  const db = firestoreDb
  if (!db) throw new Error('Firestore belum tersedia.')
  await recordSoftDelete(user, {
    tabel: BBM_REQUEST_COLLECTION,
    idRekaman: record.id_permintaan,
    alasan: reason,
    snapshot: {
      tanggal: record.tanggal,
      kode_paddock: record.kode_paddock,
      lokasi_lain: record.lokasi_lain,
      total_liter_aktual: record.total_liter_aktual,
      total_biaya: record.total_biaya,
    },
  })
  await updateDoc(doc(db, BBM_REQUEST_COLLECTION, record.id_permintaan), {
    deleted: true,
    deletedReason: reason.trim(),
    deletedBy: user.username || user.fullName,
    updatedAt: serverTimestamp(),
  })
}
