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

    // 7. Penjagaan peran, larangan hapus, dan audit createdByUid/createdBy/createdAt tetap ketat
    await assertSucceeds(getDoc(doc(asisten,'master_employees','emp-00123')))
    await assertFails(setDoc(doc(asisten,'master_employees','emp-99999'),{
      employeeId:'99999',fullName:'UJI ASISTEN',
      createdByUid:'asisten-resource',createdBy:'asisten-resource',createdAt:serverTimestamp()
    }))
    await assertFails(getDoc(doc(mandor,'master_employees','emp-00123')))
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
    process.stdout.write('PASS: Employee NIK/Nama rules, leading zeros, duplicate update, unit writes, append-only audit and no Mandor HR access\n')
  }finally{await env.cleanup()}
})
