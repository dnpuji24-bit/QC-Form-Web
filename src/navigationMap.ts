/**
 * Single source of truth for primary menu hierarchy and breadcrumbs (PRD Fase 1).
 * Shared by NativeSidebarPortal, PortalHome, and consistent page headers.
 */
import type { PermissionKey } from './accessControl'

export type NavDestination = {
  id: string
  label: string
  group: 'Beranda' | 'Form QC' | 'Data UnM' | 'Laporan' | 'Edukasi' | 'Users & Access'
  subGroup?: 'Plan' | 'Master Data'
  keys: PermissionKey[]
}

export const NAV_QC_ITEMS: NavDestination[] = [
  { id: 'qc/spray', label: 'Input Spraying', group: 'Form QC', keys: ['qc_spraying'] },
  { id: 'qc/fertilizer', label: 'Input Fertilizer', group: 'Form QC', keys: ['qc_fertilizer'] },
  { id: 'qc/cultivator', label: 'QC Cultivator', group: 'Form QC', keys: ['qc_cultivator'] },
  { id: 'qc/records', label: 'Data QC', group: 'Form QC', keys: ['qc_records'] },
  { id: 'qc/dashboard', label: 'Dashboard QC', group: 'Form QC', keys: ['qc_dashboard'] },
  { id: 'qc/logs', label: 'Activity Logs', group: 'Form QC', keys: ['qc_logs'] },
  { id: 'qc/settings', label: 'Pengaturan', group: 'Form QC', keys: ['qc_settings'] },
]

export const NAV_PLAN_ITEMS: NavDestination[] = [
  { id: 'plan/monthly', label: 'Monthly Plan', group: 'Data UnM', subGroup: 'Plan', keys: ['data_plan_monthly', 'data_plan_monthly_import'] },
  { id: 'plan/daily', label: 'Daily Plan', group: 'Data UnM', subGroup: 'Plan', keys: ['data_plan_daily', 'data_plan_daily_import'] },
  { id: 'plan/actual', label: 'Actual Plan', group: 'Data UnM', subGroup: 'Plan', keys: ['data_plan_actual', 'data_plan_actual_import'] },
  { id: 'plan/bkm', label: 'Rekap BKM', group: 'Data UnM', subGroup: 'Plan', keys: ['data_plan_actual'] },
  { id: 'plan/reconciliation', label: 'Rekonsiliasi', group: 'Data UnM', subGroup: 'Plan', keys: ['data_plan_reconciliation'] },
  { id: 'plan/unclear', label: 'Pekerjaan Belum Jelas', group: 'Data UnM', subGroup: 'Plan', keys: ['data_plan_reconciliation', 'data_plan_daily', 'data_plan_actual'] },
]

export const NAV_MASTER_ITEMS: NavDestination[] = [
  { id: 'paddock', label: 'Master Paddock', group: 'Data UnM', subGroup: 'Master Data', keys: ['data_master_paddock_list', 'data_master_paddock_import'] },
  { id: 'activity', label: 'Master Activity', group: 'Data UnM', subGroup: 'Master Data', keys: ['data_master_activity_list', 'data_master_activity_manage', 'data_master_activity_resources', 'data_master_activity_import'] },
  { id: 'employees', label: 'Master Karyawan', group: 'Data UnM', subGroup: 'Master Data', keys: ['data_master_employees'] },
  { id: 'company', label: 'Company & Prefix', group: 'Data UnM', subGroup: 'Master Data', keys: ['data_company'] },
]

export const NAV_OPERATIONS_ITEMS: NavDestination[] = [
  { id: 'units', label: 'Unit Management', group: 'Data UnM', keys: ['data_unit_dispatch'] },
  { id: 'nozzle', label: 'Kalkulator Nozzle', group: 'Data UnM', keys: ['data_master_activity_resources'] },
  { id: 'bbm', label: 'Permintaan Pengisian BBM', group: 'Data UnM', keys: ['data_bbm_request'] },
  { id: 'material-withdrawal', label: 'Pengambilan Material', group: 'Data UnM', keys: ['data_material_withdrawal'] },
]

export const NAV_REPORT_ITEM: NavDestination = {
  id: 'reports',
  label: 'Laporan',
  group: 'Laporan',
  keys: ['data_plan_summary', 'data_plan_daily', 'data_plan_actual'],
}

export const NAV_EDUCATION_ITEM: NavDestination = {
  id: 'edukasi-video',
  label: 'Edukasi Video',
  group: 'Edukasi',
  keys: [],
}

export const ALL_NAV_DESTINATIONS: NavDestination[] = [
  ...NAV_QC_ITEMS,
  ...NAV_PLAN_ITEMS,
  ...NAV_MASTER_ITEMS,
  ...NAV_OPERATIONS_ITEMS,
  NAV_REPORT_ITEM,
  NAV_EDUCATION_ITEM,
]

export type BreadcrumbInfo = {
  groupLabel: string
  pageLabel: string
}

export function getBreadcrumb(id: string): BreadcrumbInfo {
  if (id === 'home') return { groupLabel: 'Portal', pageLabel: 'Beranda' }
  if (id === 'users') return { groupLabel: 'Owner', pageLabel: 'Users & Access' }
  if (id === 'reports' || id === 'summary' || id === 'calendar') {
    return { groupLabel: 'Laporan', pageLabel: id === 'calendar' ? 'Calendar Rekap' : id === 'summary' ? 'Summary' : 'Laporan' }
  }
  const found = ALL_NAV_DESTINATIONS.find(item => item.id === id)
  if (!found) return { groupLabel: 'Portal', pageLabel: 'Beranda' }
  const groupLabel = found.subGroup ? `${found.group} › ${found.subGroup}` : found.group
  return { groupLabel, pageLabel: found.label }
}