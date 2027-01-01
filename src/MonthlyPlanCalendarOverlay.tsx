import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { collection, getDocs, query, where } from 'firebase/firestore'
import { firestoreDb } from './firebase'
import { resolveWeekFromDate } from './planWeekCore.mjs'
import { useMonthWeekConfig } from './planWeekStore'
import {
  buildMonthlyPlanCalendarModel,
  filterCalendarModelByWeek,
  formatCalendarHa,
  shiftMonthKey,
  type CalendarPlanSourceDoc,
} from './monthlyPlanCalendarCore.mjs'

type Props = {
  monthKey: string
  selectedWeek: string
  refreshKey: number
  todayWit: string
  open: boolean
  mode: 'split' | 'popup'
  onOpenChange: (open: boolean) => void
  onModeChange: (mode: 'split' | 'popup') => void
}

function formatMonthLabel(monthKey: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(monthKey)
  if (!m) return monthKey
  const d = new Date(Number(m[1]), Number(m[2]) - 1, 1)
  return Number.isNaN(d.getTime()) ? monthKey : d.toLocaleDateString('id-ID', { month: 'long', year: 'numeric' })
}

function formatShortDayLabel(dateStr: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return dateStr
  const d = new Date(`${dateStr}T00:00:00`)
  return Number.isNaN(d.getTime())
    ? dateStr
    : d.toLocaleDateString('id-ID', { weekday: 'short', day: '2-digit', month: 'short' })
}

export default function MonthlyPlanCalendarOverlay({
  monthKey,
  selectedWeek,
  refreshKey,
  todayWit,
  open,
  mode,
  onOpenChange,
  onModeChange,
}: Props) {
  const [calendarMonth, setCalendarMonth] = useState(monthKey)
  const [calendarWeek, setCalendarWeek] = useState<string>(selectedWeek || 'ALL')
  const [docs, setDocs] = useState<CalendarPlanSourceDoc[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [localReload, setLocalReload] = useState(0)
  const cacheRef = useRef<Map<string, CalendarPlanSourceDoc[]>>(new Map())

  const { weeks: monthWeeks } = useMonthWeekConfig(calendarMonth)
  const currentMonthWit = todayWit.slice(0, 7)

  useEffect(() => {
    setCalendarMonth(monthKey)
  }, [monthKey])

  useEffect(() => {
    setCalendarWeek(selectedWeek || 'ALL')
  }, [selectedWeek])

  useEffect(() => {
    if (!monthWeeks.length || calendarWeek === 'ALL') return
    const validCodes = new Set(monthWeeks.map((w) => w.code))
    if (!validCodes.has(calendarWeek)) {
      const next = calendarMonth === currentMonthWit ? resolveWeekFromDate(todayWit, monthWeeks) : monthWeeks[0].code
      setCalendarWeek(validCodes.has(next) ? next : monthWeeks[0].code)
    }
  }, [calendarMonth, monthWeeks, calendarWeek, currentMonthWit, todayWit])

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onOpenChange(false)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, onOpenChange])

  useEffect(() => {
    if (!open) return
    const db = firestoreDb
    if (!db) {
      setError('Firestore belum tersedia.')
      return
    }
    const cacheKey = `${calendarMonth}|${refreshKey}`
    const cached = localReload === 0 ? cacheRef.current.get(cacheKey) : undefined
    if (cached) {
      setDocs(cached)
      setError('')
      return
    }
    let cancelled = false
    setLoading(true)
    setError('')
    void getDocs(query(collection(db, 'monthly_plans'), where('monthKey', '==', calendarMonth)))
      .then((snap) => {
        if (cancelled) return
        const nextDocs: CalendarPlanSourceDoc[] = snap.docs.map((item) => {
          const d = item.data() as Record<string, unknown>
          return {
            woNumber: String(d.woNumber || '').trim(),
            plannedDate: String(d.plannedDate || '').trim(),
            week: String(d.week || '').trim(),
            targetAreaHa: Number(d.targetAreaHa || 0),
            deleted: d.deleted === true,
            cancelled: d.cancelled === true,
            sourceStatus: String(d.sourceStatus || ''),
          }
        })
        cacheRef.current.set(cacheKey, nextDocs)
        setDocs(nextDocs)
        if (localReload > 0) setLocalReload(0)
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Gagal memuat data Kalender.')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [open, calendarMonth, refreshKey, localReload])

  const model = useMemo(
    () => buildMonthlyPlanCalendarModel(docs, calendarMonth, monthWeeks),
    [docs, calendarMonth, monthWeeks],
  )

  const scoped = useMemo(
    () => filterCalendarModelByWeek(model, calendarWeek, monthWeeks),
    [model, calendarWeek, monthWeeks],
  )

  const activeWeekCfg = monthWeeks.find((w) => w.code === scoped.weekCode)
  const weekBadgeLabel = scoped.weekCode === 'ALL'
    ? 'Semua Week'
    : activeWeekCfg
      ? `${activeWeekCfg.code} (${activeWeekCfg.startDay}–${activeWeekCfg.endDay})`
      : scoped.weekCode

  function handleManualRefresh() {
    cacheRef.current.delete(`${calendarMonth}|${refreshKey}`)
    setLocalReload((v) => v + 1)
  }

  const fab = (
    <button
      type="button"
      className={'monthly-calendar-fab' + (open ? ' is-open' : '')}
      aria-label="Buka Kalender Monthly Plan"
      aria-expanded={open}
      onClick={() => onOpenChange(!open)}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="3" y="5" width="18" height="16" rx="2.5" />
        <path d="M8 3v4M16 3v4M3 10h18M8 14h3M13 14h3M8 17.5h3" />
      </svg>
      <span>Kalender</span>
    </button>
  )

  const panelContent = (
    <aside
      className={`monthly-calendar-panel ${mode === 'popup' ? 'is-popup' : 'is-split'}`}
      role="dialog"
      aria-modal={mode === 'popup'}
      aria-label="Kalender"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="monthly-calendar-head">
        <div className="monthly-calendar-title">
          <h3>Kalender</h3>
          <small>
            {formatMonthLabel(calendarMonth)} · {weekBadgeLabel} · {scoped.activeDaysCount} hari · {formatCalendarHa(scoped.totalScheduledAreaHa)}
          </small>
        </div>
        <div className="monthly-calendar-head-actions">
          <div className="monthly-calendar-mode-toggle" role="group" aria-label="Mode tampilan Kalender">
            <button
              type="button"
              className={mode === 'split' ? 'is-active' : undefined}
              aria-pressed={mode === 'split'}
              onClick={() => onModeChange('split')}
            >
              Split
            </button>
            <button
              type="button"
              className={mode === 'popup' ? 'is-active' : undefined}
              aria-pressed={mode === 'popup'}
              onClick={() => onModeChange('popup')}
            >
              Popup
            </button>
          </div>
          <button
            type="button"
            className="monthly-calendar-icon-btn"
            aria-label="Muat ulang Kalender"
            title="Muat ulang data Kalender"
            disabled={loading}
            onClick={handleManualRefresh}
          >
            ↻
          </button>
          <button
            type="button"
            className="monthly-calendar-icon-btn is-close"
            aria-label="Tutup Kalender"
            title="Tutup (Esc)"
            onClick={() => onOpenChange(false)}
          >
            ×
          </button>
        </div>
      </div>

      <div className="monthly-calendar-nav">
        <button
          type="button"
          className="monthly-calendar-nav-btn"
          aria-label="Bulan sebelumnya"
          onClick={() => {
            const next = shiftMonthKey(calendarMonth, -1)
            if (next) setCalendarMonth(next)
          }}
        >
          ‹
        </button>
        <input
          type="month"
          aria-label="Bulan Kalender"
          className="monthly-calendar-month-input"
          value={calendarMonth}
          onChange={(e) => {
            if (/^\d{4}-\d{2}$/.test(e.target.value)) setCalendarMonth(e.target.value)
          }}
        />
        <button
          type="button"
          className="monthly-calendar-nav-btn"
          aria-label="Bulan berikutnya"
          onClick={() => {
            const next = shiftMonthKey(calendarMonth, 1)
            if (next) setCalendarMonth(next)
          }}
        >
          ›
        </button>
        <select
          className="monthly-calendar-week-select"
          aria-label="Filter Week Kalender"
          value={calendarWeek}
          onChange={(e) => setCalendarWeek(e.target.value)}
        >
          <option value="ALL">Semua W</option>
          {monthWeeks.map((w) => (
            <option key={w.code} value={w.code}>
              {w.code} ({w.startDay}–{w.endDay})
            </option>
          ))}
        </select>
        <button
          type="button"
          className="monthly-calendar-today-btn"
          disabled={calendarMonth === currentMonthWit}
          onClick={() => {
            setCalendarMonth(currentMonthWit)
            setCalendarWeek(resolveWeekFromDate(todayWit, monthWeeks) || selectedWeek || 'ALL')
          }}
        >
          Bulan Ini
        </button>
      </div>

      <div className="monthly-calendar-body">
        {loading && !docs.length && <p className="monthly-calendar-status" role="status">Memuat Kalender {calendarMonth}…</p>}
        {error && <div className="alert error" role="alert">{error}</div>}

        <div className="monthly-calendar-day-grid" aria-label={`Daftar tanggal ${weekBadgeLabel}`}>
          {scoped.days.map((cell) => {
            if (!cell.date) return null
            const items = cell.items || []
            const isToday = cell.date === todayWit
            const hasPlans = items.length > 0

            return (
              <article
                key={cell.key}
                className={
                  'monthly-calendar-day-card'
                  + (hasPlans ? ' has-plans' : ' is-blank')
                  + (isToday ? ' is-today' : '')
                }
              >
                <div className="monthly-calendar-day-card-head">
                  <div className="monthly-calendar-day-label">
                    <strong>{formatShortDayLabel(cell.date)}</strong>
                    {scoped.weekCode === 'ALL' && cell.weekCode && (
                      <span className="monthly-calendar-week-tag">{cell.weekCode}</span>
                    )}
                    {isToday && <span className="monthly-calendar-today-pill">Hari Ini</span>}
                  </div>
                  <span className={'monthly-calendar-day-sum' + (hasPlans ? ' has-val' : '')}>
                    {hasPlans ? formatCalendarHa(cell.totalAreaHa || 0) : '0,00 Ha'}
                  </span>
                </div>

                {hasPlans ? (
                  <div className="monthly-calendar-day-card-list">
                    {items.map((item) => (
                      <div key={item.wo} className="monthly-calendar-wo-row">
                        <strong className="monthly-calendar-wo-code">{item.wo}</strong>
                        <span className="monthly-calendar-wo-area">{formatCalendarHa(item.areaHa)}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <span className="monthly-calendar-empty-label">Belum ada plan</span>
                )}
              </article>
            )
          })}
        </div>

        {scoped.undatedWoCount > 0 && (
          <details className="monthly-calendar-undated">
            <summary>
              Belum ada tanggal rencana ({scoped.undatedWoCount} WO · {formatCalendarHa(scoped.undatedTotalAreaHa)})
            </summary>
            <div className="monthly-calendar-undated-groups">
              {scoped.undatedGroups.map((group) => (
                <div key={group.weekCode} className="monthly-calendar-undated-group">
                  <div className="monthly-calendar-undated-head">
                    <strong>{group.weekCode}</strong>
                    <span>{formatCalendarHa(group.totalAreaHa)}</span>
                  </div>
                  <div className="monthly-calendar-day-card-list">
                    {group.items.map((item) => (
                      <div key={`${group.weekCode}-${item.wo}`} className="monthly-calendar-wo-row">
                        <strong className="monthly-calendar-wo-code">{item.wo}</strong>
                        <span className="monthly-calendar-wo-area">{formatCalendarHa(item.areaHa)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </details>
        )}
      </div>
    </aside>
  )

  if (typeof document === 'undefined') return null

  return (
    <>
      {createPortal(fab, document.body)}
      {open && createPortal(
        mode === 'popup'
          ? (
            <div className="monthly-calendar-backdrop" onClick={() => onOpenChange(false)}>
              {panelContent}
            </div>
          )
          : panelContent,
        document.body,
      )}
    </>
  )
}
