export type MaterialWithdrawalStatus = 'Belum' | 'Selesai' | 'Cancel'

export interface MaterialWithdrawalDoc {
  id: string
  batchGroupId?: string
  tanggal: string
  namaMaterial: string
  materialId?: string
  kemasan: string
  uom: string
  qtyRequest: number
  qtyDiambil: number
  kekuranganRequest?: number
  luasPlan: number
  aktivitas: string
  lokasi: string
  kodePaddock: string
  luarPaddock: boolean
  nomorWo: string
  noYonyouReqF1: string
  status: MaterialWithdrawalStatus
  keterangan: string
  ownerUid?: string
  createdBy?: string
  updatedBy?: string
  createdAt?: unknown
  updatedAt?: unknown
  deleted?: boolean
  deletedAt?: unknown
  deletedBy?: string
  deletedReason?: string
}

export interface MatchedBkmDetail {
  id: string
  workId: string
  date: string
  bkmNumber: string
  company: string
  division: string
  woNumber: string
  paddock: string
  activity: string
  pic: string
  qtyUsed: number
  areaHa: number
  sourceLabel: string
}

export interface BkmReconciliationResult {
  pemakaianMaterial: number
  luasHasil: number
  pic: string
  matchedCount: number
  matchedDetails: MatchedBkmDetail[]
  matchedBkmCount: number
  matchedBkmDetails: MatchedBkmDetail[]
  matchBasis: 'wo_pid' | 'wo' | 'date_location' | 'none'
}

export interface ComputedMaterialWithdrawalRow extends MaterialWithdrawalDoc {
  uomReturn: string
  kekuranganRequest: number
  returnQty: number
  pic: string
  pemakaianMaterial: number
  luasHasil: number
  bkmLink: BkmReconciliationResult
}

export interface WithdrawalBatchHeaderInput {
  batchGroupId?: string
  tanggal: string
  noYonyouReqF1: string
  status: MaterialWithdrawalStatus | string
  keterangan: string
  nomorWo?: string
  aktivitas?: string
  lokasi?: string
  luasPlan?: number | string
  ownerUid?: string
}

export interface WithdrawalBatchItemInput {
  id?: string
  tanggal?: string
  nomorWo: string
  lokasi: string
  aktivitas: string
  luasPlan: number | string
  namaMaterial: string
  materialId?: string
  kemasan: string
  uom: string
  qtyRequest: number | string
  qtyDiambil: number | string
  status?: MaterialWithdrawalStatus | string
  noYonyouReqF1?: string
  keterangan?: string
  ownerUid?: string
  createdBy?: string
}

export interface MaterialWithdrawalSummary {
  totalRows: number
  totalRequest: number
  totalDiambil: number
  totalKekurangan: number
  totalPemakaian: number
  totalReturn: number
  totalLuasPlan: number
  totalLuasHasil: number
  minusReturnCount: number
  belumCount: number
  selesaiCount: number
  cancelCount: number
}

export declare const MATERIAL_WITHDRAWAL_STATUSES: readonly MaterialWithdrawalStatus[]
export declare const TEMPLATE_EXPORT_HEADERS: readonly string[]

export declare function cleanText(value: unknown): string
export declare function normalizeKeyText(value: unknown): string
export declare function toFiniteNumber(value: unknown, fallback?: number): number
export declare function roundQty(value: unknown): number
export declare function normalizeWithdrawalStatus(value: unknown): MaterialWithdrawalStatus
export declare function calculateKekuranganRequest(qtyRequest: unknown, qtyDiambil: unknown): number
export declare function calculateReturnQty(qtyDiambil: unknown, pemakaianMaterial: unknown): number
export declare function resolveWithdrawalLocation(
  rawInput: unknown,
  paddockCodes?: string[],
): { lokasi: string; kodePaddock: string; luarPaddock: boolean }

export declare function reconcileWithdrawalWithBkm(
  row: Partial<MaterialWithdrawalDoc> & { materialCode?: string },
  bkmRecords?: Array<Record<string, unknown>>,
  options?: { userDisplayMap?: Record<string, string> },
): BkmReconciliationResult

export declare function computeWithdrawalRow(
  row: MaterialWithdrawalDoc & { materialCode?: string },
  bkmRecords?: Array<Record<string, unknown>>,
  options?: { userDisplayMap?: Record<string, string> },
): ComputedMaterialWithdrawalRow

export interface SheetStickyFlags {
  tanggal?: boolean
  noYonyouReqF1?: boolean
  nomorWo?: boolean
  namaMaterial?: boolean
}

export declare function fillDownSheetColumn(
  items: WithdrawalBatchItemInput[],
  field: keyof WithdrawalBatchItemInput,
  options?: { value?: string; onlyEmpty?: boolean; uom?: string; materialId?: string },
): WithdrawalBatchItemInput[]

export declare function buildNextSheetRow(
  previousRow?: Partial<WithdrawalBatchItemInput> | null,
  stickyFlags?: SheetStickyFlags,
  fallbackDate?: string,
  fallbackStatus?: MaterialWithdrawalStatus | string,
): WithdrawalBatchItemInput

export declare function validateWithdrawalBatchInput(
  header: WithdrawalBatchHeaderInput,
  items: WithdrawalBatchItemInput[],
): { ok: boolean; errors: string[]; filledItems: WithdrawalBatchItemInput[] }

export declare function expandWithdrawalBatchInput(
  header: WithdrawalBatchHeaderInput,
  items: WithdrawalBatchItemInput[],
  paddockCodes?: string[],
  actor?: { uid?: string; username?: string; fullName?: string },
): { ok: boolean; errors: string[]; docs: MaterialWithdrawalDoc[] }

export declare function toSchemaExchangeRow(row: ComputedMaterialWithdrawalRow): Record<string, string | number>
export declare function toTemplateExportValues(row: ComputedMaterialWithdrawalRow): Array<string | number>
export declare function calculateWithdrawalSummary(computedRows?: ComputedMaterialWithdrawalRow[]): MaterialWithdrawalSummary
export declare function formatQty(value: unknown, maxDecimals?: number): string
export declare function formatWithdrawalWhatsappText(
  rows?: ComputedMaterialWithdrawalRow[],
  options?: { title?: string; periodLabel?: string },
): string
