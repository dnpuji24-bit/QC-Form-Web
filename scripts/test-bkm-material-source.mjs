import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  buildBkmWithdrawalMaterialGrid,
  buildCandidateMaterialsFromWithdrawals,
  reconcileBkmMaterialRow,
  recomputeMaterialSheetShi,
} from '../src/bkmMaterialSource.mjs'

const readRepo = rel => readFileSync(new URL('../' + rel, import.meta.url), 'utf8')

test('single-day withdrawal reconciles HI and SHI as exact or under', () => {
  const withdrawals = [
    {
      id: 'w1',
      tanggal: '2026-12-15',
      namaMaterial: 'Roundup 486 SL',
      uom: 'L',
      qtyDiambil: 30,
      kodePaddock: 'A01',
      lokasi: 'A01',
      nomorWo: 'WO-100',
      noYonyouReqF1: 'F1-10',
      status: 'Belum',
    },
  ]

  const candidates = buildCandidateMaterialsFromWithdrawals({
    date: '2026-12-15',
    pid: 'A01',
    wo: 'WO-100',
    withdrawals,
    bkmActuals: [],
    masterMaterials: [{ materialName: 'Roundup 486 SL', materialCode: 'M-R486', unit: 'L' }],
  })
  assert.equal(candidates.length, 1)
  assert.equal(candidates[0].code, 'M-R486')
  assert.equal(candidates[0].hi, 30)
  assert.equal(candidates[0].shi, 30)
  assert.equal(candidates[0].remaining, 0)

  const exactRec = reconcileBkmMaterialRow({
    row: { pid: 'A01', wo: 'WO-100', name: 'Roundup 486 SL', unit: 'L', hi: 30, shi: 30 },
    allRows: [{ pid: 'A01', wo: 'WO-100', name: 'Roundup 486 SL', unit: 'L', hi: 30, shi: 30 }],
    rowIndex: 0,
    date: '2026-12-15',
    withdrawals,
    bkmActuals: [],
  })
  assert.equal(exactRec.status, 'exact')
  assert.equal(exactRec.remaining, 0)
  assert.equal(exactRec.shiMismatch, false)

  const underRec = reconcileBkmMaterialRow({
    row: { pid: 'A01', wo: 'WO-100', name: 'Roundup 486 SL', unit: 'L', hi: 13, shi: 13 },
    allRows: [{ pid: 'A01', wo: 'WO-100', name: 'Roundup 486 SL', unit: 'L', hi: 13, shi: 13 }],
    rowIndex: 0,
    date: '2026-12-15',
    withdrawals,
    bkmActuals: [],
  })
  assert.equal(underRec.status, 'under')
  assert.equal(underRec.expectedShi, 13)
  assert.equal(underRec.remaining, 17)
})

test('multi-day cumulative SHI tracks prior BKM usage and flags over-withdrawal', () => {
  const withdrawals = [
    {
      id: 'w-d1',
      tanggal: '2026-12-15',
      namaMaterial: 'Roundup 486 SL',
      uom: 'L',
      qtyDiambil: 30,
      kodePaddock: 'A01',
      lokasi: 'A01',
      nomorWo: 'WO-100',
      noYonyouReqF1: 'F1-10',
      status: 'Belum',
    },
  ]
  const bkmActuals = [
    {
      id: 'dr-1',
      sourceOrigin: 'BKM',
      bkmDocId: 'bkm-d1',
      date: '2026-12-15',
      pid: 'A01',
      woNumber: 'WO-100',
      deleted: false,
      materials: [{ material: 'Roundup 486 SL', totalMaterial: 13, unit: 'L' }],
    },
  ]

  // Day 2: no new withdrawal, material still appears because status is Belum & remaining > 0
  const day2Candidates = buildCandidateMaterialsFromWithdrawals({
    date: '2026-12-16',
    pid: 'A01',
    wo: 'WO-100',
    withdrawals,
    bkmActuals,
  })
  assert.equal(day2Candidates.length, 1)
  assert.equal(day2Candidates[0].hi, null)
  assert.equal(day2Candidates[0].priorUsed, 13)
  assert.equal(day2Candidates[0].shi, 13)
  assert.equal(day2Candidates[0].remaining, 17)

  // Day 2 enters HI = 14.5 -> SHI = 27.5, remaining = 2.5 (under)
  const underRec = reconcileBkmMaterialRow({
    row: { pid: 'A01', wo: 'WO-100', name: 'Roundup 486 SL', unit: 'L', hi: 14.5, shi: 27.5 },
    allRows: [{ pid: 'A01', wo: 'WO-100', name: 'Roundup 486 SL', unit: 'L', hi: 14.5, shi: 27.5 }],
    rowIndex: 0,
    date: '2026-12-16',
    withdrawals,
    bkmActuals,
  })
  assert.equal(underRec.status, 'under')
  assert.equal(underRec.expectedShi, 27.5)
  assert.equal(underRec.remaining, 2.5)
  assert.equal(underRec.shiMismatch, false)

  // Day 2 enters HI = 20 -> SHI = 33, remaining = -3 (over)
  const overRec = reconcileBkmMaterialRow({
    row: { pid: 'A01', wo: 'WO-100', name: 'Roundup 486 SL', unit: 'L', hi: 20, shi: 30 },
    allRows: [{ pid: 'A01', wo: 'WO-100', name: 'Roundup 486 SL', unit: 'L', hi: 20, shi: 30 }],
    rowIndex: 0,
    date: '2026-12-16',
    withdrawals,
    bkmActuals,
  })
  assert.equal(overRec.status, 'over')
  assert.equal(overRec.expectedShi, 33)
  assert.equal(overRec.remaining, -3)
  assert.equal(overRec.shiMismatch, true)
})

test('same-date multi-shift excludes own bkmDocId while counting other BKM docs', () => {
  const withdrawals = [
    { id: 'w1', tanggal: '2026-12-15', namaMaterial: 'Urea', uom: 'Kg', qtyDiambil: 500, kodePaddock: 'B02', nomorWo: 'WO-B', status: 'Belum' },
  ]
  const bkmActuals = [
    { id: 'dr-own', sourceOrigin: 'BKM', bkmDocId: 'bkm-shift2', date: '2026-12-15', pid: 'B02', woNumber: 'WO-B', materials: [{ material: 'Urea', totalMaterial: 200 }] },
    { id: 'dr-other', sourceOrigin: 'BKM', bkmDocId: 'bkm-shift1', date: '2026-12-15', pid: 'B02', woNumber: 'WO-B', materials: [{ material: 'Urea', totalMaterial: 180 }] },
  ]
  const rec = reconcileBkmMaterialRow({
    row: { pid: 'B02', wo: 'WO-B', name: 'Urea', unit: 'Kg', hi: 200, shi: 380 },
    allRows: [{ pid: 'B02', wo: 'WO-B', name: 'Urea', unit: 'Kg', hi: 200, shi: 380 }],
    rowIndex: 0,
    date: '2026-12-15',
    withdrawals,
    bkmActuals,
    excludeBkmDocId: 'bkm-shift2',
  })
  assert.equal(rec.priorUsed, 180)
  assert.equal(rec.expectedShi, 380)
  assert.equal(rec.remaining, 120)
  assert.equal(rec.status, 'under')
})

test('multi-PID and multi-WO isolation prevents cross-contamination', () => {
  const withdrawals = [
    { id: 'w-a01-old', tanggal: '2026-12-01', namaMaterial: 'Urea', uom: 'Kg', qtyDiambil: 100, kodePaddock: 'A01', nomorWo: 'WO-OLD', status: 'Belum' },
    { id: 'w-a01-new', tanggal: '2026-12-15', namaMaterial: 'Urea', uom: 'Kg', qtyDiambil: 250, kodePaddock: 'A01', nomorWo: 'WO-NEW', status: 'Belum' },
    { id: 'w-a02-new', tanggal: '2026-12-15', namaMaterial: 'Urea', uom: 'Kg', qtyDiambil: 400, kodePaddock: 'A02', nomorWo: 'WO-NEW', status: 'Belum' },
  ]
  const bkmActuals = [
    { id: 'dr-old', sourceOrigin: 'BKM', bkmDocId: 'b-old', date: '2026-12-01', pid: 'A01', woNumber: 'WO-OLD', materials: [{ material: 'Urea', totalMaterial: 100 }] },
    { id: 'dr-a02', sourceOrigin: 'BKM', bkmDocId: 'b-a02', date: '2026-12-15', pid: 'A02', woNumber: 'WO-NEW', materials: [{ material: 'Urea', totalMaterial: 150 }] },
  ]

  const a01New = buildCandidateMaterialsFromWithdrawals({
    date: '2026-12-15',
    pid: 'A01',
    wo: 'WO-NEW',
    withdrawals,
    bkmActuals,
  })
  assert.equal(a01New.length, 1)
  assert.equal(a01New[0].withdrawnToDate, 250)
  assert.equal(a01New[0].priorUsed, 0)
  assert.equal(a01New[0].hi, 250)
  assert.equal(a01New[0].shi, 250)
})

test('excludes Cancel, deleted, qtyDiambil=0, future withdrawals, and finished fully-used withdrawals', () => {
  const withdrawals = [
    { id: 'w-cancel', tanggal: '2026-12-15', namaMaterial: 'A', uom: 'L', qtyDiambil: 10, kodePaddock: 'A01', status: 'Cancel' },
    { id: 'w-del', tanggal: '2026-12-15', namaMaterial: 'B', uom: 'L', qtyDiambil: 10, kodePaddock: 'A01', status: 'Belum', deleted: true },
    { id: 'w-zero', tanggal: '2026-12-15', namaMaterial: 'C', uom: 'L', qtyDiambil: 0, kodePaddock: 'A01', status: 'Belum' },
    { id: 'w-future', tanggal: '2026-12-20', namaMaterial: 'D', uom: 'L', qtyDiambil: 10, kodePaddock: 'A01', status: 'Belum' },
    { id: 'w-done-used', tanggal: '2026-12-10', namaMaterial: 'E', uom: 'L', qtyDiambil: 50, kodePaddock: 'A01', status: 'Selesai' },
    { id: 'w-active', tanggal: '2026-12-15', namaMaterial: 'F', uom: 'L', qtyDiambil: 20, kodePaddock: 'A01', status: 'Belum' },
  ]
  const bkmActuals = [
    { id: 'dr-e', sourceOrigin: 'BKM', bkmDocId: 'b-e', date: '2026-12-10', pid: 'A01', materials: [{ material: 'E', totalMaterial: 50 }] },
  ]

  const res = buildCandidateMaterialsFromWithdrawals({
    date: '2026-12-15',
    pid: 'A01',
    withdrawals,
    bkmActuals,
  })
  assert.deepEqual(res.map(x => x.name), ['F'])
})

test('recomputeMaterialSheetShi maintains running cumulative SHI across repeated rows in the same sheet', () => {
  const bkmActuals = [
    { id: 'dr-prior', sourceOrigin: 'BKM', bkmDocId: 'b-prior', date: '2026-12-14', pid: 'A01', woNumber: 'WO-1', materials: [{ material: 'Urea', totalMaterial: 100 }] },
  ]
  const rows = [
    { pid: 'A01', code: 'M1', name: 'Urea', unit: 'Kg', hi: 50, shi: null, wo: 'WO-1', bkm: 'B1', note: '', extra: [] },
    { pid: 'A01', code: 'M1', name: 'Urea', unit: 'Kg', hi: 75, shi: null, wo: 'WO-1', bkm: 'B2', note: '', extra: [] },
  ]
  const computed = recomputeMaterialSheetShi(rows, { date: '2026-12-15', bkmActuals })
  assert.equal(computed[0].shi, 150)
  assert.equal(computed[1].shi, 225)

  const grid = buildBkmWithdrawalMaterialGrid({
    date: '2026-12-15',
    operationRows: [{ pid: 'A01', wo: 'WO-1', bkm: 'B1' }, { pid: 'A01', wo: 'WO-1', bkm: 'B2' }],
    minRows: 4,
    withdrawals: [{ id: 'w1', tanggal: '2026-12-15', namaMaterial: 'Urea', uom: 'Kg', qtyDiambil: 125, kodePaddock: 'A01', nomorWo: 'WO-1', noYonyouReqF1: 'F1-77', status: 'Belum' }],
    bkmActuals,
  })
  assert.equal(grid.length, 4)
  assert.equal(grid[0].name, 'Urea')
  assert.equal(grid[0].hi, 125)
  assert.equal(grid[0].shi, 225)
  assert.equal(grid[0].note, 'Pengambilan F1-77')
})

test('static contract: BkmWorkspace uses Pengambilan Material and bkmFirestore uses date/WO-scoped queries with cached master data', () => {
  const bkmWs = readRepo('src/BkmWorkspace.tsx')
  assert.match(bkmWs, /Ambil Material dari Pengambilan/)
  assert.doesNotMatch(bkmWs, /Ambil Material dari QC/)
  assert.doesNotMatch(bkmWs, /qcMaterialGrid/)

  const bkmFs = readRepo('src/bkmFirestore.ts')
  assert.match(bkmFs, /loadBkmMasterData/)
  assert.match(bkmFs, /source\('material_withdrawals','tanggal',date\)/)
  assert.match(bkmFs, /byValues\('material_withdrawals','nomorWo',activeWos\)/)
  assert.match(bkmFs, /byValues\('material_withdrawals','kodePaddock',activePids\)/)
  assert.match(bkmFs, /byValues\('daily_reports','woNumber',activeWos\)/)
  assert.doesNotMatch(bkmFs, /where\('tanggal','<=',date\)/)
  assert.doesNotMatch(bkmFs, /where\('sourceOrigin','==','BKM'\)/)
})
