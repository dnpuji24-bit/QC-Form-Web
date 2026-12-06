import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  BBM_DEFAULT_COLUMNS,
  calculateBbmItemCost,
  calculateBbmTotals,
  formatBbmWhatsappText,
  resolveBbmLocationLabel,
  snapshotPriceOnFinalize,
  validateBbmRequest,
} from '../src/bbmModel.mjs'

test('calculateBbmItemCost & calculateBbmTotals use actual liter when provided and fallback to requested liter', () => {
  const price = 13500
  assert.equal(calculateBbmItemCost({ liter_diminta: 40, liter_aktual: 0 }, price), 540000)
  assert.equal(calculateBbmItemCost({ liter_diminta: 40, liter_aktual: 36.5 }, price), Math.round(36.5 * 13500))

  const totals = calculateBbmTotals(
    [
      { liter_diminta: 40, liter_aktual: 38, harga_saat_itu: 0 },
      { liter_diminta: 25.5, liter_aktual: 0, harga_saat_itu: 0 },
    ],
    price,
  )
  assert.equal(totals.totalLiterDiminta, 65.5)
  assert.equal(totals.totalLiterAktual, 38)
  assert.equal(totals.totalBiaya, Math.round(38 * 13500) + Math.round(25.5 * 13500))
})

test('snapshotPriceOnFinalize locks active price per item & header so later price updates do not mutate historical totals', () => {
  const draft = {
    id_permintaan: 'bbm_001',
    tanggal: '2026-08-10',
    kode_paddock: 'A101',
    lokasi_lain: '',
    pengisian_luar: false,
    username: 'mandor_1',
    status: 'draft',
    catatan: 'Pengisian pagi',
    items: [
      { id_item: 'i1', kode_unit: 'TR-01', jam: '07:30', liter_diminta: 50, liter_aktual: 48, keterangan: '' },
      { id_item: 'i2', kode_unit: 'TR-02', jam: '07:45', liter_diminta: 30, liter_aktual: 30, keterangan: '' },
    ],
  }

  const finalized = snapshotPriceOnFinalize(draft, 14000)
  assert.equal(finalized.status, 'final')
  assert.equal(finalized.harga_saat_itu, 14000)
  assert.equal(finalized.items.length, 2)
  assert.equal(finalized.items[0].harga_saat_itu, 14000)
  assert.equal(finalized.items[0].biaya, 48 * 14000)
  assert.equal(finalized.total_biaya, (48 + 30) * 14000)

  // Later active price changes to 16500; recalculating totals on finalized items keeps locked harga_saat_itu.
  const recomputedAfterPriceHike = calculateBbmTotals(finalized.items, 16500)
  assert.equal(recomputedAfterPriceHike.totalBiaya, (48 + 30) * 14000)
})

test('validateBbmRequest enforces paddock vs manual outside-paddock, active price, and unit liter rules', () => {
  const missingPaddock = validateBbmRequest(
    {
      tanggal: '2026-08-10',
      kode_paddock: '',
      lokasi_lain: '',
      pengisian_luar: false,
      items: [{ kode_unit: 'TR-01', liter_diminta: 20, liter_aktual: 0 }],
    },
    14000,
  )
  assert.equal(missingPaddock.ok, false)

  const missingManualOutside = validateBbmRequest(
    {
      tanggal: '2026-08-10',
      kode_paddock: '',
      lokasi_lain: 'A',
      pengisian_luar: true,
      items: [{ kode_unit: 'TR-01', liter_diminta: 20, liter_aktual: 0 }],
    },
    14000,
  )
  assert.equal(missingManualOutside.ok, false)

  const validOutside = validateBbmRequest(
    {
      tanggal: '2026-08-10',
      kode_paddock: '',
      lokasi_lain: 'Workshop Utama KM 4',
      pengisian_luar: true,
      items: [{ kode_unit: 'TR-01', liter_diminta: 20, liter_aktual: 0 }],
    },
    14000,
  )
  assert.equal(validOutside.ok, true)
  assert.equal(resolveBbmLocationLabel({ pengisian_luar: true, lokasi_lain: 'Workshop Utama KM 4' }), 'Workshop Utama KM 4 (Pengisian Luar)')

  const noActivePrice = validateBbmRequest(
    {
      tanggal: '2026-08-10',
      kode_paddock: 'A101',
      lokasi_lain: '',
      pengisian_luar: false,
      items: [{ kode_unit: 'TR-01', liter_diminta: 20, liter_aktual: 0 }],
    },
    0,
  )
  assert.equal(noActivePrice.ok, false)
})

test('formatBbmWhatsappText honors visible columns and includes outside-paddock marker', () => {
  const req = snapshotPriceOnFinalize(
    {
      id_permintaan: 'bbm_002',
      tanggal: '2026-08-11',
      kode_paddock: '',
      lokasi_lain: 'SPBU Merauke',
      pengisian_luar: true,
      username: 'operator_a',
      status: 'draft',
      catatan: 'Bawa jeriken cadangan',
      items: [
        { id_item: 'i1', kode_unit: 'EX-09', jam: '09:15', liter_diminta: 100, liter_aktual: 95, keterangan: 'Tangki utama' },
      ],
    },
    15000,
  )

  const fullText = formatBbmWhatsappText(req, BBM_DEFAULT_COLUMNS.map(c => c.key))
  assert.match(fullText, /SPBU Merauke \(Pengisian Luar\)/)
  assert.match(fullText, /EX-09/)
  assert.match(fullText, /09:15 WIT/)
  assert.match(fullText, /Tangki utama/)
  assert.match(fullText, /1\.425\.000/)

  const compactText = formatBbmWhatsappText(req, ['kode_unit', 'liter_aktual'])
  assert.match(compactText, /EX-09/)
  assert.match(compactText, /Aktual: 95 L/)
  assert.doesNotMatch(compactText, /09:15 WIT/)
  assert.doesNotMatch(compactText, /Tangki utama/)
})

test('accessControl, navigationMap, and firestore.rules wire Permintaan Pengisian BBM cleanly', () => {
  const accessSrc = readFileSync(new URL('../src/accessControl.ts', import.meta.url), 'utf8')
  assert.match(accessSrc, /data_bbm_request/)

  const navSrc = readFileSync(new URL('../src/navigationMap.ts', import.meta.url), 'utf8')
  assert.match(navSrc, /id:\s*'bbm'/)
  assert.match(navSrc, /Permintaan Pengisian BBM/)

  const rulesSrc = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8')
  assert.match(rulesSrc, /match \/bbm_harga\/\{\w+\}/)
  assert.match(rulesSrc, /match \/bbm_requests\/\{\w+\}/)
  assert.match(rulesSrc, /match \/bbm_request_items\/\{\w+\}/)
})
