import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const readRepo = rel => readFileSync(new URL('../' + rel, import.meta.url), 'utf8')

test('Monthly Plan per Periode defaults to compact essential view with global and per-card hide/show toggles', () => {
  const list = readRepo('src/MonthlyPlanListPanel.tsx')
  assert.match(list, /qc_monthly_period_show_details_v1/)
  assert.match(list, /useState<'paddock'\|'activity'\|'wo'\|'recent'>\('paddock'\)/)
  assert.match(list, /Ringkas \(Sembunyikan Detail\)/)
  assert.match(list, /Lengkap \(Tampilkan Detail\)/)
  assert.match(list, /monthly-card-pid-pill/)
  assert.match(list, /monthly-card-activity-title/)
  assert.match(list, /monthly-card-wo-pill/)
  assert.match(list, /monthly-card-wk-pill/)
  assert.match(list, /monthly-detail-toggle-btn/)
  assert.match(list, /monthly-card-detail-drawer/)
  assert.match(list, /Material &amp; Dosis/)
  assert.match(list, /materialsPreview/)
  assert.match(list, /componentsSnapshot/)
  assert.match(list, /Sembunyikan ▴/)
  assert.match(list, /Detail ▾/)
})

test('Monthly Plan compact view CSS overrides legacy 3-column grid and keeps mobile breakpoints isolated', () => {
  const css = readRepo('src/monthly-plan-modern.css')
  assert.match(css, /\.monthly-period-card\s*\{[\s\S]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s*!important/)
  assert.match(css, /\.monthly-period-viewbar\b/)
  assert.match(css, /\.monthly-card-detail-drawer\b/)
  assert.match(css, /\.monthly-card-pid-pill\b/)
  assert.doesNotMatch(css, /@media\s*\(\s*max-width:/, 'monthly-plan-modern.css must keep mobile media queries in ui-mobile.css')

  const mobile = readRepo('src/ui-mobile.css')
  assert.match(mobile, /\.monthly-plan-workspace \.monthly-period-viewbar/)
  assert.match(mobile, /\.monthly-plan-workspace \.monthly-card-summary-row/)
  assert.match(mobile, /\.monthly-plan-workspace \.monthly-top-command-bar/)
  assert.match(mobile, /\.monthly-plan-workspace \.monthly-kpi-panel \.monthly-kpi-strip[\s\S]*repeat\(4,\s*minmax\(0,\s*1fr\)\)/)

  const ws = readRepo('src/MonthlyPlanWorkspace.tsx')
  assert.match(ws, /monthly-top-command-bar/)
  assert.match(ws, /monthly-top-period-controls/)
  assert.match(ws, /monthly-info-btn/)
  assert.match(ws, /onSummaryChange=\{handlePlanSummaryChange\}/)

  const list = readRepo('src/MonthlyPlanListPanel.tsx')
  assert.match(list, /monthly-kpi-panel/)
  assert.match(list, /monthly-activity-toggle-btn/)
  assert.match(list, /useState\(false\)/)
  assert.match(list, /monthly-unified-toolbar/)
  assert.match(list, /monthly-kpi-card is-actual/)

  assert.match(css, /\.monthly-top-command-bar\b/)
  assert.match(css, /\.monthly-kpi-panel\s+\.monthly-kpi-card\s*\{[\s\S]*border:\s*1px\s+solid/)
})
