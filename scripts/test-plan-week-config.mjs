import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as XLSX from 'xlsx'
import {
  buildCalendarPresetWeeks,
  buildDefaultMonthWeeks,
  buildEqualSplitWeeks,
  compareWeekCodes,
  formatWeekDateRangeId,
  getWeekRange,
  mergeWeekCodesForMonth,
  proposeNextWeekItem,
  resolveWeekFromDate,
  validateMonthWeeks,
} from '../src/planWeekCore.mjs'
import {
  buildMonthlyPlanPdfSummary,
  formatWeekRange,
  parsePlanFromDoc,
} from '../src/monthlyPlanPdfModel.mjs'
import {
  SCHEMA_MONTHLY_PLAN,
  buildPageWorkbook,
  validateImportWorkbook,
} from '../src/excelExchangeCore.mjs'

const readRepo = (rel) => readFileSync(new URL('../' + rel, import.meta.url), 'utf8')

test('default 4-week fallback works across Feb 28/29, 30-day, and 31-day months', () => {
  const feb26 = buildDefaultMonthWeeks('2026-02')
  assert.equal(feb26.length, 4)
  assert.equal(feb26[3].endDay, 28)
  assert.equal(feb26[3].endDate, '2026-02-28')

  const feb28 = buildDefaultMonthWeeks('2028-02')
  assert.equal(feb28[3].endDay, 29)
  assert.equal(feb28[3].endDate, '2028-02-29')

  const nov26 = buildDefaultMonthWeeks('2026-11')
  assert.equal(nov26[3].endDay, 30)

  const dec26 = buildDefaultMonthWeeks('2026-12')
  assert.equal(dec26[0].startDate, '2026-12-01')
  assert.equal(dec26[0].endDate, '2026-12-07')
  assert.equal(dec26[1].startDate, '2026-12-08')
  assert.equal(dec26[1].endDate, '2026-12-15')
  assert.equal(dec26[2].startDate, '2026-12-16')
  assert.equal(dec26[2].endDate, '2026-12-22')
  assert.equal(dec26[3].startDate, '2026-12-23')
  assert.equal(dec26[3].endDate, '2026-12-31')
})

test('natural sorting handles W1..W5..W10 properly', () => {
  const sorted = ['W10', 'W2', 'W1', 'W5', 'W3', 'W4', 'W11'].sort(compareWeekCodes)
  assert.deepEqual(sorted, ['W1', 'W2', 'W3', 'W4', 'W5', 'W10', 'W11'])

  const merged = mergeWeekCodesForMonth(['W1', 'W2', 'W3', 'W4', 'W5'], ['W10', 'W2', 'w6'])
  assert.deepEqual(merged, ['W1', 'W2', 'W3', 'W4', 'W5', 'W6', 'W10'])
})

test('calendar preset (Monday-Sunday) and equal split stay strictly inside month with full coverage', () => {
  const decCal = buildCalendarPresetWeeks('2026-12', 1)
  assert.equal(decCal.length, 5)
  assert.equal(decCal[0].startDate, '2026-12-01')
  assert.equal(decCal[0].endDate, '2026-12-06')
  assert.equal(decCal[4].startDate, '2026-12-28')
  assert.equal(decCal[4].endDate, '2026-12-31')
  const valCal = validateMonthWeeks('2026-12', decCal)
  assert.equal(valCal.valid, true)
  assert.equal(valCal.warnings.length, 0)
  assert.equal(valCal.coverage.coveredDays, 31)

  const split6 = buildEqualSplitWeeks('2026-12', 6)
  assert.equal(split6.length, 6)
  const valSplit = validateMonthWeeks('2026-12', split6)
  assert.equal(valSplit.valid, true)
  assert.equal(valSplit.warnings.length, 0)
  assert.equal(valSplit.coverage.coveredDays, 31)
})

test('proposeNextWeekItem finds uncovered gap first and falls back sensibly when full', () => {
  const partial = [
    { code: 'W1', startDay: 1, endDay: 6, startDate: '2026-12-01', endDate: '2026-12-06' },
    { code: 'W2', startDay: 7, endDay: 13, startDate: '2026-12-07', endDate: '2026-12-13' },
  ]
  const nextGap = proposeNextWeekItem('2026-12', partial)
  assert.equal(nextGap.code, 'W3')
  assert.equal(nextGap.startDay, 14)
  assert.equal(nextGap.endDay, 31)

  const full = buildDefaultMonthWeeks('2026-12')
  const nextFull = proposeNextWeekItem('2026-12', full)
  assert.equal(nextFull.code, 'W5')
  assert.ok(nextFull.startDay >= 1 && nextFull.endDay <= 31 && nextFull.startDay <= nextFull.endDay)
})

test('validateMonthWeeks rejects out-of-month, start>end, overlaps, duplicates, invalid codes, and warns on gaps', () => {
  const outOfMonth = validateMonthWeeks('2026-12', [
    { code: 'W1', startDate: '2026-11-30', endDate: '2026-12-06' },
  ])
  assert.equal(outOfMonth.valid, false)
  assert.ok(outOfMonth.errors.some((e) => e.includes('2026-12')))

  const reversed = validateMonthWeeks('2026-12', [
    { code: 'W1', startDate: '2026-12-10', endDate: '2026-12-05' },
  ])
  assert.equal(reversed.valid, false)
  assert.ok(reversed.errors.some((e) => e.includes('lebih besar')))

  const overlap = validateMonthWeeks('2026-12', [
    { code: 'W1', startDate: '2026-12-01', endDate: '2026-12-10' },
    { code: 'W2', startDate: '2026-12-08', endDate: '2026-12-15' },
  ])
  assert.equal(overlap.valid, false)
  assert.ok(overlap.errors.some((e) => e.includes('tumpang tindih')))

  const dup = validateMonthWeeks('2026-12', [
    { code: 'W1', startDate: '2026-12-01', endDate: '2026-12-05' },
    { code: 'w1', startDate: '2026-12-06', endDate: '2026-12-10' },
  ])
  assert.equal(dup.valid, false)
  assert.ok(dup.errors.some((e) => e.includes('duplikat')))

  const badCode = validateMonthWeeks('2026-12', [
    { code: 'WEEK1', startDate: '2026-12-01', endDate: '2026-12-05' },
  ])
  assert.equal(badCode.valid, false)
  assert.ok(badCode.errors.some((e) => e.includes('tidak valid')))

  const gap = validateMonthWeeks('2026-12', [
    { code: 'W1', startDate: '2026-12-01', endDate: '2026-12-10' },
    { code: 'W2', startDate: '2026-12-15', endDate: '2026-12-31' },
  ])
  assert.equal(gap.valid, true)
  assert.equal(gap.warnings.length, 1)
  assert.deepEqual(gap.coverage.missingDays, [11, 12, 13, 14])
})

test('resolveWeekFromDate and getWeekRange honor custom 5-week configs', () => {
  const custom5 = buildCalendarPresetWeeks('2026-12', 1)
  assert.equal(resolveWeekFromDate('2026-12-06', custom5), 'W1')
  assert.equal(resolveWeekFromDate('2026-12-07', custom5), 'W2')
  assert.equal(resolveWeekFromDate('2026-12-28', custom5), 'W5')
  assert.equal(resolveWeekFromDate('2026-12-31', custom5), 'W5')

  const r5 = getWeekRange('2026-12', 'W5', custom5)
  assert.equal(r5.found, true)
  assert.equal(r5.start, '2026-12-28')
  assert.equal(r5.end, '2026-12-31')
  assert.equal(formatWeekDateRangeId('2026-12', 'W5', custom5), '28–31 Des 2026')
  assert.equal(formatWeekDateRangeId('2026-12', 'W5', custom5, true), '28-31 Des 2026')
})

test('monthlyPlanPdfModel supports W5/W6 and custom weekConfigs in formatWeekRange', () => {
  const custom5 = buildCalendarPresetWeeks('2026-12', 1)
  assert.equal(formatWeekRange('2026-12', 'W5', custom5, true), '28-31 Des 2026')

  const plans = [
    parsePlanFromDoc('p1', { planLineId: 'L1', week: 'W5', woNumber: 'WO-1', pid: 'A01', activity: 'Weeding', targetAreaHa: 10 }),
    parsePlanFromDoc('p2', { planLineId: 'L2', week: 'W6', woNumber: 'WO-2', pid: 'A02', activity: 'Weeding', targetAreaHa: 5 }),
  ]
  const summary = buildMonthlyPlanPdfSummary({
    plans,
    chosen: plans,
    actuals: [],
    bkmRecaps: [],
    weeks: ['W6', 'W5'],
    cutoff: '2026-12-31',
  })
  assert.deepEqual(summary.byWeek.map((w) => w.week), ['W5', 'W6'])
  assert.equal(summary.target, 15)
})

test('SCHEMA_MONTHLY_PLAN Excel import accepts W5/W6 and rejects invalid week codes', () => {
  const baseRow = Object.fromEntries(SCHEMA_MONTHLY_PLAN.columns.map((c) => [c.key, c.example]))
  const wbOk = buildPageWorkbook(SCHEMA_MONTHLY_PLAN, [
    { ...baseRow, planLineId: 'MP-5', week: 'W5' },
    { ...baseRow, planLineId: 'MP-6', week: 'w6' },
  ])
  const bufOk = XLSX.write(wbOk, { type: 'array', bookType: 'xlsx' })
  const resOk = validateImportWorkbook(bufOk, SCHEMA_MONTHLY_PLAN)
  assert.equal(resOk.ok, true, resOk.rowIssues.map((i) => i.message).join('; '))
  assert.equal(resOk.validRows[0].week, 'W5')
  assert.equal(resOk.validRows[1].week, 'W6')

  const wbBad = buildPageWorkbook(SCHEMA_MONTHLY_PLAN, [
    { ...baseRow, planLineId: 'MP-BAD', week: 'WEEKX' },
  ])
  const bufBad = XLSX.write(wbBad, { type: 'array', bookType: 'xlsx' })
  const resBad = validateImportWorkbook(bufBad, SCHEMA_MONTHLY_PLAN)
  assert.equal(resBad.ok, false)
  assert.ok(resBad.rowIssues.some((i) => i.column === 'week'))
})

test('Firestore rules and Monthly Plan UI wire Atur Week tab and preserve CSS isolation', () => {
  const rules = readRepo('firestore.rules')
  assert.match(rules, /match \/plan_week_configs\/\{monthKey\}/)
  assert.match(rules, /canEditKey\('data_plan_monthly'/)

  const ws = readRepo('src/MonthlyPlanWorkspace.tsx')
  assert.match(ws, /label: 'Atur Week'/)
  assert.match(ws, /MonthlyPlanWeekSettingsPanel/)
  assert.match(ws, /monthly-week-settings-shortcut/)

  const modernCss = readRepo('src/monthly-plan-modern.css')
  assert.doesNotMatch(modernCss, /@media\s*\(\s*max-width:/, 'monthly-plan-modern.css must not contain mobile max-width media queries')
})
