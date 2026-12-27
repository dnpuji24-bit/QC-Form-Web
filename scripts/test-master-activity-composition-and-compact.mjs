import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const readRepo = rel => readFileSync(new URL('../' + rel, import.meta.url), 'utf8')

test('Master Activity allows different Activities to share the exact same Bahan Aktif + Dosis + Satuan', () => {
  const manage = readRepo('src/MasterActivityManagePanel.tsx')
  const list = readRepo('src/MasterActivityListPanel.tsx')
  const imp = readRepo('src/MasterActivityImportPanel.tsx')

  for (const [name, src] of [
    ['MasterActivityManagePanel.tsx', manage],
    ['MasterActivityListPanel.tsx', list],
    ['MasterActivityImportPanel.tsx', imp],
  ]) {
    assert.doesNotMatch(src, /recipeConflict\b/, `${name} must not block identical recipes across different Activities`)
    assert.doesNotMatch(src, /seluruh kombinasi Bahan Aktif/, `${name} must not show cross-activity duplicate rejection text`)
    assert.doesNotMatch(src, /Komposisi bahan\+dosis identik walau urutan berbeda/, `${name} must not flag cross-activity duplicate recipes`)
    assert.doesNotMatch(src, /recipeSignature\b|reviewRecipeSignature\b/, `${name} should not keep unused cross-activity recipe signature helpers`)
  }

  // Same-activity duplicate component and active Master Bahan unit checks must remain active
  assert.match(manage, /const keys=new Set<string>\(\);for\(const component of cleaned\)\{const key=componentKey\(component\);if\(keys\.has\(key\)\)/)
  assert.match(manage, /validMaterial=materials\.some\(/)
  assert.match(list, /const ownKeys=new Set<string>\(\)/)
  assert.match(list, /matchingMaterial=materials\.some\(/)
  assert.match(imp, /duplicateInside/)
})

test('Master Activity compact UI classes and Desktop/Smartphone CSS isolation are preserved', () => {
  const manage = readRepo('src/MasterActivityManagePanel.tsx')
  const workspace = readRepo('src/MasterActivityWorkspace.tsx')
  const css = readRepo('src/master-activity-modern.css')
  const mainTsx = readRepo('src/main.tsx')
  const mobile = readRepo('src/ui-mobile.css')

  assert.match(manage, /mam-top-bar/)
  assert.match(manage, /mam-sub-tabs/)
  assert.match(manage, /mam-safety-pill/)
  assert.match(manage, /mam-comp-row/)
  assert.match(manage, /mam-form-grid/)
  assert.match(workspace, /mam-sub-tabs mam-export-tabs/)

  assert.doesNotMatch(css, /@media\s*\(\s*max-width:/, 'master-activity-modern.css must keep mobile media queries in ui-mobile.css')
  assert.match(css, /html\[data-contrast="high"\]/)

  const modIdx = mainTsx.indexOf("import './master-activity-modern.css'")
  const desktopIdx = mainTsx.indexOf("import './ui-desktop.css'")
  const mobileIdx = mainTsx.indexOf("import './ui-mobile.css'")
  assert.ok(modIdx > 0 && modIdx < desktopIdx && desktopIdx < mobileIdx, 'master-activity-modern.css must load before ui-desktop.css and ui-mobile.css')

  assert.match(mobile, /\.master-activity-manage \.mam-top-bar/)
  assert.match(mobile, /\.master-activity-manage \.mam-comp-row/)
  assert.match(mobile, /\.master-activity-manage \.mam-form-grid/)
})
