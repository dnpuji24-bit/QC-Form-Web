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

export type ResolvedSupervisorAssignment =
  | {
      ok: true
      supervisorEmployeeId: string
      supervisorName: string
      linkedEmployee: OrgEmployeeRecord | null
      isManualExternal: boolean
    }
  | {
      ok: false
      reason: string
    }

export function resolveSupervisorDocId(
  emp: OrgEmployeeRecord,
  byNik: Map<string, OrgEmployeeRecord>,
  byName: Map<string, OrgEmployeeRecord>,
): string | null

export function resolveManualSupervisorAssignment(
  employees: OrgEmployeeRecord[],
  targetDocId: string,
  proposedSupervisorName: string,
  proposedSupervisorNik?: string,
): ResolvedSupervisorAssignment

export function validateSupervisorAssignment(
  employees: OrgEmployeeRecord[],
  targetDocId: string,
  proposedSupervisorNik: string,
  proposedSupervisorName?: string,
): { ok: true } | { ok: false; reason: string }

export function buildOrgChartTree(employees: OrgEmployeeRecord[]): OrgTreeNode[]
