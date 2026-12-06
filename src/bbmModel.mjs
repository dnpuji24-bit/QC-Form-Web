/**
 * Pure domain model for "Permintaan Pengisian BBM" (PRD Fase 3).
 * Handles item & total cost calculation, active-price snapshot on finalize,
 * location validation (Master Paddock vs manual outside-paddock), and WhatsApp formatting.
 */

export const BBM_DEFAULT_COLUMNS = [
  { key: 'kode_unit', label: 'Unit' },
  { key: 'jam', label: 'Jam' },
  { key: 'liter_diminta', label: 'Liter Diminta' },
  { key: 'liter_aktual', label: 'Liter Aktual' },
  { key: 'harga_saat_itu', label: 'Harga/L' },
  { key: 'biaya', label: 'Biaya (Rp)' },
  { key: 'keterangan', label: 'Keterangan' },
]

function num(value) {
  const n = Number(value ?? 0)
  return Number.isFinite(n) && n >= 0 ? n : 0
}

function clean(value) {
  return value === null || value === undefined ? '' : String(value).trim()
}

export function formatRupiah(amount) {
  return 'Rp ' + new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(Math.round(num(amount)))
}

export function formatLiter(amount) {
  return new Intl.NumberFormat('id-ID', { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(num(amount)) + ' L'
}

/**
 * Computes item cost from active/snapshot fuel price.
 * Uses `liter_aktual` when filled (> 0), otherwise falls back to `liter_diminta`.
 */
export function calculateBbmItemCost(item, pricePerLiter) {
  const price = num(pricePerLiter)
  const effectiveLiter = num(item.liter_aktual) > 0 ? num(item.liter_aktual) : num(item.liter_diminta)
  return Math.round(effectiveLiter * price)
}

export function calculateBbmTotals(items, pricePerLiter) {
  let totalLiterDiminta = 0
  let totalLiterAktual = 0
  let totalBiaya = 0
  for (const item of items || []) {
    const req = num(item.liter_diminta)
    const act = num(item.liter_aktual)
    const unitPrice = num(item.harga_saat_itu) > 0 ? num(item.harga_saat_itu) : num(pricePerLiter)
    totalLiterDiminta += req
    totalLiterAktual += act
    totalBiaya += calculateBbmItemCost(item, unitPrice)
  }
  return {
    totalLiterDiminta: Math.round(totalLiterDiminta * 100) / 100,
    totalLiterAktual: Math.round(totalLiterAktual * 100) / 100,
    totalBiaya: Math.round(totalBiaya),
  }
}

export function resolveBbmLocationLabel(request) {
  if (request.pengisian_luar) {
    const manual = clean(request.lokasi_lain)
    return manual ? `${manual} (Pengisian Luar)` : 'Pengisian Luar'
  }
  return clean(request.kode_paddock) || '—'
}

export function validateBbmRequest(draft, activePricePerLiter) {
  const errors = []
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean(draft.tanggal))) {
    errors.push('Tanggal pengisian (WIT) wajib diisi dengan format YYYY-MM-DD.')
  }
  if (draft.pengisian_luar) {
    if (clean(draft.lokasi_lain).length < 2) {
      errors.push('Lokasi pengisian luar paddock wajib diisi manual (minimal 2 karakter).')
    }
  } else if (!clean(draft.kode_paddock)) {
    errors.push('Pilih lokasi pengisian dari Master Paddock, atau aktifkan opsi Pengisian Luar.')
  }
  if (num(activePricePerLiter) <= 0) {
    errors.push('Harga BBM aktif belum ditetapkan oleh Admin/Owner.')
  }
  const rows = Array.isArray(draft.items) ? draft.items.filter(r => clean(r.kode_unit)) : []
  if (!rows.length) {
    errors.push('Tambahkan minimal 1 unit pada daftar permintaan pengisian BBM.')
  }
  rows.forEach((row, idx) => {
    if (num(row.liter_diminta) <= 0 && num(row.liter_aktual) <= 0) {
      errors.push(`Baris unit #${idx + 1} (${row.kode_unit}): liter diminta atau liter aktual harus lebih dari 0.`)
    }
  })
  return { ok: errors.length === 0, errors, validItems: rows }
}

/**
 * Locks the currently active fuel price into the request header & every unit row upon finalization,
 * guaranteeing historical recaps never change when Admin/Owner updates the active fuel price later.
 */
export function snapshotPriceOnFinalize(draft, activePricePerLiter) {
  const lockedPrice = num(activePricePerLiter)
  const items = (draft.items || [])
    .filter(item => clean(item.kode_unit))
    .map((item, idx) => {
      const literDiminta = num(item.liter_diminta)
      const literAktual = num(item.liter_aktual)
      const biaya = calculateBbmItemCost({ liter_diminta: literDiminta, liter_aktual: literAktual }, lockedPrice)
      return {
        id_item: clean(item.id_item) || `${clean(draft.id_permintaan) || 'bbm'}_i${idx + 1}`,
        kode_unit: clean(item.kode_unit),
        jam: clean(item.jam),
        liter_diminta: literDiminta,
        liter_aktual: literAktual,
        harga_saat_itu: lockedPrice,
        biaya,
        keterangan: clean(item.keterangan),
      }
    })
  const totals = calculateBbmTotals(items, lockedPrice)
  return {
    ...draft,
    status: 'final',
    harga_saat_itu: lockedPrice,
    items,
    total_liter_diminta: totals.totalLiterDiminta,
    total_liter_aktual: totals.totalLiterAktual,
    total_biaya: totals.totalBiaya,
  }
}

/**
 * Formats a clean, ready-to-paste WhatsApp summary message respecting visible columns.
 */
export function formatBbmWhatsappText(request, visibleKeys = BBM_DEFAULT_COLUMNS.map(c => c.key)) {
  const show = new Set(visibleKeys)
  const price = num(request.harga_saat_itu)
  const totals = calculateBbmTotals(request.items || [], price)
  const lines = [
    `*PERMINTAAN & AKTUAL PENGISIAN BBM*`,
    `Tanggal (WIT): ${clean(request.tanggal) || '—'}`,
    `Lokasi: ${resolveBbmLocationLabel(request)}`,
    `Status: ${request.status === 'final' ? 'FINAL' : 'DRAFT'}`,
    `Pelapor: ${clean(request.username) || '—'}`,
    ...(price > 0 ? [`Harga BBM: ${formatRupiah(price)} / L`] : []),
    '',
    '*Daftar Unit:*',
  ]
  ;(request.items || []).forEach((item, idx) => {
    const parts = []
    if (show.has('kode_unit')) parts.push(`*${clean(item.kode_unit) || '—'}*`)
    if (show.has('jam') && clean(item.jam)) parts.push(`(${clean(item.jam)} WIT)`)
    if (show.has('liter_diminta')) parts.push(`Diminta: ${formatLiter(item.liter_diminta)}`)
    if (show.has('liter_aktual')) parts.push(`Aktual: ${formatLiter(item.liter_aktual)}`)
    if (show.has('biaya')) {
      const unitPrice = num(item.harga_saat_itu) > 0 ? num(item.harga_saat_itu) : price
      parts.push(`Biaya: ${formatRupiah(calculateBbmItemCost(item, unitPrice))}`)
    }
    if (show.has('keterangan') && clean(item.keterangan)) parts.push(`Ket: ${clean(item.keterangan)}`)
    lines.push(`${idx + 1}. ${parts.join(' · ')}`)
  })
  lines.push('')
  lines.push(`*Total Diminta:* ${formatLiter(totals.totalLiterDiminta)}`)
  lines.push(`*Total Aktual:* ${formatLiter(totals.totalLiterAktual)}`)
  lines.push(`*Estimasi / Total Biaya:* ${formatRupiah(totals.totalBiaya)}`)
  if (clean(request.catatan)) lines.push(`Catatan: ${clean(request.catatan)}`)
  return lines.join('\n')
}
