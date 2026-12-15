export type RestorableSoftDeleteTable =
  | 'monthly_plans'
  | 'daily_plans'
  | 'daily_reports'
  | 'bbm_requests'
  | 'record_cultivator'
  | 'material_withdrawals'

export interface PendingSoftDeleteItem {
  id: string
  tabel: RestorableSoftDeleteTable
  idRekaman: string
  alasan: string
  dihapusOleh: string
  waktuWit: string
  snapshotSummary: string
  dipulihkanOleh?: string
  waktuPulihWit?: string
  waktuPulih?: unknown
}

export declare const RESTORABLE_SOFT_DELETE_TABLES: readonly RestorableSoftDeleteTable[]
export declare const SOFT_DELETE_TABLE_LABELS: Readonly<Record<RestorableSoftDeleteTable, string>>

export declare function isRestorableSoftDeleteTable(table: unknown): table is RestorableSoftDeleteTable
export declare function canOwnerRestoreSoftDelete(user: { role?: unknown } | null | undefined): boolean
export declare function validateRestoreReason(reason: unknown): { ok: boolean; reason: string; error: string }
export declare function filterPendingSoftDeleteRows<T extends Record<string, unknown>>(
  rows: T[],
  table: RestorableSoftDeleteTable,
): T[]
export declare function formatSoftDeleteSnapshotSummary(snapshot: unknown): string
export declare function buildRestoreMarkPayload<TTime>(
  actorName: string,
  serverTimeSentinel: TTime,
  nowMs?: number,
): {
  dipulihkan_oleh: string
  waktu_pulih: TTime
  waktu_pulih_wit: string
}
export declare function buildRestoreAuditPayload<TTime>(input: {
  tabel: RestorableSoftDeleteTable
  idRekaman: string
  actorName: string
  actorUid: string
  alasan: string
  serverTimeSentinel: TTime
  nowMs?: number
}): {
  tabel: string
  id_rekaman: string
  kolom: 'deleted'
  nilai_lama: 'true'
  nilai_baru: 'false'
  diubah_oleh: string
  diubah_oleh_uid: string
  waktu_wit: string
  tanggal_wit: string
  waktu: TTime
  alasan: string
}
