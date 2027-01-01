import { useEffect, useMemo, useState } from 'react'
import { collection, getDocs, orderBy, query, where } from 'firebase/firestore'
import { jsPDF } from 'jspdf'
import { firestoreDb } from './firebase'
import {
  buildMonthlyPlanPdfSummary,
  formatNumberId,
  formatWeekRange,
  parseActualFromDailyReport,
  parsePlanFromDoc,
  type PdfActual,
  type PdfBkmRecap,
  type PdfPlan,
} from './monthlyPlanPdfModel.mjs'
import { renderMonthlyPlanSemiExcelPdf } from './monthlyPlanPdfBuilder.mjs'
import { isValidWeekCode, mergeWeekCodesForMonth } from './planWeekCore.mjs'
import { useMonthWeekConfig } from './planWeekStore'

type Raw = Record<string, unknown>

const fmt = (n: number) => formatNumberId(n)

function formatBkmLoadError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err)
  if (/requires an index|create_composite/i.test(raw)) {
    return 'Indeks Firestore sedang disiapkan.'
  }
  return raw.replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim() || 'Gagal membaca data BKM.'
}

export default function MonthlyPlanPdfReport({ monthKey }: { monthKey: string }) {
  const { weeks: monthWeeks } = useMonthWeekConfig(monthKey)
  const [mode, setMode] = useState<'all' | 'range' | 'custom'>('all')
  const [from, setFrom] = useState('W1')
  const [to, setTo] = useState('W4')
  const [custom, setCustom] = useState<string[]>([])
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [plans, setPlans] = useState<PdfPlan[]>([])
  const [actuals, setActuals] = useState<PdfActual[]>([])
  const [bkmRecaps, setBkmRecaps] = useState<PdfBkmRecap[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [loadedMonth, setLoadedMonth] = useState('')
  const [bkmError, setBkmError] = useState('')
  const [cutoff, setCutoff] = useState(() => new Date().toISOString().slice(0, 10))
  const [printing, setPrinting] = useState(false)
  const [exportingExcel, setExportingExcel] = useState(false)
  const [showWorks, setShowWorks] = useState(false)
  const [searchWork, setSearchWork] = useState('')
  const [showMaterial, setShowMaterial] = useState(false)

  const availableWeeks = useMemo(
    () => mergeWeekCodesForMonth(monthWeeks, plans.map((p) => p.week).filter(isValidWeekCode)),
    [monthWeeks, plans],
  )

  useEffect(() => {
    if (!availableWeeks.length) return
    setFrom((prev) => (availableWeeks.includes(prev) ? prev : availableWeeks[0]))
    setTo((prev) => (availableWeeks.includes(prev) ? prev : availableWeeks[availableWeeks.length - 1]))
    setCustom((prev) => {
      const kept = prev.filter((w) => availableWeeks.includes(w))
      return kept.length ? kept : [...availableWeeks]
    })
  }, [availableWeeks.join('|')])

  const weeks = mode === 'all'
    ? [...availableWeeks]
    : mode === 'range'
      ? availableWeeks.filter((w) => availableWeeks.indexOf(w) >= availableWeeks.indexOf(from) && availableWeeks.indexOf(w) <= availableWeeks.indexOf(to))
      : availableWeeks.filter((w) => custom.includes(w))

  useEffect(() => {
    let active = true
    async function load() {
      if (!firestoreDb) return
      const db = firestoreDb
      setLoading(true)
      setError('')
      setBkmError('')
      setLoadedMonth('')
      setPlans([])
      setActuals([])
      setBkmRecaps([])
      try {
        const snapshot = await getDocs(query(collection(db, 'monthly_plans'), where('monthKey', '==', monthKey)))
        if (!active) return
        const rows = snapshot.docs
          .filter((d) => (d.data() as Raw).deleted !== true)
          .map((d) => parsePlanFromDoc(d.id, d.data() as Raw))
          .filter((p) => Boolean(p.week))
        setPlans(rows)
        setSelectedIds(rows.map((p) => `${p.id}|${p.pid}|${p.activity}`))

        const ids = [...new Set(rows.map((p) => p.id))].filter(Boolean)
        const found = new Map<string, PdfActual>()
        for (let i = 0; i < ids.length; i += 20) {
          const snap = await getDocs(query(collection(db, 'daily_reports'), where('monthlyPlanLineId', 'in', ids.slice(i, i + 20))))
          if (!active) return
          snap.docs.forEach((d) => {
            const r = d.data() as Raw
            if (r.deleted === true) return
            found.set(d.id, parseActualFromDailyReport(d.id, r))
          })
        }

        const first = `${monthKey}-01`
        const last = `${monthKey}-${String(new Date(Number(monthKey.slice(0, 4)), Number(monthKey.slice(5, 7)), 0).getDate()).padStart(2, '0')}`

        // Also pull active BKM daily_reports for the month so BKM material usage is captured even without monthlyPlanLineId.
        try {
          const bkmDailySnap = await getDocs(
            query(
              collection(db, 'daily_reports'),
              where('sourceOrigin', '==', 'BKM'),
              where('date', '>=', first),
              where('date', '<=', last),
              orderBy('date', 'desc'),
            ),
          )
          if (!active) return
          bkmDailySnap.docs.forEach((d) => {
            const r = d.data() as Raw
            if (r.deleted === true) return
            found.set(d.id, parseActualFromDailyReport(d.id, r))
          })
        } catch (e) {
          if (active) setBkmError(`Data Actual BKM tambahan belum terbaca: ${formatBkmLoadError(e)}`)
        }

        if (active) {
          setActuals([...found.values()])
          setLoadedMonth(monthKey)
        }

        // Fallback: load raw foreman_work_recaps for entries not yet synced to daily_reports.
        // Roles without bkmView() remain functional via synced BKM daily_reports above.
        try {
          const recapSnap = await getDocs(
            query(
              collection(db, 'foreman_work_recaps'),
              where('date', '>=', first),
              where('date', '<=', last),
            ),
          )
          if (active) {
            setBkmRecaps(recapSnap.docs.map((d) => ({ ...(d.data() as Raw), id: d.id } as PdfBkmRecap)))
          }
        } catch (e) {
          if (active) {
            setBkmError((prev) => prev || `Dokumen Rekap BKM mentah belum terbaca: ${formatBkmLoadError(e)}`)
          }
        }
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : 'Gagal memuat Monthly Plan dan Actual.')
      } finally {
        if (active) setLoading(false)
      }
    }
    void load()
    return () => { active = false }
  }, [monthKey])

  const chosen = useMemo(
    () => plans.filter((p) => weeks.includes(p.week) && selectedIds.includes(`${p.id}|${p.pid}|${p.activity}`)),
    [plans, selectedIds, mode, from, to, custom, availableWeeks],
  )

  const summary = useMemo(
    () => buildMonthlyPlanPdfSummary({ plans, chosen, actuals, bkmRecaps, weeks, cutoff }),
    [plans, chosen, actuals, bkmRecaps, cutoff, mode, from, to, custom, availableWeeks],
  )

  const visibleWorks = plans.filter(
    (p) => weeks.includes(p.week) && [p.wo, p.pid, p.activity, p.description].join(' ').toLocaleLowerCase('id-ID').includes(searchWork.toLocaleLowerCase('id-ID')),
  )

  function download() {
    if (!summary.rows.length || loading || error) return
    setPrinting(true)
    try {
      const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' })
      renderMonthlyPlanSemiExcelPdf(doc, {
        monthKey,
        cutoff,
        weeks,
        summary,
        bkmError,
        weekConfigs: monthWeeks,
      })
      doc.save(`Monthly-Plan-Actual-${monthKey}-${weeks.join('-')}.pdf`)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'PDF gagal dibuat.')
    } finally {
      setPrinting(false)
    }
  }

  async function downloadExcel() {
    if (!summary.rows.length || loading || error) return
    setExportingExcel(true)
    try {
      const { buildMonthlyPlanSemiExcelWorkbook } = await import('./monthlyPlanExcelBuilder.mjs')
      const wb = await buildMonthlyPlanSemiExcelWorkbook({
        monthKey,
        cutoff,
        weeks,
        summary,
        bkmError,
        weekConfigs: monthWeeks,
      })
      const buffer = await wb.xlsx.writeBuffer()
      const blob = new Blob([buffer], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `Monthly-Plan-Actual-${monthKey}-${weeks.join('-')}.xlsx`
      document.body.appendChild(link)
      link.click()
      link.remove()
      URL.revokeObjectURL(url)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Excel gagal dibuat.')
    } finally {
      setExportingExcel(false)
    }
  }

  return (
    <section id="monthly-plan-pdf-report" className="panel monthly-pdf-panel">
      <div className="section-head monthly-pdf-head">
        <div className="monthly-heading-main">
          <div className="monthly-eyebrow-row"><span className="monthly-eyebrow-pill">MONTHLY REPORT · PDF &amp; EXCEL</span></div>
          <h3>Monthly Plan PDF &amp; Excel</h3>
          <p className="muted">Laporan semi-Excel target, aktual, dosis &amp; pemakaian bahan BKM · {monthKey}</p>
        </div>
        <div className="monthly-pdf-export-actions">
          <button type="button" className="summary-excel-button" disabled={!chosen.length || !weeks.length || printing || exportingExcel || loading || !!error} onClick={download}>
            {printing ? 'Membuat PDF…' : '↓ Export PDF'}
          </button>
          <button type="button" className="summary-excel-button monthly-pdf-excel-btn" disabled={!chosen.length || !weeks.length || exportingExcel || printing || loading || !!error} onClick={() => void downloadExcel()}>
            {exportingExcel ? 'Membuat Excel…' : '↓ Export Excel'}
          </button>
        </div>
      </div>
      <div className="monthly-pdf-controls">
        <label className="monthly-pdf-field">
          <span>Week yang dicetak</span>
          <select value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
            <option value="all">
              {availableWeeks.length > 1 ? `Semua Week (${availableWeeks[0]}–${availableWeeks[availableWeeks.length - 1]})` : `Semua Week (${availableWeeks[0] || 'W1'})`}
            </option>
            <option value="range">Pilih rentang Week</option>
            <option value="custom">Pilih Week tertentu</option>
          </select>
        </label>
        <label className="monthly-pdf-field">
          <span>Aktual hingga tanggal</span>
          <input type="date" value={cutoff} onChange={(e) => setCutoff(e.target.value)} />
        </label>
      </div>
      {mode === 'range' && (
        <div className="monthly-pdf-range-row">
          <label className="monthly-pdf-field">
            <span>Dari</span>
            <select value={from} onChange={(e) => { setFrom(e.target.value); if (availableWeeks.indexOf(e.target.value) > availableWeeks.indexOf(to)) setTo(e.target.value) }}>
              {availableWeeks.map((w) => <option key={w}>{w}</option>)}
            </select>
          </label>
          <label className="monthly-pdf-field">
            <span>Sampai</span>
            <select value={to} onChange={(e) => { setTo(e.target.value); if (availableWeeks.indexOf(e.target.value) < availableWeeks.indexOf(from)) setFrom(e.target.value) }}>
              {availableWeeks.map((w) => <option key={w}>{w}</option>)}
            </select>
          </label>
        </div>
      )}
      {mode === 'custom' && (
        <div className="monthly-pdf-custom-weeks">
          {availableWeeks.map((w) => (
            <label key={w} className={'monthly-pdf-week-chip' + (custom.includes(w) ? ' is-selected' : '')}>
              <input type="checkbox" checked={custom.includes(w)} onChange={(e) => setCustom((old) => e.target.checked ? [...old, w] : old.filter((x) => x !== w))} />
              <span>{w}</span>
            </label>
          ))}
        </div>
      )}
      <p className="muted monthly-pdf-week-ranges">
        {weeks.length ? weeks.map((w) => `${w}: ${formatWeekRange(monthKey, w, monthWeeks)}`).join('  ·  ') : 'Pilih setidaknya satu Week.'}
      </p>
      {loading && <p role="status">Memuat data pekerjaan…</p>}
      {error && <p role="alert" className="alert danger">{error}</p>}
      {bkmError && (
        <p role="alert" className="alert">
          {bkmError} PDF tetap memakai data BKM yang tersedia.
        </p>
      )}
      {!loading && loadedMonth === monthKey && (
        <>
          <div className="monthly-pdf-kpi-grid">
            {[
              { label: 'Pekerjaan', value: String(chosen.length) },
              { label: 'Target', value: `${fmt(summary.target)} Ha` },
              { label: 'Actual', value: `${fmt(summary.actual)} Ha` },
              { label: 'Balance', value: `${fmt(summary.balance)} Ha` },
            ].map((item) => (
              <div key={item.label} className={'monthly-pdf-kpi-card' + (item.label === 'Actual' ? ' is-actual' : '')}>
                <small>{item.label}</small>
                <strong>{item.value}</strong>
              </div>
            ))}
          </div>
          <div className="monthly-pdf-accordion">
            <button type="button" className="monthly-pdf-accordion-trigger" onClick={() => setShowWorks((v) => !v)} aria-expanded={showWorks}>
              <span className="monthly-pdf-accordion-title">
                Pilih pekerjaan <span className="muted">({chosen.length} dari {plans.filter((p) => weeks.includes(p.week)).length} dipilih)</span>
              </span>
              <span className="monthly-pdf-accordion-toggle">{showWorks ? 'Tutup −' : 'Ubah pilihan ＋'}</span>
            </button>
            {showWorks && (
              <div className="monthly-pdf-accordion-body">
                <input className="monthly-pdf-work-search" aria-label="Cari WO, Paddock, atau Activity" placeholder="Cari WO / PID / Activity…" value={searchWork} onChange={(e) => setSearchWork(e.target.value)} />
                <div className="monthly-pdf-work-actions">
                  <button type="button" onClick={() => setSelectedIds((old) => [...new Set([...old, ...visibleWorks.map((p) => `${p.id}|${p.pid}|${p.activity}`)])])}>
                    Pilih hasil ({visibleWorks.length})
                  </button>
                  <button type="button" onClick={() => setSelectedIds((old) => old.filter((id) => !visibleWorks.some((p) => id === `${p.id}|${p.pid}|${p.activity}`)))}>
                    Hapus pilihan hasil
                  </button>
                </div>
                <div className="monthly-pdf-work-list">
                  {visibleWorks.map((p) => {
                    const key = `${p.id}|${p.pid}|${p.activity}`
                    return (
                      <label key={key} className="monthly-pdf-work-item">
                        <input type="checkbox" checked={selectedIds.includes(key)} onChange={(e) => setSelectedIds((old) => e.target.checked ? [...old, key] : old.filter((v) => v !== key))} />
                        <span style={{ flex: 1, minWidth: 0 }}>
                          <strong>{p.wo || 'No WO'}</strong> · {p.pid} <small className="muted">{p.week} · {p.activity} · {fmt(p.target)} Ha</small>
                        </span>
                      </label>
                    )
                  })}
                  {visibleWorks.length === 0 && <p className="muted">Tidak ada pekerjaan sesuai pencarian.</p>}
                </div>
              </div>
            )}
          </div>
          <div className="summary-wide-table monthly-pdf-week-table-wrap">
            <table className="summary-plan-report-table monthly-pdf-week-table">
              <thead>
                <tr><th>Week</th><th>Target Ha</th><th>Actual Ha</th><th>Balance Ha</th><th>Progress</th></tr>
              </thead>
              <tbody>
                {summary.byWeek.map((w) => (
                  <tr key={w.week}>
                    <td><strong>{w.week}</strong></td>
                    <td>{fmt(w.target)}</td>
                    <td>{fmt(w.actual)}</td>
                    <td>{fmt(w.balance)}</td>
                    <td>{w.target ? `${fmt(w.actual / w.target * 100)}%` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="monthly-pdf-accordion">
            <button type="button" className="monthly-pdf-accordion-trigger" onClick={() => setShowMaterial((v) => !v)} aria-expanded={showMaterial}>
              <span className="monthly-pdf-accordion-title">
                Rekap pemakaian bahan <small className="muted">({summary.usage.length} jenis)</small>
              </span>
              <span className="monthly-pdf-accordion-toggle">{showMaterial ? 'Tutup −' : 'Lihat detail ＋'}</span>
            </button>
            {showMaterial && (
              <div className="monthly-pdf-accordion-body">
                <div className="summary-wide-table monthly-pdf-material-table-wrap">
                  <table className="summary-plan-report-table monthly-pdf-material-table">
                    <thead>
                      <tr>
                        <th>Material</th>
                        <th>Unit</th>
                        <th>Dosis Ref.</th>
                        <th>Planned</th>
                        <th>Est. Terpakai</th>
                        <th>Aktual BKM</th>
                        <th>Selisih</th>
                      </tr>
                    </thead>
                    <tbody>
                      {summary.usage.map((m) => (
                        <tr key={m.key}>
                          <td>{m.name}</td>
                          <td>{m.unit}</td>
                          <td>{m.doseLabel}</td>
                          <td>{fmt(m.planned)}</td>
                          <td>{fmt(m.estimated)}</td>
                          <td>{m.bkmKnown ? fmt(m.bkmActual) : '—'}</td>
                          <td>{m.variance !== null ? fmt(m.variance) : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <small className="muted">Format PDF &amp; Excel (.xlsx) semi-Excel identik (grup per No. WO + subtotal + total pemakaian bahan BKM).</small>
              </div>
            )}
          </div>
          <div className="monthly-pdf-footer">
            <small className="muted">{weeks.length} Week · {chosen.length} pekerjaan · PDF A4 landscape &amp; Excel (.xlsx) semi-Excel</small>
            <div className="monthly-pdf-export-actions">
              <button type="button" className="summary-excel-button" disabled={!chosen.length || !weeks.length || printing || exportingExcel || !!error} onClick={download}>
                {printing ? 'Membuat PDF…' : '↓ Export PDF'}
              </button>
              <button type="button" className="summary-excel-button monthly-pdf-excel-btn" disabled={!chosen.length || !weeks.length || exportingExcel || printing || !!error} onClick={() => void downloadExcel()}>
                {exportingExcel ? 'Membuat Excel…' : '↓ Export Excel'}
              </button>
            </div>
          </div>
        </>
      )}
    </section>
  )
}
