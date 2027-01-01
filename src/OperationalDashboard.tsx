import { useEffect, useMemo, useState } from 'react'
import { Button, Card, Form, Input, Select, Statistic, Table, Tag, Typography } from 'antd'
import type { TableColumnsType } from 'antd'
import { onAuthStateChanged } from 'firebase/auth'
import { firebaseAuth, firestoreDb } from './firebase'
import { loadCultivatorRecordsWithMeta, type CultivatorRecordDoc } from './cultivatorFirestore'
import OfflineFreshnessNotice from './components/OfflineFreshnessNotice'
import type { OfflineFreshnessInfo } from './offlineCacheAndQueue.mjs'
import type { MasterData, QcRecord } from './types'
import YinYangRefreshButton from './YinYangRefreshButton'
import { witToday } from './witTime.mjs'
import { qcScopeKey, type QcRecordsScope } from './qcWindowCore.mjs'

type RecordPreset = { type?: 'all'|'spray'|'fertilizer'; query?: string; saveType?: string }
type Props = {
  records: QcRecord[]
  master: MasterData
  loading: boolean
  onRefresh: () => void
  onOpenRecords?: (preset: RecordPreset) => void
  recordsScope?: QcRecordsScope
  onChangeScope?: (next: QcRecordsScope) => void
}
type ActivityRow = { name: string; records: number; area: number; uploaded: number }
type BlockRow = { block: string; records: number; spray: number; fertilizer: number; cultivator: number; area: number }
type PeriodPreset = 'all' | 'today' | '7d' | '30d'
type UnifiedDashboardRecord = {
  id: string
  formType: 'spray' | 'fertilizer' | 'cultivator'
  date: string
  paddock: string
  block: string
  noUnit: string
  activity: string
  name: string
  saveType: string
  area: number
  fertKg: number
}

const num = (v: unknown) => Number(String(v ?? '').replace(',', '.')) || 0

function recordArea(r: QcRecord) {
  if (r.formType === 'spray') return num(r.area || r.resultArea)
  const fills = Array.isArray(r.pengisianList) ? (r.pengisianList as Array<Record<string, unknown>>) : []
  return fills.length ? fills.reduce((a, f) => a + num(f.hasilKerja), 0) : num(r.hasilKerja)
}

function recordFertKg(r: QcRecord) {
  if (r.formType !== 'fertilizer') return 0
  const fills = Array.isArray(r.pengisianList) ? (r.pengisianList as Array<Record<string, unknown>>) : []
  return fills.length ? fills.reduce((a, f) => a + num(f.jumlah), 0) : num(r.jumlah)
}

function extractBlock(paddock: string): string {
  const clean = paddock.trim().toUpperCase()
  if (!clean) return 'Tanpa Blok'
  const dash = clean.split('-')
  if (dash.length >= 2) return dash.slice(0, 2).join('-')
  return clean.slice(0, 3)
}

function shiftWitDate(baseDate: string, deltaDays: number): string {
  const [y, m, d] = baseDate.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays))
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`
}

export default function OperationalDashboard({ records, loading, onRefresh, onOpenRecords, recordsScope }: Props) {
  const todayWit = witToday()
  const scope: QcRecordsScope = recordsScope ?? { mode: '30d' }
  const scopeKey = qcScopeKey(scope)
  const [type, setType] = useState<'all' | 'spray' | 'fertilizer' | 'cultivator'>('all')
  const [period, setPeriod] = useState<PeriodPreset>('all')
  const [blockFilter, setBlockFilter] = useState('ALL')
  const [query, setQuery] = useState('')
  const [cultivators, setCultivators] = useState<CultivatorRecordDoc[]>([])
  const [cultFreshness, setCultFreshness] = useState<OfflineFreshnessInfo | null>(null)
  const [cultPendingCount, setCultPendingCount] = useState(0)
  const [realtimeActive, setRealtimeActive] = useState(Boolean(firebaseAuth?.currentUser && firestoreDb))

  useEffect(() => {
    let active = true
    void loadCultivatorRecordsWithMeta('', { scope, todayWit }).then(res => {
      if (!active) return
      setCultivators(res.items)
      setCultFreshness(res.freshness)
      setCultPendingCount(res.pendingCount)
    })
    if (!firebaseAuth || !firestoreDb) { setRealtimeActive(false); return () => { active = false } }
    const stop = onAuthStateChanged(firebaseAuth, current => setRealtimeActive(Boolean(current)))
    return () => { active = false; stop() }
  }, [scopeKey, todayWit])

  const allRecords = useMemo<UnifiedDashboardRecord[]>(() => {
    const qcRows: UnifiedDashboardRecord[] = records.map(r => {
      const paddock = String(r.paddock || '').trim()
      return {
        id: r.id,
        formType: r.formType,
        date: String(r.date || ''),
        paddock,
        block: extractBlock(paddock),
        noUnit: String(r.noUnit || ''),
        activity: String(r.activity || r.type || 'Tanpa Activity'),
        name: String(r.name || r.inputtedBy || ''),
        saveType: String(r.saveType || ''),
        area: recordArea(r),
        fertKg: recordFertKg(r),
      }
    })
    const cultRows: UnifiedDashboardRecord[] = cultivators.map(c => ({
      id: c.id,
      formType: 'cultivator',
      date: c.date,
      paddock: c.paddock,
      block: c.blok || extractBlock(c.paddock),
      noUnit: c.noUnit,
      activity: 'QC Cultivator',
      name: c.mandor || c.inputtedBy,
      saveType: c.saveType,
      area: c.actualAreaHa || 0,
      fertKg: 0,
    }))
    return [...qcRows, ...cultRows].sort((a, b) => b.date.localeCompare(a.date))
  }, [records, cultivators])

  const paddockOptions = useMemo(() => [...new Set(allRecords.map(r => r.paddock).filter(Boolean))].sort(), [allRecords])
  const blockOptions = useMemo(() => [...new Set(allRecords.map(r => r.block).filter(Boolean))].sort(), [allRecords])

  const cutoff7d = useMemo(() => shiftWitDate(todayWit, -6), [todayWit])
  const cutoff30d = useMemo(() => shiftWitDate(todayWit, -29), [todayWit])

  const filtered = useMemo(() => allRecords.filter(r => {
    if (type !== 'all' && r.formType !== type) return false
    if (blockFilter !== 'ALL' && r.block !== blockFilter) return false
    if (period === 'today' && r.date !== todayWit) return false
    if (period === '7d' && (r.date < cutoff7d || r.date > todayWit)) return false
    if (period === '30d' && (r.date < cutoff30d || r.date > todayWit)) return false
    const hay = `${r.date} ${r.paddock} ${r.block} ${r.noUnit} ${r.activity} ${r.name}`.toLowerCase()
    return hay.includes(query.toLowerCase())
  }), [allRecords, type, blockFilter, period, query, todayWit, cutoff7d, cutoff30d])

  const todayStats = useMemo(() => {
    const todayRows = allRecords.filter(r => r.date === todayWit)
    return {
      spray: todayRows.filter(r => r.formType === 'spray').length,
      fert: todayRows.filter(r => r.formType === 'fertilizer').length,
      cult: todayRows.filter(r => r.formType === 'cultivator').length,
      draft: todayRows.filter(r => r.saveType === 'draft').length,
    }
  }, [allRecords, todayWit])

  const trend7d = useMemo(() => {
    const days = Array.from({ length: 7 }, (_, i) => shiftWitDate(todayWit, -6 + i))
    return days.map(date => {
      const dayRows = allRecords.filter(r => r.date === date && (blockFilter === 'ALL' || r.block === blockFilter))
      return {
        date,
        label: date.slice(5),
        spray: dayRows.filter(r => r.formType === 'spray').length,
        fert: dayRows.filter(r => r.formType === 'fertilizer').length,
        cult: dayRows.filter(r => r.formType === 'cultivator').length,
        total: dayRows.length,
      }
    })
  }, [allRecords, todayWit, blockFilter])

  const stats = useMemo(() => {
    const spray = filtered.filter(r => r.formType === 'spray')
    const fert = filtered.filter(r => r.formType === 'fertilizer')
    const cult = filtered.filter(r => r.formType === 'cultivator')
    const uploaded = filtered.filter(r => r.saveType === 'uploaded')
    const drafts = filtered.filter(r => r.saveType === 'draft')
    const pending = filtered.filter(r => r.saveType !== 'uploaded')
    const sprayArea = spray.reduce((s, r) => s + r.area, 0)
    const fertArea = fert.reduce((s, r) => s + r.area, 0)
    const fertKg = fert.reduce((s, r) => s + r.fertKg, 0)
    const units = new Set(filtered.map(r => r.noUnit).filter(Boolean)).size
    return {
      spray: spray.length,
      fert: fert.length,
      cult: cult.length,
      uploaded: uploaded.length,
      drafts: drafts.length,
      pending: pending.length,
      sprayArea,
      fertArea,
      totalArea: sprayArea + fertArea,
      fertKg,
      units,
    }
  }, [filtered])

  const activityRows = useMemo(() => {
    const map = new Map<string, { records: number; area: number; uploaded: number }>()
    filtered.forEach(r => {
      const prev = map.get(r.activity) || { records: 0, area: 0, uploaded: 0 }
      map.set(r.activity, {
        records: prev.records + 1,
        area: prev.area + r.area,
        uploaded: prev.uploaded + (r.saveType === 'uploaded' ? 1 : 0),
      })
    })
    return [...map.entries()]
      .sort((a, b) => b[1].area - a[1].area)
      .map(([name, row]) => ({ name, ...row }))
  }, [filtered])

  const blockRows = useMemo<BlockRow[]>(() => {
    const map = new Map<string, BlockRow>()
    filtered.forEach(r => {
      const prev = map.get(r.block) || { block: r.block, records: 0, spray: 0, fertilizer: 0, cultivator: 0, area: 0 }
      prev.records += 1
      if (r.formType === 'spray') prev.spray += 1
      else if (r.formType === 'fertilizer') prev.fertilizer += 1
      else prev.cultivator += 1
      prev.area += r.area
      map.set(r.block, prev)
    })
    return [...map.values()].sort((a, b) => b.records - a.records)
  }, [filtered])

  const open = (preset: RecordPreset) => onOpenRecords?.(preset)
  const presetType = type === 'cultivator' ? 'all' : type

  const columns: TableColumnsType<ActivityRow> = [
    {
      title: 'Activity',
      dataIndex: 'name',
      render: (name: string) => <Button type="link" className="qc-activity-link" onClick={() => open({ type: presetType, query: name })}>{name}</Button>,
    },
    { title: 'Luas (Ha)', dataIndex: 'area', align: 'right', render: (area: number) => area.toLocaleString('id-ID') },
    { title: 'Record', dataIndex: 'records', align: 'right' },
    { title: 'Uploaded', key: 'uploaded', align: 'right', render: (_, row) => `${row.uploaded} (${Math.round((row.uploaded / row.records) * 100)}%)` },
  ]

  const blockColumns: TableColumnsType<BlockRow> = [
    { title: 'Blok', dataIndex: 'block' },
    { title: 'Spraying', dataIndex: 'spray', align: 'right' },
    { title: 'Fertilizer', dataIndex: 'fertilizer', align: 'right' },
    { title: 'Cultivator', dataIndex: 'cultivator', align: 'right' },
    { title: 'Total', dataIndex: 'records', align: 'right' },
    { title: 'Luas (Ha)', dataIndex: 'area', align: 'right', render: (v: number) => v.toLocaleString('id-ID') },
  ]

  const maxTrend = Math.max(1, ...trend7d.map(d => d.total))
  const [selectedTrendDate, setSelectedTrendDate] = useState<string>('')
  const activeTrendDay = trend7d.find(d => d.date === selectedTrendDate) || trend7d[trend7d.length - 1]

  return <section className="qc-antd-dashboard">
    <div className="qc-dashboard-heading qc-dashboard-title">
      <div className="qc-entry-heading-main">
        <div className="qc-entry-eyebrow-row">
          <span className="qc-entry-eyebrow">Form QC · Ringkasan Operasional</span>
        </div>
        <Typography.Title level={2}>Dashboard QC</Typography.Title>
      </div>
      {realtimeActive
        ? <Tag color="success">Pembaruan otomatis · {scope.mode === '30d' ? '30 hari' : scope.mode === 'month' ? scope.monthKey : 'Semua'} · WIT ({todayWit})</Tag>
        : <YinYangRefreshButton busy={loading} label="Refresh data" onClick={() => { onRefresh(); void loadCultivatorRecordsWithMeta('', { scope, todayWit }).then(res => { setCultivators(res.items); setCultFreshness(res.freshness); setCultPendingCount(res.pendingCount) }) }} />}
    </div>

    <OfflineFreshnessNotice info={cultFreshness} pendingCount={cultPendingCount} />

    {/* Hari Ini (WIT) Strip */}
    <div className="prd-today-strip" aria-label="Ringkasan QC hari ini (WIT)">
      <div className="prd-kpi-tile"><span>Spraying Hari Ini</span><strong>{todayStats.spray}</strong></div>
      <div className="prd-kpi-tile"><span>Fertilizer Hari Ini</span><strong>{todayStats.fert}</strong></div>
      <div className="prd-kpi-tile"><span>Cultivator Hari Ini</span><strong>{todayStats.cult}</strong></div>
      <div className="prd-kpi-tile"><span>Draft Hari Ini</span><strong>{todayStats.draft}</strong></div>
    </div>

    {/* Filters: Periode, Blok, Jenis Form, Cari */}
    <Card>
      <Form component="div" layout="vertical" className="qc-dashboard-filters">
        <Form.Item label="Periode (WIT)" htmlFor="qc-dashboard-period">
          <Select id="qc-dashboard-period" value={period} onChange={setPeriod} virtual={false} options={[
            { value: 'all', label: scope.mode === '30d' ? 'Rentang aktif (30 hari)' : scope.mode === 'month' ? `Bulan ${scope.monthKey}` : 'Semua periode' },
            { value: 'today', label: 'Hari ini (WIT)' },
            { value: '7d', label: '7 hari terakhir' },
            { value: '30d', label: '30 hari terakhir' },
          ]} />
        </Form.Item>
        <Form.Item label="Blok" htmlFor="qc-dashboard-block">
          <Select id="qc-dashboard-block" value={blockFilter} onChange={setBlockFilter} virtual={false} options={[
            { value: 'ALL', label: 'Semua blok' },
            ...blockOptions.map(b => ({ value: b, label: b })),
          ]} />
        </Form.Item>
        <Form.Item label="Jenis form" htmlFor="qc-dashboard-type">
          <Select id="qc-dashboard-type" value={type} onChange={setType} virtual={false} options={[
            { value: 'all', label: 'Semua form' },
            { value: 'spray', label: 'Spraying' },
            { value: 'fertilizer', label: 'Fertilizer' },
            { value: 'cultivator', label: 'QC Cultivator' },
          ]} />
        </Form.Item>
        <Form.Item label="Cari pekerjaan" htmlFor="qc-dashboard-query">
          <Input id="qc-dashboard-query" list="worked-paddocks" placeholder="Paddock, unit, activity, atau mandor" value={query} onChange={e => setQuery(e.target.value)} />
          <datalist id="worked-paddocks">{paddockOptions.map(value => <option value={value} key={value} />)}</datalist>
        </Form.Item>
      </Form>
    </Card>

    <div className="qc-dashboard-stats">
      <Stat label="Total record" value={filtered.length} onClick={() => open({ type: presetType, query })} hint="Lihat semua data" />
      <Stat label="Uploaded / Final" value={stats.uploaded} onClick={() => open({ type: presetType, query, saveType: 'uploaded' })} hint="Sudah final" />
      <Stat label="Draft / Antrean" value={stats.pending} onClick={() => open({ type: presetType, query, saveType: 'pending' })} hint={`${stats.drafts} draft`} />
      <Stat label="Spray" value={`${stats.sprayArea.toLocaleString('id-ID')} Ha`} onClick={() => open({ type: 'spray', query })} hint={`${stats.spray} record`} />
      <Stat label="Fertilizer" value={`${stats.fertArea.toLocaleString('id-ID')} Ha`} onClick={() => open({ type: 'fertilizer', query })} hint={`${stats.fert} record · ${stats.fertKg.toLocaleString('id-ID')} Kg`} />
      <Stat label="QC Cultivator" value={stats.cult} hint="Record server Cultivator" />
      <Stat label="Unit tercatat" value={stats.units} hint="Unit unik aktif" />
    </div>

    {/* Tren 7 Hari Terakhir (Interactive Dark Neon Emerald Bar Chart) */}
    <Card>
      <div className="qc-dashboard-heading">
        <h3>Tren 7 Hari Terakhir (WIT)</h3>
        <Tag color="green">{trend7d.reduce((s, d) => s + d.total, 0)} rekaman</Tag>
      </div>
      <div className="qc-trend-stage">
        <svg viewBox="0 0 560 176" className="qc-trend-svg" role="img" aria-label="Grafik tren 7 hari terakhir rekaman QC">
          <defs>
            <linearGradient id="qcTrendBarGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#8ee900" />
              <stop offset="38%" stopColor="#33b88c" />
              <stop offset="100%" stopColor="#046645" />
            </linearGradient>
          </defs>
          {[32, 68, 104, 140].map(gy => (
            <line key={gy} x1="12" y1={gy} x2="548" y2={gy} stroke="rgba(255,255,255,0.08)" strokeDasharray="4 4" />
          ))}
          {trend7d.map((day, idx) => {
            const x = 26 + idx * 76
            const barH = day.total > 0 ? Math.max(10, Math.round((day.total / maxTrend) * 102)) : 3
            const y = 140 - barH
            const isActive = activeTrendDay?.date === day.date
            return (
              <g
                key={day.date}
                className={`qc-trend-bar-group${isActive ? ' is-active' : ''}`}
                onMouseEnter={() => setSelectedTrendDate(day.date)}
                onClick={() => setSelectedTrendDate(day.date)}
              >
                <rect x={x - 8} y={24} width={60} height={144} fill="transparent" />
                <rect
                  className="qc-trend-bar"
                  x={x}
                  y={y}
                  width={44}
                  height={barH}
                  rx={8}
                  fill={day.total > 0 ? 'url(#qcTrendBarGrad)' : 'rgba(255,255,255,0.14)'}
                />
                <text x={x + 22} y={Math.max(18, y - 8)} textAnchor="middle" fontSize="12.5" fontWeight="800" fill={isActive ? '#8ee900' : '#f1f5f9'}>{day.total}</text>
                <text x={x + 22} y={162} textAnchor="middle" fontSize="11.5" fontWeight={isActive ? '700' : '500'} fill={isActive ? '#cdface' : '#94a3b8'}>{day.label}</text>
              </g>
            )
          })}
        </svg>
        {activeTrendDay && (
          <div className="qc-trend-readout" aria-live="polite">
            <span>Tanggal WIT: <strong>{activeTrendDay.date}</strong></span>
            <span>
              Total <strong>{activeTrendDay.total}</strong> · Spraying <strong>{activeTrendDay.spray}</strong> · Fertilizer <strong>{activeTrendDay.fert}</strong> · Cultivator <strong>{activeTrendDay.cult}</strong>
            </span>
          </div>
        )}
      </div>
    </Card>

    {/* Sebaran per Blok */}
    <Card>
      <div className="qc-dashboard-heading">
        <h3>Sebaran per Blok</h3>
        <Tag>{blockRows.length} blok</Tag>
      </div>
      <Table rowKey="block" columns={blockColumns} dataSource={blockRows} pagination={{ pageSize: 10, hideOnSinglePage: true }}
        scroll={{ x: 480 }} size="small" locale={{ emptyText: 'Belum ada data blok.' }} />
    </Card>

    {/* Luas yang Sudah Dikerjakan */}
    <Card>
      <div className="qc-dashboard-heading">
        <h3>Luas yang Sudah Dikerjakan</h3>
        <Tag color={stats.pending ? 'warning' : 'success'}>{stats.pending ? `${stats.pending} belum final` : 'Semua final'}</Tag>
      </div>
      <Table rowKey="name" columns={columns} dataSource={activityRows} pagination={{ pageSize: 15, hideOnSinglePage: true }}
        scroll={{ x: 520 }} size="small" locale={{ emptyText: 'Belum ada data.' }} />
    </Card>

    {/* Rekaman Terbaru */}
    <Card>
      <div className="qc-dashboard-heading">
        <h3>Rekaman Terbaru</h3>
        <Button type="link" onClick={() => open({ type: presetType, query })}>Buka Data QC →</Button>
      </div>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Tanggal (WIT)</th><th>Form</th><th>Paddock</th><th>Unit</th><th>Pelaku</th><th>Status</th></tr></thead>
          <tbody>
            {filtered.slice(0, 8).map(r => (
              <tr key={`${r.formType}:${r.id}`}>
                <td>{r.date || '—'}</td>
                <td style={{ textTransform: 'capitalize' }}><strong>{r.formType}</strong></td>
                <td>{r.paddock || '—'}</td>
                <td>{r.noUnit || '—'}</td>
                <td>{r.name || '—'}</td>
                <td><span className={'status-pill ' + (r.saveType === 'uploaded' ? 'success' : 'warning')}>{r.saveType === 'uploaded' ? 'Final' : r.saveType || 'Draft'}</span></td>
              </tr>
            ))}
            {!filtered.length && <tr><td colSpan={6} className="muted">Belum ada rekaman QC.</td></tr>}
          </tbody>
        </table>
      </div>
    </Card>
  </section>
}

function Stat({ label, value, hint, onClick }: { label: string; value: number | string; hint?: string; onClick?: () => void }) {
  return <Card size="small">
    <Statistic title={label} value={value} groupSeparator="." />
    {hint && onClick ? <Button type="link" className="qc-activity-link" onClick={onClick} aria-label={`${label}: ${hint}`}>{hint}</Button>
      : hint ? <small className="muted">{hint}</small> : null}
  </Card>
}
