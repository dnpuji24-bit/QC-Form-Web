import type { OfflineFreshnessInfo } from '../offlineCacheAndQueue.mjs'

/**
 * Consistent non-error banner marking offline cached / unloaded data as "belum tersegarkan"
 * (PRD_(1): data yang belum pernah dimuat ditandai jelas sebagai belum tersegarkan,
 * tidak disembunyikan dan tidak ditampilkan sebagai galat).
 */
export default function OfflineFreshnessNotice({
  info,
  pendingCount = 0,
  onSync,
  syncing = false,
}: {
  info: OfflineFreshnessInfo | null | undefined
  pendingCount?: number
  onSync?: () => void
  syncing?: boolean
}) {
  const showBanner = (info && info.state !== 'online') || pendingCount > 0
  if (!showBanner) return null

  const isUnloaded = info?.state === 'unloaded'
  return (
    <div
      role="status"
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 10,
        padding: '10px 14px',
        borderRadius: 10,
        border: isUnloaded ? '1px solid #f2b01e' : '1px solid #b7d7c5',
        background: isUnloaded ? '#fff9e6' : '#e7f3ec',
        color: '#1b2a22',
        fontSize: '0.9rem',
      }}
    >
      <div style={{ display: 'grid', gap: 2 }}>
        {info && info.state !== 'online' && <span>{info.label}</span>}
        {pendingCount > 0 && (
          <strong>
            {pendingCount} rekaman di antrean offline menunggu dikirim saat sinyal kembali.
          </strong>
        )}
      </div>
      {pendingCount > 0 && onSync && (
        <button
          type="button"
          className="btn-secondary"
          disabled={syncing || (typeof navigator !== 'undefined' && !navigator.onLine)}
          onClick={onSync}
          style={{ minHeight: 44 }}
        >
          {syncing ? 'Mengirim…' : 'Kirim Antrean Sekarang'}
        </button>
      )}
    </div>
  )
}
