import { planText } from './planInputUtils'

export function isQcActual(row:Record<string,unknown>) {
  return Boolean(planText(row.qcRecordId)) ||
    planText(row.sourceOrigin).toUpperCase()==='QC' ||
    planText(row.actualReportId).startsWith('qcactual_')
}
