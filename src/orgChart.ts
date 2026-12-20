/**
 * Org chart hierarchy and direct-supervisor validation for Master Karyawan.
 * Re-exports pure logic from `./orgChartCore.mjs` so both browser UI and Node tests share one implementation.
 */
export {
  buildOrgChartTree,
  resolveManualSupervisorAssignment,
  resolveSupervisorDocId,
  validateSupervisorAssignment,
  type OrgEmployeeRecord,
  type OrgTreeNode,
  type ResolvedSupervisorAssignment,
} from './orgChartCore.mjs'
