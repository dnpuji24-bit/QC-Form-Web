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

test('Reports Summary, Monthly Plan PDF, and Sinkron Master enforce mobile grid containment and semantic layout', () => {
  const modernCss = readRepo('src/monthly-plan-modern.css')
  assert.match(modernCss, /\.monthly-plan-workspace\s*\{[\s\S]*grid-template-columns:\s*minmax\(0,\s*1fr\)/)
  assert.match(modernCss, /\.monthly-pdf-panel\s*\{/)
  assert.match(modernCss, /\.monthly-pdf-week-table\s*\{/)
  assert.match(modernCss, /\.monthly-sync-panel\b/)
  assert.doesNotMatch(modernCss, /@media\s*\(\s*max-width:/, 'monthly-plan-modern.css must remain free of mobile max-width media queries')

  const fieldCss = readRepo('src/field-ui.css')
  assert.match(fieldCss, /\.plan-summary-dashboard\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/)
  assert.match(fieldCss, /\.summary-wide-table\s*\{[^}]*min-width:\s*0/)

  const prdCss = readRepo('src/prd-tokens.css')
  assert.match(prdCss, /\.prd-reports-workspace\s*\{[\s\S]*grid-template-columns:\s*minmax\(0,\s*1fr\)/)

  const stylesCss = readRepo('src/styles.css')
  assert.match(stylesCss, /\.ui-view-transition\s*\{[\s\S]*max-width:\s*100%/)

  const pdfJsx = readRepo('src/MonthlyPlanPdfReport.tsx')
  assert.match(pdfJsx, /id="monthly-plan-pdf-report"/)
  assert.match(pdfJsx, /monthly-pdf-controls/)
  assert.match(pdfJsx, /monthly-pdf-field/)
  assert.match(pdfJsx, /monthly-pdf-kpi-grid/)
  assert.match(pdfJsx, /monthly-pdf-week-table/)
  assert.match(pdfJsx, /monthly-pdf-material-table/)
  assert.match(pdfJsx, /monthly-pdf-footer/)

  const syncJsx = readRepo('src/MonthlyPlanMasterSyncPanel.tsx')
  assert.match(syncJsx, /monthly-sync-pending-table/)
  assert.match(syncJsx, /monthly-sync-diff-table/)

  const mobileCss = readRepo('src/ui-mobile.css')
  assert.match(mobileCss, /\.monthly-pdf-panel\s*\{/)
  assert.match(mobileCss, /\.monthly-pdf-panel\s+\.monthly-pdf-week-table\s*\{/)
  assert.match(mobileCss, /\.monthly-sync-panel\s+\.monthly-kpi-strip/)
  assert.match(mobileCss, /\.prd-reports-period-bar\s*\{/)
  assert.match(mobileCss, /\.plan-summary-dashboard\s*\{/)
  assert.match(mobileCss, /\.plan-summary-dashboard\s+\.panel\s*\{[\s\S]*padding:\s*8px\s+9px[\s\S]*margin-top:\s*0/)
  assert.match(mobileCss, /\.plan-summary-dashboard\s+\.mp-metric-strip\s*\{[\s\S]*repeat\(4,\s*minmax\(0,\s*1fr\)\)/)
  assert.match(mobileCss, /\.plan-summary-dashboard\s+\.summary-activity-pie-legend-row\s*\{/)
  assert.match(mobileCss, /\.plan-summary-dashboard\s+\.premium-filter-field\s+\.ux-glass-trigger/)
  assert.match(mobileCss, /\.monthly-pdf-panel\s+\.monthly-pdf-controls\s*\{\s*grid-template-columns:\s*1fr;/)
})

test('Monthly Plan mobile command bar and shared PageTabs allow horizontal swipe to reach Laporan PDF and Week', () => {
  const mobileCss = readRepo('src/ui-mobile.css')
  assert.doesNotMatch(mobileCss, /@media[^{]*min-width:/)
  assert.match(mobileCss, /\.monthly-plan-workspace \.monthly-top-command-bar\s*\{[\s\S]*display:\s*grid;[\s\S]*grid-template-columns:\s*minmax\(0,\s*1fr\);/)
  assert.match(mobileCss, /\.monthly-plan-workspace \.monthly-top-command-bar \.monthly-sub-tabs\.prd-page-tabs\s*\{[\s\S]*overflow-x:\s*auto\s*!important;[\s\S]*touch-action:\s*pan-x pan-y;/)
  assert.match(mobileCss, /\.monthly-plan-workspace \.monthly-top-period-controls \.yin-refresh-button > span\s*\{\s*display:\s*none;\s*\}/)

  const pageTabs = readRepo('src/components/PageTabs.tsx')
  assert.match(pageTabs, /list\.scrollTo\(/)

  const dailyCss = readRepo('src/daily-actual-plan-modern.css')
  assert.doesNotMatch(dailyCss, /@media\s*\(\s*max-width:/)
  assert.match(dailyCss, /\.daily-plan-workspace,\s*\.actual-plan-workspace\s*\{[\s\S]*grid-template-columns:\s*minmax\(0,\s*1fr\);/)

  const prdCss = readRepo('src/prd-tokens.css')
  assert.match(prdCss, /\.prd-page-tabs\s*\{[\s\S]*max-width:\s*100%;[\s\S]*min-width:\s*0;[\s\S]*overflow-y:\s*hidden;/)
})


