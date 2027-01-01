/**
 * Pure org-chart hierarchy & direct-supervisor validation module for Master Karyawan.
 * Supports both registered employees (matched by NIK or name, with cycle detection)
 * and manual/external supervisors whose names are not yet in `master_employees`.
 */

function normId(value) {
  return String(value ?? '').trim().toUpperCase()
}

function normName(value) {
  return String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ')
}

function cleanDisplayName(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ')
}

function normalizeOptionalNumericNik(raw) {
  const cleaned = String(raw ?? '')
    .replace(/[\u200B-\u200D\uFEFF\u00A0]/g, '')
    .trim()
    .replace(/[\s.-]+/g, '')
  if (!cleaned) return { ok: true, nik: '' }
  if (!/^[0-9]{1,30}$/.test(cleaned)) {
    return {
      ok: false,
      nik: '',
      reason: 'NIK Atasan Langsung harus berupa angka (0–9) tanpa huruf/simbol, atau kosongkan jika di luar daftar.',
    }
  }
  return { ok: true, nik: cleaned }
}

/**
 * Resolves the effective supervisor document ID for an employee, preferring
 * explicit `supervisorEmployeeId` (NIK) and falling back to matching `supervisorName`.
 */
export function resolveSupervisorDocId(emp, byNik, byName) {
  const supNik = normId(emp.supervisorEmployeeId)
  if (supNik) {
    const match = byNik.get(supNik)
    if (match && match.id !== emp.id) return match.id
  }
  const supName = normName(emp.supervisorName)
  if (supName) {
    const match = byName.get(supName)
    if (match && match.id !== emp.id) return match.id
  }
  return null
}

/**
 * Resolves and validates a direct-supervisor assignment from manual input or list selection.
 * - Allows empty input (clears supervisor).
 * - Links to an existing employee when NIK matches or when an exact registered name matches.
 * - Enforces anti-self-reference and anti-cycle rules for linked employees.
 * - Allows manual supervisor names outside `employees` (with optional numeric NIK or empty NIK).
 */
export function resolveManualSupervisorAssignment(
  employees,
  targetDocId,
  proposedSupervisorName,
  proposedSupervisorNik = '',
) {
  const cleanName = cleanDisplayName(proposedSupervisorName)
  const nikCheck = normalizeOptionalNumericNik(proposedSupervisorNik)
  if (!nikCheck.ok) {
    return { ok: false, reason: nikCheck.reason }
  }
  const cleanNik = nikCheck.nik

  const byDoc = new Map()
  const byNik = new Map()
  const byName = new Map()
  for (const emp of employees) {
    byDoc.set(emp.id, emp)
    const nik = normId(emp.employeeId)
    if (nik) byNik.set(nik, emp)
    const nm = normName(emp.fullName)
    if (nm && !byName.has(nm)) byName.set(nm, emp)
  }

  const target = byDoc.get(targetDocId)
  if (!target) {
    return { ok: false, reason: 'Karyawan tidak ditemukan.' }
  }

  if (!cleanName && !cleanNik) {
    return {
      ok: true,
      supervisorEmployeeId: '',
      supervisorName: '',
      linkedEmployee: null,
      isManualExternal: false,
    }
  }

  const targetNik = normId(target.employeeId)
  const targetNameKey = normName(target.fullName)

  if (cleanNik && targetNik && normId(cleanNik) === targetNik) {
    return { ok: false, reason: 'Atasan langsung tidak boleh menunjuk dirinya sendiri.' }
  }

  // Try linking to an existing registered employee (NIK takes precedence, then exact name).
  let supervisor = cleanNik ? byNik.get(normId(cleanNik)) : undefined
  if (!supervisor && !cleanNik && cleanName) {
    supervisor = byName.get(normName(cleanName))
  }

  if (supervisor) {
    if (supervisor.id === target.id) {
      return { ok: false, reason: 'Atasan langsung tidak boleh menunjuk dirinya sendiri.' }
    }
    // Walk upward from proposed supervisor to verify target is not an ancestor.
    const visited = new Set([target.id])
    let cursor = supervisor
    while (cursor) {
      if (visited.has(cursor.id)) {
        return {
          ok: false,
          reason: `Penetapan ini membentuk rantai pelaporan melingkar dengan ${cursor.fullName}. Pilih atasan lain.`,
        }
      }
      visited.add(cursor.id)
      const nextId = resolveSupervisorDocId(cursor, byNik, byName)
      cursor = nextId ? byDoc.get(nextId) : undefined
    }
    return {
      ok: true,
      supervisorEmployeeId: String(supervisor.employeeId || '').trim(),
      supervisorName: cleanDisplayName(supervisor.fullName),
      linkedEmployee: supervisor,
      isManualExternal: false,
    }
  }

  // External / manual supervisor outside existing `master_employees` list.
  if (!cleanName && cleanNik) {
    return {
      ok: false,
      reason: `NIK "${cleanNik}" belum ada di daftar karyawan. Isi juga Nama Atasan Langsung secara manual.`,
    }
  }

  if (cleanName.length > 200) {
    return { ok: false, reason: 'Nama Atasan Langsung maksimal 200 karakter.' }
  }

  if (!cleanNik && targetNameKey && normName(cleanName) === targetNameKey) {
    return { ok: false, reason: 'Atasan langsung tidak boleh menunjuk dirinya sendiri.' }
  }

  return {
    ok: true,
    supervisorEmployeeId: cleanNik,
    supervisorName: cleanName,
    linkedEmployee: null,
    isManualExternal: true,
  }
}

/**
 * Backward-compatible validator wrapper for assigning a supervisor by NIK and/or manual name.
 */
export function validateSupervisorAssignment(
  employees,
  targetDocId,
  proposedSupervisorNik,
  proposedSupervisorName = '',
) {
  const res = resolveManualSupervisorAssignment(
    employees,
    targetDocId,
    proposedSupervisorName,
    proposedSupervisorNik,
  )
  return res.ok ? { ok: true } : { ok: false, reason: res.reason }
}

/**
 * Builds forest of org-chart trees safely (breaks any legacy cycles defensively).
 */
export function buildOrgChartTree(employees) {
  const byDoc = new Map()
  const byNik = new Map()
  const byName = new Map()

  for (const emp of employees) {
    byDoc.set(emp.id, emp)
    const nik = normId(emp.employeeId)
    if (nik) byNik.set(nik, emp)
    const nm = normName(emp.fullName)
    if (nm && !byName.has(nm)) byName.set(nm, emp)
  }

  const parentOf = new Map()
  for (const emp of employees) {
    const candidate = resolveSupervisorDocId(emp, byNik, byName)
    parentOf.set(emp.id, candidate)
  }

  // Break any legacy cycle so rendering never infinite-loops.
  for (const emp of employees) {
    const seen = new Set([emp.id])
    let cur = parentOf.get(emp.id) ?? null
    while (cur) {
      if (seen.has(cur)) {
        parentOf.set(emp.id, null)
        break
      }
      seen.add(cur)
      cur = parentOf.get(cur) ?? null
    }
  }

  const childrenMap = new Map()
  const roots = []

  for (const emp of employees) {
    const parentId = parentOf.get(emp.id)
    if (!parentId || !byDoc.has(parentId)) {
      roots.push(emp)
    } else {
      const list = childrenMap.get(parentId) ?? []
      list.push(emp)
      childrenMap.set(parentId, list)
    }
  }

  const sortByName = (a, b) =>
    a.fullName.localeCompare(b.fullName, 'id-ID', { numeric: true })

  const toNode = (emp) => ({
    employee: emp,
    children: (childrenMap.get(emp.id) ?? []).slice().sort(sortByName).map(toNode),
  })

  return roots.slice().sort(sortByName).map(toNode)
}

export const ORG_ZOOM_MIN = 0.25
export const ORG_ZOOM_MAX = 2
export const ORG_ZOOM_STEP = 0.1

export function clampOrgZoom(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 1
  const clamped = Math.min(ORG_ZOOM_MAX, Math.max(ORG_ZOOM_MIN, value))
  return Math.round(clamped * 100) / 100
}

export function stepOrgZoom(current, direction) {
  if (direction > 0) return clampOrgZoom(current + ORG_ZOOM_STEP)
  if (direction < 0) return clampOrgZoom(current - ORG_ZOOM_STEP)
  return clampOrgZoom(current)
}

export function computeFitOrgZoom(viewportWidth, contentWidth, padding = 16) {
  if (
    typeof viewportWidth !== 'number' ||
    typeof contentWidth !== 'number' ||
    !Number.isFinite(viewportWidth) ||
    !Number.isFinite(contentWidth) ||
    viewportWidth <= padding ||
    contentWidth <= 0 ||
    contentWidth <= viewportWidth - padding
  ) {
    return 1
  }
  return clampOrgZoom((viewportWidth - padding) / contentWidth)
}

