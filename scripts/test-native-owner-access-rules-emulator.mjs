import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {initializeTestEnvironment,assertSucceeds,assertFails} from '@firebase/rules-unit-testing'
import {doc,getDoc,setDoc,updateDoc,deleteDoc,writeBatch,serverTimestamp} from 'firebase/firestore'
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
 'qc_cultivator','ubah_rekaman_final','data_bbm_request','tindak_lanjut.batalkan']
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
 })
 const owner=env.authenticatedContext(ownerUid).firestore()
 const manager=env.authenticatedContext(managerUid).firestore()
 const mandor=env.authenticatedContext(mandorUid).firestore()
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
 // Registration review requires atomic approveRegistration / rejectRegistration audit.
 const reg1Ref=doc(owner,'firebase_registration_requests','pending-reg-1')
 await assertFails(updateDoc(reg1Ref,{status:'approved_for_provisioning',approvedRole:'asisten',reviewedBy:ownerUid,reviewedAt:serverTimestamp()}))
 const approveBatch=writeBatch(owner)
 approveBatch.update(reg1Ref,{status:'approved_for_provisioning',approvedRole:'asisten',reviewedBy:ownerUid,reviewedAt:serverTimestamp(),adminAuditId:id(20)})
 approveBatch.set(auditDoc(owner,id(20)),audit(ownerUid,'approveRegistration','pending-reg-1','pending','asisten'))
 await assertSucceeds(approveBatch.commit())
 assert.equal((await getDoc(auditDoc(owner,id(20)))).data().action,'approveRegistration')
 const reg2Ref=doc(owner,'firebase_registration_requests','pending-reg-2')
 const rejectBatch=writeBatch(owner)
 rejectBatch.update(reg2Ref,{status:'rejected',approvedRole:'',rejectionReason:'Data belum sesuai',reviewedBy:ownerUid,reviewedAt:serverTimestamp(),adminAuditId:id(21)})
 rejectBatch.set(auditDoc(owner,id(21)),audit(ownerUid,'rejectRegistration','pending-reg-2','pending','rejected'))
 await assertSucceeds(rejectBatch.commit())
 assert.equal((await getDoc(auditDoc(owner,id(21)))).data().action,'rejectRegistration')
 process.stdout.write('PASS: Owner-only audited role/status/karyawan_id, 31-key templates, preferences schema, and registration audit\n')
}finally{await env.cleanup()}
