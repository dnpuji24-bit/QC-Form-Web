import { useCallback, useEffect, useMemo, useState } from 'react'
import { DEFAULT_TABLE_PAGE_SIZE, stableSortRows } from './tablePaginationCore.mjs'

export interface UseProgressiveRowsOptions<T> {
  pageSize?: number
  sortComparator?: ((a: T, b: T) => number) | null
  sortDirection?: 'asc' | 'desc'
  getId?: ((row: T) => string) | null
  /** String key representing active filters/search/sort so pagination resets cleanly to page 1 (50 rows). */
  resetKey?: string
}

export interface UseProgressiveRowsResult<T> {
  visibleRows: T[]
  totalCount: number
  visibleCount: number
  remainingCount: number
  hasMore: boolean
  pageSize: number
  loadMore: () => void
  reset: () => void
}

/**
 * Shared progressive 50-row display hook with deterministic tie-breaker sorting.
 * Keeps full filtered dataset intact for KPI totals and Excel exports while ensuring
 * long tables never freeze mobile browsers, never duplicate/skip rows, and reset cleanly
 * when filters or search change.
 */
export function useProgressiveRows<T>(
  rows: readonly T[],
  options: UseProgressiveRowsOptions<T> = {},
): UseProgressiveRowsResult<T> {
  const pageSize = Math.max(1, Math.floor(options.pageSize || DEFAULT_TABLE_PAGE_SIZE))
  const { sortComparator, sortDirection = 'asc', getId, resetKey = '' } = options
  const [visibleLimit, setVisibleLimit] = useState(pageSize)

  useEffect(() => {
    setVisibleLimit(pageSize)
  }, [resetKey, pageSize])

  const ordered = useMemo(() => {
    if (!sortComparator && !getId) return rows as T[]
    return stableSortRows(rows, sortComparator, getId, sortDirection)
  }, [rows, sortComparator, getId, sortDirection])

  const totalCount = ordered.length
  const visibleRows = useMemo(() => ordered.slice(0, visibleLimit), [ordered, visibleLimit])
  const visibleCount = visibleRows.length
  const remainingCount = Math.max(0, totalCount - visibleCount)
  const hasMore = remainingCount > 0

  const loadMore = useCallback(() => {
    setVisibleLimit((prev) => prev + pageSize)
  }, [pageSize])

  const reset = useCallback(() => {
    setVisibleLimit(pageSize)
  }, [pageSize])

  return {
    visibleRows,
    totalCount,
    visibleCount,
    remainingCount,
    hasMore,
    pageSize,
    loadMore,
    reset,
  }
}
