/**
 * Org chart hierarchy and cycle validation for Master Karyawan (PRD Fase 3).
 * Ensures direct supervisor (`supervisorEmployeeId`) never points to self or forms a cycle.
 */

export type OrgEmployeeRecord = {
  id: string
  employeeId: string
  fullName: string
  jobTitle: string
  supervisorEmployeeId?: string
  supervisorName: string
  front?: string
  shift?: string
  reserveStatus?: string
}

export type OrgTreeNode = {
  employee: OrgEmployeeRecord
  children: OrgTreeNode[]
}

function normId(value: string | undefined | null): string {
  return String(value ?? '').trim().toUpperCase()
}

function normName(value: string | undefined | null): string {
  return String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ')
}

/**
 * Resolves the effective supervisor document ID for an employee, preferring
 * explicit `supervisorEmployeeId` (NIK) and falling back to matching `supervisorName`.
 */
export function resolveSupervisorDocId(
  emp: OrgEmployeeRecord,
  byNik: Map<string, OrgEmployeeRecord>,
  byName: Map<string, OrgEmployeeRecord>,
): string | null {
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
 * Validates that assigning `proposedSupervisorNik` to `targetEmployee`
 * neither points to self nor introduces a cycle (A -> B -> A, etc.).
 */
export function validateSupervisorAssignment(
  employees: OrgEmployeeRecord[],
  targetDocId: string,
  proposedSupervisorNik: string,
): { ok: true } | { ok: false; reason: string } {
  const cleanSup = normId(proposedSupervisorNik)
  if (!cleanSup) return { ok: true }

  const byDoc = new Map<string, OrgEmployeeRecord>()
  const byNik = new Map<string, OrgEmployeeRecord>()
  const byName = new Map<string, OrgEmployeeRecord>()
  for (const emp of employees) {
    byDoc.set(emp.id, emp)
    const nik = normId(emp.employeeId)
    if (nik) byNik.set(nik, emp)
    const nm = normName(emp.fullName)
    if (nm && !byName.has(nm)) byName.set(nm, emp)
  }

  const target = byDoc.get(targetDocId)
  if (!target) return { ok: false, reason: 'Karyawan tidak ditemukan.' }

  const targetNik = normId(target.employeeId)
  if (targetNik && cleanSup === targetNik) {
    return { ok: false, reason: 'Atasan langsung tidak boleh menunjuk dirinya sendiri.' }
  }

  const supervisor = byNik.get(cleanSup)
  if (!supervisor) {
    return { ok: false, reason: `Atasan dengan NIK "${proposedSupervisorNik.trim()}" tidak ditemukan di daftar karyawan.` }
  }
  if (supervisor.id === target.id) {
    return { ok: false, reason: 'Atasan langsung tidak boleh menunjuk dirinya sendiri.' }
  }

  // Walk upward from proposed supervisor to verify target is not an ancestor.
  const visited = new Set<string>([target.id])
  let cursor: OrgEmployeeRecord | undefined = supervisor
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

  return { ok: true }
}

/**
 * Builds forest of org-chart trees safely (breaks any legacy cycles defensively).
 */
export function buildOrgChartTree(employees: OrgEmployeeRecord[]): OrgTreeNode[] {
  const byDoc = new Map<string, OrgEmployeeRecord>()
  const byNik = new Map<string, OrgEmployeeRecord>()
  const byName = new Map<string, OrgEmployeeRecord>()

  for (const emp of employees) {
    byDoc.set(emp.id, emp)
    const nik = normId(emp.employeeId)
    if (nik) byNik.set(nik, emp)
    const nm = normName(emp.fullName)
    if (nm && !byName.has(nm)) byName.set(nm, emp)
  }

  const parentOf = new Map<string, string | null>()
  for (const emp of employees) {
    const candidate = resolveSupervisorDocId(emp, byNik, byName)
    parentOf.set(emp.id, candidate)
  }

  // Break any legacy cycle so rendering never infinite-loops.
  for (const emp of employees) {
    const seen = new Set<string>([emp.id])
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

  const childrenMap = new Map<string, OrgEmployeeRecord[]>()
  const roots: OrgEmployeeRecord[] = []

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

  const sortByName = (a: OrgEmployeeRecord, b: OrgEmployeeRecord) =>
    a.fullName.localeCompare(b.fullName, 'id-ID', { numeric: true })

  const toNode = (emp: OrgEmployeeRecord): OrgTreeNode => ({
    employee: emp,
    children: (childrenMap.get(emp.id) ?? []).slice().sort(sortByName).map(toNode),
  })

  return roots.slice().sort(sortByName).map(toNode)
}
