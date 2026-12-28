import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  BBM_DEFAULT_COLUMNS,
  formatBbmWhatsappText,
  snapshotPriceOnFinalize,
  validateBbmRequest,
} from '../src/bbmModel.mjs'

test('index.html is valid unescaped HTML mounting /src/main.tsx with zero external CDN egress', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
  assert.match(html, /^<!doctype html>/i)
  assert.doesNotMatch(html, /&lt;!doctype|&lt;script/i)
  assert.doesNotMatch(html, /fonts\.googleapis\.com|fonts\.gstatic\.com/i)
  assert.match(html, /<div id="root"><\/div>/)
  assert.match(html, /<script type="module" src="\/src\/main\.tsx"><\/script>/)
})

test('UiEnhancers avoids innerHTML template interpolation XSS and never reparents React select nodes', () => {
  const src = readFileSync(new URL('../src/UiEnhancers.tsx', import.meta.url), 'utf8')
  // Only clearing an empty calendar card container is allowed; no interpolated innerHTML templates.
  const innerHtmlLines = src
    .split('\n')
    .map((line, i) => ({ line: line.trim(), num: i + 1 }))
    .filter(({ line }) => /\.innerHTML\s*=/.test(line))
  assert.deepEqual(
    innerHtmlLines.map(x => x.line),
    ["card.innerHTML = ''"],
    'UiEnhancers must not inject interpolated strings via innerHTML',
  )
  // Must not move React-managed <select> into a wrapper node (causes React removeChild NotFoundError).
  assert.doesNotMatch(src, /host\.appendChild\(sel\)/)
  assert.doesNotMatch(src, /sel\.parentNode\.insertBefore\(host,\s*sel\)/)
  assert.match(src, /sel\.insertAdjacentElement\('afterend',\s*trigger\)/)
  assert.match(src, /cleanupDetachedGlassDropdowns/)
})

test('bbmModel supports both new per-unit lokasi and existing keterangan/catatan/outside-paddock rules', () => {
  const keys = BBM_DEFAULT_COLUMNS.map(c => c.key)
  assert.ok(keys.includes('lokasi'), 'per-unit lokasi column must exist')
  assert.ok(keys.includes('keterangan'), 'existing keterangan column must be preserved')

  const perUnitValid = validateBbmRequest(
    {
      tanggal: '2026-08-12',
      kode_paddock: '',
      lokasi_lain: '',
      pengisian_luar: false,
      items: [
        { kode_unit: 'TR-01', lokasi: 'A101', pengisian_luar: false, liter_diminta: 40, liter_aktual: 0 },
        { kode_unit: 'EX-02', lokasi: 'SPBU Merauke', pengisian_luar: true, liter_diminta: 80, liter_aktual: 75 },
      ],
    },
    15000,
  )
  assert.equal(perUnitValid.ok, true)

  const shortOutsideItem = validateBbmRequest(
    {
      tanggal: '2026-08-12',
      kode_paddock: '',
      lokasi_lain: '',
      pengisian_luar: false,
      items: [{ kode_unit: 'EX-02', lokasi: 'X', pengisian_luar: true, liter_diminta: 50, liter_aktual: 0 }],
    },
    15000,
  )
  assert.equal(shortOutsideItem.ok, false)

  const finalized = snapshotPriceOnFinalize(
    {
      id_permintaan: 'bbm_mix',
      tanggal: '2026-08-12',
      kode_paddock: '',
      lokasi_lain: '',
      pengisian_luar: false,
      username: 'operator_b',
      status: 'draft',
      catatan: 'Shift pagi',
      items: [
        {
          id_item: 'i1',
          kode_unit: 'EX-02',
          lokasi: 'SPBU Merauke',
          pengisian_luar: true,
          jam: '08:00',
          liter_diminta: 80,
          liter_aktual: 75,
          keterangan: 'Solar cadangan',
        },
      ],
    },
    15000,
  )

  const fullWa = formatBbmWhatsappText(finalized, keys)
  assert.match(fullWa, /SPBU Merauke \(Pengisian Luar\)/)
  assert.match(fullWa, /Ket: Solar cadangan/)
  assert.match(fullWa, /Catatan: Shift pagi/)
  assert.match(fullWa, /Harga BBM:/)

  // When harga_saat_itu and biaya are hidden, neither appears in WA output
  const noCostWa = formatBbmWhatsappText(finalized, ['kode_unit', 'lokasi', 'liter_aktual'])
  assert.doesNotMatch(noCostWa, /Harga BBM:/)
  assert.doesNotMatch(noCostWa, /Total Biaya:/)
})

test('MasterActivityWorkspace ResourceExportImportPanel aligns doc IDs, Firestore permissions, writeBatch, and import_batch audit', () => {
  const src = readFileSync(new URL('../src/MasterActivityWorkspace.tsx', import.meta.url), 'utf8')
  assert.match(src, /import \{ unitDocId \} from '\.\/resourceMasterImport'/)
  assert.match(src, /import \{ logExcelExchangeAudit \} from '\.\/excelExchange'/)
  assert.match(src, /function canWriteOperationalUnitResource\(/)
  assert.match(src, /canEditAccess\(user,\s*'data_master_activity_resources'\)/)
  assert.match(src, /canEditAccess\(user,\s*'data_unit_dispatch'\)/)
  assert.match(src, /writeBatch\(firestoreDb\)/)
  assert.match(src, /unitDocId\(/)
})

test('prd-tokens.css eliminates duplicate sidebar/reduced-motion blocks and preserves high-contrast coverage', () => {
  const css = readFileSync(new URL('../src/prd-tokens.css', import.meta.url), 'utf8')
  // Only one @media (prefers-reduced-motion: reduce) block in prd-tokens.css
  const reducedMotionCount = (css.match(/@media\s*\(prefers-reduced-motion:\s*reduce\)/g) || []).length
  assert.equal(reducedMotionCount, 1)
  // Base sidebar rules belong canonically in native-sidebar.css, not duplicated in prd-tokens.css
  assert.doesNotMatch(css, /^\.qc-sidebar-shell\s*\{/m)
  assert.doesNotMatch(css, /^\.qc-sidebar\s*\{/m)
  assert.doesNotMatch(css, /^\.qc-side-item\.active\s*\{/m)
  // High-contrast mode covers sidebar and new glass/KPI/org cards
  assert.match(css, /html\[data-contrast="high"\]\s+\.qc-sidebar\s*\{/)
  assert.match(css, /html\[data-contrast="high"\]\s+\.ux-glass-trigger/)
  assert.match(css, /html\[data-contrast="high"\]\s+\.ud-kpi-card/)
  assert.match(css, /html\[data-contrast="high"\]\s+\.org-card/)
  // Mobile max-width breakpoints live in src/ui-mobile.css, not scattered in prd-tokens.css
  assert.doesNotMatch(css, /@media\s*\(\s*max-width:/)
})

test('Desktop Web and Smartphone UI layers are strictly separated in both CSS and runtime enhancers with zero forced reflow', () => {
  const mainTsx = readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8')
  assert.match(mainTsx, /import '\.\/ui-desktop\.css'/)
  assert.match(mainTsx, /import '\.\/ui-mobile\.css'/)

  const desktopCss = readFileSync(new URL('../src/ui-desktop.css', import.meta.url), 'utf8')
  const mobileCss = readFileSync(new URL('../src/ui-mobile.css', import.meta.url), 'utf8')
  assert.match(desktopCss, /@media\s*\(min-width:\s*800px\)/)
  assert.doesNotMatch(desktopCss, /@media[^{]*max-width:/, 'ui-desktop.css must not contain smartphone max-width media queries')
  assert.match(mobileCss, /@media\s*\(max-width:\s*799px\)/)
  assert.doesNotMatch(mobileCss, /@media[^{]*min-width:/, 'ui-mobile.css must not contain desktop min-width media queries')

  const orchestrator = readFileSync(new URL('../src/UiEnhancers.tsx', import.meta.url), 'utf8')
  const desktopTs = readFileSync(new URL('../src/uiEnhancersDesktop.ts', import.meta.url), 'utf8')
  const mobileTs = readFileSync(new URL('../src/uiEnhancersMobile.ts', import.meta.url), 'utf8')
  const viewportTs = readFileSync(new URL('../src/uiViewport.ts', import.meta.url), 'utf8')

  assert.match(viewportTs, /SMARTPHONE_MAX_WIDTH\s*=\s*799/)
  assert.match(viewportTs, /DESKTOP_MIN_WIDTH\s*=\s*800/)
  assert.match(orchestrator, /syncDocumentDeviceAttributes/)
  assert.match(orchestrator, /attachDesktopSpotlights/)
  assert.match(orchestrator, /attachMobileEnhancers/)
  // Zero synchronous forced reflow in UiEnhancers.tsx
  assert.doesNotMatch(orchestrator, /offsetWidth/, 'UiEnhancers must not force synchronous layout reflow via offsetWidth')
  // pointermove spotlight must be strictly isolated to desktop enhancer, never in shared/mobile files
  assert.doesNotMatch(orchestrator, /addEventListener\(['"]pointermove['"]/)
  assert.doesNotMatch(mobileTs, /pointermove/)
  assert.match(desktopTs, /hasFineHoverPointer\(\)/)
  assert.match(desktopTs, /requestAnimationFrame\(/)
  // Observer paused during scan to avoid self-trigger loops
  assert.match(orchestrator, /observer\.disconnect\(\)/)
})

test('CSS cascade order prevents lazy-chunk styles from overriding prd-tokens/ui-desktop/ui-mobile and harmonizes inner menus', () => {
  const mainTsx = readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8')
  const prdIdx = mainTsx.indexOf("import './prd-tokens.css'")
  const desktopIdx = mainTsx.indexOf("import './ui-desktop.css'")
  const mobileIdx = mainTsx.indexOf("import './ui-mobile.css'")
  assert.ok(prdIdx > 0 && desktopIdx > prdIdx && mobileIdx > desktopIdx, 'prd-tokens -> ui-desktop -> ui-mobile must be loaded strictly last')

  const moduleStyles = [
    './bkm.css',
    './daily-wo-layout.css',
    './plan-input-scene.css',
    './activity-catalog-smartsearch.css',
    './qc-wo-smartsearch.css',
    './qc-multi-paddock.css',
    './cultivator-form.css',
    './components/soft-delete-restore.css',
    './portal-home.css',
    './native-sidebar.css',
    './native-users-access.css',
    './activity-logs.css',
  ]
  for (const sheet of moduleStyles) {
    const idx = mainTsx.indexOf(`import '${sheet}'`)
    assert.ok(idx > 0 && idx < prdIdx, `${sheet} must be imported before prd-tokens.css in src/main.tsx`)
  }
  assert.match(mainTsx, /syncDocumentDeviceAttributes\(\)/)

  const css = readFileSync(new URL('../src/prd-tokens.css', import.meta.url), 'utf8')
  assert.match(css, /\.ua-workspace button\.ua-stat-card/)
  assert.match(css, /\.ua-workspace button\.ua-info-btn/)
  assert.match(css, /\.ua-workspace button\.ux-glass-trigger/)
  assert.match(css, /\.qc-form-shell \.unit-card/)
  assert.match(css, /\.qc-form-shell \.unit-tab\.active/)
  assert.match(css, /\.dashboard-hero\.compact-hero/)
  assert.match(css, /\.plan-calendar-recap\s*\{[^}]*--cal-blue:\s*var\(--color-primary/)
  assert.match(css, /@keyframes prdViewReveal/)
})

test('Form QC modern UI/UX layer preserves Desktop vs Smartphone isolation and interactive widgets', () => {
  const mainTsx = readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8')
  const prdIdx = mainTsx.indexOf("import './prd-tokens.css'")
  const qcModIdx = mainTsx.indexOf("import './qc-form-modern.css'")
  const desktopIdx = mainTsx.indexOf("import './ui-desktop.css'")
  const mobileIdx = mainTsx.indexOf("import './ui-mobile.css'")
  assert.ok(qcModIdx > prdIdx && qcModIdx < desktopIdx && desktopIdx < mobileIdx, 'qc-form-modern.css must sit between prd-tokens.css and ui-desktop.css/ui-mobile.css')

  const qcCss = readFileSync(new URL('../src/qc-form-modern.css', import.meta.url), 'utf8')
  assert.doesNotMatch(qcCss, /@media\s*\(\s*max-width:/, 'qc-form-modern.css must keep smartphone breakpoints in ui-mobile.css')
  assert.match(qcCss, /html\[data-contrast="high"\]\s+\.qc-form-shell\s+\.session-summary/)

  const spray = readFileSync(new URL('../src/SprayForm.tsx', import.meta.url), 'utf8')
  const fert = readFileSync(new URL('../src/FertilizerForm.tsx', import.meta.url), 'utf8')
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8')
  const dash = readFileSync(new URL('../src/OperationalDashboard.tsx', import.meta.url), 'utf8')
  assert.match(spray, /qc-section-jump-bar/)
  assert.match(fert, /qc-section-jump-bar/)
  assert.match(app, /qc-records-kpi-strip/)
  assert.match(app, /qc-type-pill/)
  assert.match(dash, /qc-trend-stage/)
  assert.match(dash, /qc-trend-readout/)

  // Unified Bounce Glass UX on Form QC selects & datalist inputs + compact checkboxes/choice pills
  const enhancers = readFileSync(new URL('../src/UiEnhancers.tsx', import.meta.url), 'utf8')
  assert.match(enhancers, /\.qc-form-shell select/)
  assert.match(enhancers, /\.cultivator-form select/)
  assert.match(enhancers, /\.qc-records-page select/)
  assert.match(enhancers, /\.qc-settings-page select/)
  assert.match(enhancers, /function enhanceGlassDatalistInputs\(/)
  assert.match(qcCss, /\.qc-form-shell input\[type="checkbox"\]/)
  assert.match(qcCss, /width:\s*15px\s*!important/)
  assert.match(qcCss, /\.qc-form-shell \.choice-group button/)
})

test('Monthly Plan modern UI/UX layer adds dedicated sub-menus, preserves Desktop/Smartphone isolation, and applies Liquid Glass UX', () => {
  const mainTsx = readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8')
  const qcModIdx = mainTsx.indexOf("import './qc-form-modern.css'")
  const monthlyModIdx = mainTsx.indexOf("import './monthly-plan-modern.css'")
  const desktopIdx = mainTsx.indexOf("import './ui-desktop.css'")
  const mobileIdx = mainTsx.indexOf("import './ui-mobile.css'")
  assert.ok(
    monthlyModIdx > qcModIdx && monthlyModIdx < desktopIdx && desktopIdx < mobileIdx,
    'monthly-plan-modern.css must sit between qc-form-modern.css and ui-desktop.css/ui-mobile.css',
  )

  const monthlyCss = readFileSync(new URL('../src/monthly-plan-modern.css', import.meta.url), 'utf8')
  assert.doesNotMatch(monthlyCss, /@media\s*\(\s*max-width:/, 'monthly-plan-modern.css must keep smartphone breakpoints in ui-mobile.css')
  assert.match(monthlyCss, /html\[data-contrast="high"\]\s+\.monthly-plan-workspace/)
  assert.match(monthlyCss, /\.monthly-plan-workspace input\[type="checkbox"\]/)
  assert.match(monthlyCss, /\.monthly-icon-action/)

  const workspace = readFileSync(new URL('../src/MonthlyPlanWorkspace.tsx', import.meta.url), 'utf8')
  assert.match(workspace, /monthly-plan-workspace/)
  assert.match(workspace, /Plan per Periode/)
  assert.match(workspace, /Tambah Pekerjaan/)
  assert.match(workspace, /Update \/ Import Excel/)
  assert.match(workspace, /Sinkron Master/)
  assert.match(workspace, /Laporan PDF/)
  assert.match(workspace, /<MonthlyPlanPdfReport/)

  const list = readFileSync(new URL('../src/MonthlyPlanListPanel.tsx', import.meta.url), 'utf8')
  const compactSlice = list.slice(list.indexOf('if(compact)return <section className="monthly-period-list">'), list.indexOf('return <section>\n    <div className="section-head">'))
  assert.match(compactSlice, /MONTHLY PLAN · PLAN PER PERIODE/)
  assert.doesNotMatch(compactSlice, /<ExcelExportMenu/)
  assert.doesNotMatch(compactSlice, /monthly-excel-trigger/)
  assert.doesNotMatch(compactSlice, /Laporan PDF/)
  assert.doesNotMatch(compactSlice, /Tambah Pekerjaan/)

  const imp = readFileSync(new URL('../src/MonthlyPlanImportPanel.tsx', import.meta.url), 'utf8')
  assert.match(imp, /<ExcelExportMenu/)
  assert.match(imp, /SCHEMA_MONTHLY_PLAN/)
  assert.match(imp, /monthly-excel-trigger/)
  assert.match(imp, /monthly-import-exchange-card/)

  const entry = readFileSync(new URL('../src/MonthlyPlanWebEntryPanel.tsx', import.meta.url), 'utf8')
  assert.match(entry, /MONTHLY PLAN · BATCH INPUT/)
  assert.match(entry, /monthly-work-num-badge/)
  assert.doesNotMatch(entry, /Estate/)

  const enhancers = readFileSync(new URL('../src/UiEnhancers.tsx', import.meta.url), 'utf8')
  assert.match(enhancers, /select\.closest\('\.monthly-plan-workspace/)
  assert.match(enhancers, /\.monthly-plan-workspace select/)
  assert.match(enhancers, /\.monthly-plan-workspace input\[list\]/)

  const excelMenu = readFileSync(new URL('../src/components/ExcelExportMenu.tsx', import.meta.url), 'utf8')
  assert.match(excelMenu, /className="excel-export-menu"/)
  assert.match(excelMenu, /excel-menu-btn--export ux-bounce-glass/)
  assert.match(excelMenu, /excel-menu-btn--import ux-bounce-glass/)
  assert.match(excelMenu, /className="excel-menu-icon"/)
  const prdCss = readFileSync(new URL('../src/prd-tokens.css', import.meta.url), 'utf8')
  assert.match(prdCss, /html\[data-contrast="high"\] \.excel-export-menu button/)
  assert.match(prdCss, /\.excel-export-menu button\.excel-menu-btn--import/)
})

test('Daily Plan and Actual Plan modern UI/UX layer provides 4 sub-menus, Shift 1/2 Liquid Glass, and Desktop/Smartphone isolation', () => {
  const mainTsx = readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8')
  const monthlyModIdx = mainTsx.indexOf("import './monthly-plan-modern.css'")
  const dailyModIdx = mainTsx.indexOf("import './daily-actual-plan-modern.css'")
  const desktopIdx = mainTsx.indexOf("import './ui-desktop.css'")
  const mobileIdx = mainTsx.indexOf("import './ui-mobile.css'")
  assert.ok(
    dailyModIdx > monthlyModIdx && dailyModIdx < desktopIdx && desktopIdx < mobileIdx,
    'daily-actual-plan-modern.css must sit between monthly-plan-modern.css and ui-desktop.css/ui-mobile.css',
  )

  const css = readFileSync(new URL('../src/daily-actual-plan-modern.css', import.meta.url), 'utf8')
  assert.doesNotMatch(css, /@media\s*\(\s*max-width:/, 'daily-actual-plan-modern.css must keep smartphone breakpoints in ui-mobile.css')
  assert.match(css, /\.plan-scene\[data-plan-scene="2"\]/)
  assert.match(css, /\.ux-glass-menu\.is-dark-scene/)
  assert.match(css, /html\[data-contrast="high"\]/)
  assert.match(css, /width:\s*15px\s*!important/)
  assert.match(css, /width:\s*32px\s*!important/)
  assert.match(css, /\.plan-scene\[data-plan-scene="2"\]\s+\.daily-form-group\b/)
  assert.match(css, /\.plan-scene\[data-plan-scene="2"\]\s+\.activity-smartsearch-option\.focused\b/)
  assert.match(css, /\.plan-scene\[data-plan-scene="2"\]\s+\.yin-refresh-button\b/)
  assert.match(css, /\.plan-scene\[data-plan-scene="2"\]\s+\.daily-saved-select\b/)
  assert.match(css, /\.plan-scene\s+\.daily-saved-group-actions\b/)
  assert.match(css, /\.plan-scene\s+\.daily-draft-summary\s*\{[\s\S]*gap:\s*10px\s*!important/)
  assert.match(css, /\.plan-scene\[data-plan-scene="2"\]\s+\.daily-draft-summary\s*>\s*div\s*\{/)

  const dailyWs = readFileSync(new URL('../src/DailyPlanWorkspace.tsx', import.meta.url), 'utf8')
  assert.match(dailyWs, /daily-plan-workspace/)
  assert.match(dailyWs, /Daily per Tanggal/)
  assert.match(dailyWs, /Input Daily/)
  assert.match(dailyWs, /Periksa Hasil Plan/)
  assert.match(dailyWs, /Update \/ Import Excel/)

  const actualWs = readFileSync(new URL('../src/ActualPlanWorkspace.tsx', import.meta.url), 'utf8')
  assert.match(actualWs, /actual-plan-workspace/)
  assert.match(actualWs, /Actual per Tanggal/)
  assert.match(actualWs, /Input Actual Plan/)
  assert.match(actualWs, /Periksa Hasil Actual/)
  assert.match(actualWs, /Update \/ Import Excel/)

  const dailyList = readFileSync(new URL('../src/DailyPlanListPanel.tsx', import.meta.url), 'utf8')
  assert.match(dailyList, /DAILY PLAN · DAILY PER TANGGAL/)
  assert.doesNotMatch(dailyList, /<ExcelExportMenu/)
  assert.match(dailyList, /Share ke WA/)
  assert.match(dailyList, /Share Shift/)
  assert.match(dailyList, /https:\/\/wa\.me\/\?text=/)
  assert.match(dailyList, /daily-wa-share-btn/)

  const dailyImp = readFileSync(new URL('../src/DailyPlanImportPanel.tsx', import.meta.url), 'utf8')
  assert.match(dailyImp, /<ExcelExportMenu/)
  assert.match(dailyImp, /<PlanPeriodExcelExport kind="daily"/)
  assert.match(dailyImp, /SCHEMA_DAILY_PLAN/)

  const actualList = readFileSync(new URL('../src/ActualPlanListPanel.tsx', import.meta.url), 'utf8')
  const actualCompactSlice = actualList.slice(actualList.indexOf('if(compact)return <section className="actual-period-saved">'), actualList.indexOf('return <section><div className="section-head">'))
  assert.match(actualCompactSlice, /ACTUAL PLAN · ACTUAL PER TANGGAL/)
  assert.doesNotMatch(actualCompactSlice, /<ExcelExportMenu/)

  const actualImp = readFileSync(new URL('../src/ActualPlanImportPanel.tsx', import.meta.url), 'utf8')
  assert.match(actualImp, /<ExcelExportMenu/)
  assert.match(actualImp, /<PlanPeriodExcelExport kind="actual"/)
  assert.match(actualImp, /SCHEMA_ACTUAL_PLAN/)

  const enhancers = readFileSync(new URL('../src/UiEnhancers.tsx', import.meta.url), 'utf8')
  assert.match(enhancers, /\.daily-plan-workspace select/)
  assert.match(enhancers, /\.actual-plan-workspace select/)
  assert.match(enhancers, /\.daily-plan-workspace input\[list\]/)
  assert.match(enhancers, /\.actual-plan-workspace input\[list\]/)
  assert.match(enhancers, /is-dark-scene/)
})

test('Rekap BKM modern UI/UX layer preserves Desktop/Smartphone isolation, Liquid Glass controls, compact checkboxes, (i) popover, and Actual badge', () => {
  const mainTsx = readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8')
  const mwModIdx = mainTsx.indexOf("import './material-withdrawal-modern.css'")
  const bkmModIdx = mainTsx.indexOf("import './bkm-modern.css'")
  const desktopIdx = mainTsx.indexOf("import './ui-desktop.css'")
  const mobileIdx = mainTsx.indexOf("import './ui-mobile.css'")
  assert.ok(
    bkmModIdx > mwModIdx && bkmModIdx < desktopIdx && desktopIdx < mobileIdx,
    'bkm-modern.css must sit after material-withdrawal-modern.css and strictly before ui-desktop.css/ui-mobile.css',
  )

  const bkmCss = readFileSync(new URL('../src/bkm-modern.css', import.meta.url), 'utf8')
  assert.doesNotMatch(bkmCss, /@media\s*\(\s*max-width:/, 'bkm-modern.css must keep smartphone breakpoints in ui-mobile.css')
  assert.match(bkmCss, /html\[data-contrast="high"\]\s+\.bkm-modern-head/)
  assert.match(bkmCss, /\.bkm-workspace input\[type="checkbox"\][\s\S]*width:\s*15px\s*!important/)
  assert.match(bkmCss, /\.bkm-workspace \.bkm-sub-tabs\.prd-page-tabs/)
  assert.match(bkmCss, /\.bkm-kpi-strip\b/)

  const desktopCss = readFileSync(new URL('../src/ui-desktop.css', import.meta.url), 'utf8')
  const mobileCss = readFileSync(new URL('../src/ui-mobile.css', import.meta.url), 'utf8')
  assert.match(desktopCss, /\.bkm-workspace \.bkm-header-fields/)
  assert.match(desktopCss, /\.bkm-workspace \.bkm-kpi-strip/)
  assert.match(mobileCss, /\.bkm-workspace \.bkm-header-fields/)
  assert.match(mobileCss, /\.bkm-workspace \.bkm-kpi-strip/)
  assert.match(mobileCss, /\.bkm-workspace \.bkm-sub-tabs\.prd-page-tabs/)
  assert.match(mobileCss, /\.bkm-workspace input\[type="checkbox"\]/)

  const bkmWs = readFileSync(new URL('../src/BkmWorkspace.tsx', import.meta.url), 'utf8')
  assert.match(bkmWs, /bkm-modern-head/)
  assert.match(bkmWs, /bkm-sub-tabs prd-page-tabs/)
  assert.match(bkmWs, /bkm-kpi-strip/)
  assert.match(bkmWs, /className="ua-info-btn ux-bounce-glass"/)
  assert.match(bkmWs, /aria-label="Petunjuk Rekap BKM"/)
  assert.match(bkmWs, /Preview PDF/)
  assert.match(bkmWs, /className="bkm-data-panel"/)
  assert.match(bkmWs, /className="bkm-pdf-check-pill"/)
  assert.doesNotMatch(bkmWs, /<Checkbox\b/)

  const enhancers = readFileSync(new URL('../src/UiEnhancers.tsx', import.meta.url), 'utf8')
  const desktopTs = readFileSync(new URL('../src/uiEnhancersDesktop.ts', import.meta.url), 'utf8')
  assert.match(enhancers, /\.bkm-workspace select/)
  assert.match(enhancers, /\.bkm-workspace input\[list\]/)
  assert.match(enhancers, /\.bkm-workspace \.prd-page-tab/)
  assert.match(desktopTs, /\.bkm-workspace \.prd-page-tab/)
  assert.match(desktopTs, /\.bkm-workspace \.bkm-kpi-card/)

  const actualList = readFileSync(new URL('../src/ActualPlanListPanel.tsx', import.meta.url), 'utf8')
  const dailyCss = readFileSync(new URL('../src/daily-actual-plan-modern.css', import.meta.url), 'utf8')
  assert.match(actualList, /plan-status--bkm/)
  assert.match(dailyCss, /\.plan-status\.plan-status--bkm/)
})





