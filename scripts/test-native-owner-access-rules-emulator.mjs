import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {initializeTestEnvironment,assertSucceeds,assertFails} from '@firebase/rules-unit-testing'
import {collection,doc,getDoc,getDocs,setDoc,updateDoc,deleteDoc,writeBatch,serverTimestamp} from 'firebase/firestore'
const rules=readFileSync(new URL('../firestore.rules',import.meta.url),'utf8')
const env=await initializeTestEnvironment({
 projectId:'demo-qc-native-owner-access',
 firestore:{host:'127.0.0.1',port:8085,rules}
})
const keys=['qc_dashboard','qc_spraying','qc_fertilizer','qc_records','qc_logs','qc_settings',
 'data_plan_summary','data_plan_monthly','data_plan_monthly_import','data_plan_daily','data_plan_daily_import',
 'data_plan_actual','data_plan_actual_import','data_plan_reconciliation','data_master_paddock_list',
 'data_master_paddock_import','data_master_activity_list','data_master_activity_manage',
 'data_master_activity_resources','data_master_activity_import','data_company','data_unit_dispatch','data_master_employees']
const fullCatalogKeys=[...keys,
 'qc_spray_report_edit','qc_spray_report_delete','qc_fertilizer_report_edit','qc_fertilizer_report_delete',
 'qc_cultivator','ubah_rekaman_final','data_bbm_request','data_material_withdrawal','tindak_lanjut.batalkan']
const permissions=Object.fromEntries(keys.map(k=>[k,'view']))
const fullPermissions=Object.fromEntries(fullCatalogKeys.map(k=>[k,'view']))
const audit=(actorUid,action,target,before,after)=>({actorUid,action,target,before,after,createdAt:serverTimestamp()})
const auditDoc=(db,id)=>doc(db,'qc_admin_audit',id)
const id=number=>'ua_'+String(number).padStart(32,'0')
const ownerUid='owner-owner-access',managerUid='target-manager-access',mandorUid='mandor-access'
try{
 await env.withSecurityRulesDisabled(async context=>{
   const db=context.firestore()
   await setDoc(doc(db,'users',ownerUid),{role:'owner',username:'owner',status:'approved',active:true,fullName:'Owner'})
   await setDoc(doc(db,'users',managerUid),{role:'manager',username:'manager',status:'approved',active:true,fullName:'Manager'})
   await setDoc(doc(db,'users',mandorUid),{role:'mandor_fertilizer',username:'mandor',status:'approved',active:true,fullName:'Mandor'})
   await setDoc(doc(db,'firebase_registration_requests','pending-reg-1'),{
     username:'calon1',fullName:'Calon Satu',email:'calon1@example.test',requestedRole:'asisten',status:'pending',createdAt:serverTimestamp(),source:'firebase_native'
   })
   await setDoc(doc(db,'firebase_registration_requests','pending-reg-2'),{
     username:'calon2',fullName:'Calon Dua',email:'calon2@example.test',requestedRole:'manager',status:'pending',createdAt:serverTimestamp(),source:'firebase_native'
   })
   await setDoc(doc(db,'firebase_registration_requests','legacy-reg-3'),{
     username:'calon3',fullName:'Calon Tiga',email:'calon3@example.test',requestedRole:'pengunjung',approvedRole:'pengunjung',status:'approved_for_provisioning',createdAt:serverTimestamp(),source:'firebase_native'
   })
 })
 const owner=env.authenticatedContext(ownerUid).firestore()
 const manager=env.authenticatedContext(managerUid).firestore()
 const mandor=env.authenticatedContext(mandorUid).firestore()
 const applicant1=env.authenticatedContext('pending-reg-1',{email:'calon1@example.test'}).firestore()
 const managerRef=doc(owner,'users',managerUid)
 const ownerRef=doc(owner,'users',ownerUid)
 const addUserChange=(db,target,props,auditId,action,before,after)=>{
   const batch=writeBatch(db)
   batch.update(doc(db,'users',target),{...props,adminUpdatedAt:serverTimestamp(),adminUpdatedBy:ownerUid,adminAuditId:auditId})
   batch.set(auditDoc(db,auditId),audit(ownerUid,action,target,before,after))
   return batch.commit()
 }
 // Neither a regular user nor an Owner can bypass append-only audit.
 await assertFails(updateDoc(doc(manager,'users',managerUid),{role:'owner'}))
 await assertFails(updateDoc(managerRef,{role:'asisten'}))
 await assertFails(addUserChange(owner,ownerUid,{role:'manager'},id(1),'setRole','owner','manager'))
 await assertFails(addUserChange(owner,managerUid,{role:'owner'},id(2),'setRole','manager','owner'))
 await assertFails(addUserChange(owner,managerUid,{email:'fake@demo.invalid'},id(3),'setRole','manager','asisten'))
 await assertFails(setDoc(auditDoc(owner,id(4)),audit(ownerUid,'setRole',managerUid,'manager','asisten')))
 // Owner role change; audit must be atomically present and immutable.
 await assertSucceeds(addUserChange(owner,managerUid,{role:'asisten'},id(5),'setRole','manager','asisten'))
 assert.equal((await getDoc(managerRef)).data().role,'asisten')
 const savedAudit=await getDoc(auditDoc(owner,id(5)))
 assert.equal(savedAudit.data().target,managerUid)
 await assertFails(updateDoc(auditDoc(owner,id(5)),{before:'owner'}))
 await assertFails(updateDoc(doc(mandor,'users',managerUid),{role:'admin'}))
 // Active status means application access, not disabling Firebase Auth account.
 await assertSucceeds(addUserChange(owner,managerUid,{active:false},id(6),'setActive','active','inactive'))
 assert.equal((await getDoc(managerRef)).data().active,false)
 await assertFails(getDoc(doc(manager,'role_access','manager')))
 await assertSucceeds(addUserChange(owner,managerUid,{active:true},id(7),'setActive','inactive','active'))
 // Owner karyawan_id linking (both target user and Owner self) with atomic setKaryawan audit.
 await assertFails(updateDoc(managerRef,{karyawan_id:'emp_01'}))
 await assertFails(addUserChange(owner,managerUid,{karyawan_id:'bad id with spaces'},id(14),'setKaryawan','','bad id with spaces'))
 await assertSucceeds(addUserChange(owner,managerUid,{karyawan_id:'emp_01'},id(15),'setKaryawan','','emp_01'))
 assert.equal((await getDoc(managerRef)).data().karyawan_id,'emp_01')
 await assertSucceeds(addUserChange(owner,managerUid,{karyawan_id:''},id(16),'setKaryawan','emp_01',''))
 assert.equal((await getDoc(managerRef)).data().karyawan_id,'')
 await assertSucceeds(addUserChange(owner,ownerUid,{karyawan_id:'emp_owner_1'},id(17),'setKaryawan','','emp_owner_1'))
 assert.equal((await getDoc(ownerRef)).data().karyawan_id,'emp_owner_1')
 await assertFails(addUserChange(mandor,managerUid,{karyawan_id:'emp_02'},id(18),'setKaryawan','','emp_02'))
 // Owner password-reset audit on approved non-Owner user succeeds; non-Owner, self-Owner, or forged audit fails.
 await assertFails(updateDoc(managerRef,{passwordResetSentAt:serverTimestamp()}))
 await assertFails(addUserChange(mandor,managerUid,{passwordResetSentAt:serverTimestamp()},id(26),'resetPassword','requested','link_sent'))
 await assertFails(addUserChange(owner,ownerUid,{passwordResetSentAt:serverTimestamp()},id(27),'resetPassword','requested','link_sent'))
 await assertFails(addUserChange(owner,managerUid,{passwordResetSentAt:serverTimestamp()},id(28),'resetPassword','requested','wrong_after'))
 await assertSucceeds(addUserChange(owner,managerUid,{passwordResetSentAt:serverTimestamp()},id(29),'resetPassword','requested','link_sent'))
 assert.equal((await getDoc(auditDoc(owner,id(29)))).data().action,'resetPassword')
 assert.equal((await getDoc(auditDoc(owner,id(29)))).data().after,'link_sent')
 // Complete and validated role template including ubah_rekaman_final, data_bbm_request, and tindak_lanjut.batalkan.
 const template=(db,roleId,entry,idValue)=>{
   const batch=writeBatch(db)
   batch.set(doc(db,'role_access',roleId),{role:roleId,permissions:entry,updatedAt:serverTimestamp(),updatedBy:ownerUid,adminAuditId:idValue})
   batch.set(auditDoc(db,idValue),audit(ownerUid,'setPermissions',roleId,'template','updated'))
   return batch.commit()
 }
 await assertSucceeds(template(owner,'asisten',permissions,id(8)))
 assert.equal((await getDoc(doc(owner,'role_access','asisten'))).data().permissions.qc_records,'view')
 await assertFails(template(owner,'owner',permissions,id(9)))
 await assertFails(template(owner,'manager',{...permissions,qc_records:'root'},id(10)))
 await assertFails(template(owner,'manager',{qc_records:'edit'},id(11)))
 await assertFails(template(mandor,'manager',permissions,id(12)))
 await assertSucceeds(template(owner,'asisten',{...fullPermissions,ubah_rekaman_final:'none',data_bbm_request:'edit','tindak_lanjut.batalkan':'edit'},id(13)))
 const savedAsisten=(await getDoc(doc(owner,'role_access','asisten'))).data().permissions
 assert.equal(savedAsisten.qc_cultivator,'view')
 assert.equal(savedAsisten.data_bbm_request,'edit')
 assert.equal(savedAsisten['tindak_lanjut.batalkan'],'edit')
 await assertFails(template(owner,'asisten',{...fullPermissions,unknown_key:'edit'},id(19)))
 await assertFails(updateDoc(ownerRef,{role:'manager'}))
 await assertFails(updateDoc(doc(owner,'role_access','asisten'),{role:'owner'}))
 // Validated user_preferences/{uid} writes (own user only, strict schema, no delete).
 const validPref={
   tema:'kontras_tinggi',ukuran_teks:'besar',autoSync:true,autoClearSynced:false,
   diperbarui_pada_wit:'2026-12-07 14:00:00 WIT',diperbarui_pada:serverTimestamp(),
 }
 await assertSucceeds(setDoc(doc(manager,'user_preferences',managerUid),validPref,{merge:true}))
 await assertFails(setDoc(doc(manager,'user_preferences',ownerUid),validPref))
 await assertFails(setDoc(doc(manager,'user_preferences',managerUid),{...validPref,tema:'gelap_invalid'}))
 await assertFails(setDoc(doc(manager,'user_preferences',managerUid),{...validPref,extraField:true}))
 await assertFails(deleteDoc(doc(manager,'user_preferences',managerUid)))
 // Registration approval atomically creates users/{uid} + approveRegistration audit so applicant can log in immediately.
 const reg1Ref=doc(owner,'firebase_registration_requests','pending-reg-1')
 await assertFails(getDoc(doc(applicant1,'users','pending-reg-1')))
 await assertFails(getDoc(doc(applicant1,'role_access','asisten')))
 await assertFails(updateDoc(reg1Ref,{status:'approved',approvedRole:'asisten',reviewedBy:ownerUid,reviewedAt:serverTimestamp(),adminAuditId:id(20)}))
 const forgedBatch=writeBatch(owner)
 forgedBatch.update(reg1Ref,{status:'approved',approvedRole:'asisten',reviewedBy:ownerUid,reviewedAt:serverTimestamp(),adminAuditId:id(24)})
 forgedBatch.set(doc(owner,'users','pending-reg-1'),{
   username:'calon1',fullName:'Calon Satu',email:'forged@example.test',role:'asisten',active:true,status:'approved',
   firebaseUid:'pending-reg-1',createdAt:serverTimestamp(),approvedBy:ownerUid,approvedAt:serverTimestamp(),adminAuditId:id(24)
 })
 forgedBatch.set(auditDoc(owner,id(24)),audit(ownerUid,'approveRegistration','pending-reg-1','pending','asisten'))
 await assertFails(forgedBatch.commit())
 const approveBatch=writeBatch(owner)
 approveBatch.update(reg1Ref,{status:'approved',approvedRole:'asisten',reviewedBy:ownerUid,reviewedAt:serverTimestamp(),adminAuditId:id(20)})
 approveBatch.set(doc(owner,'users','pending-reg-1'),{
   username:'calon1',fullName:'Calon Satu',email:'calon1@example.test',role:'asisten',active:true,status:'approved',
   firebaseUid:'pending-reg-1',createdAt:serverTimestamp(),approvedBy:ownerUid,approvedAt:serverTimestamp(),adminAuditId:id(20)
 })
 approveBatch.set(auditDoc(owner,id(20)),audit(ownerUid,'approveRegistration','pending-reg-1','pending','asisten'))
 await assertSucceeds(approveBatch.commit())
 assert.equal((await getDoc(auditDoc(owner,id(20)))).data().action,'approveRegistration')
 assert.equal((await getDoc(doc(applicant1,'users','pending-reg-1'))).data().status,'approved')
 await assertSucceeds(getDoc(doc(applicant1,'role_access','asisten')))
 const legacyBatch=writeBatch(owner)
 legacyBatch.update(doc(owner,'firebase_registration_requests','legacy-reg-3'),{status:'approved',approvedRole:'pengunjung',reviewedBy:ownerUid,reviewedAt:serverTimestamp(),adminAuditId:id(25)})
 legacyBatch.set(doc(owner,'users','legacy-reg-3'),{
   username:'calon3',fullName:'Calon Tiga',email:'calon3@example.test',role:'pengunjung',active:true,status:'approved',
   firebaseUid:'legacy-reg-3',createdAt:serverTimestamp(),approvedBy:ownerUid,approvedAt:serverTimestamp(),adminAuditId:id(25)
 })
 legacyBatch.set(auditDoc(owner,id(25)),audit(ownerUid,'approveRegistration','legacy-reg-3','approved_for_provisioning','pengunjung'))
 await assertSucceeds(legacyBatch.commit())
 const reg2Ref=doc(owner,'firebase_registration_requests','pending-reg-2')
 const rejectBatch=writeBatch(owner)
 rejectBatch.update(reg2Ref,{status:'rejected',approvedRole:'',rejectionReason:'Data belum sesuai',reviewedBy:ownerUid,reviewedAt:serverTimestamp(),adminAuditId:id(21)})
 rejectBatch.set(auditDoc(owner,id(21)),audit(ownerUid,'rejectRegistration','pending-reg-2','pending','rejected'))
 await assertSucceeds(rejectBatch.commit())
 assert.equal((await getDoc(auditDoc(owner,id(21)))).data().action,'rejectRegistration')
 // Detailed per-key diff in setPermissions audit succeeds, while identical before==after or delete fails.
 const diffBatchOk=writeBatch(owner)
 diffBatchOk.set(doc(owner,'role_access','asisten'),{role:'asisten',permissions:{...fullPermissions,qc_records:'edit',data_bbm_request:'edit'},updatedAt:serverTimestamp(),updatedBy:ownerUid,adminAuditId:id(22)})
 diffBatchOk.set(auditDoc(owner,id(22)),audit(ownerUid,'setPermissions','asisten','qc_records:view, data_bbm_request:view','qc_records:edit, data_bbm_request:edit'))
 await assertSucceeds(diffBatchOk.commit())
 assert.equal((await getDoc(auditDoc(owner,id(22)))).data().after,'qc_records:edit, data_bbm_request:edit')
 await assertFails(deleteDoc(auditDoc(owner,id(22))))
 const diffBatchSame=writeBatch(owner)
 diffBatchSame.set(doc(owner,'role_access','asisten'),{role:'asisten',permissions:{...fullPermissions,qc_records:'edit'},updatedAt:serverTimestamp(),updatedBy:ownerUid,adminAuditId:id(23)})
 diffBatchSame.set(auditDoc(owner,id(23)),audit(ownerUid,'setPermissions','asisten','same','same'))
 await assertFails(diffBatchSame.commit())
 // Append-only qc_operational_audit rejects invalid formType and blocks update/delete.
 const badOpBatch=writeBatch(owner)
 badOpBatch.set(doc(owner,'qc_records','qc-v2-bad-form'),{
   id:'qc-v2-bad-form',ownerUid,inputtedBy:'owner',clientRevision:'rev-bad-1',operationalSaveId:'op-bad-1',
   formType:'unknown_form',saveType:'ready',date:'2026-12-07',updatedAt:serverTimestamp()
 })
 badOpBatch.set(doc(owner,'qc_operational_audit','qc-v2-bad-form:rev-bad-1'),{
   recordId:'qc-v2-bad-form',revision:'rev-bad-1',actorUid:ownerUid,username:'owner',
   formType:'unknown_form',saveType:'ready',createdAt:serverTimestamp()
 })
 await assertFails(badOpBatch.commit())
 // Append-only rekaman_ubah: strict schema, authorized actor only, immutable forever.
 const validUbah={
   tabel:'qc_records',id_rekaman:'qc-v2-001',kolom:'actualAreaHa',
   nilai_lama:'10',nilai_baru:'12',diubah_oleh:'owner',diubah_oleh_uid:ownerUid,
   waktu_wit:'07 Des 2026, 21.00 WIT',tanggal_wit:'2026-12-07',waktu:serverTimestamp(),alasan:'Koreksi luas lapangan'
 }
 const ubahRef=doc(owner,'rekaman_ubah','ubah-1')
 await assertSucceeds(setDoc(ubahRef,validUbah))
 await assertFails(setDoc(doc(mandor,'rekaman_ubah','ubah-mandor'),{...validUbah,diubah_oleh:'mandor',diubah_oleh_uid:mandorUid}))
 await assertFails(setDoc(doc(owner,'rekaman_ubah','ubah-same'),{...validUbah,nilai_baru:'10'}))
 await assertFails(setDoc(doc(owner,'rekaman_ubah','ubah-extra'),{...validUbah,extraField:1}))
 await assertFails(updateDoc(ubahRef,{alasan:'Diubah paksa'}))
 await assertFails(deleteDoc(ubahRef))
 // Append-only rekaman_hapus: append + one-time authorized restore only, never hard-deleted.
 const validHapus={
   tabel:'bbm_requests',id_rekaman:'bbm-001',alasan:'Duplikat input mandor',
   dihapus_oleh:'mandor',dihapus_oleh_uid:mandorUid,waktu_wit:'07 Des 2026, 21.05 WIT',
   waktu:serverTimestamp(),dipulihkan_oleh:'',waktu_pulih:null,snapshot:{id:'bbm-001'}
 }
 const hapusRefMandor=doc(mandor,'rekaman_hapus','hapus-1')
 const hapusRefOwner=doc(owner,'rekaman_hapus','hapus-1')
 await assertSucceeds(setDoc(hapusRefMandor,validHapus))
 await assertFails(setDoc(doc(mandor,'rekaman_hapus','hapus-bad'),{...validHapus,dipulihkan_oleh:'mandor'}))
 await assertFails(updateDoc(hapusRefMandor,{dipulihkan_oleh:'mandor',waktu_pulih_wit:'07 Des 2026, 21.10 WIT',waktu_pulih:serverTimestamp()}))
 await assertSucceeds(updateDoc(hapusRefOwner,{dipulihkan_oleh:'owner',waktu_pulih_wit:'07 Des 2026, 21.10 WIT',waktu_pulih:serverTimestamp()}))
 // Second restore attempt must fail (one-time restore).
 await assertFails(updateDoc(hapusRefOwner,{dipulihkan_oleh:'owner2',waktu_pulih_wit:'07 Des 2026, 21.12 WIT',waktu_pulih:serverTimestamp()}))
 await assertFails(deleteDoc(hapusRefOwner))
 // Append-only import_batch: strict schema, optional storage metadata, immutable forever.
 const validBatch={
   username:'mandor',uid:mandorUid,modul:'master_paddocks',jenis:'ekspor',
   berkas:'master_paddocks_semua_2026-12-07.xlsx',versi_format:'v1',
   jumlah_baris:25,jumlah_gagal:0,status:'BERHASIL',
   berkas_storage_path:'excel/export/master_paddocks/2026-12-07/file.xlsx',storage_bucket:'qc-excel-exports',
   retention_state:'full',waktu_wit:'07 Des 2026, 21.15 WIT',tanggal_wit:'2026-12-07',waktu:serverTimestamp()
 }
 const batchRefMandor=doc(mandor,'import_batch','batch-1')
 await assertSucceeds(setDoc(batchRefMandor,validBatch))
 const {berkas_storage_path:_p,storage_bucket:_b,...validBatchMinimal}=validBatch
 await assertSucceeds(setDoc(doc(mandor,'import_batch','batch-2'),validBatchMinimal))
 await assertFails(setDoc(doc(mandor,'import_batch','batch-bad-status'),{...validBatch,status:'UNKNOWN'}))
 await assertFails(setDoc(doc(mandor,'import_batch','batch-neg'),{...validBatch,jumlah_baris:-1}))
 await assertFails(setDoc(doc(mandor,'import_batch','batch-extra'),{...validBatch,injected:true}))
 await assertFails(updateDoc(doc(owner,'import_batch','batch-1'),{status:'GAGAL'}))
 await assertFails(deleteDoc(doc(owner,'import_batch','batch-1')))
 // Append-only employee_org_audit: Owner/Asisten can append valid hierarchy diff, never update/delete.
 const validEmpAudit={
   employeeDocId:'emp-01',employeeId:'NIK001',employeeName:'Budi',
   actorUid:ownerUid,actorName:'owner',
   beforeJobTitle:'Mandor',afterJobTitle:'Mandor',
   beforeSupervisorEmployeeId:'NIK000',afterSupervisorEmployeeId:'NIK099',
   beforeSupervisorName:'Atasan Lama',afterSupervisorName:'Atasan Baru',
   createdAt:serverTimestamp(),
 }
 const empAuditRef=doc(owner,'employee_org_audit','emp-audit-1')
 await assertSucceeds(setDoc(empAuditRef,validEmpAudit))
 await assertFails(setDoc(doc(mandor,'employee_org_audit','emp-audit-mandor'),{...validEmpAudit,actorUid:mandorUid,actorName:'mandor'}))
 await assertFails(setDoc(doc(owner,'employee_org_audit','emp-audit-noop'),{...validEmpAudit,afterSupervisorEmployeeId:'NIK000',afterSupervisorName:'Atasan Lama'}))
 await assertFails(setDoc(doc(owner,'employee_org_audit','emp-audit-extra'),{...validEmpAudit,injected:true}))
 await assertFails(updateDoc(empAuditRef,{afterSupervisorName:'Diubah'}))
 await assertFails(deleteDoc(empAuditRef))
 // qc_fertilizer_owner_corrections remains get-only (no allow list relaxation for any user, including Owner).
 await assertFails(getDocs(collection(owner,'qc_fertilizer_owner_corrections')))
 await assertFails(getDocs(collection(mandor,'qc_fertilizer_owner_corrections')))
 process.stdout.write('PASS: Owner-only audited role/status/karyawan_id/resetPassword, 31-key templates, diff audit, preferences schema, registration instant activation, and append-only audit collections\n')
}finally{await env.cleanup()}


