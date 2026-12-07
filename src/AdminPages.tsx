import { useEffect, useMemo, useState } from 'react'
import { collection, doc, getDocs, limit, orderBy, query as fsQuery, serverTimestamp, setDoc } from 'firebase/firestore'
import { firestoreDb } from './firebase'
import { qcApi } from './api'
import YinYangRefreshButton from './YinYangRefreshButton'
import { canModifyFinalRecord, logFinalRecordChanges, markSoftDeleteRestored } from './finalRecordGovernance'
import { formatWitTimestamp, witToday } from './witTime'
import { useDebouncedValue } from './hooks/useDebouncedValue'
import { useProgressiveRows } from './hooks/useProgressiveRows'
import { TableSkeletonRows } from './components/TableSkeletonRows'
import { TablePaginationFooter } from './components/TablePaginationFooter'
import type { User } from './types'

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
  const [logs, setLogs] = useState<Record<string, unknown>[]>([])
  const [deletedRows, setDeletedRows] = useState<SoftDeleteRow[]>([])
  const [busy, setBusy] = useState(false)
  const [restoringId, setRestoringId] = useState('')
  const [query, setQuery] = useState('')
  const debouncedQuery = useDebouncedValue(query)
  const [actorFilter, setActorFilter] = useState('ALL')
  const [actionFilter, setActionFilter] = useState('ALL')
  const [dateFilter, setDateFilter] = useState('')
  const [message, setMessage] = useState('')
  const canRestore = Boolean(user && canModifyFinalRecord(user))

  async function load() {
    setBusy(true); setMessage(''); setLogs([])
    try {
      const result = await qcApi.logs()
      setLogs((result.logs || result.data || []) as Record<string, unknown>[])
      if (canRestore && firestoreDb) {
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
  useEffect(() => { void load() }, [])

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
      await load()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Gagal memulihkan rekaman.')
    } finally {
      setRestoringId('')
    }
  }

  const actors = useMemo(() => [...new Set(logs.map(l => String(l.Username || l.FullName || '').trim()).filter(Boolean))].sort(), [logs])
  const actions = useMemo(() => [...new Set(logs.map(l => String(l.ActionType || '').trim()).filter(Boolean))].sort(), [logs])
  const filtered = useMemo(() => logs.filter((log) => {
    if (actorFilter !== 'ALL' && String(log.Username || log.FullName || '').trim() !== actorFilter) return false
    if (actionFilter !== 'ALL' && String(log.ActionType || '').trim() !== actionFilter) return false
    if (dateFilter && logDateKeyWit(log.Timestamp) !== dateFilter) return false
    return !debouncedQuery.trim() || JSON.stringify(log).toLowerCase().includes(debouncedQuery.toLowerCase())
  }), [logs, debouncedQuery, actorFilter, actionFilter, dateFilter])
  const logPager = useProgressiveRows(filtered, {
    sortComparator: (a, b) => String(b.Timestamp || '').localeCompare(String(a.Timestamp || '')),
    sortDirection: 'desc',
    getId: (log) => String(log.AuditId || log.id || log.Timestamp || ''),
    resetKey: `${debouncedQuery}|${actorFilter}|${actionFilter}|${dateFilter}`,
  })
  const activeSoftDeleted = useMemo(() => deletedRows.filter(r => !r.dipulihkanOleh && (RESTORABLE_TABLES.has(r.tabel) || r.tabel === 'qc_records')), [deletedRows])

  return <section>
    <div className="section-head"><div><div className="eyebrow">AUDIT TRAIL (WIT)</div><h2>Activity Logs</h2></div><YinYangRefreshButton busy={busy} label="Refresh" onClick={() => void load()} /></div>
    <p>Menampilkan hingga 100 log terbaru per sumber (operasional, perubahan rekaman final, hapus lembut, impor/ekspor Excel, dan log admin Owner). Semua waktu dalam WIT (UTC+9) dan bersifat tambah-saja.</p>
    {message && <div className="alert">{message}</div>}
    <div className="filters">
      <input placeholder="Cari user, aksi, kolom, alasan…" value={query} onChange={(e) => setQuery(e.target.value)} />
      <select aria-label="Filter pelaku" value={actorFilter} onChange={(e) => setActorFilter(e.target.value)}>
        <option value="ALL">Semua pelaku</option>
        {actors.map(a => <option key={a} value={a}>{a}</option>)}
      </select>
      <select aria-label="Filter jenis aksi" value={actionFilter} onChange={(e) => setActionFilter(e.target.value)}>
        <option value="ALL">Semua jenis aksi</option>
        {actions.map(a => <option key={a} value={a}>{a}</option>)}
      </select>
      <input type="date" aria-label="Filter tanggal WIT" value={dateFilter} onChange={(e) => setDateFilter(e.target.value)} />
      {(query || actorFilter !== 'ALL' || actionFilter !== 'ALL' || dateFilter) && <button type="button" onClick={() => { setQuery(''); setActorFilter('ALL'); setActionFilter('ALL'); setDateFilter('') }}>Reset</button>}
      <span className="badge">{filtered.length} log</span>
    </div>
    {canRestore && activeSoftDeleted.length > 0 && <div className="panel" style={{ marginBottom: 16 }}>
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
    <div className="table-wrap activity-log-table"><table><thead><tr><th>Waktu (WIT)</th><th>User</th><th>Role</th><th>Aksi</th><th>Deskripsi</th><th>Device</th><th>Sumber</th></tr></thead><tbody>{busy && !logs.length ? <TableSkeletonRows columns={7} label="Memuat activity logs…" /> : logPager.visibleRows.map((log, i) => <tr key={String(log.AuditId || i)}><td><span className="log-time">{formatLogTime(log.Timestamp)}</span></td><td>{String(log.FullName || log.Username || '-')}<br /><small>{String(log.Username || '')}</small></td><td>{String(log.Role || '-')}</td><td>{String(log.ActionType || '-')}</td><td>{String(log.Description || '-')}</td><td>{String(log.IP_Device || '-')}</td><td>{String(log.Source || '-')}</td></tr>)}{!busy && !filtered.length && <tr><td colSpan={7} className="empty">Tidak ada log yang cocok.</td></tr>}</tbody></table></div>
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
