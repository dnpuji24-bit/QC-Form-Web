import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {assertNativePortalConfig} from '../src/qcNativePortalPolicy.mjs'

const src=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8')

assert.doesNotThrow(()=>assertNativePortalConfig(true,true,true,true,true))
for(let index=0;index<4;index++){
  const flags=[true,true,true,true]
  flags[index]=false
  assert.throws(()=>assertNativePortalConfig(true,...flags),/CONFIG_INCOMPLETE/)
}

const main=src('src/main.tsx')
const native=src('src/NativePortalSession.tsx')
const api=src('src/api.ts')
assert.match(main,/<NativePortalSession>/)
assert.match(main,/<NativeSidebarPortal/)
assert.doesNotMatch(main,/showNativeRegistrationPilot|showFirebaseAuthPilot|showOperationalPilot|showPhotoUploadTest/)
assert.match(native,/signInWithEmailAndPassword/)
assert.match(native,/readApprovedFirebaseSession/)
assert.match(api,/loadQcMasterDataFirestore/)
assert.match(api,/qc_records/)
assert.doesNotMatch(api,/getApiUrl|setApiUrl|DEFAULT_API|fetch\(/)
console.log('Firebase-only entrypoint, configuration and data sources: OK')
