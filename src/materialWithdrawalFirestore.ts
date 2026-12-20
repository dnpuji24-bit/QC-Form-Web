/**
 * Firestore + Offline Cache persistence for "Pengambilan Material" (`material_withdrawals`).
 * - Supports multi-material batch saves (1 Yonyou Req F1 / 1 WO -> N material rows).
 * - Enforces soft-delete (`deleted: true` + `rekaman_hapus` audit) and change logging (`rekaman_ubah`).
 * - Reads live Rekapan BKM (`foreman_work_recaps` & synced `daily_reports` where `sourceOrigin == 'BKM'`),
 *   `master_materials`, `master_activities`, `master_paddocks`, and `monthly_plans`
 *   with offline-aware cache fallback.
 */
import {
  collection,
  doc,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore'
import { canViewAccess } from './accessControl'
import { firebaseAuth, firestoreDb } from './firebase'
import { loadCollectionOfflineAware } from './firestoreOfflineRead'
import {
  diffRecordFields,
  logFinalRecordChanges,
  recordSoftDelete,
} from './finalRecordGovernance'
import {
  cleanText,
  normalizeWithdrawalStatus,
  roundQty,
  type MaterialWithdrawalDoc,
} from './materialWithdrawalModel.mjs'
import {
  describeOfflineFreshness,
  readOfflineCache,
  type OfflineFreshnessInfo,
} from './offlineCacheAndQueue.mjs'
import type { User } from './types'

export const MATERIAL_WITHDRAWAL_COLLECTION = 'material_withdrawals'
export const MATERIAL_WITHDRAWAL_CACHE_KEY = 'material_withdrawals_v1'
export const BKM_RECAPS_CACHE_KEY = 'mw_bkm_recaps_v1'
export const BKM_ACTUAL_REPORTS_CACHE_KEY = 'mw_bkm_actual_reports_v1'

const AUDIT_FIELDS = [
  'tanggal',
  'namaMaterial',
  'kemasan',
  'uom',
  'qtyRequest',
  'qtyDiambil',
  'luasPlan',
  'aktivitas',
  'lokasi',
  'nomorWo',
  'noYonyouReqF1',
  'status',
  'keterangan',
]

function parseWithdrawalDoc(id: string, raw: Record<string, unknown>): MaterialWithdrawalDoc {
  return {
    id,
    batchGroupId: cleanText(raw.batchGroupId),
    tanggal: cleanText(raw.tanggal),
    namaMaterial: cleanText(raw.namaMaterial),
    materialId: cleanText(raw.materialId),
    kemasan: cleanText(raw.kemasan),
    uom: cleanText(raw.uom),
    qtyRequest: roundQty(raw.qtyRequest),
    qtyDiambil: roundQty(raw.qtyDiambil),
    kekuranganRequest: roundQty(raw.kekuranganRequest),
    luasPlan: roundQty(raw.luasPlan),
    aktivitas: cleanText(raw.aktivitas),
    lokasi: cleanText(raw.lokasi),
    kodePaddock: cleanText(raw.kodePaddock),
    luarPaddock: Boolean(raw.luarPaddock),
    nomorWo: cleanText(raw.nomorWo),
    noYonyouReqF1: cleanText(raw.noYonyouReqF1),
    status: normalizeWithdrawalStatus(raw.status),
    keterangan: cleanText(raw.keterangan),
    ownerUid: cleanText(raw.ownerUid),
    createdBy: cleanText(raw.createdBy),
    updatedBy: cleanText(raw.updatedBy),
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
    deleted: raw.deleted === true,
    deletedBy: cleanText(raw.deletedBy),
    deletedReason: cleanText(raw.deletedReason),
  }
}

export async function loadMaterialWithdrawalsWithMeta(): Promise<{
  items: MaterialWithdrawalDoc[]
  freshness: OfflineFreshnessInfo
}> {
  const db = firestoreDb
  if (!db) {
    const cached = readOfflineCache<MaterialWithdrawalDoc[]>(MATERIAL_WITHDRAWAL_CACHE_KEY)
    const items = (Array.isArray(cached?.data) ? cached.data : []).filter(row => !row.deleted)
    return {
      items,
      freshness: describeOfflineFreshness({
        online: false,
        hasData: items.length > 0,
        savedAtWit: cached?.savedAtWit,
      }),
    }
  }
  const result = await loadCollectionOfflineAware<MaterialWithdrawalDoc>(
    query(collection(db, MATERIAL_WITHDRAWAL_COLLECTION)),
    MATERIAL_WITHDRAWAL_CACHE_KEY,
    parseWithdrawalDoc,
  )
  const active = result.items
    .filter(row => !row.deleted)
    .sort((a, b) =>
      String(b.tanggal || '').localeCompare(String(a.tanggal || ''))
      || String(b.noYonyouReqF1 || '').localeCompare(String(a.noYonyouReqF1 || ''))
      || String(a.namaMaterial || '').localeCompare(String(b.namaMaterial || '')),
    )
  return { items: active, freshness: result.freshness }
}

/**
 * Loads Rekapan BKM records exclusively for Material Withdrawal reconciliation:
 * 1. Synced BKM actuals in `daily_reports` (`sourceOrigin == 'BKM'`), readable by all active users.
 * 2. Raw `foreman_work_recaps` docs when allowed by Firestore security rules:
 *    - Owner: all BKM recaps (synced and unsynced).
 *    - Roles with `data_plan_actual` view access: their own BKM recaps (`ownerUid == uid`).
 * `reconcileWithdrawalWithBkm` deduplicates by `bkmDocId` so raw + synced docs never double-count.
 */
export async function loadBkmRecapsForWithdrawal(
  user: User,
): Promise<Array<Record<string, unknown>>> {
  const db = firestoreDb
  const uid = firebaseAuth?.currentUser?.uid || user.firebaseUid || ''
  const canReadRawBkm = user.role === 'owner' || (canViewAccess(user, 'data_plan_actual') && Boolean(uid))

  if (!db) {
    const cachedRaw = canReadRawBkm
      ? (readOfflineCache<Array<Record<string, unknown>>>(BKM_RECAPS_CACHE_KEY)?.data || [])
      : []
    const cachedSynced = readOfflineCache<Array<Record<string, unknown>>>(BKM_ACTUAL_REPORTS_CACHE_KEY)?.data || []
    return [
      ...(Array.isArray(cachedRaw) ? cachedRaw : []),
      ...(Array.isArray(cachedSynced) ? cachedSynced : []),
    ]
  }

  const syncedPromise = loadCollectionOfflineAware<Record<string, unknown>>(
    query(collection(db, 'daily_reports'), where('sourceOrigin', '==', 'BKM')),
    BKM_ACTUAL_REPORTS_CACHE_KEY,
    (id, raw) => ({ ...raw, id }),
  ).catch(() => ({ items: [] as Array<Record<string, unknown>> }))

  const rawPromise = canReadRawBkm
    ? loadCollectionOfflineAware<Record<string, unknown>>(
        user.role === 'owner'
          ? query(collection(db, 'foreman_work_recaps'))
          : query(collection(db, 'foreman_work_recaps'), where('ownerUid', '==', uid)),
        BKM_RECAPS_CACHE_KEY,
        (id, raw) => ({ ...raw, id, sourceKind: 'bkm_recap' }),
      ).catch(() => ({ items: [] as Array<Record<string, unknown>> }))
    : Promise.resolve({ items: [] as Array<Record<string, unknown>> })

  const [rawRes, syncedRes] = await Promise.all([rawPromise, syncedPromise])
  return [...rawRes.items, ...syncedRes.items]
}

export async function saveMaterialWithdrawalBatch(
  user: User,
  docsToSave: MaterialWithdrawalDoc[],
  existingById?: Map<string, MaterialWithdrawalDoc>,
): Promise<{ savedCount: number }> {
  const db = firestoreDb
  if (!db) throw new Error('Firestore belum tersedia.')
  const uid = firebaseAuth?.currentUser?.uid || user.firebaseUid || ''
  if (!uid) throw new Error('Sesi masuk tidak ditemukan. Silakan masuk ulang.')
  const actor = user.username || user.fullName || 'user'

  for (let start = 0; start < docsToSave.length; start += 250) {
    const chunk = docsToSave.slice(start, start + 250)
    const batch = writeBatch(db)
    for (const item of chunk) {
      const prev = existingById?.get(item.id)
      const payload: Record<string, unknown> = {
        batchGroupId: item.batchGroupId || '',
        tanggal: item.tanggal,
        namaMaterial: item.namaMaterial,
        materialId: item.materialId || '',
        kemasan: item.kemasan || '',
        uom: item.uom || '',
        qtyRequest: roundQty(item.qtyRequest),
        qtyDiambil: roundQty(item.qtyDiambil),
        kekuranganRequest: roundQty(Math.max(0, item.qtyRequest - item.qtyDiambil)),
        luasPlan: roundQty(item.luasPlan),
        aktivitas: item.aktivitas || '',
        lokasi: item.lokasi || '',
        kodePaddock: item.kodePaddock || '',
        luarPaddock: Boolean(item.luarPaddock),
        nomorWo: item.nomorWo || '',
        noYonyouReqF1: item.noYonyouReqF1 || '',
        status: normalizeWithdrawalStatus(item.status),
        keterangan: item.keterangan || '',
        ownerUid: prev?.ownerUid || item.ownerUid || uid,
        createdBy: prev?.createdBy || item.createdBy || actor,
        updatedBy: actor,
        deleted: false,
        updatedAt: serverTimestamp(),
      }
      if (!prev) {
        payload.createdAt = serverTimestamp()
      }
      batch.set(doc(db, MATERIAL_WITHDRAWAL_COLLECTION, item.id), payload, { merge: true })
    }
    await batch.commit()

    // Non-blocking audit log for edits on existing records
    for (const item of chunk) {
      const prev = existingById?.get(item.id)
      if (!prev) continue
      const diffs = diffRecordFields(
        prev as unknown as Record<string, unknown>,
        item as unknown as Record<string, unknown>,
        AUDIT_FIELDS,
      )
      if (diffs.length > 0) {
        void logFinalRecordChanges(user, {
          tabel: MATERIAL_WITHDRAWAL_COLLECTION,
          idRekaman: item.id,
          diffs,
          alasan: 'Pembaruan data Pengambilan Material',
        }).catch(() => {})
      }
    }
  }

  return { savedCount: docsToSave.length }
}

export async function softDeleteMaterialWithdrawal(
  user: User,
  record: MaterialWithdrawalDoc,
  reason: string,
): Promise<void> {
  const db = firestoreDb
  if (!db) throw new Error('Firestore belum tersedia.')
  const cleanReason = reason.trim()
  if (cleanReason.length < 3) {
    throw new Error('Alasan hapus wajib diisi minimal 3 karakter.')
  }
  await recordSoftDelete(user, {
    tabel: MATERIAL_WITHDRAWAL_COLLECTION,
    idRekaman: record.id,
    alasan: cleanReason,
    snapshot: {
      tanggal: record.tanggal,
      nomor: record.noYonyouReqF1 || record.nomorWo,
      pid: record.lokasi,
      activity: `${record.namaMaterial} (${record.qtyDiambil} ${record.uom})`,
    },
  })
  await updateDoc(doc(db, MATERIAL_WITHDRAWAL_COLLECTION, record.id), {
    deleted: true,
    deletedReason: cleanReason,
    deletedBy: user.username || user.fullName,
    updatedBy: user.username || user.fullName,
    updatedAt: serverTimestamp(),
  })
}
