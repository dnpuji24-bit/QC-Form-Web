import { DEFAULT_TABLE_PAGE_SIZE } from '../hooks/tablePaginationCore.mjs'

export interface TablePaginationFooterProps {
  visibleCount: number
  totalCount?: number
  hasMore: boolean
  loading?: boolean
  loadingMore?: boolean
  pageSize?: number
  itemLabel?: string
  onLoadMore: () => void
}

/**
 * Shared pagination footer & end-of-data marker mounted below paginated tables.
 * - Shows clear counter (`Menampilkan X dari Y baris`)
 * - Shows a ≥48px `Muat 50 baris lagi` button while more rows exist
 * - Shows loading shimmer bar while fetching next page
 * - Shows calm end-of-data marker when all rows are loaded so users know the list is complete
 */
export function TablePaginationFooter({
  visibleCount,
  totalCount,
  hasMore,
  loading = false,
  loadingMore = false,
  pageSize = DEFAULT_TABLE_PAGE_SIZE,
  itemLabel = 'baris',
  onLoadMore,
}: TablePaginationFooterProps) {
  if (loading && visibleCount === 0) return null
  if (!loading && visibleCount === 0) return null

  const knownTotal = typeof totalCount === 'number' && Number.isFinite(totalCount)
  const remaining = knownTotal ? Math.max(0, totalCount - visibleCount) : null
  const nextStep = remaining !== null ? Math.min(pageSize, remaining) : pageSize

  return (
    <div className="prd-table-footer" role="status" aria-live="polite" data-testid="table-pagination-footer">
      <span className="prd-table-footer-count">
        Menampilkan <strong>{visibleCount}</strong>
        {knownTotal ? (
          <>
            {' '}
            dari <strong>{totalCount}</strong>
          </>
        ) : null}{' '}
        {itemLabel}
      </span>

      {loadingMore ? (
        <span className="prd-table-loading-more">
          <span className="prd-skeleton-bar prd-skeleton-inline" aria-hidden="true" />
          Memuat {pageSize} {itemLabel} berikutnya…
        </span>
      ) : hasMore ? (
        <button type="button" className="prd-load-more-btn" onClick={onLoadMore}>
          Muat {nextStep} {itemLabel} lagi
          {remaining !== null && remaining > nextStep ? ` (sisa ${remaining})` : ''}
        </button>
      ) : (
        <span className="prd-end-of-data-badge" data-testid="table-end-of-data">
          ✓ Akhir data — semua {visibleCount} {itemLabel} sudah ditampilkan
        </span>
      )}
    </div>
  )
}
