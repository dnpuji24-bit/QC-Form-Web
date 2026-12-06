/**
 * Firestore + Offline Queue persistence for Permintaan Pengisian BBM (PRD Fase 3 + PRD_(1) Full Offline):
 * - `bbm_harga` (BBM_HARGA): single active fuel price managed by Admin/Owner, cached locally on device.
 * - `bbm_requests` (BBM_REQUEST) + `bbm_request_items` (BBM_REQUEST_ITEM): cached locally & queued offline.
 * - Finalization is explicitly permitted WITHOUT signal using the device's last known active price;
 *   `harga_saat_itu` is locked onto header & every unit row so deltas remain traceable after sync.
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
import { isOfflineError, loadCollectionOfflineAware } from './firestoreOfflineRead'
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
import {
  describeOfflineFreshness,
  enqueueOfflineMutation,
  flushOfflineMutations,
  listOfflineMutations,
  readOfflineCache,
  writeOfflineCache,
  type OfflineFreshnessInfo,
} from './offlineCacheAndQueue.mjs'
import type { User } from './types'
import { witToday } from './witTime.mjs'

export const BBM_HARGA_COLLECTION = 'bbm_harga'
export const BBM_REQUEST_COLLECTION = 'bbm_requests'
export const BBM_ITEM_COLLECTION = 'bbm_request_items'

export const BBM_PRICES_CACHE_KEY = 'bbm_prices'
export const BBM_REQUESTS_CACHE_KEY = 'bbm_requests'

export type BbmRequestViewDoc = BbmRequestDoc & {
  pendingSync?: boolean
  offlineFinalized?: boolean
}

type QueuedBbmPayload = {
  record: BbmRequestDoc
  editReason: string
  existingSnapshot?: BbmRequestDoc | null
  offlineFinalized: boolean
}

export function canManageBbmPrice(user: Pick<User, 'role'>): boolean {
  return user.role === 'owner' || user.role === 'admin'
}

export async function loadBbmPricesWithMeta(): Promise<{
  items: BbmHargaDoc[]
  freshness: OfflineFreshnessInfo
}> {
  const db = firestoreDb
  if (!db) {
    const cached = readOfflineCache<BbmHargaDoc[]>(BBM_PRICES_CACHE_KEY)
    const items = Array.isArray(cached?.data) ? cached.data : []
    return {
      items,
      freshness: describeOfflineFreshness({ online: false, hasData: items.length > 0, savedAtWit: cached?.savedAtWit }),
    }
  }
  return loadCollectionOfflineAware<BbmHargaDoc>(
    query(collection(db, BBM_HARGA_COLLECTION), orderBy('berlaku_mulai', 'desc')),
    BBM_PRICES_CACHE_KEY,
    (id, raw) => ({
      id_harga: id,
      berlaku_mulai: String(raw.berlaku_mulai || ''),
      harga_per_liter: Number(raw.harga_per_liter || 0),
      status: raw.status === 'aktif' ? 'aktif' : 'nonaktif',
      ditetapkan_oleh: String(raw.ditetapkan_oleh || ''),
      ditetapkan_oleh_uid: String(raw.ditetapkan_oleh_uid || ''),
    }),
  )
}

export async function loadBbmPrices(): Promise<BbmHargaDoc[]> {
  const { items } = await loadBbmPricesWithMeta()
  return items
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
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error('Perubahan harga BBM aktif membutuhkan koneksi internet agar seragam ke semua petugas.')
  }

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

  // Update local price cache immediately so offline devices pick up the new active price.
  const cached = readOfflineCache<BbmHargaDoc[]>(BBM_PRICES_CACHE_KEY)?.data || []
  const nextCached = [docData, ...cached.map(p => ({ ...p, status: 'nonaktif' as const }))]
  writeOfflineCache(BBM_PRICES_CACHE_KEY, nextCached)
  return docData
}

function mergeQueuedBbmRequests(serverItems: BbmRequestViewDoc[], ownerUid: string): BbmRequestViewDoc[] {
  if (!ownerUid) return serverItems
  const queued = listOfflineMutations<QueuedBbmPayload>(ownerUid, { kind: 'bbm_request' })
  if (!queued.length) return serverItems
  const byId = new Map<string, BbmRequestViewDoc>()
  for (const item of serverItems) byId.set(item.id_permintaan, item)
  for (const entry of queued) {
    const rec = entry.payload?.record
    if (!rec) continue
    byId.set(rec.id_permintaan, {
      ...rec,
      pendingSync: true,
      offlineFinalized: Boolean(entry.payload?.offlineFinalized || rec.status === 'final'),
    })
  }
  return [...byId.values()].sort((a, b) => b.tanggal.localeCompare(a.tanggal))
}

export async function loadBbmRequestsWithMeta(ownerUid = ''): Promise<{
  items: BbmRequestViewDoc[]
  freshness: OfflineFreshnessInfo
  pendingCount: number
}> {
  const uid = ownerUid || firebaseAuth?.currentUser?.uid || ''
  const pendingCount = uid ? listOfflineMutations(uid, { kind: 'bbm_request' }).length : 0
  const db = firestoreDb
  if (!db) {
    const cached = readOfflineCache<BbmRequestViewDoc[]>(BBM_REQUESTS_CACHE_KEY)
    const base = Array.isArray(cached?.data) ? cached.data : []
    const merged = mergeQueuedBbmRequests(base, uid)
    return {
      items: merged,
      freshness: describeOfflineFreshness({ online: false, hasData: merged.length > 0, savedAtWit: cached?.savedAtWit }),
      pendingCount,
    }
  }

  const res = await loadCollectionOfflineAware<BbmRequestViewDoc>(
    query(collection(db, BBM_REQUEST_COLLECTION), orderBy('tanggal', 'desc')),
    BBM_REQUESTS_CACHE_KEY,
    (id, raw) => {
      if (raw.deleted === true) return null
      return {
        id_permintaan: id,
        tanggal: String(raw.tanggal || ''),
        kode_paddock: String(raw.kode_paddock || ''),
        lokasi_lain: String(raw.lokasi_lain || ''),
        pengisian_luar: raw.pengisian_luar === true,
        username: String(raw.username || ''),
        ownerUid: String(raw.ownerUid || ''),
        status: raw.status === 'final' ? 'final' : 'draft',
        deleted: false,
        catatan: String(raw.catatan || ''),
        harga_saat_itu: Number(raw.harga_saat_itu || 0),
        total_liter_diminta: Number(raw.total_liter_diminta || 0),
        total_liter_aktual: Number(raw.total_liter_aktual || 0),
        total_biaya: Number(raw.total_biaya || 0),
        items: Array.isArray(raw.items) ? (raw.items as BbmRequestDoc['items']) : [],
        offlineFinalized: raw.offlineFinalized === true,
      }
    },
  )

  return {
    items: mergeQueuedBbmRequests(res.items, uid),
    freshness: res.freshness,
    pendingCount,
  }
}

export async function loadBbmRequests(ownerUid = ''): Promise<BbmRequestViewDoc[]> {
  const { items } = await loadBbmRequestsWithMeta(ownerUid)
  return items
}

async function commitBbmToFirestore(
  user: User,
  prepared: BbmRequestDoc,
  options: {
    editReason?: string
    existingRecord?: BbmRequestDoc | null
    offlineFinalized?: boolean
  } = {},
): Promise<void> {
  const db = firestoreDb
  if (!db) throw new Error('Firestore belum tersedia.')

  const isEditingFinal = options.existingRecord && options.existingRecord.status === 'final'
  if (isEditingFinal && options.existingRecord) {
    const diffs = diffRecordFields(
      {
        tanggal: options.existingRecord.tanggal,
        kode_paddock: options.existingRecord.kode_paddock,
        lokasi_lain: options.existingRecord.lokasi_lain,
        total_liter_diminta: options.existingRecord.total_liter_diminta,
        total_liter_aktual: options.existingRecord.total_liter_aktual,
        total_biaya: options.existingRecord.total_biaya,
        status: options.existingRecord.status,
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
        idRekaman: prepared.id_permintaan,
        alasan: options.editReason || 'Perubahan rekaman final Permintaan BBM',
        diffs,
      })
    }
  }

  const batch = writeBatch(db)
  batch.set(
    doc(db, BBM_REQUEST_COLLECTION, prepared.id_permintaan),
    {
      ...prepared,
      deleted: false,
      offlineFinalized: Boolean(options.offlineFinalized),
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
        id_permintaan: prepared.id_permintaan,
        tanggal: prepared.tanggal,
        ownerUid: prepared.ownerUid,
        status: prepared.status,
        offlineFinalized: Boolean(options.offlineFinalized),
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    )
  }
  await batch.commit()
}

export async function saveBbmRequest(
  user: User,
  draft: BbmRequestDoc,
  mode: 'draft' | 'final',
  activePricePerLiter: number,
  editReason = '',
  existingRecord?: BbmRequestDoc | null,
): Promise<BbmRequestViewDoc> {
  const uid = firebaseAuth?.currentUser?.uid || user.firebaseUid || ''
  if (!uid) throw new Error('Sesi akun aktif diperlukan untuk menyimpan permintaan BBM.')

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
    const priceToLock =
      isEditingFinal && existingRecord.harga_saat_itu > 0 ? existingRecord.harga_saat_itu : activePricePerLiter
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

  const online = typeof navigator === 'undefined' ? true : navigator.onLine
  if (online && firestoreDb) {
    try {
      await commitBbmToFirestore(user, prepared, {
        editReason,
        existingRecord,
        offlineFinalized: false,
      })
      const cached = readOfflineCache<BbmRequestViewDoc[]>(BBM_REQUESTS_CACHE_KEY)?.data || []
      writeOfflineCache(BBM_REQUESTS_CACHE_KEY, [
        prepared,
        ...cached.filter(r => r.id_permintaan !== prepared.id_permintaan),
      ])
      return prepared
    } catch (error) {
      if (!isOfflineError(error)) throw error
    }
  }

  // Offline path (PRD_(1)): Finalization & draft allowed without signal using cached last known price.
  const offlineFinalized = mode === 'final'
  enqueueOfflineMutation<QueuedBbmPayload>({
    kind: 'bbm_request',
    ownerUid: uid,
    recordId: prepared.id_permintaan,
    revision: mode === 'final' ? 'final' : 'draft',
    status: mode,
    lockedForCreator: offlineFinalized,
    allowOverwriteFinal: canModifyFinalRecord(user),
    label: `BBM ${prepared.tanggal} · ${prepared.pengisian_luar ? prepared.lokasi_lain : prepared.kode_paddock}`,
    dateWit: prepared.tanggal,
    payload: {
      record: prepared,
      editReason,
      existingSnapshot: existingRecord || null,
      offlineFinalized,
    },
  })

  return {
    ...prepared,
    pendingSync: true,
    offlineFinalized,
  }
}

/**
 * Flushes all queued offline BBM requests for the current user to Firestore exact-once.
 */
export async function flushBbmOfflineQueue(user: User): Promise<{
  sent: number
  left: number
  failures: Array<{ key: string; recordId: string; error: string }>
}> {
  const uid = firebaseAuth?.currentUser?.uid || user.firebaseUid || ''
  if (!uid || !firestoreDb || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return { sent: 0, left: uid ? listOfflineMutations(uid, { kind: 'bbm_request' }).length : 0, failures: [] }
  }
  return flushOfflineMutations<QueuedBbmPayload>(
    uid,
    async entry => {
      await commitBbmToFirestore(user, entry.payload.record, {
        editReason: entry.payload.editReason,
        existingRecord: entry.payload.existingSnapshot,
        offlineFinalized: entry.payload.offlineFinalized,
      })
    },
    { kind: 'bbm_request' },
  )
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
