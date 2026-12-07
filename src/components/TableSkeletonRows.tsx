/**
 * Shared animated skeleton rows rendered inside `<tbody>` while a table is loading.
 * Keeps fixed row height so layout does not jump and tables never appear blank.
 */
export function TableSkeletonRows({
  columns,
  rows = 6,
  label = 'Memuat data tabel…',
}: {
  columns: number
  rows?: number
  label?: string
}) {
  const safeCols = Math.max(1, Math.floor(columns))
  const safeRows = Math.max(1, Math.floor(rows))

  return (
    <>
      <tr className="prd-sr-only" role="status" aria-live="polite">
        <td colSpan={safeCols}>{label}</td>
      </tr>
      {Array.from({ length: safeRows }).map((_, rIdx) => (
        <tr key={`skeleton-${rIdx}`} className="prd-skeleton-row" aria-hidden="true">
          {Array.from({ length: safeCols }).map((__, cIdx) => (
            <td key={`skeleton-${rIdx}-${cIdx}`}>
              <span
                className="prd-skeleton-bar"
                style={{ width: `${55 + ((rIdx * 17 + cIdx * 23) % 38)}%` }}
              />
            </td>
          ))}
        </tr>
      ))}
    </>
  )
}
