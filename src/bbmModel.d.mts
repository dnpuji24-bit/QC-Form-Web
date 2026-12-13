export type BbmColumnKey =
  | 'kode_unit'
  | 'lokasi'
  | 'jam'
  | 'liter_diminta'
  | 'liter_aktual'
  | 'harga_saat_itu'
  | 'biaya'
  | 'keterangan'

export type BbmRequestItem = {
  id_item: string
  kode_unit: string
  lokasi?: string
  pengisian_luar?: boolean
  jam: string
  liter_diminta: number
  liter_aktual: number
  harga_saat_itu: number
  biaya: number
  keterangan?: string
}

export type BbmRequestDoc = {
  id_permintaan: string
  tanggal: string
  kode_paddock: string
  lokasi_lain: string
  pengisian_luar: boolean
  username: string
  ownerUid: string
  status: 'draft' | 'final'
  deleted?: boolean
  catatan: string
  harga_saat_itu: number
  total_liter_diminta: number
  total_liter_aktual: number
  total_biaya: number
  items: BbmRequestItem[]
  updatedAt?: string
}

export type BbmHargaDoc = {
  id_harga: string
  berlaku_mulai: string
  harga_per_liter: number
  status: 'aktif' | 'nonaktif'
  ditetapkan_oleh: string
  ditetapkan_oleh_uid?: string
}

export declare const BBM_DEFAULT_COLUMNS: Array<{ key: BbmColumnKey; label: string }>
export declare function formatRupiah(amount: number): string
export declare function formatLiter(amount: number): string
export declare function calculateBbmItemCost(
  item: Pick<BbmRequestItem, 'liter_diminta' | 'liter_aktual'>,
  pricePerLiter: number,
): number
export declare function calculateBbmTotals(
  items: Array<Partial<BbmRequestItem>>,
  pricePerLiter: number,
): { totalLiterDiminta: number; totalLiterAktual: number; totalBiaya: number }
export declare function resolveBbmItemLocation(
  item: Partial<BbmRequestItem> | undefined,
  request: Partial<Pick<BbmRequestDoc, 'kode_paddock' | 'lokasi_lain' | 'pengisian_luar'>> | undefined,
): string
export declare function resolveBbmLocationLabel(
  request: Partial<Pick<BbmRequestDoc, 'kode_paddock' | 'lokasi_lain' | 'pengisian_luar' | 'items'>>,
): string
export declare function validateBbmRequest(
  draft: Partial<BbmRequestDoc>,
  activePricePerLiter: number,
): { ok: boolean; errors: string[]; validItems: BbmRequestItem[] }
export declare function snapshotPriceOnFinalize(
  draft: BbmRequestDoc,
  activePricePerLiter: number,
): BbmRequestDoc
export declare function formatBbmWhatsappText(
  request: Partial<BbmRequestDoc>,
  visibleKeys?: BbmColumnKey[],
): string