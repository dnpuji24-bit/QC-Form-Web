/**
 * Org chart hierarchy and direct-supervisor validation for Master Karyawan.
 * Re-exports pure logic from `./orgChartCore.mjs` so both browser UI and Node tests share one implementation.
 */
export {
  ORG_ZOOM_MIN,
  ORG_ZOOM_MAX,
  ORG_ZOOM_STEP,
  buildOrgChartTree,
  clampOrgZoom,
  computeFitOrgZoom,
  resolveManualSupervisorAssignment,
  resolveSupervisorDocId,
  stepOrgZoom,
  validateSupervisorAssignment,
  type OrgEmployeeRecord,
  type OrgTreeNode,
  type ResolvedSupervisorAssignment,
} from './orgChartCore.mjs'
