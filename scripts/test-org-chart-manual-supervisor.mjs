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
