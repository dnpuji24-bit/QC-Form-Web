import { useContext, useEffect, useMemo, useState } from 'react'
import { qcApi } from './api'
import { filterAuditLogs } from './qcAuditMerge.mjs'
import YinYangRefreshButton from './YinYangRefreshButton'
import { formatWitTimestamp, witToday } from './witTime'
import { useDebouncedValue } from './hooks/useDebouncedValue'
import { useProgressiveRows } from './hooks/useProgressiveRows'
import { TableSkeletonRows } from './components/TableSkeletonRows'
import { TablePaginationFooter } from './components/TablePaginationFooter'
import { canSyncVerifiedNativeUid, NativeOfflineContext } from './nativeOfflineRuntime'
import {
  describeActivityLogsOfflineState,
  type ActivityLogsCacheStatus,
} from './activityLogsOfflineCache.mjs'
import { summarizeAuditLogChanges } from './auditDiffFormatter.mjs'
import type { User } from './types'
import './activity-logs.css'

const formatLogTime = (value: unknown) => {
  const raw = String(value || '')
  if (!raw) return '-'
  const date = new Date(raw)
  if (Number.isNaN(date.getTime())) return raw
  return formatWitTimestamp(date.getTime())
}

const logDateKeyWit = (value: unknown): string => {
  const raw = String(value || '')
  if (!raw) return ''
  const date = new Date(raw)
  if (Number.isNaN(date.getTime())) return ''
  return witToday(date)
}

export function ActivityLogs({ user }: { user?: User }) {
  const retainedOffline = useContext(NativeOfflineContext)
  const [browserOnline, setBrowserOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine))
  const [logs, setLogs] = useState<Record<string, unknown>[]>([])
  const [busy, setBusy] = useState(false)
  const [query, setQuery] = useState('')
  const debouncedQuery = useDebouncedValue(query)
  const [actorFilter, setActorFilter] = useState('ALL')
  const [actionFilter, setActionFilter] = useState('ALL')
  const [sourceFilter, setSourceFilter] = useState('ALL')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [fromCache, setFromCache] = useState(false)
  const [cacheStatus, setCacheStatus] = useState<ActivityLogsCacheStatus | 'online'>('online')
  const [cacheError, setCacheError] = useState('')
  const [syncedAtWit, setSyncedAtWit] = useState('')
  const [message, setMessage] = useState('')
  const isOffline = !browserOnline || retainedOffline
  const canReadServer = !isOffline && (canSyncVerifiedNativeUid(user?.firebaseUid) || browserOnline)

  useEffect(() => {
    if (typeof window === 'undefined') return
    const handleOnline = () => setBrowserOnline(true)
    const handleOffline = () => setBrowserOnline(false)
    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }, [])

  async function load(trigger: 'initial' | 'manual' = 'initial') {
    const offlineOnly = !canReadServer
    setBusy(true); setMessage('')
    try {
      const result = await qcApi.logs({ uid: user?.firebaseUid, offlineOnly })
      const nextLogs = (result.logs || result.data || []) as Record<string, unknown>[]
      const nextFromCache = Boolean(result.fromCache)
      const nextSyncedAtWit = String(result.syncedAtWit || '')
      const nextStatus: ActivityLogsCacheStatus | 'online' =
        result.cacheStatus || (nextFromCache ? (nextSyncedAtWit ? 'cached' : 'never_synced') : 'online')
      const nextCacheError = String(result.cacheError || '')

      setLogs(nextLogs)
      setFromCache(nextFromCache)
      setSyncedAtWit(nextSyncedAtWit)
      setCacheStatus(nextStatus)
      setCacheError(nextCacheError)

      if (trigger === 'manual') {
        if (offlineOnly) {
          if (nextStatus === 'read_error') {
            setMessage(nextCacheError || 'Gagal membaca salinan riwayat di perangkat.')
          } else if (nextStatus === 'never_synced') {
            setMessage('Belum ada salinan riwayat yang tersimpan di perangkat ini. Sambungkan internet untuk memuat dari server.')
          } else {
            setMessage(`Salinan perangkat dibaca ulang (${nextLogs.length} ringkasan log · tersinkron terakhir ${nextSyncedAtWit || 'waktu belum tercatat'}).`)
          }
        } else if (!nextFromCache) {
          setMessage(`Riwayat dimuat ulang dari server (${nextLogs.length} log${nextSyncedAtWit ? ` · ${nextSyncedAtWit}` : ''}).`)
        } else if (nextStatus === 'read_error') {
          setMessage(nextCacheError || 'Koneksi terputus dan salinan riwayat di perangkat gagal dibaca.')
        } else if (nextStatus === 'never_synced') {
          setMessage('Koneksi belum terjangkau dan riwayat belum pernah tersalin ke perangkat ini.')
        } else {
          setMessage(`Koneksi belum terjangkau; menampilkan salinan terakhir di perangkat (${nextSyncedAtWit || 'waktu belum tercatat'}).`)
        }
      }
    }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Gagal memuat activity logs') }
    finally { setBusy(false) }
  }
  useEffect(() => { void load('initial') }, [user?.firebaseUid])

  const actors = useMemo(() => [...new Set(logs.map(l => String(l.Username || l.FullName || '').trim()).filter(Boolean))].sort(), [logs])
  const actions = useMemo(() => [...new Set(logs.map(l => String(l.ActionType || '').trim()).filter(Boolean))].sort(), [logs])
  const sources = useMemo(() => [...new Set(logs.map(l => String(l.Source || '').trim()).filter(Boolean))].sort(), [logs])
  const filtered = useMemo(() => filterAuditLogs(logs, {
    query: debouncedQuery,
    actor: actorFilter,
    action: actionFilter,
    source: sourceFilter,
    dateFrom,
    dateTo,
    dateKeyFn: logDateKeyWit,
  }), [logs, debouncedQuery, actorFilter, actionFilter, sourceFilter, dateFrom, dateTo])
  const logPager = useProgressiveRows(filtered, {
    sortComparator: (a, b) => String(b.Timestamp || '').localeCompare(String(a.Timestamp || '')),
    sortDirection: 'desc',
    getId: (log) => String(log.AuditId || log.id || log.Timestamp || ''),
    resetKey: `${debouncedQuery}|${actorFilter}|${actionFilter}|${sourceFilter}|${dateFrom}|${dateTo}`,
  })
  const hasFilters = Boolean(query || actorFilter !== 'ALL' || actionFilter !== 'ALL' || sourceFilter !== 'ALL' || dateFrom || dateTo)
  const offlineUi = useMemo(() => describeActivityLogsOfflineState({
    isOffline,
    fromCache,
    cacheStatus,
    syncedAtWit,
    rowCount: logs.length,
    errorMessage: cacheError,
  }), [isOffline, fromCache, cacheStatus, syncedAtWit, logs.length, cacheError])
  const emptyCellMessage = !hasFilters && (fromCache || isOffline)
    ? offlineUi.emptyStateText
    : 'Tidak ada log yang cocok.'
  const emptyCellClass = !hasFilters && cacheStatus === 'read_error'
    ? 'empty is-read-error-empty'
    : !hasFilters && (cacheStatus === 'never_synced' || (fromCache && logs.length === 0))
      ? 'empty is-honest-offline-empty'
      : 'empty'

  return <section className="activity-logs-page">
    <div className="section-head activity-logs-head">
      <div>
        <div className="eyebrow">AUDIT TRAIL TERPADU (WIT) · HANYA-BACA PERMANEN</div>
        <h2>Riwayat &amp; Jejak Aktivitas</h2>
      </div>
      <div className="activity-logs-head-actions" data-reload-mode={offlineUi.reloadMode}>
        <YinYangRefreshButton
          busy={busy}
          label={offlineUi.reloadLabel}
          title={offlineUi.reloadTitle}
          className={`activity-logs-refresh-btn ${offlineUi.reloadMode === 'offline-cache' ? 'is-offline-cache' : 'is-online-server'}`}
          onClick={() => void load('manual')}
        />
      </div>
    </div>
    <p>Menampilkan jejak aktivitas sesuai ruang lingkup (operasional QC, perubahan pengguna/peran/persetujuan akun, perubahan jabatan/atasan karyawan, rekaman final, hapus lembut, serta riwayat sistem). Semua waktu dalam WIT (UTC+9) dan bersifat hanya-tambah.</p>
    {offlineUi.showBanner && (
      <div
        className={`activity-logs-cache-banner is-${offlineUi.bannerTone}`}
        role={offlineUi.bannerRole}
        data-cache-state={offlineUi.status}
      >
        <div className="activity-logs-cache-banner-top">
          <span className="activity-logs-cache-badge">{offlineUi.badgeLabel}</span>
          {syncedAtWit && <span className="activity-logs-cache-sync-time">Sinkronisasi terakhir: {syncedAtWit}</span>}
        </div>
        <p>{offlineUi.bannerText}</p>
      </div>
    )}
    {message && <div className="alert" role={cacheStatus === 'read_error' ? 'alert' : 'status'}>{message}</div>}
    <div className="filters">
      <input placeholder="Cari pelaku, aksi, target, nilai sebelum/sesudah…" value={query} onChange={(e) => setQuery(e.target.value)} />
      <select aria-label="Filter pelaku" value={actorFilter} onChange={(e) => setActorFilter(e.target.value)}>
        <option value="ALL">Semua pelaku</option>
        {actors.map(a => <option key={a} value={a}>{a}</option>)}
      </select>
      <select aria-label="Filter jenis aksi" value={actionFilter} onChange={(e) => setActionFilter(e.target.value)}>
        <option value="ALL">Semua jenis aksi</option>
        {actions.map(a => <option key={a} value={a}>{a}</option>)}
      </select>
      <select aria-label="Filter sumber catatan" value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value)}>
        <option value="ALL">Semua sumber</option>
        {sources.map(s => <option key={s} value={s}>{s}</option>)}
      </select>
      <input type="date" aria-label="Dari tanggal WIT" title="Dari tanggal (WIT)" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
      <input type="date" aria-label="Sampai tanggal WIT" title="Sampai tanggal (WIT)" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
      {hasFilters && <button type="button" onClick={() => { setQuery(''); setActorFilter('ALL'); setActionFilter('ALL'); setSourceFilter('ALL'); setDateFrom(''); setDateTo('') }}>Reset</button>}
      <span className="badge">{filtered.length} log</span>
    </div>
    <div className="table-wrap activity-log-table" data-readonly-audit="true"><table><thead><tr><th>Waktu (WIT)</th><th>Pelaku</th><th>Role</th><th>Tindakan</th><th>Rincian / Sebelum → Sesudah</th><th>Perangkat</th><th>Sumber</th></tr></thead><tbody>{busy && !logs.length ? <TableSkeletonRows columns={7} label="Memuat riwayat aktivitas…" /> : logPager.visibleRows.map((log, i) => {
      const isOfflineSummaryRow = Boolean(fromCache || log.OfflineSummaryOnly)
      const displayActor = String(log.FullName || log.Username || '-')
      const usernameSub = String(log.Username || '')
      const diffSummary = isOfflineSummaryRow ? null : summarizeAuditLogChanges(log)
      return <tr key={String(log.AuditId || i)}><td><span className="log-time">{formatLogTime(log.Timestamp)}</span></td><td>{displayActor}{usernameSub && usernameSub !== displayActor && <><br /><small>{usernameSub}</small></>}</td><td>{isOfflineSummaryRow ? '-' : String(log.Role || '-')}</td><td>{String(log.ActionType || '-')}</td><td>{isOfflineSummaryRow ? <span className="activity-log-offline-detail">Rincian sebelum → sesudah hanya dimuat saat online — nilai baru tersedia setelah kembali online.</span> : diffSummary && diffSummary.kind === 'structured' && diffSummary.items.length > 0 ? <div className="activity-log-diff-cell">{diffSummary.subject && <div className="activity-log-diff-subject">{diffSummary.subject}</div>}<ul className="activity-log-diff-list">{diffSummary.items.map((item, idx) => <li key={`${item.fieldKey}:${idx}`} className="activity-log-diff-item"><span className="activity-log-diff-label">{item.label}:</span><span className="activity-log-diff-values"><span className="activity-log-diff-before">{item.before}</span><span className="activity-log-diff-arrow" aria-hidden="true"> → </span><span className="activity-log-diff-after">{item.after}</span></span></li>)}</ul></div> : <span className="activity-log-diff-fallback">{diffSummary?.fallbackText || '(kosong)'}</span>}</td><td>{isOfflineSummaryRow ? '-' : String(log.IP_Device || '-')}</td><td>{String(log.Source || '-')}</td></tr>
    })}{!busy && !filtered.length && <tr><td colSpan={7} className={emptyCellClass}>{emptyCellMessage}</td></tr>}</tbody></table></div>
    <TablePaginationFooter
      visibleCount={logPager.visibleCount}
      totalCount={logPager.totalCount}
      hasMore={logPager.hasMore}
      loading={busy}
      itemLabel="log"
      onLoadMore={logPager.loadMore}
    />
  </section>
}
