import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  buildOrgChartTree,
  resolveManualSupervisorAssignment,
  validateSupervisorAssignment,
} from '../src/orgChartCore.mjs'

const ROSTER = [
  {
    id: 'emp-00100',
    employeeId: '00100',
    fullName: 'Andi Wijaya',
    jobTitle: 'Asisten Lapangan',
    supervisorEmployeeId: '',
    supervisorName: '',
  },
  {
    id: 'emp-00200',
    employeeId: '00200',
    fullName: 'Budi Santoso',
    jobTitle: 'Mandor Spraying',
    supervisorEmployeeId: '00100',
    supervisorName: 'Andi Wijaya',
  },
  {
    id: 'emp-00300',
    employeeId: '00300',
    fullName: 'Citra Dewi',
    jobTitle: 'Operator',
    supervisorEmployeeId: '00200',
    supervisorName: 'Budi Santoso',
  },
]

test('manual supervisor name outside existing employee list succeeds with empty NIK', () => {
  const res = resolveManualSupervisorAssignment(ROSTER, 'emp-00100', 'Bpk. Hendra Gunawan (GM)', '')
  assert.equal(res.ok, true)
  if (res.ok) {
    assert.equal(res.supervisorName, 'Bpk. Hendra Gunawan (GM)')
    assert.equal(res.supervisorEmployeeId, '')
    assert.equal(res.linkedEmployee, null)
    assert.equal(res.isManualExternal, true)
  }
})

test('manual external supervisor name with optional numeric NIK preserves leading zeros', () => {
  const res = resolveManualSupervisorAssignment(ROSTER, 'emp-00100', 'Hendra Gunawan', '00045')
  assert.equal(res.ok, true)
  if (res.ok) {
    assert.equal(res.supervisorName, 'Hendra Gunawan')
    assert.equal(res.supervisorEmployeeId, '00045')
    assert.equal(res.isManualExternal, true)
  }
})

test('non-numeric supervisor NIK is rejected before writing to Firestore', () => {
  const res = resolveManualSupervisorAssignment(ROSTER, 'emp-00100', 'Hendra Gunawan', 'GM-01')
  assert.equal(res.ok, false)
  if (!res.ok) {
    assert.match(res.reason, /angka/i)
  }
})

test('unknown supervisor NIK without name asks user to provide manual name', () => {
  const res = resolveManualSupervisorAssignment(ROSTER, 'emp-00100', '', '99999')
  assert.equal(res.ok, false)
  if (!res.ok) {
    assert.match(res.reason, /Nama Atasan Langsung/i)
  }
})

test('picking or typing a registered employee name links their canonical NIK and fullName', () => {
  const byName = resolveManualSupervisorAssignment(ROSTER, 'emp-00300', '  andi   wijaya ', '')
  assert.equal(byName.ok, true)
  if (byName.ok) {
    assert.equal(byName.supervisorEmployeeId, '00100')
    assert.equal(byName.supervisorName, 'Andi Wijaya')
    assert.equal(byName.isManualExternal, false)
  }

  const byNik = resolveManualSupervisorAssignment(ROSTER, 'emp-00300', '', '00100')
  assert.equal(byNik.ok, true)
  if (byNik.ok) {
    assert.equal(byNik.supervisorEmployeeId, '00100')
    assert.equal(byNik.supervisorName, 'Andi Wijaya')
    assert.equal(byNik.isManualExternal, false)
  }
})

test('self-reference (by NIK or manual full name) and multi-hop cycles are still rejected', () => {
  const selfNik = resolveManualSupervisorAssignment(ROSTER, 'emp-00100', 'Andi Wijaya', '00100')
  assert.equal(selfNik.ok, false)

  const selfNameOnly = resolveManualSupervisorAssignment(ROSTER, 'emp-00100', 'andi wijaya', '')
  assert.equal(selfNameOnly.ok, false)

  const cycleByNik = resolveManualSupervisorAssignment(ROSTER, 'emp-00100', 'Citra Dewi', '00300')
  assert.equal(cycleByNik.ok, false)
  if (!cycleByNik.ok) {
    assert.match(cycleByNik.reason, /melingkar/i)
  }

  const cycleByName = resolveManualSupervisorAssignment(ROSTER, 'emp-00100', 'Citra Dewi', '')
  assert.equal(cycleByName.ok, false)
  if (!cycleByName.ok) {
    assert.match(cycleByName.reason, /melingkar/i)
  }

  const compatCheck = validateSupervisorAssignment(ROSTER, 'emp-00100', '', 'GM External')
  assert.equal(compatCheck.ok, true)
})

test('clearing supervisor name and NIK resets both fields cleanly', () => {
  const res = resolveManualSupervisorAssignment(ROSTER, 'emp-00200', '   ', '')
  assert.equal(res.ok, true)
  if (res.ok) {
    assert.equal(res.supervisorEmployeeId, '')
    assert.equal(res.supervisorName, '')
    assert.equal(res.isManualExternal, false)
  }
})

test('buildOrgChartTree handles external manual supervisor without breaking hierarchy', () => {
  const withExternal = [
    { ...ROSTER[0], supervisorEmployeeId: '', supervisorName: 'Bpk. Hendra (GM Estate)' },
    ROSTER[1],
    ROSTER[2],
  ]
  const roots = buildOrgChartTree(withExternal)
  assert.equal(roots.length, 1)
  assert.equal(roots[0].employee.id, 'emp-00100')
  assert.equal(roots[0].employee.supervisorName, 'Bpk. Hendra (GM Estate)')
  assert.equal(roots[0].children[0].employee.id, 'emp-00200')
  assert.equal(roots[0].children[0].children[0].employee.id, 'emp-00300')
})

test('MasterEmployeeWorkspace uses manual text input with suggestions for Atasan Langsung', () => {
  const src = readFileSync(new URL('../src/MasterEmployeeWorkspace.tsx', import.meta.url), 'utf8')
  assert.match(src, /id="emp-edit-supervisor-name"/)
  assert.match(src, /resolveManualSupervisorAssignment/)
  assert.match(src, /boleh di luar daftar karyawan/)
  assert.doesNotMatch(src, /<label>Atasan Langsung \(NIK\)\s*<select/)
})

test('org chart zoom helpers clamp, step, and compute fit-to-width accurately', async () => {
  const {
    ORG_ZOOM_MIN,
    ORG_ZOOM_MAX,
    clampOrgZoom,
    stepOrgZoom,
    computeFitOrgZoom,
  } = await import('../src/orgChartCore.mjs')

  assert.equal(ORG_ZOOM_MIN, 0.25)
  assert.equal(ORG_ZOOM_MAX, 2)
  assert.equal(clampOrgZoom(0.05), 0.25)
  assert.equal(clampOrgZoom(3.5), 2)
  assert.equal(clampOrgZoom(Number.NaN), 1)
  assert.equal(clampOrgZoom(0.836), 0.84)

  assert.equal(stepOrgZoom(1, 1), 1.1)
  assert.equal(stepOrgZoom(1, -1), 0.9)
  assert.equal(stepOrgZoom(1, 0), 1)
  assert.equal(stepOrgZoom(ORG_ZOOM_MIN, -1), ORG_ZOOM_MIN)
  assert.equal(stepOrgZoom(ORG_ZOOM_MAX, 1), ORG_ZOOM_MAX)

  assert.equal(computeFitOrgZoom(400, 300, 16), 1)
  assert.equal(computeFitOrgZoom(400, 800, 16), 0.48)
  assert.equal(computeFitOrgZoom(300, 5000, 16), 0.25)
  assert.equal(computeFitOrgZoom(10, 500, 16), 1)
  assert.equal(computeFitOrgZoom(400, 0, 16), 1)
})

test('org chart UI and CSS render compact cards with zoom controls, pinch gesture, and zoom-aware SVG lines', () => {
  const ws = readFileSync(new URL('../src/MasterEmployeeWorkspace.tsx', import.meta.url), 'utf8')
  assert.match(ws, /aria-label="Zoom out bagan"/)
  assert.match(ws, /aria-label="Zoom in bagan"/)
  assert.match(ws, /aria-label="Reset zoom ke 100%"/)
  assert.match(ws, /aria-label="Sesuaikan lebar layar"/)
  assert.match(ws, /org-zoom-stage/)
  assert.match(ws, /touches\.length===2/)
  assert.match(ws, /\/z/)

  const prdCss = readFileSync(new URL('../src/prd-tokens.css', import.meta.url), 'utf8')
  assert.doesNotMatch(prdCss, /@media\s*\(\s*max-width:/)
  assert.match(prdCss, /\.org-card\s*\{\s*width:\s*152px;/)
  assert.match(prdCss, /\.org-card-group\s*\{\s*width:\s*186px;\s*\}/)
  assert.match(prdCss, /\.org-card-name\s*\{[\s\S]*font-size:\s*11px;/)
  assert.match(prdCss, /\.org-zoom-bar\s*\{/)

  const mobileCss = readFileSync(new URL('../src/ui-mobile.css', import.meta.url), 'utf8')
  assert.doesNotMatch(mobileCss, /@media[^{]*min-width:/)
  assert.match(mobileCss, /\.org-board\s*\{/)
  assert.match(mobileCss, /\.org-canvas-scroll\s*\{/)
})

test('daftar karyawan renders compact UI with zoom controls, pinch gesture, and no-break NIK styling', () => {
  const ws = readFileSync(new URL('../src/MasterEmployeeWorkspace.tsx', import.meta.url), 'utf8')
  assert.match(ws, /aria-label="Zoom out daftar karyawan"/)
  assert.match(ws, /aria-label="Zoom in daftar karyawan"/)
  assert.match(ws, /aria-label="Reset zoom daftar karyawan ke 100%"/)
  assert.match(ws, /aria-label="Sesuaikan lebar tabel karyawan"/)
  assert.match(ws, /emp-table-zoom-stage/)
  assert.match(ws, /emp-list-table/)
  assert.match(ws, /emp-kpi-strip/)
  assert.match(ws, /fitListToViewport/)

  const prdCss = readFileSync(new URL('../src/prd-tokens.css', import.meta.url), 'utf8')
  assert.doesNotMatch(prdCss, /@media\s*\(\s*max-width:/)
  assert.match(prdCss, /\.emp-kpi-strip\s*\{/)
  assert.match(prdCss, /\.emp-list-table\s*\{/)
  assert.match(prdCss, /\.emp-table-zoom-stage\s*\{/)
  assert.match(prdCss, /overflow-wrap:\s*normal\s*!important/)

  const mobileCss = readFileSync(new URL('../src/ui-mobile.css', import.meta.url), 'utf8')
  assert.doesNotMatch(mobileCss, /@media[^{]*min-width:/)
  assert.match(mobileCss, /\.master-employee-workspace\s+\.emp-kpi-strip\s*\{/)
  assert.match(mobileCss, /\.master-employee-workspace\s+\.emp-table-scroll\s*\{/)
})
