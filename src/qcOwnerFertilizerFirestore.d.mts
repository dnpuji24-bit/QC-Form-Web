import type {Firestore} from 'firebase/firestore'
export function runQcReportCorrection(input:{
 db:Firestore
 actor:{uid:string;email:string|null}
 currentUid:()=>string|null
 command:Record<string,unknown>
}):Promise<Record<string,unknown>>
export {runQcReportCorrection as runOwnerFertilizerCorrection}
