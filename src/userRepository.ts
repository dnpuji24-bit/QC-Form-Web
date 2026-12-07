import {
  collection,
  doc,
  getDoc,
  getDocFromCache,
  getDocFromServer,
  getDocsFromServer,
  updateDoc,
  type DocumentReference,
  type DocumentSnapshot,
  type Firestore,
  type QuerySnapshot,
} from 'firebase/firestore'
import { firestoreDb } from './firebase'

/**
 * Single source of truth for reading and writing user profile documents
 * in the Firestore `users` collection from the web client.
 *
 * (Transaction-bound reads inside `src/qcOwnerFertilizerFirestore.mjs` remain
 * inline because Firestore transactions require `tx.get(...)`.)
 */
export const USERS_COLLECTION = 'users' as const

export interface FirestoreUserProfile {
  active?: boolean
  status?: string
  role?: string
  username?: string
  fullName?: string
  email?: string
  firebaseUid?: string
  session_revoked_at?: number
  terakhir_aktif_wit?: string
  [key: string]: unknown
}

export function userDocRef(db: Firestore, uid: string): DocumentReference {
  return doc(db, USERS_COLLECTION, uid)
}

export function usersCollectionRef(db: Firestore) {
  return collection(db, USERS_COLLECTION)
}

export async function getUserProfileDoc(
  uid: string,
  options?: { db?: Firestore; source?: 'default' | 'server' | 'cache' },
): Promise<DocumentSnapshot> {
  const db = options?.db ?? firestoreDb
  if (!db) throw new Error('Firebase belum tersedia.')
  const ref = userDocRef(db, uid)
  if (options?.source === 'server') return getDocFromServer(ref)
  if (options?.source === 'cache') return getDocFromCache(ref)
  return getDoc(ref)
}

export async function readUserProfile(
  uid: string,
  options?: { db?: Firestore; source?: 'default' | 'server' | 'cache'; missingMessage?: string },
): Promise<FirestoreUserProfile> {
  const snap = await getUserProfileDoc(uid, options)
  if (!snap.exists()) {
    throw new Error(options?.missingMessage || 'Profil user tidak ditemukan.')
  }
  return snap.data() as FirestoreUserProfile
}

export async function listAllUsersFromServer(db?: Firestore): Promise<QuerySnapshot> {
  const targetDb = db ?? firestoreDb
  if (!targetDb) throw new Error('Firebase belum tersedia.')
  return getDocsFromServer(usersCollectionRef(targetDb))
}

export async function touchUserLastActiveWit(
  uid: string,
  timestampWit: string,
  db?: Firestore,
): Promise<void> {
  const targetDb = db ?? firestoreDb
  if (!targetDb) return
  await updateDoc(userDocRef(targetDb, uid), { terakhir_aktif_wit: timestampWit })
}
