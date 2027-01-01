import assert from 'node:assert/strict'
import {readdirSync,readFileSync,statSync} from 'node:fs'
import {join} from 'node:path'
import {test} from 'node:test'
import {extractRequestedPortalRoute,normalizePortalRoute,resolvePortalRouteAccess} from '../src/portalRouteGuard.mjs'
import {filterAuditLogs,mergeQcAuditLogs,projectEmployeeOrgAuditRecords,sanitizeAuditLogsForOfflineCache} from '../src/qcAuditMerge.mjs'
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8')
test('Users & Access offers searchable spreadsheet-style controls and separate Owner confirmation',()=>{
 const ui=read('src/NativeUsersAccess.tsx')
 for(const token of ['Cari pengguna','Filter Role','Simpan Role','Nonaktifkan','Hak Akses Role','Simpan Permission Role','Registrasi','Riwayat']){
   assert.ok(ui.includes(token),token)
 }
 assert.match(ui,/saveNativeUserRole\(/)
 assert.match(ui,/saveNativeUserActive\(/)
 assert.match(ui,/saveNativeRolePermissions\(/)
 assert.match(ui,/setMessage\(success\)/)
 assert.doesNotMatch(ui,/disabled=\{busy\|\|!endpoint\|\|!roles\[u\.uid\]\}/)
})
test('Owner writes require session, audit and Firestore transaction without service account',()=>{
 const service=read('src/nativeOwnerAccess.ts'),rules=read('firestore.rules')
 assert.match(service,/readApprovedFirebaseSession\(\)/)
 assert.match(service,/runTransaction\(db,async tx=>/)
 assert.match(service,/qc_admin_audit/)
 assert.match(service,/getDocFromServer/)
 assert.doesNotMatch(service,/GOOGLE_SERVICE_ACCOUNT_JSON|setCustomUserClaims|firebase-admin/)
 assert.match(rules,/allow update: if validOwnerUserChange\(uid\)/)
 assert.match(rules,/allow update: if validPermissionTemplate\(roleId\)/)
 assert.match(rules,/adminAuditMatches\(/)
 assert.match(rules,/allow update, delete: if false;/)
})
test('role permission catalog is complete and only supported values are accepted',()=>{
 const access=read('src/accessControl.ts')
 const src=read('firestore.rules')
 const roles=read('src/qcNativeRegistration.ts')
 const keys=[...access.matchAll(/\{key:'([^']+)',group:/g)].map(m=>m[1])
 assert.equal(keys.length,new Set(keys).size)
 assert.ok(keys.includes('ubah_rekaman_final'))
 assert.ok(keys.includes('data_bbm_request'))
 assert.ok(keys.includes('tindak_lanjut.batalkan'))
 const templateMatch=src.match(/function validPermissionTemplate\(roleId\)\s*\{[\s\S]*?modes\.keys\(\)\.hasOnly\(\[([\s\S]*?)\]\)/)
 assert.ok(templateMatch,'validPermissionTemplate hasOnly block missing')
 const allowedKeys=[...templateMatch[1].matchAll(/'([^']+)'/g)].map(m=>m[1])
 for(const k of keys){
   assert.ok(allowedKeys.includes(k),'missing in validPermissionTemplate hasOnly: '+k)
 }
 for(const role of ['manager','admin','asisten','mandor_spraying','mandor_fertilizer','pengunjung']){
   assert.ok(roles.includes("'"+role+"'"))
   assert.ok(src.includes("'"+role+"'"))
 }
 assert.match(src,/modes\.values\(\)\.hasOnly\(\['none','view','edit'\]\)/)
 assert.match(src,/function canCancelFollowUp\(\)/)
 assert.match(access,/export function canCancelFollowUp\(/)
 assert.match(src,/validOwnerSelfKaryawanChange\(uid\)/)
 assert.match(src,/'setKaryawan'/)
 assert.match(src,/'approveRegistration','rejectRegistration'/)
 assert.match(roles,/approveRegistration/)
 assert.match(roles,/qc_admin_audit/)
 assert.match(src,/match \/user_preferences\/\{uid\}[\s\S]{0,600}request\.resource\.data\.tema in \['terang','kontras_tinggi'\]/)
})
test('Owner approval provisions users/{uid} atomically via Firestore rules without admin service account',()=>{
 const src=read('src/NativeUsersAccess.tsx')
 const reg=read('src/qcNativeRegistration.ts')
 const rules=read('firestore.rules')
 assert.match(src,/Aktifkan Sekarang/)
 assert.match(src,/Layanan aktivasi akun baru belum dikonfigurasi/)
 assert.doesNotMatch(src,/command\(\{action:'setRole'/)
 assert.match(reg,/export async function registerNativeAccount\(/)
 assert.match(reg,/userDocRef\(db,targetUid\)/)
 assert.match(rules,/function validOwnerUserProvision\(uid\)/)
 assert.match(rules,/allow create: if validOwnerUserProvision\(uid\);/)
})
test('all client Firestore users collection reads and writes are centralized in src/userRepository.ts',()=>{
 const allowed=new Set(['userRepository.ts','qcOwnerFertilizerFirestore.mjs'])
 const srcRoot=new URL('../src',import.meta.url).pathname
 const directRef=/\b(?:collection|doc)\s*\([^)]*['"]users['"]/
 const violations=[]
 function scan(dir){
   for(const entry of readdirSync(dir)){
     const full=join(dir,entry)
     if(statSync(full).isDirectory())scan(full)
     else if(/\.(ts|tsx|js|mjs)$/.test(entry)&&!allowed.has(entry)){
       if(directRef.test(readFileSync(full,'utf8')))violations.push(entry)
     }
   }
 }
 scan(srcRoot)
 assert.deepEqual(violations,[],'Direct Firestore users collection access must go through src/userRepository.ts')
})
test('Task 1 Pengguna & Hak Akses exposes 4 touch-friendly tabs, Add/Reset UI, Matrix view, and strictly read-only Riwayat',()=>{
 const ui=read('src/NativeUsersAccess.tsx')
 const css=read('src/native-users-access.css')
 // 4 tabs & 360px 2x2 grid touch targets
 for(const label of ['Kelola Pengguna','Hak Akses Role','Registrasi','Riwayat']){
   assert.ok(ui.includes(`label:'${label}'`),'missing tab '+label)
 }
 assert.match(ui,/className="ua-page-tabs"/)
 assert.match(css,/@media\(max-width:520px\)[\s\S]*\.ua-page-tabs\{display:grid!important;grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/)
 assert.match(css,/\.ua-page-tabs \.prd-page-tab\{[^}]*min-height:48px/)
 // Kelola Pengguna: Add User form & display-only Reset Password button
 assert.match(ui,/\+ Tambah Pengguna/)
 assert.match(ui,/Atur Ulang Sandi/)
 assert.doesNotMatch(ui,/sendPasswordResetEmail|updatePassword/)
 // Matriks Hak Akses: roles as columns, permissions as rows, checkmarks
 assert.match(ui,/Matriks Hak Akses/)
 assert.match(ui,/ua-matrix-table/)
 assert.match(ui,/ua-check-edit[^>]*>✓</)
 // Persetujuan Pendaftaran: Setujui & Tolak
 assert.match(ui,/Persetujuan Pendaftaran/)
 assert.match(ui,/>Setujui</)
 assert.match(ui,/>Tolak</)
 // Tab Riwayat (NativeAdminLogs): strictly read-only, zero edit/delete actions
 const logsStart=ui.indexOf('export function NativeAdminLogs(')
 const logsEnd=ui.indexOf('export default function NativeUsersAccess()')
 assert.ok(logsStart>=0&&logsEnd>logsStart)
 const logsBlock=ui.slice(logsStart,logsEnd)
 assert.match(logsBlock,/data-readonly-audit="true"/)
 assert.match(logsBlock,/Hanya-baca · Permanen/)
 assert.doesNotMatch(logsBlock,/>(?:Ubah|Edit|Hapus|Delete|Simpan|Setujui|Tolak)</i)
 assert.doesNotMatch(logsBlock,/updateDoc|deleteDoc|setDoc|addDoc/)
})
test('account operations (karyawan_id linking, account creation), detailed audit, and 5 append-only log rules are wired',()=>{
 const ui=read('src/NativeUsersAccess.tsx')
 const service=read('src/nativeOwnerAccess.ts')
 const rules=read('firestore.rules')
 // Employee linking & uniqueness guard
 assert.match(ui,/saveNativeUserKaryawan\(/)
 assert.match(ui,/Tautan Karyawan/)
 assert.match(ui,/Simpan Karyawan/)
 assert.match(ui,/master_employees/)
 assert.match(service,/export async function saveNativeUserKaryawan\(/)
 assert.match(service,/master_employees/)
 assert.match(service,/Satu karyawan hanya boleh ditautkan ke satu akun/)
 // Real account creation path (createUser backend or instant Firebase-native account + approval)
 assert.match(ui,/registerNativeAccount\(/)
 assert.match(ui,/action:'createUser'/)
 // Detailed per-key permission diff audit + read-only log filters
 assert.match(service,/function summarizePermissionDiff\(/)
 assert.match(rules,/function adminAuditMatchesDiff\(/)
 assert.match(rules,/adminAuditMatchesDiff\(next\.adminAuditId,'setPermissions',roleId\)/)
 assert.match(ui,/AUDIT_ACTION_LABELS/)
 assert.match(ui,/actorNames=\{actorNames\}/)
 // 5 append-only log collections strictly guarded in firestore.rules
 const block=name=>{
   const m=rules.match(new RegExp(`match \\/${name}\\/\\{[^}]+\\}\\s*\\{[\\s\\S]*?\\n\\s{4}\\}`))
   assert.ok(m,'missing rules block for '+name)
   return m[0]
 }
 assert.match(block('qc_admin_audit'),/request\.resource\.data\.before != request\.resource\.data\.after[\s\S]*allow update, delete: if false;/)
 assert.match(block('qc_operational_audit'),/request\.resource\.data\.formType in \['spray','fertilizer','cultivator'\][\s\S]*allow update, delete: if false;/)
 assert.match(block('rekaman_ubah'),/request\.resource\.data\.nilai_lama != request\.resource\.data\.nilai_baru[\s\S]*allow update, delete: if false;/)
 assert.match(block('rekaman_hapus'),/resource\.data\.get\('dipulihkan_oleh',''\) == ''[\s\S]*allow delete: if false;/)
 assert.match(block('import_batch'),/request\.resource\.data\.retention_state == 'full'[\s\S]*allow update, delete: if false;/)
 // Gelombang 3 (urutan 6 & 7): password reset link service + audited button in user table
 assert.match(service,/import \{sendPasswordResetEmail\} from 'firebase\/auth'/)
 assert.match(service,/export async function sendNativeUserPasswordReset\(/)
 assert.match(service,/action:'resetPassword'/)
 assert.match(ui,/sendNativeUserPasswordReset\(/)
 assert.match(ui,/resetPassword:'Atur Ulang Sandi'/)
 assert.match(ui,/onClick=\{\(\)=>void resetPassword\(row\)\}>Atur Ulang Sandi</)
 assert.match(rules,/next\.passwordResetSentAt == request\.time/)
 assert.match(rules,/adminAuditMatches\(next\.adminAuditId,'resetPassword',uid,'requested','link_sent'\)/)
 assert.match(block('qc_admin_audit'),/'resetPassword'/)
})
test('Gelombang 4: direct-URL route guard blocks non-Owner & offline access to Users & Access across hash, query, and pathname',()=>{
 assert.equal(normalizePortalRoute('#users'),'users')
 assert.equal(normalizePortalRoute('/react/users-access/'),'users')
 assert.equal(normalizePortalRoute('/pengguna/hak-akses'),'users')
 assert.equal(extractRequestedPortalRoute({hash:'#users',search:'',pathname:'/react/'}),'users')
 assert.equal(extractRequestedPortalRoute({hash:'',search:'?page=users_access',pathname:'/react/'}),'users')
 assert.equal(extractRequestedPortalRoute({hash:'',search:'',pathname:'/react/pengguna'}),'users')
 assert.equal(extractRequestedPortalRoute({hash:'',search:'',pathname:'/react/index.html'}),'')
 for(const role of ['admin','manager','asisten','mandor_spraying','mandor_fertilizer','pengunjung']){
   const denied=resolvePortalRouteAccess('users',{role,offline:false,allowedIds:['qc/records','reports']})
   assert.equal(denied.allowed,false,role+' must not access users')
   assert.equal(denied.targetId,'home')
   assert.equal(denied.reason,'owner_only')
 }
 const offlineOwner=resolvePortalRouteAccess('users',{role:'owner',offline:true,allowedIds:['qc/records']})
 assert.equal(offlineOwner.allowed,false)
 assert.equal(offlineOwner.reason,'offline')
 const onlineOwner=resolvePortalRouteAccess('users',{role:'owner',offline:false,allowedIds:['qc/records']})
 assert.equal(onlineOwner.allowed,true)
 assert.equal(onlineOwner.targetId,'users')
 const forbiddenOther=resolvePortalRouteAccess('company',{role:'mandor_spraying',offline:false,allowedIds:['qc/records']})
 assert.equal(forbiddenOther.allowed,false)
 assert.equal(forbiddenOther.reason,'forbidden')
 const allowedOther=resolvePortalRouteAccess('qc/records',{role:'mandor_spraying',offline:false,allowedIds:['qc/records']})
 assert.equal(allowedOther.allowed,true)
 assert.equal(allowedOther.targetId,'qc/records')
})
test('Gelombang 4: portal route guard, defense-in-depth Owner denial, Users/Matrix/Riwayat polish, and 360px CSS are wired',()=>{
 const portal=read('src/NativeSidebarPortal.tsx')
 const ui=read('src/NativeUsersAccess.tsx')
 const css=read('src/native-users-access.css')
 assert.match(portal,/extractRequestedPortalRoute\(window\.location\)/)
 assert.match(portal,/resolvePortalRouteAccess\(requested/)
 assert.match(portal,/addEventListener\('hashchange'/)
 assert.match(portal,/addEventListener\('popstate'/)
 assert.match(portal,/routeNotice/)
 assert.match(ui,/data-owner-denied="true"/)
 assert.match(ui,/Filter Status/)
 assert.match(ui,/ua-matrix-cell-btn/)
 assert.match(ui,/Hanya yang berubah/)
 assert.match(ui,/ua-audit-badge/)
 assert.match(ui,/ua-audit-diff/)
 assert.match(css,/\.ua-workspace\{[^}]*overflow-x:clip/)
 assert.match(css,/@media\(max-width:420px\)[\s\S]*\.ua-filters input,\.ua-filters select\{min-height:44px;font-size:16px\}/)
 assert.match(css,/@media\(max-width:420px\)[\s\S]*\.ua-sticky-col\{min-width:142px;max-width:164px/)
})
test('Gelombang 5: scoped audit projections & minimal offline cache strip before/after and sensitive details',()=>{
 const merged=mergeQcAuditLogs([],[],[
   {id:'a1',Timestamp:'2026-12-07T10:00:00.000Z',actorUid:'u-owner',action:'setRole',target:'u-budi',before:'pengunjung',after:'asisten'},
 ],{actorNames:{'u-owner':'@owner','u-budi':'@budi'}})
 assert.equal(merged.length,1)
 assert.equal(merged[0].Source,'Firestore Admin')
 assert.equal(merged[0].Username,'@owner')
 assert.equal(merged[0].ActionType,'Ubah Role')
 assert.match(String(merged[0].Description),/@budi/)
 assert.match(String(merged[0].Description),/pengunjung → asisten/)
 const empLogs=projectEmployeeOrgAuditRecords([
   {id:'e1',employeeDocId:'emp-1',employeeId:'NIK01',employeeName:'Budi',actorUid:'u-owner',actorName:'owner',beforeJobTitle:'Mandor',afterJobTitle:'Asisten',beforeSupervisorEmployeeId:'NIK00',afterSupervisorEmployeeId:'NIK99',beforeSupervisorName:'Lama',afterSupervisorName:'Baru',Timestamp:'2026-12-07T04:00:00.000Z'},
 ],{actorNames:{'u-owner':'@owner'}})
 assert.equal(empLogs.length,1)
 assert.equal(empLogs[0].Source,'employee_org_audit')
 assert.match(String(empLogs[0].Description),/Jabatan: Mandor/)
 assert.match(String(empLogs[0].Description),/Atasan: Baru/)
 // Offline cache sanitizer MUST strip Description, BeforeValue, AfterValue, target, and device details
 const offlineSafe=sanitizeAuditLogsForOfflineCache([...merged,...empLogs])
 assert.equal(offlineSafe.length,2)
 for(const row of offlineSafe){
   assert.deepEqual(Object.keys(row).sort(),['ActionType','AuditId','OfflineSummaryOnly','Source','Timestamp','Username'])
   assert.equal(row.OfflineSummaryOnly,true)
   const serialized=JSON.stringify(row)
   assert.doesNotMatch(serialized,/pengunjung|@budi|Atasan Lama|Atasan Baru|NIK01/)
 }
 const filteredRange=filterAuditLogs([...merged,...empLogs],{dateFrom:'2026-12-07',dateTo:'2026-12-07',source:'employee_org_audit'})
 assert.equal(filteredRange.length,1)
 assert.equal(filteredRange[0].ActionType,'UBAH_STRUKTUR_KARYAWAN')
 const filteredOut=filterAuditLogs([...merged,...empLogs],{dateFrom:'2026-12-08'})
 assert.equal(filteredOut.length,0)
})
test('Gelombang 5: 11 out-of-scope collections are excluded, no rules relaxation on qc_fertilizer_owner_corrections, and minimal offline cache is enforced',()=>{
 const api=read('src/api.ts')
 const merge=read('src/qcAuditMerge.mjs')
 const adminPages=read('src/AdminPages.tsx')
 const emp=read('src/MasterEmployeeWorkspace.tsx')
 const rules=read('firestore.rules')
 const portal=read('src/NativeSidebarPortal.tsx')
 const forbiddenSources=[
   'master_import_logs','master_activity_import_logs','master_resource_import_logs',
   'monthly_plan_import_logs','daily_plan_import_logs','actual_plan_import_logs',
   'unit_events','qc_fertilizer_owner_corrections','qc_archive_markers',
   'qc_archive_history','master_activity_catalog_history',
 ]
 for(const col of forbiddenSources){
   assert.ok(!api.includes(col),'api.ts must not read out-of-scope collection: '+col)
   assert.ok(!merge.includes(col),'qcAuditMerge.mjs must not project out-of-scope collection: '+col)
 }
 const corrBlock=rules.match(/match \/qc_fertilizer_owner_corrections\/\{auditId\}\s*\{[\s\S]*?\n\s{4}\}/)
 assert.ok(corrBlock,'missing qc_fertilizer_owner_corrections rules block')
 assert.doesNotMatch(corrBlock[0],/allow list:/,'must not relax list permission on qc_fertilizer_owner_corrections')
 assert.match(api,/projectEmployeeOrgAuditRecords/)
 assert.match(api,/sanitizeAuditLogsForOfflineCache/)
 assert.match(api,/employee_org_audit/)
 assert.match(api,/clearCachedActivityLogs/)
 assert.match(portal,/clearCachedActivityLogs\(\)/)
 assert.match(adminPages,/filterAuditLogs\(/)
 assert.match(adminPages,/Rincian sebelum → sesudah hanya dimuat saat online/)
 assert.match(adminPages,/Dari tanggal WIT/)
 assert.match(adminPages,/Sampai tanggal WIT/)
 assert.match(adminPages,/data-readonly-audit="true"/)
 assert.match(emp,/writeBatch\(firestoreDb\)/)
 assert.match(emp,/employee_org_audit/)
 const empAuditBlock=rules.match(/match \/employee_org_audit\/\{auditId\}\s*\{[\s\S]*?\n\s{4}\}/)
 assert.ok(empAuditBlock,'missing employee_org_audit rules block')
 assert.match(empAuditBlock[0],/allow update, delete: if false;/)
})
test('Users & Access detects and allows syncing unpersisted catalog permission keys',()=>{
 const ui=read('src/NativeUsersAccess.tsx')
 assert.match(ui,/unsyncedRoleKeys/)
 assert.match(ui,/const canSaveTemplate=dirtyPermissions>0\|\|unsyncedCount>0/)
 assert.match(ui,/disabled=\{busy\|\|!canSaveTemplate\} onClick=\{\(\)=>void saveTemplate\(\)\}>Simpan Permission Role</)
})





