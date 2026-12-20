import type { QcRecord, Role, User } from './types'

export type AccessMode='none'|'view'|'edit'
type QcReportAction='edit'|'delete'
export type QcReportPermission=`qc_${QcRecord['formType']}_report_${QcReportAction}`
export type PermissionKey=
  |QcReportPermission
  |'qc_dashboard'
  |'qc_spraying'
  |'qc_fertilizer'
  |'qc_cultivator'
  |'qc_records'
  |'qc_logs'
  |'qc_settings'
  |'data_plan_summary'
  |'data_plan_monthly'
  |'data_plan_monthly_import'
  |'data_plan_daily'
  |'data_plan_daily_import'
  |'data_plan_actual'
  |'data_plan_actual_import'
  |'data_plan_reconciliation'
  |'data_master_paddock_list'
  |'data_master_paddock_import'
  |'data_master_activity_list'
  |'data_master_activity_manage'
  |'data_master_activity_resources'
  |'data_master_activity_import'
  |'data_company'
  |'data_unit_dispatch'
  |'data_master_employees'
  |'data_bbm_request'
  |'data_material_withdrawal'
  |'ubah_rekaman_final'
  |'tindak_lanjut.batalkan'

export type UserPermissions=Partial<Record<PermissionKey,AccessMode>>

export type PermissionItem={key:PermissionKey;group:'Form QC'|'Data UnM';menu:string;subMenu:string;editable:boolean;reportAction?:QcReportAction}

export const PERMISSION_CATALOG:PermissionItem[]=[
  {key:'qc_dashboard',group:'Form QC',menu:'Dashboard',subMenu:'Dashboard',editable:false},
  {key:'qc_spraying',group:'Form QC',menu:'Input Spraying',subMenu:'Input Spraying',editable:true},
  {key:'qc_fertilizer',group:'Form QC',menu:'Input Fertilizer',subMenu:'Input Fertilizer',editable:true},
  {key:'qc_cultivator',group:'Form QC',menu:'QC Cultivator',subMenu:'Input Cultivator',editable:true},
  {key:'qc_records',group:'Form QC',menu:'Data QC',subMenu:'Data QC / laporan',editable:true},
  {key:'ubah_rekaman_final',group:'Form QC',menu:'Data QC',subMenu:'Ubah / batalkan final rekaman final (khusus izin Owner)',editable:true},
  {key:'tindak_lanjut.batalkan',group:'Form QC',menu:'Tindak Lanjut',subMenu:'Batalkan item tindak lanjut (PRD)',editable:true},
  {key:'qc_spray_report_edit',group:'Form QC',menu:'Data QC',subMenu:'Spraying · Edit laporan',editable:true,reportAction:'edit'},
  {key:'qc_spray_report_delete',group:'Form QC',menu:'Data QC',subMenu:'Spraying · Hapus laporan',editable:true,reportAction:'delete'},
  {key:'qc_fertilizer_report_edit',group:'Form QC',menu:'Data QC',subMenu:'Fertilizer · Edit laporan',editable:true,reportAction:'edit'},
  {key:'qc_fertilizer_report_delete',group:'Form QC',menu:'Data QC',subMenu:'Fertilizer · Hapus laporan',editable:true,reportAction:'delete'},
  {key:'qc_logs',group:'Form QC',menu:'Activity Logs',subMenu:'Activity Logs',editable:false},
  {key:'qc_settings',group:'Form QC',menu:'Pengaturan',subMenu:'Pengaturan akun / aplikasi',editable:true},

  {key:'data_plan_summary',group:'Data UnM',menu:'Plan',subMenu:'Summary',editable:false},
  {key:'data_plan_monthly',group:'Data UnM',menu:'Plan',subMenu:'Monthly Plan · Plan per Periode',editable:true},
  {key:'data_plan_monthly_import',group:'Data UnM',menu:'Plan',subMenu:'Monthly Plan · Update / Import / Sinkron',editable:true},
  {key:'data_plan_daily',group:'Data UnM',menu:'Plan',subMenu:'Daily Plan · Daily per Tanggal',editable:true},
  {key:'data_plan_daily_import',group:'Data UnM',menu:'Plan',subMenu:'Daily Plan · Update / Import',editable:true},
  {key:'data_plan_actual',group:'Data UnM',menu:'Plan',subMenu:'Actual Plan · Actual per Tanggal',editable:true},
  {key:'data_plan_actual_import',group:'Data UnM',menu:'Plan',subMenu:'Actual Plan · Update / Import',editable:true},
  {key:'data_plan_reconciliation',group:'Data UnM',menu:'Plan',subMenu:'Rekonsiliasi',editable:false},
  {key:'data_master_paddock_list',group:'Data UnM',menu:'Master Paddock',subMenu:'Daftar Paddock',editable:false},
  {key:'data_master_paddock_import',group:'Data UnM',menu:'Master Paddock',subMenu:'Update / Import',editable:true},
  {key:'data_master_activity_list',group:'Data UnM',menu:'Master Activity',subMenu:'Daftar Activity',editable:true},
  {key:'data_master_activity_manage',group:'Data UnM',menu:'Master Activity',subMenu:'Kelola Master',editable:true},
  {key:'data_master_activity_resources',group:'Data UnM',menu:'Master Activity',subMenu:'Master Resource',editable:true},
  {key:'data_master_activity_import',group:'Data UnM',menu:'Master Activity',subMenu:'Update / Import',editable:true},
  {key:'data_company',group:'Data UnM',menu:'Company & Prefix',subMenu:'Company & Prefix',editable:true},
  {key:'data_unit_dispatch',group:'Data UnM',menu:'Unit Management',subMenu:'Unit Dispatch, Breakdown, Maintenance & Import Unit',editable:true},
  {key:'data_master_employees',group:'Data UnM',menu:'Master Karyawan',subMenu:'Daftar & Import Karyawan',editable:true},
  {key:'data_bbm_request',group:'Data UnM',menu:'Permintaan Pengisian BBM',subMenu:'Permintaan & Aktual Pengisian BBM',editable:true},
  {key:'data_material_withdrawal',group:'Data UnM',menu:'Pengambilan Material',subMenu:'Pengambilan Material & Rekonsiliasi Pemakaian BKM',editable:true},
]

const NONE:UserPermissions={}
function setAll(mode:AccessMode):UserPermissions{return Object.fromEntries(PERMISSION_CATALOG.map(item=>[item.key,mode])) as UserPermissions}
function merge(...parts:UserPermissions[]):UserPermissions{return Object.assign({},...parts)}

export function defaultPermissionsForRole(role:Role):UserPermissions{
  if(role==='owner')return setAll('edit')
  if(role==='asisten')return merge(setAll('none'),{
    qc_dashboard:'view',qc_spraying:'edit',qc_fertilizer:'edit',qc_cultivator:'edit',qc_records:'edit',qc_logs:'view',qc_settings:'edit',
    'tindak_lanjut.batalkan':'edit',
    data_plan_summary:'view',data_plan_monthly:'edit',data_plan_monthly_import:'edit',data_plan_daily:'edit',data_plan_daily_import:'edit',
    data_plan_actual:'edit',data_plan_actual_import:'edit',data_plan_reconciliation:'view',
    data_master_paddock_list:'view',data_master_paddock_import:'edit',
    data_master_activity_list:'edit',data_master_activity_manage:'edit',data_master_activity_resources:'edit',data_master_activity_import:'edit',
    data_company:'view',data_unit_dispatch:'edit',data_master_employees:'view',data_bbm_request:'edit',data_material_withdrawal:'edit',
  } as UserPermissions)
  if(role==='manager')return merge(setAll('none'),{qc_dashboard:'view',qc_records:'edit',qc_logs:'view',qc_settings:'view',data_unit_dispatch:'view',data_master_employees:'view',data_bbm_request:'edit',data_material_withdrawal:'edit'} as UserPermissions)
  if(role==='admin')return merge(setAll('none'),{qc_dashboard:'view',qc_records:'edit',qc_logs:'view',qc_settings:'edit',data_bbm_request:'edit',data_material_withdrawal:'edit','tindak_lanjut.batalkan':'edit'} as UserPermissions)
  if(role==='mandor_spraying')return merge(setAll('none'),{qc_dashboard:'view',qc_spraying:'edit',qc_cultivator:'edit',qc_records:'view',qc_settings:'view',data_unit_dispatch:'view',data_bbm_request:'edit',data_material_withdrawal:'edit'} as UserPermissions)
  if(role==='mandor_fertilizer')return merge(setAll('none'),{qc_dashboard:'view',qc_fertilizer:'edit',qc_cultivator:'edit',qc_records:'view',qc_settings:'view',data_unit_dispatch:'view',data_bbm_request:'edit',data_material_withdrawal:'edit'} as UserPermissions)
  if(role==='pengunjung')return merge(setAll('none'),{qc_dashboard:'view',qc_records:'view',data_bbm_request:'view',data_material_withdrawal:'view'} as UserPermissions)
  return NONE
}

export function normalizedPermissions(user:Pick<User,'role'|'permissions'>):UserPermissions{
  const defaults=defaultPermissionsForRole(user.role)
  if(user.role==='owner')return defaults
  const custom=user.permissions&&typeof user.permissions==='object'?user.permissions:{}
  const permissions = {...defaults,...custom}
  if (custom.qc_cultivator === undefined) {
    permissions.qc_cultivator = permissions.qc_spraying === 'edit' || permissions.qc_fertilizer === 'edit' ? 'edit' : 'none'
  }
  return permissions
}
export function accessMode(user:Pick<User,'role'|'permissions'>,key:PermissionKey):AccessMode{
  return normalizedPermissions(user)[key]||'none'
}
export function canViewAccess(user:Pick<User,'role'|'permissions'>,key:PermissionKey){return accessMode(user,key)!=='none'}
export function canEditAccess(user:Pick<User,'role'|'permissions'>,key:PermissionKey){return accessMode(user,key)==='edit'}
export function canEditEmployeesAccess(user:Pick<User,'role'|'permissions'>){
  if(user.role==='owner')return true
  if(!['asisten','admin','manager'].includes(user.role))return false
  return canEditAccess(user,'data_master_employees')
}
export function canEditFinalRecord(user:Pick<User,'role'|'permissions'>){return user.role==='owner'||accessMode(user,'ubah_rekaman_final')==='edit'}
export function canCancelFollowUp(user:Pick<User,'role'|'permissions'>){return user.role==='owner'||accessMode(user,'tindak_lanjut.batalkan')==='edit'}
export function isQcMandor(role:Role){return role==='mandor_spraying'||role==='mandor_fertilizer'}
export function qcReportPermissionMode(user:Pick<User,'role'|'permissions'>,key:QcReportPermission):AccessMode{
  if(user.role==='owner')return 'edit'
  const saved=user.permissions?.[key]
  if(saved)return isQcMandor(user.role)&&saved==='edit'?'view':saved
  const input=key.startsWith('qc_spray_')?'qc_spraying':'qc_fertilizer'
  return key.endsWith('_edit')&&canEditAccess(user,input)?'view':'none'
}
export function canActOnQcReport(user:User,record:QcRecord,action:QcReportAction){
  if(user.role==='owner')return true
  if(!canViewAccess(user,'qc_records'))return false
  const mode=qcReportPermissionMode(user,`qc_${record.formType}_report_${action}`)
  const own=Boolean(user.firebaseUid)&&record.ownerUid===user.firebaseUid&&record.inputtedBy===user.username
  return mode==='edit'||mode==='view'&&own
}
export function canOpenDataUnm(user:Pick<User,'role'|'permissions'>){
  return PERMISSION_CATALOG.some(item=>item.group==='Data UnM'&&canViewAccess(user,item.key))
}
export function canOpenQc(user:Pick<User,'role'|'permissions'>){
  return PERMISSION_CATALOG.some(item=>item.group==='Form QC'&&canViewAccess(user,item.key))
}
