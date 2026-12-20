import { useCallback, useEffect, useRef, useState } from 'react'
import {
  collection,
  documentId,
  getDocs,
  getDocsFromCache,
  limit,
  orderBy,
  query,
  startAfter,
  type DocumentData,
  type Firestore,
  type QueryConstraint,
  type QueryDocumentSnapshot,
} from 'firebase/firestore'
import { DEFAULT_TABLE_PAGE_SIZE, mergePaginatedPage } from './tablePaginationCore.mjs'

export interface UseFirestorePaginatedListOptions<T> {
  db: Firestore | null
  collectionPath: string
  /** Static or reactive filter constraints (e.g. `where(...)`). Do NOT include `orderBy`/`limit`/`startAfter`. */
  constraints?: QueryConstraint[]
  /** Primary sort field. A deterministic `documentId()` tie-breaker is appended automatically. */
  sortField: string
  sortDirection?: 'asc' | 'desc'
  pageSize?: number
  /** Change this key whenever `constraints`, `sortField`, or `sortDirection` change to reset cursor cleanly. */
  queryKey: string
  enabled?: boolean
  mapDoc: (snap: QueryDocumentSnapshot<DocumentData>) => T
  getId?: (item: T) => string
}

export interface UseFirestorePaginatedListResult<T> {
  items: T[]
  loading: boolean
  loadingMore: boolean
  hasMore: boolean
  error: string
  loadMore: () => Promise<void>
  reload: () => Promise<void>
}

/**
 * Shared Firestore cursor pagination hook (default 50 rows per page).
 *
 * Guarantees:
 * - Always requests `limit(pageSize + 1)` with deterministic `orderBy(sortField)` + `orderBy(documentId())`
 *   tie-breaker and `startAfter(lastDoc)` cursor so rows are never duplicated or skipped across pages.
 * - Resets cursor and discards stale in-flight responses whenever `queryKey` changes.
 * - Falls back cleanly to `getDocsFromCache` when offline (zero network hang / zero egress).
 */
export function useFirestorePaginatedList<T>({
  db,
  collectionPath,
  constraints = [],
  sortField,
  sortDirection = 'desc',
  pageSize = DEFAULT_TABLE_PAGE_SIZE,
  queryKey,
  enabled = true,
  mapDoc,
  getId,
}: UseFirestorePaginatedListOptions<T>): UseFirestorePaginatedListResult<T> {
  const [items, setItems] = useState<T[]>([])
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [hasMore, setHasMore] = useState(false)
  const [error, setError] = useState('')

  const cursorRef = useRef<QueryDocumentSnapshot<DocumentData> | null>(null)
  const generationRef = useRef(0)
  const inFlightRef = useRef(false)
  const mapDocRef = useRef(mapDoc)
  const getIdRef = useRef(getId)
  const constraintsRef = useRef(constraints)
  mapDocRef.current = mapDoc
  getIdRef.current = getId
  constraintsRef.current = constraints

  const fetchPage = useCallback(
    async (append: boolean) => {
      if (!db || !enabled) {
        if (!append) {
          setItems([])
          setHasMore(false)
          setLoading(false)
          setLoadingMore(false)
        }
        return
      }
      if (append && (inFlightRef.current || !cursorRef.current)) return

      const generation = append ? generationRef.current : ++generationRef.current
      inFlightRef.current = true
      if (append) setLoadingMore(true)
      else {
        cursorRef.current = null
        setLoading(true)
        setError('')
      }

      try {
        const safeSize = Math.max(1, Math.floor(pageSize || DEFAULT_TABLE_PAGE_SIZE))
        const clauses: QueryConstraint[] = [
          ...constraintsRef.current,
          orderBy(sortField, sortDirection),
          orderBy(documentId(), sortDirection),
          ...(append && cursorRef.current ? [startAfter(cursorRef.current)] : []),
          limit(safeSize + 1),
        ]
        const q = query(collection(db, collectionPath), ...clauses)
        const offline = typeof navigator !== 'undefined' && !navigator.onLine
        const snapshot = offline ? await getDocsFromCache(q) : await getDocs(q)
        if (generation !== generationRef.current) return

        const docs = snapshot.docs
        const more = docs.length > safeSize
        const pageDocs = more ? docs.slice(0, safeSize) : docs
        cursorRef.current = pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : cursorRef.current
        const mapped = pageDocs.map((d) => mapDocRef.current(d))

        setHasMore(more)
        setItems((prev) =>
          append
            ? mergePaginatedPage(prev, mapped, getIdRef.current || ((row: any) => String(row?.id ?? '')))
            : mapped,
        )
      } catch (cause) {
        if (generation !== generationRef.current) return
        setError(cause instanceof Error ? cause.message : 'Gagal memuat data bertahap.')
      } finally {
        if (generation === generationRef.current) {
          inFlightRef.current = false
          setLoading(false)
          setLoadingMore(false)
        }
      }
    },
    [db, collectionPath, sortField, sortDirection, pageSize, enabled],
  )

  useEffect(() => {
    void fetchPage(false)
  }, [fetchPage, queryKey])

  const loadMore = useCallback(async () => {
    await fetchPage(true)
  }, [fetchPage])

  const reload = useCallback(async () => {
    await fetchPage(false)
  }, [fetchPage])

  return { items, loading, loadingMore, hasMore, error, loadMore, reload }
}
