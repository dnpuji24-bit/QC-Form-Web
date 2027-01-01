import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { collection, getDocs, query, where } from 'firebase/firestore'
import { firestoreDb } from './firebase'
import { useMonthWeekConfig } from './planWeekStore'
import {
  CALENDAR_WEEKDAYS_ID,
  buildMonthlyPlanCalendarModel,
  formatCalendarHa,
  formatCalendarHaCompact,
  shiftMonthKey,
  type CalendarPlanSourceDoc,
} from './monthlyPlanCalendarCore.mjs'

type Props = {
  monthKey: string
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

function formatDayHeading(dateStr: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return dateStr
  const d = new Date(`${dateStr}T00:00:00`)
  return Number.isNaN(d.getTime())
    ? dateStr
    : d.toLocaleDateString('id-ID', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })
}

export default function MonthlyPlanCalendarOverlay({
  monthKey,
  refreshKey,
  todayWit,
  open,
  mode,
  onOpenChange,
  onModeChange,
}: Props) {
  const [calendarMonth, setCalendarMonth] = useState(monthKey)
  const [docs, setDocs] = useState<CalendarPlanSourceDoc[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [selectedDate, setSelectedDate] = useState('')
  const [localReload, setLocalReload] = useState(0)
  const cacheRef = useRef<Map<string, CalendarPlanSourceDoc[]>>(new Map())

  const { weeks: monthWeeks } = useMonthWeekConfig(calendarMonth)
  const currentMonthWit = todayWit.slice(0, 7)

  useEffect(() => {
    setCalendarMonth(monthKey)
  }, [monthKey])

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

  useEffect(() => {
    if (!open) return
    if (selectedDate && selectedDate.startsWith(`${calendarMonth}-`)) return
    if (todayWit.startsWith(`${calendarMonth}-`) && model.byDate[todayWit]?.items.length) {
      setSelectedDate(todayWit)
      return
    }
    const firstActive = Object.keys(model.byDate).sort()[0] || ''
    setSelectedDate(firstActive)
  }, [open, calendarMonth, todayWit, model.byDate, selectedDate])

  function handleManualRefresh() {
    cacheRef.current.delete(`${calendarMonth}|${refreshKey}`)
    setLocalReload((v) => v + 1)
  }

  const maxVisibleChips = mode === 'popup' ? 5 : 3
  const selectedDayCell = model.cells.find((c) => c.inMonth && c.date === selectedDate) || null
  const selectedDayItems = selectedDate ? (model.byDate[selectedDate]?.items || []) : []
  const selectedDayArea = selectedDate ? (model.byDate[selectedDate]?.totalAreaHa || 0) : 0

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
            {formatMonthLabel(calendarMonth)} · {model.activeDaysCount} hari · {formatCalendarHa(model.totalScheduledAreaHa)}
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
        <button
          type="button"
          className="monthly-calendar-today-btn"
          disabled={calendarMonth === currentMonthWit}
          onClick={() => {
            setCalendarMonth(currentMonthWit)
            setSelectedDate(todayWit)
          }}
        >
          Bulan Ini
        </button>
      </div>

      <div className="monthly-calendar-body">
        {loading && !docs.length && <p className="monthly-calendar-status" role="status">Memuat Kalender {calendarMonth}…</p>}
        {error && <div className="alert error" role="alert">{error}</div>}

        <div className="monthly-calendar-weekdays" aria-hidden="true">
          {CALENDAR_WEEKDAYS_ID.map((day) => (
            <span key={day}>{day}</span>
          ))}
        </div>

        <div className="monthly-calendar-grid" role="grid" aria-label={`Kalender ${formatMonthLabel(calendarMonth)}`}>
          {model.cells.map((cell, idx) => {
            if (!cell.inMonth || !cell.date) {
              return <div key={cell.key} className="monthly-calendar-cell is-empty" aria-hidden="true" />
            }
            const items = cell.items || []
            const prevCell = idx > 0 ? model.cells[idx - 1] : null
            const showWeekTag = cell.day === 1 || (prevCell?.inMonth && prevCell.weekCode !== cell.weekCode)
            const isToday = cell.date === todayWit
            const isSelected = cell.date === selectedDate
            const visibleItems = items.slice(0, maxVisibleChips)
            const overflowCount = items.length - visibleItems.length

            return (
              <button
                key={cell.key}
                type="button"
                className={
                  'monthly-calendar-cell'
                  + (isToday ? ' is-today' : '')
                  + (isSelected ? ' is-selected' : '')
                  + (items.length > 0 ? ' has-plans' : '')
                }
                aria-pressed={isSelected}
                aria-label={`${cell.date}${cell.weekCode ? ` ${cell.weekCode}` : ''}: ${items.length} WO, ${formatCalendarHa(cell.totalAreaHa || 0)}`}
                onClick={() => setSelectedDate(cell.date!)}
              >
                <div className="monthly-calendar-cell-top">
                  <span className="monthly-calendar-day-num">{cell.day}</span>
                  {showWeekTag && cell.weekCode && (
                    <span className="monthly-calendar-week-tag">{cell.weekCode}</span>
                  )}
                  {(cell.totalAreaHa || 0) > 0 && (
                    <span className="monthly-calendar-day-total">{formatCalendarHaCompact(cell.totalAreaHa || 0)}</span>
                  )}
                </div>
                {visibleItems.length > 0 && (
                  <div className="monthly-calendar-cell-items">
                    {visibleItems.map((item) => (
                      <span key={item.wo} className="monthly-calendar-wo-chip" title={`${item.wo} — ${formatCalendarHa(item.areaHa)}`}>
                        <strong>{item.wo}</strong>
                        <em>{formatCalendarHa(item.areaHa)}</em>
                      </span>
                    ))}
                    {overflowCount > 0 && (
                      <span className="monthly-calendar-wo-more">+{overflowCount} WO</span>
                    )}
                  </div>
                )}
              </button>
            )
          })}
        </div>

        {selectedDate && selectedDate.startsWith(`${calendarMonth}-`) && (
          <div className="monthly-calendar-day-detail">
            <div className="monthly-calendar-day-detail-head">
              <strong>
                {formatDayHeading(selectedDate)}
                {selectedDayCell?.weekCode ? ` (${selectedDayCell.weekCode})` : ''}
              </strong>
              <span>{selectedDayItems.length} WO · {formatCalendarHa(selectedDayArea)}</span>
            </div>
            {selectedDayItems.length === 0 ? (
              <p className="monthly-calendar-empty-day">Belum ada No WO dengan tanggal rencana ini.</p>
            ) : (
              <div className="monthly-calendar-detail-list">
                {selectedDayItems.map((item) => (
                  <div key={item.wo} className="monthly-calendar-detail-row">
                    <strong>{item.wo}</strong>
                    <span>{formatCalendarHa(item.areaHa)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {model.undatedWoCount > 0 && (
          <details className="monthly-calendar-undated">
            <summary>
              Belum ada tanggal rencana ({model.undatedWoCount} WO · {formatCalendarHa(model.undatedTotalAreaHa)})
            </summary>
            <div className="monthly-calendar-undated-groups">
              {model.undatedGroups.map((group) => (
                <div key={group.weekCode} className="monthly-calendar-undated-group">
                  <div className="monthly-calendar-undated-head">
                    <strong>{group.weekCode}</strong>
                    <span>{formatCalendarHa(group.totalAreaHa)}</span>
                  </div>
                  <div className="monthly-calendar-undated-chips">
                    {group.items.map((item) => (
                      <span key={`${group.weekCode}-${item.wo}`} className="monthly-calendar-wo-chip">
                        <strong>{item.wo}</strong>
                        <em>{formatCalendarHa(item.areaHa)}</em>
                      </span>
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
