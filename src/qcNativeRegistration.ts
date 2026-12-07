import {connectAuthEmulator,createUserWithEmailAndPassword,sendEmailVerification,signInWithEmailAndPassword,signOut,initializeAuth,inMemoryPersistence} from 'firebase/auth'
import {initializeApp,deleteApp} from 'firebase/app'
import {connectFirestoreEmulator,doc,collection,getDocsFromServer,getDocFromServer,getFirestore,terminate,runTransaction,serverTimestamp,setDoc} from 'firebase/firestore'
import {firebaseAuth,firestoreDb,firestoreDatabaseId} from './firebase'
import {readApprovedFirebaseSession} from './qcFirebaseSession'
import {qcLocalUat} from './qcLocalUat'
import {listAllUsersFromServer,userDocRef} from './userRepository'
export const nativeRegistrationRoles=['manager','admin','asisten','mandor_spraying','mandor_fertilizer','pengunjung'] as const
export type NativeRegistrationRole=typeof nativeRegistrationRoles[number]
export type NativeRegistrationRequest={uid:string;username:string;fullName:string;email:string;requestedRole:NativeRegistrationRole;approvedRole?:string;status:string;rejectionReason?:string}
function enabled(){if(import.meta.env.VITE_QC_NATIVE_REGISTRATION!=='true')throw Error('Registrasi baru belum diaktifkan.')}
export async function registerNativeAccount(input:{username:string;fullName:string;email:string;password:string;requestedRole:NativeRegistrationRole},resume=false):Promise<{uid:string;status:string}>{
  enabled()
  const username=input.username.trim().toLowerCase(),fullName=input.fullName.trim(),email=input.email.trim().toLowerCase()
  if(!/^[a-z0-9_]{3,40}$/.test(username)||fullName.length<2||fullName.length>120||!nativeRegistrationRoles.includes(input.requestedRole))throw Error('Data pendaftaran tidak valid.')
  if(!firebaseAuth)throw Error('Firebase belum tersedia.')
  const app=initializeApp(firebaseAuth.app.options,'qc-registration-'+crypto.randomUUID())
  const auth=initializeAuth(app,{persistence:inMemoryPersistence}),db=getFirestore(app,firestoreDatabaseId)
  try{
    if(qcLocalUat){
      connectAuthEmulator(auth,'http://127.0.0.1:9099')
      connectFirestoreEmulator(db,'127.0.0.1',8085)
    }
    const {user}=await (resume?signInWithEmailAndPassword:createUserWithEmailAndPassword)(auth,email,input.password)
    const ref=doc(db,'firebase_registration_requests',user.uid)
    const existing=await getDocFromServer(ref)
    if(existing.exists()){
      if(!user.emailVerified&&existing.data().status==='pending'){try{await sendEmailVerification(user)}catch{}}
      return {uid:user.uid,status:String(existing.data().status)}
    }
    await setDoc(ref,{username,fullName,email:user.email,requestedRole:input.requestedRole,status:'pending',createdAt:serverTimestamp(),source:'firebase_native'})
    if(!user.emailVerified){try{await sendEmailVerification(user)}catch{}}
    return {uid:user.uid,status:'pending'}
  }finally{try{await signOut(auth)}finally{try{await terminate(db)}finally{await deleteApp(app)}}}
}
export async function submitNativeRegistration(input:{username:string;fullName:string;email:string;password:string;requestedRole:NativeRegistrationRole},resume=false){
  const result=await registerNativeAccount(input,resume)
  return result.status
}
async function ownerSession(){
  enabled()
  const user=await readApprovedFirebaseSession()
  if(user.role!=='owner'||!firestoreDb||!firebaseAuth?.currentUser||firebaseAuth.currentUser.uid!==user.firebaseUid)throw Error('Hanya Owner aktif yang dapat meninjau.')
  return {db:firestoreDb,uid:firebaseAuth.currentUser.uid}
}
export async function listNativeRegistrations():Promise<NativeRegistrationRequest[]>{
  const {db,uid}=await ownerSession()
  const result=await getDocsFromServer(collection(db,'firebase_registration_requests'))
  if(firebaseAuth?.currentUser?.uid!==uid)throw Error('Sesi berubah.')
  return result.docs.map(d=>({...d.data(),uid:d.id} as NativeRegistrationRequest))
}
export async function reviewNativeRegistration(targetUid:string,decision:'approve'|'reject',role:NativeRegistrationRole,rejectionReason=''){
  const {db,uid}=await ownerSession()
  if(targetUid===uid||!nativeRegistrationRoles.includes(role))throw Error('Keputusan tidak valid.')
  const reason=rejectionReason.trim()
  if(decision==='reject'&&(reason.length<3||reason.length>500))throw Error('Alasan penolakan registrasi wajib diisi (3–500 karakter).')
  const existingUsers=decision==='approve'?await listAllUsersFromServer(db):null
  const auditId='ua_'+crypto.randomUUID().replaceAll('-','')
  const targetUserRef=userDocRef(db,targetUid)
  await runTransaction(db,async tx=>{
    const reqRef=doc(db,'firebase_registration_requests',targetUid)
    const [snap,userSnap]=await Promise.all([tx.get(reqRef),tx.get(targetUserRef)])
    if(firebaseAuth?.currentUser?.uid!==uid||!snap.exists())throw Error('Permintaan registrasi tidak ditemukan.')
    const reqData=snap.data()
    const prevStatus=String(reqData.status||'')
    if(decision==='approve'){
      if(!['pending','approved_for_provisioning'].includes(prevStatus))throw Error('Permintaan ini sudah diproses.')
      if(userSnap.exists())throw Error('Akun pengguna ini sudah aktif.')
      const reqUsername=String(reqData.username||'').trim().toLowerCase()
      const duplicate=existingUsers?.docs.find(d=>d.id!==targetUid&&String(d.data()?.username||'').trim().toLowerCase()===reqUsername)
      if(duplicate)throw Error('Username @'+reqUsername+' sudah dipakai akun lain. Tolak pendaftaran ini atau minta pendaftar memakai username lain.')
      tx.update(reqRef,{
        status:'approved',
        approvedRole:role,
        reviewedBy:uid,
        reviewedAt:serverTimestamp(),
        adminAuditId:auditId,
      })
      tx.set(targetUserRef,{
        username:reqData.username,
        fullName:reqData.fullName,
        email:reqData.email,
        role,
        active:true,
        status:'approved',
        firebaseUid:targetUid,
        createdAt:serverTimestamp(),
        approvedBy:uid,
        approvedAt:serverTimestamp(),
        adminAuditId:auditId,
      })
      tx.set(doc(db,'qc_admin_audit',auditId),{
        actorUid:uid,
        action:'approveRegistration',
        target:targetUid,
        before:prevStatus,
        after:role,
        createdAt:serverTimestamp(),
      })
      return
    }
    if(prevStatus!=='pending')throw Error('Permintaan tidak lagi pending.')
    tx.update(reqRef,{
      status:'rejected',
      approvedRole:'',
      rejectionReason:reason,
      reviewedBy:uid,
      reviewedAt:serverTimestamp(),
      adminAuditId:auditId,
    })
    tx.set(doc(db,'qc_admin_audit',auditId),{
      actorUid:uid,
      action:'rejectRegistration',
      target:targetUid,
      before:'pending',
      after:'rejected',
      createdAt:serverTimestamp(),
    })
  })
  if(decision==='approve'){
    if(firebaseAuth?.currentUser?.uid!==uid)throw Error('Sesi berubah.')
    const verified=await getDocFromServer(targetUserRef)
    if(!verified.exists()||verified.data()?.active!==true||verified.data()?.status!=='approved'||verified.data()?.adminAuditId!==auditId)
      throw Error('Aktivasi akun belum terkonfirmasi dari server. Refresh sebelum mengulang.')
  }
}
