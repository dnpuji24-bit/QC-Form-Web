/**
 * Firestore + Offline Queue persistence for QC Cultivator (`record_cultivator` / RECORD_CULTIVATOR).
 * Supports saving draft, finalizing (locks for creator, works offline via idempotent outbox),
 * unfinalizing (requires Owner / ubah_rekaman_final), and soft-deleting via REKAMAN_HAPUS.
 */
import { collection, doc, orderBy, query, serverTimestamp, setDoc, updateDoc, where, type QueryConstraint } from 'firebase/firestore'
import { firebaseAuth, firestoreDb } from './firebase'
import { isOfflineError, loadCollectionOfflineAware } from './firestoreOfflineRead'
import { canModifyFinalRecord, logFinalRecordChanges, recordSoftDelete } from './finalRecordGovernance'
import {
  describeOfflineFreshness,
  enqueueOfflineMutation,
  flushOfflineMutations,
  listOfflineMutations,
  readOfflineCache,
  writeOfflineCache,
  type OfflineFreshnessInfo,
} from './offlineCacheAndQueue.mjs'
import { reportRows, type CultivatorDraft } from './qcCultivator'
import type { User } from './types'
import { witToday } from './witTime.mjs'
import { qcScopeKey, resolveQcDateRange, type QcRecordsScope } from './qcWindowCore.mjs'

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
  pendingSync?: boolean
}

export const CULTIVATOR_COLLECTION = 'record_cultivator'
export const CULTIVATOR_CACHE_KEY = 'record_cultivator'

type QueuedCultivatorPayload = {
  record: CultivatorRecordDoc
  editReason: string
  existingSnapshot?: CultivatorRecordDoc | null
}

async function commitCultivatorToFirestore(
  user: User,
  payload: CultivatorRecordDoc,
  editReason = '',
  existingRecord?: CultivatorRecordDoc | null,
): Promise<void> {
  const db = firestoreDb
  if (!db) throw new Error('Firestore belum tersedia.')

  const isEditingFinal = existingRecord && existingRecord.saveType === 'uploaded'
  if (isEditingFinal && existingRecord) {
    await logFinalRecordChanges(user, {
      tabel: CULTIVATOR_COLLECTION,
      idRekaman: payload.id,
      alasan: editReason || 'Perubahan rekaman final QC Cultivator',
      diffs: [
        ...(existingRecord.paddock !== payload.paddock ? [{ kolom: 'paddock', nilai_lama: existingRecord.paddock, nilai_baru: payload.paddock }] : []),
        ...(existingRecord.noUnit !== payload.noUnit ? [{ kolom: 'unit_alat', nilai_lama: existingRecord.noUnit, nilai_baru: payload.noUnit }] : []),
        ...(existingRecord.rowsCount !== payload.rowsCount ? [{ kolom: 'jumlah_pemeriksaan', nilai_lama: String(existingRecord.rowsCount), nilai_baru: String(payload.rowsCount) }] : []),
        ...(existingRecord.saveType !== payload.saveType ? [{ kolom: 'status', nilai_lama: existingRecord.saveType, nilai_baru: payload.saveType }] : []),
      ],
    })
  }

  const { pendingSync: _omit, updatedAt: _u, ...firestoreDoc } = payload
  await setDoc(
    doc(db, CULTIVATOR_COLLECTION, payload.id),
    {
      ...firestoreDoc,
      updatedBy: user.username || user.fullName,
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  )
}

export async function saveCultivatorToFirestore(
  user: User,
  draft: CultivatorDraft,
  mode: 'draft' | 'uploaded',
  editReason = '',
  existingRecord?: CultivatorRecordDoc | null,
): Promise<CultivatorRecordDoc> {
  const uid = firebaseAuth?.currentUser?.uid || user.firebaseUid || ''
  if (!uid) throw new Error('Sesi akun aktif diperlukan untuk menyimpan QC Cultivator.')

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

  const payload: CultivatorRecordDoc = {
    id: recordId,
    formType: 'cultivator',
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
    updatedAt: new Date().toISOString(),
  }

  const online = typeof navigator === 'undefined' ? true : navigator.onLine
  if (online && firestoreDb) {
    try {
      await commitCultivatorToFirestore(user, payload, editReason, existingRecord)
      const cached = readOfflineCache<CultivatorRecordDoc[]>(CULTIVATOR_CACHE_KEY)?.data || []
      writeOfflineCache(CULTIVATOR_CACHE_KEY, [payload, ...cached.filter(r => r.id !== payload.id)])
      return payload
    } catch (error) {
      if (!isOfflineError(error)) throw error
    }
  }

  // Offline path: enqueue into idempotent outbox; finalized records stay locked for creator.
  enqueueOfflineMutation<QueuedCultivatorPayload>({
    kind: 'cultivator_record',
    ownerUid: uid,
    recordId: payload.id,
    revision: mode === 'uploaded' ? 'final' : 'draft',
    status: mode,
    lockedForCreator: mode === 'uploaded',
    allowOverwriteFinal: canModifyFinalRecord(user),
    label: `QC Cultivator ${payload.date} · ${payload.paddock || payload.bkm || payload.id}`,
    dateWit: payload.date,
    payload: {
      record: payload,
      editReason,
      existingSnapshot: existingRecord || null,
    },
  })

  return { ...payload, pendingSync: true }
}

export async function flushCultivatorOfflineQueue(user: User): Promise<{
  sent: number
  left: number
  failures: Array<{ key: string; recordId: string; error: string }>
}> {
  const uid = firebaseAuth?.currentUser?.uid || user.firebaseUid || ''
  if (!uid || !firestoreDb || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return { sent: 0, left: uid ? listOfflineMutations(uid, { kind: 'cultivator_record' }).length : 0, failures: [] }
  }
  return flushOfflineMutations<QueuedCultivatorPayload>(
    uid,
    async entry => {
      await commitCultivatorToFirestore(
        user,
        entry.payload.record,
        entry.payload.editReason,
        entry.payload.existingSnapshot,
      )
    },
    { kind: 'cultivator_record' },
  )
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

function mergeQueuedCultivator(serverItems: CultivatorRecordDoc[], ownerUid: string): CultivatorRecordDoc[] {
  if (!ownerUid) return serverItems
  const queued = listOfflineMutations<QueuedCultivatorPayload>(ownerUid, { kind: 'cultivator_record' })
  if (!queued.length) return serverItems
  const byId = new Map<string, CultivatorRecordDoc>()
  for (const item of serverItems) byId.set(item.id, item)
  for (const entry of queued) {
    if (entry.payload?.record) byId.set(entry.payload.record.id, { ...entry.payload.record, pendingSync: true })
  }
  return [...byId.values()].sort((a, b) => b.date.localeCompare(a.date))
}

export async function loadCultivatorRecordsWithMeta(
  ownerUid = '',
  options?: { scope?: QcRecordsScope; todayWit?: string },
): Promise<{
  items: CultivatorRecordDoc[]
  freshness: OfflineFreshnessInfo
  pendingCount: number
}> {
  const uid = ownerUid || firebaseAuth?.currentUser?.uid || ''
  const pendingCount = uid ? listOfflineMutations(uid, { kind: 'cultivator_record' }).length : 0
  const scope: QcRecordsScope = options?.scope ?? { mode: '30d' }
  const range = resolveQcDateRange(scope, options?.todayWit || witToday())
  const cacheKey = scope.mode === '30d' ? CULTIVATOR_CACHE_KEY : `${CULTIVATOR_CACHE_KEY}:${qcScopeKey(scope)}`
  const db = firestoreDb
  if (!db) {
    const cached = readOfflineCache<CultivatorRecordDoc[]>(cacheKey)
    const items = mergeQueuedCultivator(Array.isArray(cached?.data) ? cached.data : [], uid)
    return {
      items,
      freshness: describeOfflineFreshness({ online: false, hasData: items.length > 0, savedAtWit: cached?.savedAtWit }),
      pendingCount,
    }
  }
  const constraints: QueryConstraint[] = []
  if (range.fromDate) constraints.push(where('date', '>=', range.fromDate))
  if (range.toDate) constraints.push(where('date', '<=', range.toDate))
  constraints.push(orderBy('date', 'desc'))
  const res = await loadCollectionOfflineAware<CultivatorRecordDoc>(
    query(collection(db, CULTIVATOR_COLLECTION), ...constraints),
    cacheKey,
    (id, raw) => {
      if (raw.deleted === true) return null
      return {
        ...(raw as unknown as CultivatorRecordDoc),
        id,
      }
    },
  )
  return {
    items: mergeQueuedCultivator(res.items, uid),
    freshness: res.freshness,
    pendingCount,
  }
}

export async function loadCultivatorRecords(
  ownerUid = '',
  options?: { scope?: QcRecordsScope; todayWit?: string },
): Promise<CultivatorRecordDoc[]> {
  const { items } = await loadCultivatorRecordsWithMeta(ownerUid, options)
  return items
}
