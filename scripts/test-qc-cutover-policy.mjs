import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {test} from 'node:test'

const read = name => readFileSync(new URL('../src/'+name,import.meta.url),'utf8')

test('Spraying and Fertilizer save through operational queues',()=>{
  const spray=read('SprayForm.tsx')
  const fertilizer=read('FertilizerForm.tsx')
  assert.match(spray,/await queueFormSession\(operationalItems\)/)
  assert.match(fertilizer,/await queueAvailableFertilizerUnits\(operationalItems\)/)
  for(const source of [spray,fertilizer]){
    assert.match(source,/recordId&&\s*!isOperationalQcId\(c\.recordId\)/)
    assert.doesNotMatch(source,/sendOrQueue|saveDraftFirestoreFirst/)
  }
})

test('Queue retries require a verified Firebase user and only replay operational records',()=>{
  const offline=read('offline.ts')
  assert.match(offline,/canSyncVerifiedNativeUid\(firebaseAuth\?\.currentUser\?\.uid\)/)
  assert.match(offline,/if\(!isOperationalQcId\(recordId\)\)throw/)
  assert.match(offline,/strictLegacyOwner\(item,username\)/)
  assert.doesNotMatch(offline,/qcApi|qc_token|enqueueInternal|removeItem/)
})
