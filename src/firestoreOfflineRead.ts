/**
 * Shared Firestore read helper with offline persistent-cache + localStorage fallback.
 * Guarantees PRD_(1) behavior:
 * - Online: reads fresh data from Firestore and updates the local snapshot.
 * - Offline / transient network error: falls back to `getDocsFromCache` and then `localStorage`.
 * - Never masks unloaded data as a red error; returns structured `OfflineFreshnessInfo`.
 */
import { getDocs, getDocsFromCache, type DocumentData, type Query } from 'firebase/firestore'
import {
  describeOfflineFreshness,
  readOfflineCache,
  writeOfflineCache,
  type OfflineFreshnessInfo,
} from './offlineCacheAndQueue.mjs'

export function isOfflineError(error: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true
  const code = String((error as { code?: string })?.code || '')
  const msg = String((error as Error)?.message || error || '')
  return /unavailable|deadline-exceeded|network|offline|failed to fetch|client is offline/i.test(`${code} ${msg}`)
}

export async function loadCollectionOfflineAware<T>(
  q: Query<DocumentData>,
  cacheKey: string,
  mapDoc: (id: string, data: Record<string, unknown>) => T | null,
): Promise<{ items: T[]; freshness: OfflineFreshnessInfo }> {
  const online = typeof navigator === 'undefined' ? true : navigator.onLine

  if (online) {
    try {
      const snap = await getDocs(q)
      const items = snap.docs
        .map(d => mapDoc(d.id, d.data() as Record<string, unknown>))
        .filter((item): item is T => item !== null)
      const entry = writeOfflineCache(cacheKey, items)
      return {
        items,
        freshness: describeOfflineFreshness({ online: true, hasData: true, savedAtWit: entry.savedAtWit }),
      }
    } catch (error) {
      if (!isOfflineError(error)) {
        const cached = readOfflineCache<T[]>(cacheKey)
        if (cached) {
          return {
            items: Array.isArray(cached.data) ? cached.data : [],
            freshness: describeOfflineFreshness({
              online: false,
              hasData: true,
              savedAtWit: cached.savedAtWit,
            }),
          }
        }
        throw error
      }
    }
  }

  // Offline path: try Firestore IndexedDB persistent cache first, then localStorage snapshot.
  try {
    const cacheSnap = await getDocsFromCache(q)
    if (cacheSnap.docs.length > 0) {
      const items = cacheSnap.docs
        .map(d => mapDoc(d.id, d.data() as Record<string, unknown>))
        .filter((item): item is T => item !== null)
      const saved = readOfflineCache<T[]>(cacheKey)
      return {
        items,
        freshness: describeOfflineFreshness({
          online: false,
          hasData: items.length > 0,
          savedAtWit: saved?.savedAtWit,
        }),
      }
    }
  } catch {
    // Fall through to localStorage snapshot.
  }

  const cached = readOfflineCache<T[]>(cacheKey)
  if (cached) {
    const items = Array.isArray(cached.data) ? cached.data : []
    return {
      items,
      freshness: describeOfflineFreshness({
        online: false,
        hasData: items.length > 0,
        savedAtWit: cached.savedAtWit,
      }),
    }
  }

  return {
    items: [],
    freshness: describeOfflineFreshness({ online: false, hasData: false }),
  }
}
