import assert from 'node:assert/strict'
import {assertNativePortalConfig} from '../src/qcNativePortalPolicy.mjs'
let n=0
function test(label,fn){fn();n++;console.log('PASS: '+label)}
test('legacy build remains usable',()=>assert.doesNotThrow(()=>assertNativePortalConfig(false,false,false,false,false)))
test('complete native configuration permitted',()=>assert.doesNotThrow(()=>assertNativePortalConfig(true,true,true,true,true)))
for(let i=0;i<4;i++)test('missing native prerequisite '+(i+1)+' rejected',()=>{const flags=[true,true,true,true];flags[i]=false;assert.throws(()=>assertNativePortalConfig(true,...flags),/CONFIG_INCOMPLETE/)})
console.log('SUCCESS: '+n+' native portal policy checks passed (no network, no writes)')
