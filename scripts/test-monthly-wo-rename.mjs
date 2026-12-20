import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  canCreateWorkOrderHeader,
  filterActualReportsForWoRename,
  filterDailyPlansForWoRename,
  filterWithdrawalsForWoRename,
  formatWoCascadeSummary,
  isValidMonthlyWo,
  monthlyWoDocId,
  normalizeMonthlyWo,
  patchBkmSnapshotWo,
  selectSiblingPlansForWoRename,
} from '../src/monthlyWoRename.mjs'

const readRepo = rel => readFileSync(new URL('../' + rel, import.meta.url), 'utf8')

test('WO normalization, validation, doc ID, and work_orders header eligibility', () => {
  assert.equal(normalizeMonthlyWo('  wo_931/a  '), 'WO_931/A')
  assert.equal(isValidMonthlyWo('WO_931/A-1.0'), true)
  assert.equal(isValidMonthlyWo(''), false)
  assert.equal(isValidMonthlyWo('WO WITH SPACE'), false)
  assert.equal(monthlyWoDocId('WO/931'), 'WO-931')

  const validPlan = {
    id: 'MP-GPA-202612-0001',
    planLineId: 'MP-GPA-202612-0001',
    woNumber: 'WO-OLD',
    companyCode: 'GPA',
    pid: 'A01',
    activity: 'SPRAYING',
    coaCode: '107241',
    plannedShift: 'ALL',
  }
  assert.equal(canCreateWorkOrderHeader(validPlan, validPlan.id, 'WO-NEW'), true)
  // Doc ID mismatch rejected (firestore.rules requires existsAfter(monthly_plans/{planLineId}))
  assert.equal(canCreateWorkOrderHeader(validPlan, 'custom-doc-id', 'WO-NEW'), false)
  // Non-numeric CoA rejected
  assert.equal(canCreateWorkOrderHeader({ ...validPlan, coaCode: 'COA-1' }, validPlan.id, 'WO-NEW'), false)
  // Invalid shift rejected
  assert.equal(canCreateWorkOrderHeader({ ...validPlan, plannedShift: '3' }, validPlan.id, 'WO-NEW'), false)
})

test('selectSiblingPlansForWoRename isolates single-row vs all-siblings in same company', () => {
  const editingPlan = { id: 'p1', planLineId: 'MP-1', woNumber: 'WO-100', companyCode: 'GPA', pid: 'A01' }
  const all = [
    editingPlan,
    { id: 'p2', planLineId: 'MP-2', woNumber: 'wo-100', companyCode: 'GPA', pid: 'A02' },
    { id: 'p3', planLineId: 'MP-3', woNumber: 'WO-100', companyCode: 'GPA', pid: 'A03', deleted: true },
    { id: 'p4', planLineId: 'MP-4', woNumber: 'WO-100', companyCode: 'MNM', pid: 'B01' },
    { id: 'p5', planLineId: 'MP-5', woNumber: 'WO-200', companyCode: 'GPA', pid: 'A04' },
  ]

  const single = selectSiblingPlansForWoRename(all, editingPlan, false)
  assert.equal(single.siblingPlans.length, 1)
  assert.deepEqual(single.targetPlanLineIds, ['MP-1'])
  assert.deepEqual(single.targetPids, ['A01'])

  const shared = selectSiblingPlansForWoRename(all, editingPlan, true)
  assert.equal(shared.siblingPlans.length, 1)
  assert.deepEqual(shared.targetPlanLineIds, ['MP-1', 'MP-2'])
  assert.deepEqual(shared.targetPids, ['A01', 'A02'])
})

test('filterDailyPlansForWoRename and filterActualReportsForWoRename skip deleted, matching, and locked QC rows', () => {
  const daily = [
    { id: 'd1', monthlyPlanLineId: 'MP-1', woNumber: 'WO-OLD' },
    { id: 'd2', monthlyPlanLineId: 'MP-1', woNumber: 'WO-NEW' },
    { id: 'd3', monthlyPlanLineId: 'MP-1', woNumber: 'WO-OLD', deleted: true },
    { id: 'd4', monthlyPlanLineId: 'MP-99', woNumber: 'WO-OLD' },
  ]
  assert.deepEqual(
    filterDailyPlansForWoRename(daily, ['MP-1'], 'WO-NEW').map(d => d.id),
    ['d1'],
  )

  const actuals = [
    { id: 'a-bkm', monthlyPlanLineId: 'MP-1', woNumber: 'WO-OLD', sourceOrigin: 'BKM' },
    { id: 'a-web', monthlyPlanLineId: 'MP-1', woNumber: 'WO-OLD', sourceOrigin: 'WEB' },
    { id: 'a-qc-origin', monthlyPlanLineId: 'MP-1', woNumber: 'WO-OLD', sourceOrigin: 'QC' },
    { id: 'a-qc-id', monthlyPlanLineId: 'MP-1', woNumber: 'WO-OLD', qcRecordId: 'qc-1' },
    { id: 'a-same', monthlyPlanLineId: 'MP-1', woNumber: 'WO-NEW', sourceOrigin: 'BKM' },
    { id: 'a-del', monthlyPlanLineId: 'MP-1', woNumber: 'WO-OLD', sourceOrigin: 'BKM', deleted: true },
  ]
  const split = filterActualReportsForWoRename(actuals, ['MP-1'], 'WO-NEW')
  assert.deepEqual(split.eligible.map(r => r.id), ['a-bkm', 'a-web'])
  assert.deepEqual(split.skippedQc.map(r => r.id), ['a-qc-origin', 'a-qc-id'])
})

test('filterWithdrawalsForWoRename scopes strictly by PID for single-line edit and ignores blank oldWo', () => {
  const withdrawals = [
    { id: 'w-a01', nomorWo: 'WO-OLD', kodePaddock: 'A01', lokasi: 'A01' },
    { id: 'w-a02', nomorWo: 'WO-OLD', kodePaddock: 'A02', lokasi: 'A02' },
    { id: 'w-del', nomorWo: 'WO-OLD', kodePaddock: 'A01', deleted: true },
    { id: 'w-blank', nomorWo: '', kodePaddock: 'A01' },
  ]

  assert.deepEqual(
    filterWithdrawalsForWoRename(withdrawals, { oldWo: 'WO-OLD', newWo: 'WO-NEW', targetPids: ['A01'], applyToSiblingPlans: false }).map(w => w.id),
    ['w-a01'],
  )
  assert.deepEqual(
    filterWithdrawalsForWoRename(withdrawals, { oldWo: 'WO-OLD', newWo: 'WO-NEW', targetPids: ['A01', 'A02'], applyToSiblingPlans: true }).map(w => w.id),
    ['w-a01', 'w-a02'],
  )
  assert.deepEqual(
    filterWithdrawalsForWoRename(withdrawals, { oldWo: '', newWo: 'WO-NEW', targetPids: ['A01'], applyToSiblingPlans: true }),
    [],
  )
})

test('patchBkmSnapshotWo updates only matching rows & materialEntries and detects no-op', () => {
  const bkmDoc = {
    rows: [
      {
        rowKey: 'r1',
        filterWo: 'WO-OLD',
        candidate: { monthlyPlanLineId: 'MP-1', pid: 'A01', wo: 'WO-OLD' },
        operationFields: { pid: 'A01', wo: 'WO-OLD' },
      },
      {
        rowKey: 'r2',
        filterWo: 'WO-OLD',
        candidate: { monthlyPlanLineId: 'MP-2', pid: 'A02', wo: 'WO-OLD' },
        operationFields: { pid: 'A02', wo: 'WO-OLD' },
      },
      {
        rowKey: 'r3',
        filterWo: 'WO-OTHER',
        candidate: { monthlyPlanLineId: 'MP-9', pid: 'Z01', wo: 'WO-OTHER' },
        operationFields: { pid: 'Z01', wo: 'WO-OTHER' },
      },
    ],
    materialEntries: [
      { pid: 'A01', name: 'Urea', wo: 'WO-OLD' },
      { pid: 'A02', name: 'Urea', wo: 'WO-OLD' },
    ],
  }

  const singlePatch = patchBkmSnapshotWo(bkmDoc, {
    targetPlanLineIds: ['MP-1'],
    targetPids: ['A01'],
    oldWo: 'WO-OLD',
    newWo: 'WO-NEW',
    applyToSiblingPlans: false,
  })
  assert.equal(singlePatch.changed, true)
  assert.equal(singlePatch.rows[0].filterWo, 'WO-NEW')
  assert.equal(singlePatch.rows[0].candidate.wo, 'WO-NEW')
  assert.equal(singlePatch.rows[0].operationFields.wo, 'WO-NEW')
  // Untouched sibling row
  assert.equal(singlePatch.rows[1].filterWo, 'WO-OLD')
  assert.equal(singlePatch.rows[1].candidate.wo, 'WO-OLD')
  // Untouched unrelated row
  assert.equal(singlePatch.rows[2].filterWo, 'WO-OTHER')
  // Material entries
  assert.equal(singlePatch.materialEntries[0].wo, 'WO-NEW')
  assert.equal(singlePatch.materialEntries[1].wo, 'WO-OLD')

  // No-op when nothing matches
  const noop = patchBkmSnapshotWo(bkmDoc, {
    targetPlanLineIds: ['MP-404'],
    targetPids: ['X99'],
    oldWo: 'WO-NONE',
    newWo: 'WO-NEW',
    applyToSiblingPlans: false,
  })
  assert.equal(noop.changed, false)

  const summary = formatWoCascadeSummary({
    oldWo: 'WO-OLD',
    newWo: 'WO-NEW',
    counts: { monthly: 2, daily: 3, actual: 1, withdrawal: 2, bkm: 1 },
    skipped: ['1 Actual Plan berasal dari QC (terkunci)'],
  })
  assert.match(summary, /WO-OLD → WO-NEW/)
  assert.match(summary, /2 Monthly Plan/)
  assert.match(summary, /3 Daily Plan/)
  assert.match(summary, /2 Pengambilan Material/)
  assert.match(summary, /1 Rekap BKM/)
  assert.match(summary, /Dilewati \(1\)/)
})

test('static contract: MonthlyPlanListPanel and monthlyWoCascadeFirestore preserve work_orders immutability & BKM revisions', () => {
  const listSrc = readRepo('src/MonthlyPlanListPanel.tsx')
  assert.match(listSrc, /aria-label="Edit Nomor WO"/)
  assert.match(listSrc, /monthly-wo-cascade-box/)
  assert.match(listSrc, /executeMonthlyWoCascade/)
  assert.match(listSrc, /previewMonthlyWoCascade/)

  const cascadeSrc = readRepo('src/monthlyWoCascadeFirestore.ts')
  assert.match(cascadeSrc, /if \(!woCheck\.exists && canCreateWorkOrderHeader/)
  assert.match(cascadeSrc, /revision: Number\(prev\.revision \|\| 0\) \+ 1/)
  assert.match(cascadeSrc, /logFinalRecordChanges/)
  assert.doesNotMatch(cascadeSrc, /updateDoc\(doc\(db,\s*'work_orders'/)
})
