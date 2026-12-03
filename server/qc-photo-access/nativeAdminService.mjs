import {nativeNameRequest} from './qcNativeNameRequest.mjs'
import {correctOperationalFertilizer,historicalQc} from './qcHistoricalCorrection.mjs'
import {archiveQc,restoreQc} from './qcArchiveCore.mjs'
import {administer} from './nativeAdminCore.mjs'
// Server-only adapter; do not expose Admin SDK credentials to browsers.
export async function executeNativeAdmin({db,auth,authorization,command,stamp,archiveEnabled=false,historicalEnabled=false,nameRequestsEnabled=false,fertilizerAdminEnabled=false}){
 if(typeof authorization!=='string'||!/^Bearer [^\s]+$/.test(authorization))throw Error('AUTH_REQUIRED')
 const actor=await auth.verifyIdToken(authorization.slice(7),true)
 const action=command?.action
 if(['previewFertilizerCorrection','correctFertilizerQc','archiveFertilizerQc','restoreFertilizerQc'].includes(action)){
  if(!fertilizerAdminEnabled)throw Error('QC_FERTILIZER_ADMIN_DISABLED')
  const input={db,actor,command,stamp,formType:'fertilizer'}
  if(action==='archiveFertilizerQc')return archiveQc(input)
  if(action==='restoreFertilizerQc')return restoreQc(input)
  return correctOperationalFertilizer(input)
 }
 if(['archiveQc','restoreQc'].includes(command?.action)){
  if(!archiveEnabled)throw Error('QC_ARCHIVE_DISABLED')
  return (command.action==='archiveQc'?archiveQc:restoreQc)({db,actor,command,stamp})
 }
 if(['previewHistoricalQc','correctHistoricalQc'].includes(command?.action)){
  if(!historicalEnabled)throw Error('QC_HISTORICAL_DISABLED')
  return historicalQc({db,actor,command,stamp})
 }
 if(['requestNameChange','reviewNameChange'].includes(command?.action)){
  if(!nameRequestsEnabled)throw Error('ACCOUNT_REQUEST_DISABLED')
  return nativeNameRequest({db,actor,command,stamp})
 }
 return administer({db,auth,actor,command,stamp})
}
