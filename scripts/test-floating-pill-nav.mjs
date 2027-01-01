import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const readRepo = rel => readFileSync(new URL('../' + rel, import.meta.url), 'utf8')

test('Desktop keeps classic left sidebar while Mobile switches to floating pill navigation with animated dropdowns', () => {
  const portal = readRepo('src/NativeSidebarPortal.tsx')
  assert.match(portal, /import \{ SMARTPHONE_MEDIA_QUERY, isSmartphoneViewport \} from '\.\/uiViewport'/)
  assert.match(portal, /const \[isSmartphone,setIsSmartphone\]=useState<boolean>\(\(\)=>isSmartphoneViewport\(\)\)/)
  // Desktop branch keeps classic sidebar & toggle button
  assert.match(portal, /\{!isSmartphone&&\(\s*<aside className="qc-sidebar" aria-label="Menu utama">/)
  assert.match(portal, /\{!isSmartphone&&<Button className="prd-header-icon-btn" onClick=\{\(\)=>setCollapsed\(v=>!v\)\} aria-expanded=\{!collapsed\} aria-label=\{collapsed\?'Tampilkan sidebar':'Sembunyikan sidebar'\}>☰<\/Button>\}/)
  assert.match(portal, /aria-label="Tutup sidebar"/)
  // Mobile branch mounts floating pill dock with animated dropdowns & accordion
  assert.match(portal, /\{isSmartphone&&\(\s*<nav className="qc-mobile-pill" aria-label="Menu utama" ref=\{mobileNavRef\}>/)
  assert.match(portal, /className="qc-pill-dropdown"/)
  assert.match(portal, /className="qc-pill-dropdown is-grouped"/)
  assert.match(portal, /qc-pill-accordion-panel/)
  assert.match(portal, /aria-haspopup="menu"/)
  assert.match(portal, /event\.key==='Escape'/)
  assert.match(portal, /document\.addEventListener\('pointerdown',onPointerDown\)/)
  assert.match(portal, /'aria-hidden':true/)
  assert.match(portal, /<span className="qc-pill-label">Beranda<\/span>/)
  assert.match(portal, /<span className="qc-pill-label">Form QC<\/span>/)
  assert.match(portal, /<span className="qc-pill-label">Data UnM<\/span>/)
  assert.match(portal, /<span className="qc-pill-label">Laporan<\/span>/)
  assert.match(portal, /<span className="qc-pill-label">Menu<\/span>/)
  // Mobile pill uses dedicated .qc-pill-* classes (never .qc-side-item)
  const mobileBlock = portal.slice(portal.indexOf('<nav className="qc-mobile-pill"'))
  assert.doesNotMatch(mobileBlock, /qc-side-item|qc-side-group-title/)

  // Desktop canonical stylesheet stays strictly sidebar-only with no mobile media queries
  const sidebarCss = readRepo('src/native-sidebar.css')
  assert.match(sidebarCss, /html,\s*body,\s*#root\s*\{[\s\S]*overflow-x:\s*clip/)
  assert.match(sidebarCss, /\.qc-sidebar-shell\s*\{[\s\S]*grid-template-columns:\s*256px minmax\(0,\s*1fr\);/)
  assert.doesNotMatch(sidebarCss, /@media\s*\(\s*max-width:/, 'native-sidebar.css must keep mobile overrides inside ui-mobile.css')
  assert.doesNotMatch(sidebarCss, /\.qc-mobile-pill/)

  // Desktop stylesheet preserves 256px sidebar and hides mobile pill elements
  const desktopCss = readRepo('src/ui-desktop.css')
  assert.match(desktopCss, /\.qc-sidebar-shell\s*\{\s*grid-template-columns:\s*256px minmax\(0,\s*1fr\);\s*\}/)
  assert.match(desktopCss, /\.qc-sidebar-shell\.sidebar-hidden\s*\{\s*grid-template-columns:\s*minmax\(0,\s*1fr\);\s*\}/)
  assert.match(desktopCss, /\.qc-mobile-pill,\s*\.qc-pill-backdrop\s*\{\s*display:\s*none\s*!important;\s*\}/)
  assert.doesNotMatch(desktopCss, /@media[^{]*max-width:/)
})

test('Mobile CSS renders floating pill dock, animated dropdowns, grid accordion, Monthly Plan card fix, and FAB clearance', () => {
  const mobile = readRepo('src/ui-mobile.css')
  assert.doesNotMatch(mobile, /@media[^{]*min-width:/)
  // Hide desktop sidebar on mobile as safety net
  assert.match(mobile, /\.qc-sidebar\s*\{\s*display:\s*none\s*!important;\s*\}/)
  // Mobile floating pill dock & dropdown animations
  assert.match(mobile, /\.qc-mobile-pill\s*\{[\s\S]*position:\s*fixed;/)
  assert.match(mobile, /\.qc-pill-slot\s*\{[\s\S]*position:\s*static;/)
  assert.match(mobile, /\.qc-pill-dropdown\s*\{[\s\S]*position:\s*absolute;[\s\S]*left:\s*0;[\s\S]*right:\s*0;[\s\S]*qcPillDropdownInUp/)
  assert.match(mobile, /\.qc-pill-drop-item\s*\{[\s\S]*animation:\s*qcPillItemIn/)
  assert.match(mobile, /\.qc-pill-accordion-panel\s*\{[\s\S]*grid-template-rows:\s*0fr/)
  assert.match(mobile, /\.qc-pill-accordion-panel\.is-open\s*\{[\s\S]*grid-template-rows:\s*1fr/)
  assert.match(mobile, /@keyframes qcPillFadeIn\b/)
  assert.match(mobile, /@keyframes qcPillDropdownInUp\b/)
  assert.match(mobile, /@keyframes qcPillItemIn\b/)
  assert.match(mobile, /@media\s*\(prefers-reduced-motion:\s*reduce\)/)
  assert.match(mobile, /html\[data-contrast="high"\]\s+\.qc-pill-dock/)
  // Explicitly override legacy field-ui.css display: grid !important rule on mobile card actions
  assert.match(mobile, /\.monthly-plan-workspace \.monthly-card-summary-row \.monthly-card-actions\s*\{[\s\S]*display:\s*flex\s*!important/)
  assert.match(mobile, /\.monthly-plan-workspace \.monthly-card-summary-row \.monthly-card-icon-group\s*\{[\s\S]*display:\s*flex\s*!important[\s\S]*flex-wrap:\s*nowrap\s*!important/)
  assert.match(mobile, /\.monthly-plan-workspace \.monthly-card-summary-row \.monthly-icon-action\s*\{[\s\S]*width:\s*34px\s*!important/)
  // FABs cleared above the bottom floating pill dock
  assert.match(mobile, /\.monthly-calendar-fab\s*\{[\s\S]*bottom:\s*78px;/)
  assert.match(mobile, /button\[aria-label="Kembali ke bagian atas"\]\s*\{[\s\S]*bottom:\s*calc\(126px/)
  assert.match(mobile, /@media\s*\(max-width:\s*390px\)\s*\{[\s\S]*\.qc-sidebar-content\s*\{[\s\S]*98px/)
})
