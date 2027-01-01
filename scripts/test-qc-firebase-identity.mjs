import assert from 'node:assert/strict'
import {resolveFirebaseProfile as resolve,isApprovedFirebaseProfile} from '../src/qcFirebaseIdentity.mjs'
const identity={uid:'uid-a',email:'test@example.com'}
const profile={active:true,status:'approved',role:'manager',username:'test',fullName:'Test User',email:'test@example.com'}
const template={role:'manager',permissions:{qc_records:'view',qc_spraying:'edit'}}
const keys=['qc_records','qc_spraying','qc_fertilizer']
let n=0
const test=(label,fn)=>{fn();n++;console.log('PASS: '+label)}
test('approved Firebase identity resolves',()=>assert.equal(resolve(identity,profile,template,keys).firebaseUid,identity.uid))
test('manual View and Edit honored',()=>assert.deepEqual(resolve(identity,profile,template,keys).permissions,{qc_records:'view',qc_spraying:'edit',qc_fertilizer:'none'}))
test('permission change applies on next verification',()=>assert.equal(resolve(identity,profile,{...template,permissions:{qc_records:'none'}},keys).permissions.qc_records,'none'))
test('missing template fails closed',()=>assert.equal(resolve(identity,profile,undefined,keys).permissions.qc_records,'none'))
test('wrong role template fails closed',()=>assert.equal(resolve(identity,profile,{...template,role:'admin'},keys).permissions.qc_records,'none'))
test('owner retains full access',()=>assert.ok(Object.values(resolve(identity,{...profile,role:'owner'},undefined,keys).permissions).every(v=>v==='edit')))
test('inactive profile rejected',()=>assert.throws(()=>resolve(identity,{...profile,active:false},template,keys)))
test('pending profile rejected',()=>assert.throws(()=>resolve(identity,{...profile,status:'pending'},template,keys)))
test('missing profile rejected',()=>assert.throws(()=>resolve(identity,undefined,template,keys)))
test('wrong email rejected',()=>assert.throws(()=>resolve(identity,{...profile,email:'other@example.com'},template,keys)))
test('wrong UID rejected',()=>assert.throws(()=>resolve(identity,{...profile,firebaseUid:'other'},template,keys)))
test('unknown role rejected',()=>assert.throws(()=>resolve(identity,{...profile,role:'unknown'},template,keys)))
test('legacy uppercase active identity resolves',()=>assert.equal(resolve(identity,{...profile,status:'APPROVED'},template,keys).status,'approved'))
test('legacy uppercase Owner resolves with full access',()=>assert.ok(Object.values(resolve(identity,{...profile,status:'APPROVED',role:'owner'},undefined,keys).permissions).every(v=>v==='edit')))
test('legacy uppercase pending rejected',()=>assert.throws(()=>resolve(identity,{...profile,status:'PENDING'},template,keys)))
test('legacy uppercase inactive rejected',()=>assert.throws(()=>resolve(identity,{...profile,status:'APPROVED',active:false},template,keys)))
test('unknown mixed-case approval rejected',()=>assert.throws(()=>resolve(identity,{...profile,status:'Approved'},template,keys)))
test('active string is not active boolean',()=>assert.equal(isApprovedFirebaseProfile({...profile,active:'true'}),false))
test('legacy role template omits missing extension keys while coercing missing core keys to none',()=>{
 const extKeys=['qc_records','data_plan_daily','data_material_withdrawal','data_bbm_request','tindak_lanjut.batalkan','ubah_rekaman_final','qc_cultivator']
 const adminProfile={...profile,role:'admin'}
 const legacyTemplate={role:'admin',permissions:{qc_records:'edit'}}
 const resolved=resolve(identity,adminProfile,legacyTemplate,extKeys)
 assert.equal(resolved.permissions.qc_records,'edit')
 assert.equal(resolved.permissions.data_plan_daily,'none')
 assert.equal(Object.hasOwn(resolved.permissions,'data_material_withdrawal'),false)
 assert.equal(Object.hasOwn(resolved.permissions,'data_bbm_request'),false)
 assert.equal(Object.hasOwn(resolved.permissions,'tindak_lanjut.batalkan'),false)
 assert.equal(Object.hasOwn(resolved.permissions,'ubah_rekaman_final'),false)
 assert.equal(Object.hasOwn(resolved.permissions,'qc_cultivator'),false)
})
test('explicit none or view on extension keys is strictly preserved',()=>{
 const extKeys=['data_material_withdrawal','data_bbm_request','tindak_lanjut.batalkan']
 const adminProfile={...profile,role:'admin'}
 const resolved=resolve(identity,adminProfile,{role:'admin',permissions:{data_material_withdrawal:'none',data_bbm_request:'view','tindak_lanjut.batalkan':'none'}},extKeys)
 assert.deepEqual(resolved.permissions,{data_material_withdrawal:'none',data_bbm_request:'view','tindak_lanjut.batalkan':'none'})
})
test('missing or mismatched template fails closed for both core and extension keys',()=>{
 const extKeys=['qc_records','data_material_withdrawal','data_bbm_request','qc_cultivator','tindak_lanjut.batalkan']
 const adminProfile={...profile,role:'admin'}
 for(const badTemplate of [undefined,{role:'manager',permissions:{data_material_withdrawal:'edit'}}]){
   const resolved=resolve(identity,adminProfile,badTemplate,extKeys)
   for(const key of extKeys)assert.equal(resolved.permissions[key],'none',key+' must fail closed')
 }
})
console.log('SUCCESS: '+n+' Firebase identity checks passed (no network, no writes)')
