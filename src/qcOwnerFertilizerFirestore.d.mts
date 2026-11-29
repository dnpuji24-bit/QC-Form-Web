import type {Firestore} from 'firebase/firestore'
export function runOwnerFertilizerCorrection(input:{
 db:Firestore
 actor:{uid:string;email:string|null}
 currentUid:()=>string|null
 command:Record<string,unknown>
}):Promise<Record<string,unknown>>
