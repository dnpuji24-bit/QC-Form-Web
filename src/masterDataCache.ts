import {
  collection,
  doc,
  getDoc,
  getDocs,
  increment,
  serverTimestamp,
  setDoc,
  type Firestore,
} from 'firebase/firestore'
import { firestoreDb } from './firebase'
import { MASTER_CACHE_STORE, openLocalDb } from './localDb'
import {
  DEFAULT_MASTER_TTL_MS,
  MASTER_META_COLLECTION,
  MASTER_VERSIONS_DOC_ID,
  MAX_VERSION_MATCH_TTL_MS,
  VERSION_CHECK_INTERVAL_MS,
  decideMasterCacheAction,
  parseMasterVersionMap,
  sanitizeDocForIdb,
  shouldRevalidateVersionDoc,
  type CachedMasterCollection,
  type CachedMasterDoc,
} from './masterDataCacheCore.mjs'

export type { CachedMasterCollection, CachedMasterDoc }

type VersionState = {
  versions: Record<string, number>
  lastCheckedAtMs: number
  inflight: Promise<Record<string, number>> | null
}

const memoryCache = new Map<string, CachedMasterCollection>()
const inFlightFetches = new Map<string, Promise<CachedMasterDoc[]>>()
const versionStates = new Map<string, VersionState>()

function projectKey(db: Firestore): string {
  return db.app?.options?.projectId || 'default'
}

function makeCacheKey(db: Firestore, collectionName: string): string {
  return `${projectKey(db)}:${collectionName}`
}

function isBrowserOnline(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine !== false
}

function getVersionState(pKey: string): VersionState {
  let state = versionStates.get(pKey)
  if (!state) {
    state = { versions: {}, lastCheckedAtMs: 0, inflight: null }
    versionStates.set(pKey, state)
  }
  return state
}

async function readIdbMasterCache(key: string): Promise<CachedMasterCollection | null> {
  if (typeof indexedDB === 'undefined') return null
  try {
    const db = await openLocalDb()
    return await new Promise<CachedMasterCollection | null>((resolve) => {
      try {
        const tx = db.transaction(MASTER_CACHE_STORE, 'readonly')
        const req = tx.objectStore(MASTER_CACHE_STORE).get(key)
        req.onsuccess = () => {
          const val = req.result as CachedMasterCollection | undefined
          if (val && Array.isArray(val.docs)) resolve(val)
          else resolve(null)
        }
        req.onerror = () => resolve(null)
      } catch {
        resolve(null)
      }
    })
  } catch {
    return null
  }
}

async function writeIdbMasterCache(entry: CachedMasterCollection): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  try {
    const db = await openLocalDb()
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(MASTER_CACHE_STORE, 'readwrite')
        tx.objectStore(MASTER_CACHE_STORE).put(entry)
        tx.oncomplete = () => resolve()
        tx.onerror = () => resolve()
        tx.onabort = () => resolve()
      } catch {
        resolve()
      }
    })
  } catch {
    // Graceful degradation to memory cache
  }
}

async function deleteIdbMasterCache(key: string): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  try {
    const db = await openLocalDb()
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(MASTER_CACHE_STORE, 'readwrite')
        tx.objectStore(MASTER_CACHE_STORE).delete(key)
        tx.oncomplete = () => resolve()
        tx.onerror = () => resolve()
        tx.onabort = () => resolve()
      } catch {
        resolve()
      }
    })
  } catch {
    // Ignore IDB errors
  }
}

async function clearAllIdbMasterCache(): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  try {
    const db = await openLocalDb()
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(MASTER_CACHE_STORE, 'readwrite')
        tx.objectStore(MASTER_CACHE_STORE).clear()
        tx.oncomplete = () => resolve()
        tx.onerror = () => resolve()
        tx.onabort = () => resolve()
      } catch {
        resolve()
      }
    })
  } catch {
    // Ignore IDB errors
  }
}

export async function getMasterVersions(
  db: Firestore,
  force = false,
): Promise<Record<string, number>> {
  const pKey = projectKey(db)
  const state = getVersionState(pKey)
  const nowMs = Date.now()
  const online = isBrowserOnline()

  if (!shouldRevalidateVersionDoc({
    lastCheckedAtMs: state.lastCheckedAtMs,
    nowMs,
    checkIntervalMs: VERSION_CHECK_INTERVAL_MS,
    force,
    online,
  })) {
    return state.versions
  }

  if (state.inflight) return state.inflight

  const promise = (async () => {
    try {
      const snap = await getDoc(doc(db, MASTER_META_COLLECTION, MASTER_VERSIONS_DOC_ID))
      state.versions = snap.exists() ? parseMasterVersionMap(snap.data()) : {}
      state.lastCheckedAtMs = Date.now()
    } catch {
      // Keep last known versions and avoid hammering on quota/offline errors
      state.lastCheckedAtMs = Date.now()
    } finally {
      state.inflight = null
    }
    return state.versions
  })()

  state.inflight = promise
  return promise
}

export async function getCachedMasterCollection(
  collectionName: string,
  options?: {
    forceRefresh?: boolean
    db?: Firestore
    ttlMs?: number
    skipVersionCheck?: boolean
  },
): Promise<CachedMasterDoc[]> {
  const db = options?.db ?? firestoreDb
  if (!db) throw new Error('Firestore belum tersedia.')

  const forceRefresh = Boolean(options?.forceRefresh)
  const cacheKey = makeCacheKey(db, collectionName)
  const pKey = projectKey(db)
  const online = isBrowserOnline()

  let cachedEntry = memoryCache.get(cacheKey) || null
  if (!cachedEntry) {
    cachedEntry = await readIdbMasterCache(cacheKey)
    if (cachedEntry) memoryCache.set(cacheKey, cachedEntry)
  }

  let serverVersion: number | null = null
  if (online && !forceRefresh && !options?.skipVersionCheck) {
    const versions = await getMasterVersions(db, false)
    if (Object.prototype.hasOwnProperty.call(versions, collectionName)) {
      serverVersion = versions[collectionName]
    }
  } else if (online && forceRefresh && !options?.skipVersionCheck) {
    const versions = await getMasterVersions(db, true)
    if (Object.prototype.hasOwnProperty.call(versions, collectionName)) {
      serverVersion = versions[collectionName]
    }
  }

  const action = decideMasterCacheAction({
    cachedEntry,
    serverVersion,
    nowMs: Date.now(),
    forceRefresh,
    ttlMs: options?.ttlMs ?? DEFAULT_MASTER_TTL_MS,
    maxAgeMs: MAX_VERSION_MATCH_TTL_MS,
    online,
  })

  if (action === 'use_cache' && cachedEntry) {
    return cachedEntry.docs
  }

  if (!forceRefresh) {
    const existing = inFlightFetches.get(cacheKey)
    if (existing) return existing
  }

  const fetchPromise = (async () => {
    try {
      const snap = await getDocs(collection(db, collectionName))
      const docs: CachedMasterDoc[] = snap.docs.map((item) => ({
        id: item.id,
        data: (sanitizeDocForIdb(item.data() as Record<string, unknown>) || {}) as Record<string, unknown>,
      }))
      const entry: CachedMasterCollection = {
        key: cacheKey,
        projectId: pKey,
        collectionName,
        version: serverVersion ?? getVersionState(pKey).versions[collectionName] ?? null,
        loadedAtMs: Date.now(),
        docs,
      }
      memoryCache.set(cacheKey, entry)
      void writeIdbMasterCache(entry)
      return docs
    } catch (error) {
      if (cachedEntry && Array.isArray(cachedEntry.docs)) {
        return cachedEntry.docs
      }
      throw error
    } finally {
      inFlightFetches.delete(cacheKey)
    }
  })()

  inFlightFetches.set(cacheKey, fetchPromise)
  return fetchPromise
}

export async function bumpMasterCollectionVersion(
  collectionNames: string | string[],
  db?: Firestore,
): Promise<void> {
  const names = [...new Set((Array.isArray(collectionNames) ? collectionNames : [collectionNames]).map((x) => String(x || '').trim()).filter(Boolean))]
  if (!names.length) return

  const targetDb = db ?? firestoreDb
  const pKey = targetDb ? projectKey(targetDb) : 'default'
  const state = getVersionState(pKey)
  state.lastCheckedAtMs = 0

  for (const name of names) {
    const cacheKey = `${pKey}:${name}`
    memoryCache.delete(cacheKey)
    inFlightFetches.delete(cacheKey)
    void deleteIdbMasterCache(cacheKey)
  }

  if (!targetDb || !isBrowserOnline()) return

  try {
    const patch: Record<string, unknown> = { updatedAt: serverTimestamp() }
    for (const name of names) {
      patch[name] = increment(1)
    }
    await setDoc(doc(targetDb, MASTER_META_COLLECTION, MASTER_VERSIONS_DOC_ID), patch, { merge: true })
  } catch {
    // Best-effort bump: never fail a master save because version doc write failed
  }
}

export function clearMasterDataCache(collectionName?: string | string[], db?: Firestore): void {
  const targetDb = db ?? firestoreDb
  const pKey = targetDb ? projectKey(targetDb) : 'default'
  if (!collectionName) {
    memoryCache.clear()
    inFlightFetches.clear()
    versionStates.clear()
    void clearAllIdbMasterCache()
    return
  }
  const names = Array.isArray(collectionName) ? collectionName : [collectionName]
  const state = versionStates.get(pKey)
  if (state) state.lastCheckedAtMs = 0
  for (const name of names) {
    const key = `${pKey}:${name}`
    memoryCache.delete(key)
    inFlightFetches.delete(key)
    void deleteIdbMasterCache(key)
  }
}
