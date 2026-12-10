import { useContext, useEffect, useMemo, useState } from 'react'
import { collection, doc, getDocs, limit, orderBy, query as fsQuery, serverTimestamp, setDoc } from 'firebase/firestore'
import { firestoreDb } from './firebase'
import { qcApi } from './api'
import { filterAuditLogs } from './qcAuditMerge.mjs'
import YinYangRefreshButton from './YinYangRefreshButton'
import { canModifyFinalRecord, logFinalRecordChanges, markSoftDeleteRestored } from './finalRecordGovernance'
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
import type { User } from './types'
import './activity-logs.css'

type SoftDeleteRow = {
  id: string
  tabel: string
  idRekaman: string
  alasan: string
  dihapusOleh: string
  waktuWit: string
  dipulihkanOleh: string
  waktuPulihWit: string
}

const RESTORABLE_TABLES = new Set(['bbm_requests', 'monthly_plans', 'daily_plans', 'daily_reports', 'record_cultivator'])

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
  const [deletedRows, setDeletedRows] = useState<SoftDeleteRow[]>([])
  const [busy, setBusy] = useState(false)
  const [restoringId, setRestoringId] = useState('')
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
  const canRestore = Boolean(user && canModifyFinalRecord(user))
  const isOffline = !browserOnline || retainedOffline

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
    const offlineOnly = !browserOnline || retainedOffline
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

      if (nextFromCache || offlineOnly) {
        setDeletedRows([])
      }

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

      const canReadServerRestores = canRestore && !nextFromCache && !offlineOnly && (canSyncVerifiedNativeUid(user?.firebaseUid) || navigator.onLine)
      if (canReadServerRestores && firestoreDb) {
        const snap = await getDocs(fsQuery(collection(firestoreDb, 'rekaman_hapus'), orderBy('waktu', 'desc'), limit(100))).catch(() => null)
        if (snap) {
          setDeletedRows(snap.docs.map(d => {
            const x = d.data() as Record<string, unknown>
            return {
              id: d.id,
              tabel: String(x.tabel || ''),
              idRekaman: String(x.id_rekaman || ''),
              alasan: String(x.alasan || ''),
              dihapusOleh: String(x.dihapus_oleh || '-'),
              waktuWit: String(x.waktu_wit || ''),
              dipulihkanOleh: String(x.dipulihkan_oleh || ''),
              waktuPulihWit: String(x.waktu_pulih_wit || ''),
            }
          }))
        }
      }
    }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Gagal memuat activity logs') }
    finally { setBusy(false) }
  }
  useEffect(() => { void load('initial') }, [user?.firebaseUid])

  async function restoreDeleted(item: SoftDeleteRow) {
    if (!user || !canRestore || !firestoreDb) return
    if (!RESTORABLE_TABLES.has(item.tabel)) {
      setMessage(`Tabel ${item.tabel} dipulihkan melalui arsip QC.`)
      return
    }
    const reason = window.prompt(`Pulihkan rekaman ${item.tabel} / ${item.idRekaman}?\nMasukkan alasan pemulihan (min. 3 karakter):`, 'Pemulihan rekaman oleh yang berwenang')
    if (reason === null) return
    if (reason.trim().length < 3) { setMessage('Alasan pemulihan wajib minimal 3 karakter.'); return }
    setRestoringId(item.id); setMessage('')
    try {
      await setDoc(doc(firestoreDb, item.tabel, item.idRekaman), {
        deleted: false,
        restoredBy: user.username || user.fullName,
        restoredAt: serverTimestamp(),
        restoreReason: reason.trim(),
        updatedAt: serverTimestamp(),
        updatedBy: user.username || user.fullName,
      }, { merge: true })
      await markSoftDeleteRestored(user, item.id)
      await logFinalRecordChanges(user, {
        tabel: item.tabel,
        idRekaman: item.idRekaman,
        diffs: [{ kolom: 'deleted', nilai_lama: 'true', nilai_baru: 'false' }],
        alasan: reason.trim(),
      })
      setMessage(`Rekaman ${item.tabel} · ${item.idRekaman} berhasil dipulihkan dan dicatat di Activity Logs.`)
      await load('initial')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Gagal memulihkan rekaman.')
    } finally {
      setRestoringId('')
    }
  }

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
  const activeSoftDeleted = useMemo(() => deletedRows.filter(r => !r.dipulihkanOleh && (RESTORABLE_TABLES.has(r.tabel) || r.tabel === 'qc_records')), [deletedRows])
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
    {canRestore && !fromCache && !isOffline && activeSoftDeleted.length > 0 && <div className="panel" style={{ marginBottom: 16 }}>
      <h3 style={{ marginTop: 0 }}>Rekaman Terhapus (Soft-Delete) · Dapat Dipulihkan ({activeSoftDeleted.length})</h3>
      <p className="muted">Penghapusan bersifat lembut. Owner atau peran dengan izin <code>ubah_rekaman_final</code> dapat memulihkan rekaman berikut.</p>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Waktu Hapus (WIT)</th><th>Tabel</th><th>ID Rekaman</th><th>Pelaku</th><th>Alasan</th><th>Aksi</th></tr></thead>
          <tbody>
            {activeSoftDeleted.map(item => <tr key={item.id}>
              <td>{item.waktuWit || '-'}</td>
              <td><code>{item.tabel}</code></td>
              <td><strong>{item.idRekaman}</strong></td>
              <td>{item.dihapusOleh}</td>
              <td>{item.alasan}</td>
              <td>{RESTORABLE_TABLES.has(item.tabel) ? <button type="button" disabled={restoringId === item.id || busy} onClick={() => void restoreDeleted(item)}>{restoringId === item.id ? 'Memulihkan…' : 'Pulihkan Rekaman'}</button> : <span className="badge">Pulihkan via QC Archive (Data QC)</span>}</td>
            </tr>)}
          </tbody>
        </table>
      </div>
    </div>}
    <div className="table-wrap activity-log-table" data-readonly-audit="true"><table><thead><tr><th>Waktu (WIT)</th><th>Pelaku</th><th>Role</th><th>Tindakan</th><th>Rincian / Sebelum → Sesudah</th><th>Perangkat</th><th>Sumber</th></tr></thead><tbody>{busy && !logs.length ? <TableSkeletonRows columns={7} label="Memuat riwayat aktivitas…" /> : logPager.visibleRows.map((log, i) => {
      const isOfflineSummaryRow = Boolean(fromCache || log.OfflineSummaryOnly)
      const displayActor = String(log.FullName || log.Username || '-')
      const usernameSub = String(log.Username || '')
      return <tr key={String(log.AuditId || i)}><td><span className="log-time">{formatLogTime(log.Timestamp)}</span></td><td>{displayActor}{usernameSub && usernameSub !== displayActor && <><br /><small>{usernameSub}</small></>}</td><td>{isOfflineSummaryRow ? '-' : String(log.Role || '-')}</td><td>{String(log.ActionType || '-')}</td><td>{isOfflineSummaryRow ? <span className="activity-log-offline-detail">Rincian sebelum → sesudah hanya dimuat saat online — nilai baru tersedia setelah kembali online.</span> : String(log.Description || '-')}</td><td>{isOfflineSummaryRow ? '-' : String(log.IP_Device || '-')}</td><td>{String(log.Source || '-')}</td></tr>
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
