import test from 'node:test'
import assert from 'node:assert/strict'
import { detectUnclearWork } from '../src/unclearWorkModel.ts'

test('detectUnclearWork detects all 7 PRD categories accurately', () => {
  const todayWit = '2026-12-05'

  const dailyPlans = [
    // 1. Overdue plan (> 1 day WIT: 2026-12-04 < 2026-12-05, no actual)
    { id: 'dp1', dailyPlanId: 'dp1', date: '2026-12-04', pid: 'A01', activity: 'Spraying', areaHa: 10, foreman: 'Budi', sourceType: 'MONTHLY' },
    // Today's plan (NOT overdue yet on 2026-12-05)
    { id: 'dp_today', dailyPlanId: 'dp_today', date: '2026-12-05', pid: 'A02', activity: 'Spraying', areaHa: 8, foreman: 'Budi', sourceType: 'MONTHLY' },
    // Properly cancelled WITH reason (must NOT appear as overdue or cancelled_without_reason)
    { id: 'dp_cancel_ok', dailyPlanId: 'dp_cancel_ok', date: '2026-12-03', pid: 'A03', activity: 'Spraying', areaHa: 5, workCancellation: { reason: 'Hujan deras' }, sourceType: 'MONTHLY' },
    // 2. Cancelled WITHOUT reason
    { id: 'dp_cancel_bad', dailyPlanId: 'dp_cancel_bad', date: '2026-12-03', pid: 'A04', activity: 'Fertilizer', areaHa: 6, cancelled: true, sourceType: 'MONTHLY' },
    // 4 & 5. Shortfall without note + Large variance (>= 20% and >= 2 Ha)
    { id: 'dp_short', dailyPlanId: 'dp_short', date: '2026-12-04', pid: 'A05', activity: 'Fertilizer', areaHa: 10, foreman: 'Andi', sourceType: 'MONTHLY' },
    // 7. Legacy row with missing source metadata (today so not overdue)
    { id: 'dp_legacy', dailyPlanId: 'dp_legacy', date: '2026-12-05', pid: 'A06', activity: 'Cultivator', areaHa: 4 },
  ]

  const dailyReports = [
    // Actual for dp_short: 6 Ha vs 10 Ha (shortfall -4 Ha = 40%, no note)
    { id: 'dr_short', dailyPlanId: 'dp_short', date: '2026-12-04', pid: 'A05', activity: 'Fertilizer', actualAreaHa: 6, sourceOrigin: 'WEB' },
    // 3. Actual without plan (no dailyPlanId, no matching date+PID, no note)
    { id: 'dr_no_plan', date: '2026-12-04', pid: 'B09', activity: 'Spraying', actualAreaHa: 3.5, foreman: 'Dedi', sourceOrigin: 'WEB' },
    // Actual without plan WITH note (should NOT be flagged as actual_without_plan)
    { id: 'dr_no_plan_ok', date: '2026-12-04', pid: 'B10', activity: 'Spraying', actualAreaHa: 2, notes: 'Kerja darurat di luar rencana', sourceOrigin: 'WEB' },
  ]

  const qcRecords = [
    // 6. Finalized QC unrecorded in plan or actual
    { id: 'qc-v2-orphan', date: '2026-12-04', paddock: 'C11', formType: 'spray', saveType: 'uploaded', actualAreaHa: 4.2, inputtedBy: 'mandor1' },
    // Draft QC (counted separately in Beranda as draft QC, NOT as unrecorded finalized QC)
    { id: 'qc-v2-draft', date: '2026-12-04', paddock: 'C12', formType: 'spray', saveType: 'draft', actualAreaHa: 2.0, inputtedBy: 'mandor1' },
  ]

  const { items, summary } = detectUnclearWork({ dailyPlans, dailyReports, qcRecords, todayWit })

  assert.equal(summary.byKind.overdue_plan, 1, 'should detect 1 overdue plan (dp1)')
  assert.equal(summary.byKind.cancelled_without_reason, 1, 'should detect 1 cancelled without reason (dp_cancel_bad)')
  assert.equal(summary.byKind.actual_without_plan, 1, 'should detect 1 actual without plan (dr_no_plan)')
  assert.equal(summary.byKind.shortfall_without_note, 1, 'should detect 1 shortfall without note (dp_short)')
  assert.equal(summary.byKind.large_variance_unreviewed, 1, 'should detect 1 large variance unreviewed (dp_short)')
  assert.equal(summary.byKind.qc_unrecorded_in_plan, 1, 'should detect 1 unrecorded finalized QC (qc-v2-orphan)')
  assert.equal(summary.byKind.legacy_missing_source, 1, 'should detect 1 legacy row missing source (dp_legacy)')
  assert.equal(summary.total, 7)

  // Verify localResolvedIds shrinks the list & count immediately
  const resolved = new Set([items[0].id])
  const afterResolve = detectUnclearWork({ dailyPlans, dailyReports, qcRecords, todayWit, localResolvedIds: resolved })
  assert.equal(afterResolve.summary.total, 6)
})

test('detectUnclearWork excludes rows marked reviewed/clarified in Firestore', () => {
  const todayWit = '2026-12-05'
  const dailyPlans = [
    {
      id: 'dp_done',
      dailyPlanId: 'dp_done',
      date: '2026-12-03',
      pid: 'A10',
      activity: 'Spraying',
      areaHa: 10,
      sourceType: 'MONTHLY',
      unclearResolution: { status: 'reviewed', note: 'Sudah dicek' },
    },
  ]
  const { summary } = detectUnclearWork({ dailyPlans, dailyReports: [], qcRecords: [], todayWit })
  assert.equal(summary.total, 0)
})
