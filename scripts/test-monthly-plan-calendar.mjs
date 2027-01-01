import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  CALENDAR_WEEKDAYS_ID,
  buildMonthlyPlanCalendarModel,
  filterCalendarModelByWeek,
  formatCalendarHa,
  formatCalendarHaCompact,
  isActiveCalendarPlanDoc,
  shiftMonthKey,
} from '../src/monthlyPlanCalendarCore.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8')

test('shiftMonthKey crosses year boundaries cleanly', () => {
  assert.equal(shiftMonthKey('2027-01', -1), '2026-12')
  assert.equal(shiftMonthKey('2026-12', 1), '2027-01')
  assert.equal(shiftMonthKey('2026-06', 0), '2026-06')
  assert.equal(shiftMonthKey('bad', 1), '')
})

test('isActiveCalendarPlanDoc excludes deleted and cancelled plans', () => {
  assert.equal(isActiveCalendarPlanDoc({ woNumber: 'WO-1' }), true)
  assert.equal(isActiveCalendarPlanDoc({ woNumber: 'WO-1', deleted: true }), false)
  assert.equal(isActiveCalendarPlanDoc({ woNumber: 'WO-1', cancelled: true }), false)
  assert.equal(isActiveCalendarPlanDoc({ woNumber: 'WO-1', sourceStatus: 'CANCELLED' }), false)
  assert.equal(isActiveCalendarPlanDoc(null), false)
})

test('formatCalendarHa and formatCalendarHaCompact format id-ID areas cleanly', () => {
  assert.equal(formatCalendarHa(15.37), '15,37 Ha')
  assert.equal(formatCalendarHa(0), '0,00 Ha')
  assert.equal(formatCalendarHaCompact(15.37), '15,4 Ha')
  assert.equal(formatCalendarHaCompact(0.45), '0,45 Ha')
})

test('buildMonthlyPlanCalendarModel aggregates WO area per date, handles undated items, leap year, and custom weeks', () => {
  assert.deepEqual(CALENDAR_WEEKDAYS_ID, ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'])

  const docs = [
    { woNumber: 'GPA_PMWD_0004', plannedDate: '2027-01-02', week: 'W1', targetAreaHa: 15.37 },
    { woNumber: 'gpa_pmwd_0004', plannedDate: '2027-01-02', week: 'W1', targetAreaHa: 4.63 },
    { woNumber: 'GPA_RFPS_0001', plannedDate: '2027-01-02', week: 'W1', targetAreaHa: 25.5 },
    { woNumber: 'GPA_CANCEL_99', plannedDate: '2027-01-02', week: 'W1', targetAreaHa: 99, cancelled: true },
    { woNumber: 'GPA_DEL_99', plannedDate: '2027-01-02', week: 'W1', targetAreaHa: 50, deleted: true },
    { woNumber: 'GPA_RFPS_0002', plannedDate: '2027-01-12', week: 'W2', targetAreaHa: 8.2 },
    { woNumber: 'GPA_NODATE_1', plannedDate: '', week: 'W1', targetAreaHa: 10 },
    { woNumber: 'GPA_NODATE_1', plannedDate: '', week: 'W1', targetAreaHa: 2.5 },
    { woNumber: 'GPA_OTHER_MO', plannedDate: '2026-12-30', week: 'W1', targetAreaHa: 3 },
  ]
  const customWeeks = [
    { code: 'W1', startDay: 1, endDay: 10 },
    { code: 'W2', startDay: 11, endDay: 20 },
    { code: 'W3', startDay: 21, endDay: 31 },
  ]

  const model = buildMonthlyPlanCalendarModel(docs, '2027-01', customWeeks)
  assert.equal(model.monthKey, '2027-01')
  assert.equal(model.daysInMonth, 31)
  assert.equal(model.cells.length % 7, 0)
  // Jan 1, 2027 is Friday -> Mon=0..Thu=3 => 4 leading padding cells
  assert.equal(model.cells.slice(0, 4).every((c) => !c.inMonth), true)
  assert.equal(model.cells[4].date, '2027-01-01')
  assert.equal(model.cells[4].weekCode, 'W1')

  const day2 = model.byDate['2027-01-02']
  assert.ok(day2)
  assert.equal(day2.items.length, 2)
  assert.equal(day2.items[0].wo, 'GPA_RFPS_0001')
  assert.equal(day2.items[0].areaHa, 25.5)
  assert.equal(day2.items[1].wo, 'GPA_PMWD_0004')
  assert.equal(day2.items[1].areaHa, 20)
  assert.equal(day2.items[1].lineCount, 2)
  assert.equal(day2.totalAreaHa, 45.5)

  assert.equal(model.activeDaysCount, 2)
  assert.equal(model.distinctWoCount, 3)
  assert.equal(model.totalScheduledAreaHa, 53.7)
  assert.equal(model.undatedWoCount, 2)
  assert.equal(model.undatedTotalAreaHa, 15.5)
  assert.equal(model.totalMonthAreaHa, 69.2)
  assert.equal(model.undatedGroups[0].weekCode, 'W1')
  assert.equal(model.cells.find((c) => c.date === '2027-01-12')?.weekCode, 'W2')

  // Leap year Feb 2024
  const leapModel = buildMonthlyPlanCalendarModel([], '2024-02')
  assert.equal(leapModel.daysInMonth, 29)
  assert.equal(leapModel.cells.length % 7, 0)
})

test('filterCalendarModelByWeek returns strictly the dates in the filtered week and scoped totals', () => {
  const docs = [
    { woNumber: 'GPA_PMWD_0004', plannedDate: '2027-01-02', week: 'W1', targetAreaHa: 15.37 },
    { woNumber: 'GPA_RFPS_0001', plannedDate: '2027-01-07', week: 'W1', targetAreaHa: 91 },
    { woNumber: 'GPA_RFPS_0002', plannedDate: '2027-01-12', week: 'W2', targetAreaHa: 8.2 },
    { woNumber: 'GPA_NODATE_W1', plannedDate: '', week: 'W1', targetAreaHa: 5 },
    { woNumber: 'GPA_NODATE_W2', plannedDate: '', week: 'W2', targetAreaHa: 7 },
  ]
  const customWeeks = [
    { code: 'W1', startDay: 1, endDay: 10 },
    { code: 'W2', startDay: 11, endDay: 20 },
    { code: 'W3', startDay: 21, endDay: 31 },
  ]
  const model = buildMonthlyPlanCalendarModel(docs, '2027-01', customWeeks)

  const w1 = filterCalendarModelByWeek(model, 'W1', customWeeks)
  assert.equal(w1.days.length, 10)
  assert.equal(w1.days[0].date, '2027-01-01')
  assert.equal(w1.days[9].date, '2027-01-10')
  assert.equal(w1.activeDaysCount, 2)
  assert.equal(w1.distinctWoCount, 2)
  assert.equal(w1.totalScheduledAreaHa, 106.37)
  assert.equal(w1.undatedWoCount, 1)
  assert.equal(w1.undatedTotalAreaHa, 5)
  assert.equal(w1.totalScopeAreaHa, 111.37)

  const w2 = filterCalendarModelByWeek(model, 'W2', customWeeks)
  assert.equal(w2.days.length, 10)
  assert.equal(w2.days[0].date, '2027-01-11')
  assert.equal(w2.days[9].date, '2027-01-20')
  assert.equal(w2.activeDaysCount, 1)
  assert.equal(w2.distinctWoCount, 1)
  assert.equal(w2.totalScheduledAreaHa, 8.2)
  assert.equal(w2.undatedWoCount, 1)
  assert.equal(w2.undatedTotalAreaHa, 7)

  const all = filterCalendarModelByWeek(model, 'ALL', customWeeks)
  assert.equal(all.days.length, 31)
  assert.equal(all.activeDaysCount, 3)
  assert.equal(all.undatedWoCount, 2)
})

test('MonthlyPlanCalendarOverlay and MonthlyPlanWorkspace satisfy static contracts and CSS isolation', () => {
  const overlaySrc = read('src/MonthlyPlanCalendarOverlay.tsx')
  assert.match(overlaySrc, /createPortal/)
  assert.match(overlaySrc, /<h3>Kalender<\/h3>/)
  assert.match(overlaySrc, /where\('monthKey',\s*'==',\s*calendarMonth\)/)
  assert.match(overlaySrc, /'split'/)
  assert.match(overlaySrc, /'popup'/)
  assert.match(overlaySrc, /filterCalendarModelByWeek/)
  assert.match(overlaySrc, /aria-label="Filter Week Kalender"/)
  assert.match(overlaySrc, /monthly-calendar-wo-row/)
  assert.doesNotMatch(overlaySrc, /overflowCount/)

  const wsSrc = read('src/MonthlyPlanWorkspace.tsx')
  assert.match(wsSrc, /MonthlyPlanCalendarOverlay/)
  assert.match(wsSrc, /selectedWeek=/)
  assert.match(wsSrc, /is-calendar-split-open/)

  const cssSrc = read('src/monthly-plan-modern.css')
  assert.doesNotMatch(cssSrc, /@media\s*\(\s*max-width\s*:/i)

  const desktopCss = read('src/ui-desktop.css')
  assert.match(desktopCss, /@media \(min-width: 1280px\)[\s\S]*\.monthly-plan-workspace\.is-calendar-split-open/)

  const mobileCss = read('src/ui-mobile.css')
  assert.match(mobileCss, /@media \(max-width:\s*799px\)[\s\S]*\.monthly-calendar-fab/)
})
