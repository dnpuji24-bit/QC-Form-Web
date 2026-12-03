import { useEffect, useMemo, useState } from 'react'
import { qcApi } from './api'
import YinYangRefreshButton from './YinYangRefreshButton'

const formatLogTime = (value: unknown) => {
  const raw = String(value || '')
  const date = new Date(raw)
  if (Number.isNaN(date.getTime())) return raw || '-'
  return date.toLocaleString('id-ID', { day:'2-digit', month:'2-digit', year:'numeric', hour:'2-digit', minute:'2-digit', second:'2-digit' })
}

export function ActivityLogs() {
  const [logs, setLogs] = useState<Record<string, unknown>[]>([])
  const [busy, setBusy] = useState(false)
  const [query, setQuery] = useState('')
  const [message, setMessage] = useState('')
  async function load() {
    setBusy(true); setMessage(''); setLogs([])
    try { const result = await qcApi.logs(); setLogs((result.logs || result.data || []) as Record<string, unknown>[]) }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Gagal memuat activity logs') }
    finally { setBusy(false) }
  }
  useEffect(() => { void load() }, [])
  const filtered = useMemo(() => logs.filter((log) => JSON.stringify(log).toLowerCase().includes(query.toLowerCase())), [logs, query])
  return <section>
    <div className="section-head"><div><div className="eyebrow">AUDIT TRAIL</div><h2>Activity Logs</h2></div><YinYangRefreshButton busy={busy} label="Refresh" onClick={()=>void load()}/></div>
    <p>Menampilkan hingga 100 log terbaru per sumber. Log administrasi hanya untuk Owner.</p>
    {message && <div className="alert">{message}</div>}
    <div className="filters"><input placeholder="Cari user, aksi, deskripsi…" value={query} onChange={(e) => setQuery(e.target.value)} /><span className="badge">{filtered.length} log</span></div>
    <div className="table-wrap activity-log-table"><table><thead><tr><th>Waktu</th><th>User</th><th>Role</th><th>Aksi</th><th>Deskripsi</th><th>Device</th><th>Sumber</th></tr></thead><tbody>{filtered.map((log, i) => <tr key={String(log.AuditId||i)}><td><span className="log-time">{formatLogTime(log.Timestamp)}</span></td><td>{String(log.FullName || log.Username || '-')}<br/><small>{String(log.Username || '')}</small></td><td>{String(log.Role || '-')}</td><td>{String(log.ActionType || '-')}</td><td>{String(log.Description || '-')}</td><td>{String(log.IP_Device || '-')}</td><td>{String(log.Source||'-')}</td></tr>)}{!filtered.length && <tr><td colSpan={7} className="empty">Tidak ada log yang cocok.</td></tr>}</tbody></table></div>
  </section>
}
