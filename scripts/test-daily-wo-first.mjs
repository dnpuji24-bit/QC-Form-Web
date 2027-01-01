import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {test} from 'node:test'
import {
  dailyWoSnapshot,
  formatMonthlyDateRange,
  intersectMonthlyDateRanges,
  isDateWithinMonthlyRange,
  normalizeWo,
  resolveMonthlyPlanDateRange,
  searchDailyWo,
  shiftIsCrossOver,
} from '../src/dailyWoPlanning.ts'

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8')
const entry=read('src/DailyPlanWebEntryPanel.tsx')
const picker=read('src/DailyWoSmartSearch.tsx')
const list=read('src/DailyPlanListPanel.tsx')
const types=read('src/dailyPlanWorkspaceTypes.ts')
const wa=read('src/dailyPlanActions.ts')
const rows=[
 {id:'m1',planLineId:'MP-GPA-202611-0001',woNumber:'WO-PL-001',pid:'JAGF-2-K-003',activity:'Top Dressing',description:'Top Dressing C',coaCode:'60100302',operationCode:'10618175',department:'Upkeep Manuring-Plant',plannedShift:'1',targetAreaHa:20,monthKey:'2026-11',week:'W3'},
 {id:'m2',planLineId:'MP-GPA-202611-0002',woNumber:'WO-RT-002',pid:'JAGF-2-K-003',activity:'Top Dressing',description:'Top Dressing C',coaCode:'60100302',operationCode:'10724175',department:'Upkeep Manuring-Ratoon',plannedShift:'2',targetAreaHa:20,monthKey:'2026-11',week:'W3'},
 {id:'m3',planLineId:'MP-GPA-202610-0001',woNumber:'WO-RT-003',pid:'A-007',activity:'Post Emergence',description:'Post Emergence A',coaCode:'60100209',operationCode:'10721181',department:'Weed Control',plannedShift:'1',targetAreaHa:12,monthKey:'2026-10',week:'W4'},
]
test('WO lookup distinguishes same PID and Activity with different Work Orders',()=>{
 assert.deepEqual(searchDailyWo(rows,'WO-RT').map(x=>x.woNumber),['WO-RT-002','WO-RT-003'])
 assert.deepEqual(searchDailyWo(rows,'WO-PL-001').map(x=>x.id),['m1'])
 assert.equal(searchDailyWo(rows,'K-003').length,2)
 assert.equal(searchDailyWo(rows,'10724175')[0].id,'m2')
 assert.equal(normalizeWo(' wo-rt-002 '),'WO-RT-002')
})
test('planned shift is only a snapshot; actual shift 2 is allowed for planned shift 1',()=>{
 assert.equal(shiftIsCrossOver('1','2'),true)
 assert.equal(shiftIsCrossOver('2','1'),true)
 assert.equal(shiftIsCrossOver('1','1'),false)
 assert.equal(shiftIsCrossOver('ALL','1'),false)
 assert.equal(shiftIsCrossOver('ALL','2'),false)
 const snapshot=dailyWoSnapshot(rows[0])
 assert.equal(snapshot.woNumber,'WO-PL-001')
 assert.equal(snapshot.monthlyPlanLineId,'MP-GPA-202611-0001')
 assert.equal(snapshot.plannedShift,'1')
 assert.equal(snapshot.coaCode,'60100302')
 assert.equal(snapshot.operationCode,'10618175')
 assert.deepEqual(dailyWoSnapshot(undefined),{woNumber:'',plannedShift:'',coaCode:'',operationCode:'',department:'',monthlyPlanLineId:''})
})
test('WO-first form fetches across months, links saved Monthly and prefills balance',()=>{
 assert.match(entry,/where\('woNumber','>='\s*,q\)/)
 assert.match(entry,/where\('woNumber','<='\s*,q\+/)
 assert.match(entry,/limit\(30\)/)
 assert.match(entry,/woTimerRef\.current=setTimeout/)
 assert.match(entry,/monthlyId:monthlyRow\.id/)
 assert.match(entry,/activitySearch:monthlyRow\.activity\|\|monthlyRow\.description/)
 assert.match(entry,/remaining\.toFixed\(4\)/)
 assert.match(entry,/sourceType==='MONTHLY'&&state\.active\.pids\[0\]/)
 assert.match(entry,/index>0&&<DailyWoSmartSearch/)
 assert.match(entry,/scheduleWoSearch\(v\)/)
})
test('Daily saves immutable WO, Operation, CoA and planned shift snapshots',()=>{
 assert.ok((entry.match(/woNumber:isMonthly\?\(selected\?\.woNumber\|\|''\):''/g)||[]).length>=2)
 assert.match(entry,/plannedShift:isMonthly\?\(selected\?\.plannedShift\|\|''\):''/)
 assert.match(entry,/coaCode:isMonthly\?\(selected\?\.coaCode\|\|''\):''/)
 assert.match(entry,/operationCode:isMonthly\?\(selected\?\.operationCode\|\|''\):''/)
 assert.match(entry,/monthlyPlanLineId:isMonthly\?\(selected\?\.planLineId\|\|''\):''/)
 assert.match(entry,/shift:group\.work\.shift/)
 assert.match(entry,/shift:activeInfo\.work\.shift/)
 assert.match(entry,/sourceType:'MONTHLY'/)
 assert.match(entry,/woSearch:planText\(p\.woSearch\)/)
})
test('WO picker keyboard and multi PID preserve preexisting manual Monthly fallback',()=>{
 assert.match(picker,/role="combobox"/)
 assert.match(picker,/role="listbox"/)
 assert.match(picker,/ArrowDown/)
 assert.match(picker,/ArrowUp/)
 assert.match(picker,/event\.preventDefault\(\)|e\.preventDefault\(\)/)
 assert.match(picker,/onSelect\(row\)/)
 assert.match(entry,/PID \/ Monthly Plan/)
 assert.match(entry,/onChange=\{e=>\{const value=e\.target\.value,matched=availableMonthly\.find/)
 assert.match(entry,/sourceType:'MONTHLY'\|'ADHOC'\|'SUPPORT'/)
})
test('Saved Daily / WhatsApp display WO without breaking historical Daily cards',()=>{
 for(const source of [types,list,wa])assert.match(source,/woNumber/)
 assert.match(list,/row\.woNumber&&<small>WO/)
 assert.match(wa,/if\(row\.woNumber\)details\.push/)
 assert.match(list,/woNumber:text\(data\.woNumber\)/)
 assert.match(list,/plannedShift:text\(data\.plannedShift\)/)
 assert.match(entry,/Shift Aktual/)
 assert.match(entry,/shiftIsCrossOver/)
})

test('WO repeated results can be distinguished by Monthly Plan ID and optional scheduled date',()=>{const picker=read('src/DailyWoSmartSearch.tsx');assert.match(picker,/Plan ID \{row\.planLineId\}/);assert.match(picker,/row\.plannedDate/);assert.match(entry,/plannedDate:planText\(r\.plannedDate\)/)})

test('Daily Plan date restriction honors stored startDate/endDate inclusive bounds',()=>{
  const row={monthKey:'2026-12',week:'W2',startDate:'2026-12-08',endDate:'2026-12-15',plannedDate:'2026-12-10'}
  assert.deepEqual(resolveMonthlyPlanDateRange(row),{start:'2026-12-08',end:'2026-12-15'})
  assert.equal(formatMonthlyDateRange(resolveMonthlyPlanDateRange(row)),'2026-12-08 s.d. 2026-12-15')
  assert.equal(isDateWithinMonthlyRange('2026-12-08',row),true)
  assert.equal(isDateWithinMonthlyRange('2026-12-12',row),true)
  assert.equal(isDateWithinMonthlyRange('2026-12-15',row),true)
  assert.equal(isDateWithinMonthlyRange('2026-12-07',row),false)
  assert.equal(isDateWithinMonthlyRange('2026-12-16',row),false)
  assert.equal(isDateWithinMonthlyRange('2027-01-10',row),false)
  assert.equal(isDateWithinMonthlyRange('',row),false)
  assert.equal(isDateWithinMonthlyRange('invalid-date',row),false)
})

test('Daily Plan date restriction falls back to monthKey/week (default & custom 5-week configs)',()=>{
  const defaultRow={monthKey:'2026-11',week:'W3'}
  assert.deepEqual(resolveMonthlyPlanDateRange(defaultRow),{start:'2026-11-16',end:'2026-11-22'})
  assert.equal(isDateWithinMonthlyRange('2026-11-16',defaultRow),true)
  assert.equal(isDateWithinMonthlyRange('2026-11-22',defaultRow),true)
  assert.equal(isDateWithinMonthlyRange('2026-11-23',defaultRow),false)

  const customWeeks=[
    {code:'W1',startDay:1,endDay:6,startDate:'2026-11-01',endDate:'2026-11-06'},
    {code:'W2',startDay:7,endDay:13,startDate:'2026-11-07',endDate:'2026-11-13'},
    {code:'W3',startDay:14,endDay:20,startDate:'2026-11-14',endDate:'2026-11-20'},
    {code:'W4',startDay:21,endDay:26,startDate:'2026-11-21',endDate:'2026-11-26'},
    {code:'W5',startDay:27,endDay:30,startDate:'2026-11-27',endDate:'2026-11-30'},
  ]
  const w5Row={monthKey:'2026-11',week:'W5'}
  assert.deepEqual(resolveMonthlyPlanDateRange(w5Row,customWeeks),{start:'2026-11-27',end:'2026-11-30'})
  assert.equal(isDateWithinMonthlyRange('2026-11-26',w5Row,customWeeks),false)
  assert.equal(isDateWithinMonthlyRange('2026-11-28',w5Row,customWeeks),true)

  assert.deepEqual(
    intersectMonthlyDateRanges([
      {start:'2026-11-01',end:'2026-11-15'},
      {start:'2026-11-10',end:'2026-11-20'},
    ]),
    {start:'2026-11-10',end:'2026-11-15'},
  )
  assert.equal(
    intersectMonthlyDateRanges([
      {start:'2026-11-01',end:'2026-11-07'},
      {start:'2026-11-08',end:'2026-11-15'},
    ]),
    null,
  )
})

test('DailyPlanWebEntryPanel and DailyWoSmartSearch enforce Monthly Plan Week date range',()=>{
  assert.ok((entry.match(/startDate:planText\(r\.startDate\),endDate:planText\(r\.endDate\)/g)||[]).length>=4)
  assert.match(entry,/const selectableMonthly=useMemo\(\(\)=>openMonthly\.filter\(row=>monthlyInDailyRange\(row,state\.date\)\)/)
  assert.match(entry,/if\(!monthlyInDailyRange\(monthlyRow,state\.date\)\)/)
  assert.match(entry,/if\(matched&&!monthlyInDailyRange\(matched,state\.date\)\)/)
  assert.match(entry,/const outOfRangePid=info\.pids\.find\(p=>info\.work\.sourceType==='MONTHLY'&&p\.selected&&!monthlyInDailyRange\(p\.selected,state\.date\)\)/)
  assert.match(entry,/daily-range-scope-badge/)
  assert.match(entry,/daily-range-review-alert/)
  assert.match(picker,/outOfRangeCount>0/)
  assert.match(picker,/di luar rentang tanggal Monthly Plan/)
  const css=read('src/daily-actual-plan-modern.css')
  assert.doesNotMatch(css,/@media\s*\(\s*max-width:/)
  assert.match(css,/\.daily-range-scope-badge/)
  assert.match(css,/\.daily-range-error-chip/)
  assert.match(css,/\.daily-range-scope-badge\s*\{[\s\S]*width:\s*auto\s*!important;[\s\S]*height:\s*auto\s*!important;/)
  assert.match(entry,/<div className="daily-range-scope-badge"/)
  assert.doesNotMatch(entry,/<span className="daily-range-scope-badge"/)
  assert.match(entry,/no-inline-date/)

  const mobileCss=read('src/ui-mobile.css')
  assert.doesNotMatch(mobileCss,/@media[^{]*min-width:/)
  assert.match(mobileCss,/\.daily-schedule-grid\.no-inline-date/)
  assert.match(mobileCss,/\.daily-activity-combobox\s*>\s*input/)

  const labelMatch=entry.match(/function monthlyOptionLabel\(row:Monthly\)\{[\s\S]*?\n\}/)
  assert.ok(labelMatch,'monthlyOptionLabel must exist')
  assert.doesNotMatch(labelMatch[0],/planLineId|monthKey|week/)
  assert.match(labelMatch[0],/row\.woNumber/)
  assert.match(labelMatch[0],/row\.pid/)

  const prdCss=read('src/prd-tokens.css')
  assert.doesNotMatch(prdCss,/@media\s*\(\s*max-width:/)
  assert.match(prdCss,/\.ux-glass-option\s*\{[\s\S]*flex:\s*0\s+0\s+auto;/)
})

