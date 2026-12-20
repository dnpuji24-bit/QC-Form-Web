import type {Firestore} from 'firebase/firestore'
export function archiveQcReportInFirestore(input:{
 db:Firestore
 uid:string
 currentUid:()=>string|null
 id:string
 baseRevision:string
 reason:string
 operationId:string
}):Promise<{replayed:boolean}>
