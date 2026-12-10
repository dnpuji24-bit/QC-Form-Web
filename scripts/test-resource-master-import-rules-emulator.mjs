import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {test} from 'node:test'
import {initializeTestEnvironment,assertSucceeds,assertFails} from '@firebase/rules-unit-testing'
import {collection,deleteDoc,doc,getDoc,getDocs,setDoc,updateDoc,writeBatch,serverTimestamp} from 'firebase/firestore'

test('master_employees Firestore rules: NIK+Nama required, digits-only NIK, leading zeros preserved, jobTitle optional, role & audit guards intact',async()=>{
  const env=await initializeTestEnvironment({
    projectId:'demo-qc-resource-import',
    firestore:{host:'127.0.0.1',port:8085,rules:readFileSync(new URL('../firestore.rules',import.meta.url),'utf8')}
  })
  try{
    await env.withSecurityRulesDisabled(async context=>{
      const db=context.firestore()
      for(const [uid,role] of [['owner-resource','owner'],['asisten-resource','asisten'],['mandor-resource','mandor_spraying']]){
        await setDoc(doc(db,'users',uid),{active:true,status:'approved',role,username:uid})
      }
    })
    const owner=env.authenticatedContext('owner-resource').firestore()
    const asisten=env.authenticatedContext('asisten-resource').firestore()
    const mandor=env.authenticatedContext('mandor-resource').firestore()

    // 1. Simpan dengan NIK + nama saja berhasil (tanpa jobTitle, tanpa atasan)
    await assertSucceeds(setDoc(doc(owner,'master_employees','emp-00123'),{
      employeeId:'00123',fullName:'KARYAWAN NOL DEPAN',incomplete:true,
      createdByUid:'owner-resource',createdBy:'owner-resource',createdAt:serverTimestamp()
    }))
    const saved00123=await getDoc(doc(owner,'master_employees','emp-00123'))
    assert.equal(saved00123.data().employeeId,'00123')
    assert.equal(saved00123.data().incomplete,true)

    // 2. NIK "00123" tetap berbeda dari "123" (dua dokumen terpisah)
    await assertSucceeds(setDoc(doc(owner,'master_employees','emp-123'),{
      employeeId:'123',fullName:'KARYAWAN TANPA NOL',incomplete:true,
      createdByUid:'owner-resource',createdBy:'owner-resource',createdAt:serverTimestamp()
    }))
    assert.equal((await getDoc(doc(owner,'master_employees','emp-123'))).data().employeeId,'123')
    assert.notEqual((await getDoc(doc(owner,'master_employees','emp-00123'))).data().employeeId,(await getDoc(doc(owner,'master_employees','emp-123'))).data().employeeId)

    // 3. Simpan tanpa NIK gagal & NIK spasi saja gagal
    await assertFails(setDoc(doc(owner,'master_employees','emp-no-nik'),{
      employeeId:'',fullName:'TANPA NIK',
      createdByUid:'owner-resource',createdBy:'owner-resource',createdAt:serverTimestamp()
    }))
    await assertFails(setDoc(doc(owner,'master_employees','emp-space-nik'),{
      employeeId:'   ',fullName:'NIK SPASI',
      createdByUid:'owner-resource',createdBy:'owner-resource',createdAt:serverTimestamp()
    }))

    // 4. Simpan tanpa nama gagal & nama spasi saja gagal
    await assertFails(setDoc(doc(owner,'master_employees','emp-no-name'),{
      employeeId:'99001',fullName:'',
      createdByUid:'owner-resource',createdBy:'owner-resource',createdAt:serverTimestamp()
    }))
    await assertFails(setDoc(doc(owner,'master_employees','emp-space-name'),{
      employeeId:'99002',fullName:'   ',
      createdByUid:'owner-resource',createdBy:'owner-resource',createdAt:serverTimestamp()
    }))

    // 5. NIK "12345A" ditolak sebagai bukan angka (begitu juga atasan_nik non-angka)
    await assertFails(setDoc(doc(owner,'master_employees','emp-12345a'),{
      employeeId:'12345A',fullName:'NIK HURUF',
      createdByUid:'owner-resource',createdBy:'owner-resource',createdAt:serverTimestamp()
    }))
    await assertFails(setDoc(doc(owner,'master_employees','emp-bad-sup'),{
      employeeId:'99003',fullName:'ATASAN HURUF',supervisorEmployeeId:'SUP01',
      createdByUid:'owner-resource',createdBy:'owner-resource',createdAt:serverTimestamp()
    }))

    // 6. Impor ulang NIK + nama yang sudah ada memperbarui dokumen emp-00123 yang sama (bukan karyawan kedua)
    const excelBatch=writeBatch(owner)
    excelBatch.update(doc(owner,'master_employees','emp-00123'),{
      employeeId:'00123',fullName:'KARYAWAN NOL DEPAN',jobTitle:'Mandor Spraying',
      supervisorEmployeeId:'123',incomplete:false,
      updatedByUid:'owner-resource',updatedBy:'owner-resource',updatedAt:serverTimestamp()
    })
    await assertSucceeds(excelBatch.commit())
    const allEmployees=await getDocs(collection(owner,'master_employees'))
    assert.equal(allEmployees.size,2)
    assert.equal((await getDoc(doc(owner,'master_employees','emp-00123'))).data().jobTitle,'Mandor Spraying')

    // 7. Penjagaan peran berbasis role_access di server, larangan hapus, dan audit createdByUid/createdBy/createdAt
    await env.withSecurityRulesDisabled(async context=>{
      const db=context.firestore()
      await setDoc(doc(db,'users','admin-resource'),{active:true,status:'approved',role:'admin',username:'admin-resource'})
      await setDoc(doc(db,'users','manager-resource'),{active:true,status:'approved',role:'manager',username:'manager-resource'})
      await setDoc(doc(db,'users','owner-pending'),{active:true,status:'pending',role:'owner',username:'owner-pending'})
      await setDoc(doc(db,'role_access','admin'),{role:'admin',permissions:{data_master_employees:'view'}})
      await setDoc(doc(db,'role_access','manager'),{role:'manager',permissions:{data_master_employees:'view'}})
      // Even if misconfigured with edit, Mandor must NEVER gain HR write permission at server
      await setDoc(doc(db,'role_access','mandor_spraying'),{role:'mandor_spraying',permissions:{data_master_employees:'edit'}})
    })
    const adminCtx=env.authenticatedContext('admin-resource').firestore()
    const managerCtx=env.authenticatedContext('manager-resource').firestore()
    const pendingOwnerCtx=env.authenticatedContext('owner-pending').firestore()

    // Default Asisten (no edit), Admin (view), Manager (view), Mandor (even with edit), Pending Owner -> ALL DENIED at server
    await assertSucceeds(getDoc(doc(asisten,'master_employees','emp-00123')))
    await assertFails(setDoc(doc(asisten,'master_employees','emp-99991'),{
      employeeId:'99991',fullName:'UJI ASISTEN DEFAULT',
      createdByUid:'asisten-resource',createdBy:'asisten-resource',createdAt:serverTimestamp()
    }))
    await assertFails(setDoc(doc(adminCtx,'master_employees','emp-99992'),{
      employeeId:'99992',fullName:'UJI ADMIN VIEW',
      createdByUid:'admin-resource',createdBy:'admin-resource',createdAt:serverTimestamp()
    }))
    await assertFails(setDoc(doc(managerCtx,'master_employees','emp-99993'),{
      employeeId:'99993',fullName:'UJI MANAGER VIEW',
      createdByUid:'manager-resource',createdBy:'manager-resource',createdAt:serverTimestamp()
    }))
    await assertFails(setDoc(doc(mandor,'master_employees','emp-99994'),{
      employeeId:'99994',fullName:'UJI MANDOR',
      createdByUid:'mandor-resource',createdBy:'mandor-resource',createdAt:serverTimestamp()
    }))
    await assertFails(setDoc(doc(pendingOwnerCtx,'master_employees','emp-99995'),{
      employeeId:'99995',fullName:'UJI OWNER PENDING',
      createdByUid:'owner-pending',createdBy:'owner-pending',createdAt:serverTimestamp()
    }))
    await assertFails(setDoc(doc(asisten,'import_batch','imp-emp-denied'),{
      username:'asisten-resource',uid:'asisten-resource',modul:'master_karyawan',jenis:'impor',
      berkas:'karyawan.xlsx',versi_format:'v1',jumlah_baris:1,jumlah_gagal:0,status:'BERHASIL',
      retention_state:'full',waktu_wit:'09 Des 2026, 10.00 WIT',tanggal_wit:'2026-12-09',waktu:serverTimestamp()
    }))

    // Granting role_access edit to Asisten & Admin allows employee create/update & import_batch at server
    await env.withSecurityRulesDisabled(async context=>{
      const db=context.firestore()
      await setDoc(doc(db,'role_access','asisten'),{role:'asisten',permissions:{data_master_employees:'edit'}})
      await setDoc(doc(db,'role_access','admin'),{role:'admin',permissions:{data_master_employees:'edit'}})
    })
    await assertSucceeds(setDoc(doc(asisten,'master_employees','emp-99991'),{
      employeeId:'99991',fullName:'UJI ASISTEN EDIT',
      createdByUid:'asisten-resource',createdBy:'asisten-resource',createdAt:serverTimestamp()
    }))
    await assertSucceeds(setDoc(doc(adminCtx,'master_employees','emp-99992'),{
      employeeId:'99992',fullName:'UJI ADMIN EDIT',
      createdByUid:'admin-resource',createdBy:'admin-resource',createdAt:serverTimestamp()
    }))
    await assertSucceeds(setDoc(doc(asisten,'master_resource_import_logs','imp-emp-asisten'),{
      kind:'employee',createdByUid:'asisten-resource',createdAt:serverTimestamp()
    }))
    await assertSucceeds(setDoc(doc(asisten,'import_batch','imp-emp-allowed'),{
      username:'asisten-resource',uid:'asisten-resource',modul:'master_karyawan',jenis:'impor',
      berkas:'karyawan.xlsx',versi_format:'v1',jumlah_baris:1,jumlah_gagal:0,status:'BERHASIL',
      retention_state:'full',waktu_wit:'09 Des 2026, 10.00 WIT',tanggal_wit:'2026-12-09',waktu:serverTimestamp()
    }))

    await assertFails(deleteDoc(doc(owner,'master_employees','emp-00123')))
    await assertFails(setDoc(doc(owner,'master_employees','emp-missing-created'),{
      employeeId:'260605434',fullName:'AGUSTINUS RENAL',
      updatedByUid:'owner-resource',updatedAt:serverTimestamp()
    },{merge:true}))
    await assertFails(setDoc(doc(owner,'master_employees','emp-missing-created-by'),{
      employeeId:'260605435',fullName:'TANPA CREATED BY',
      createdByUid:'owner-resource',createdAt:serverTimestamp()
    }))
    await assertFails(updateDoc(doc(owner,'master_employees','emp-00123'),{
      createdByUid:'other-uid'
    }))

    // 8. Unit writes & append-only import log guards tetap utuh
    await assertSucceeds(setDoc(doc(asisten,'master_unit_numbers','stool-splitter-tr001g'),{
      name:'TR001G',parentUnitName:'STOOL SPLITTER',parentUnitId:'import-unit-stool-splitter',
      implement:'STOOL SPLITTER',active:true,importNeedsInspection:true,createdByUid:'asisten-resource'
    }))
    await assertFails(setDoc(doc(mandor,'master_unit_numbers','stool-splitter-tr002g'),{
      name:'TR002G',parentUnitName:'STOOL SPLITTER',active:true
    }))
    await assertSucceeds(setDoc(doc(owner,'master_resource_import_logs','import-u1'),{
      kind:'unit',createdByUid:'owner-resource',createdAt:serverTimestamp()
    }))
    await assertFails(setDoc(doc(mandor,'master_resource_import_logs','import-u2'),{
      kind:'unit',createdByUid:'mandor-resource',createdAt:serverTimestamp()
    }))
    await assertFails(updateDoc(doc(owner,'master_resource_import_logs','import-u1'),{kind:'employee'}))
    process.stdout.write('PASS: Employee NIK/Nama rules, per-role server perms, leading zeros, duplicate update, unit writes, append-only audit and no Mandor HR access\n')
  }finally{await env.cleanup()}
})
