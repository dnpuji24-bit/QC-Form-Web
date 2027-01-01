import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import MonthlyPlanCalendarOverlay from './MonthlyPlanCalendarOverlay'
import MonthlyPlanImportPanel from './MonthlyPlanImportPanel'
import MonthlyPlanListPanel from './MonthlyPlanListPanel'
import MonthlyPlanMasterSyncPanel from './MonthlyPlanMasterSyncPanel'
import MonthlyPlanPdfReport from './MonthlyPlanPdfReport'
import MonthlyPlanWebEntryPanel from './MonthlyPlanWebEntryPanel'
import MonthlyPlanWeekSettingsPanel from './MonthlyPlanWeekSettingsPanel'
import PageTabs from './components/PageTabs'
import YinYangRefreshButton from './YinYangRefreshButton'
import type { User } from './types'
import { canEditAccess, canViewAccess } from './accessControl'
import { witNowParts } from './witTime'
import {
  formatWeekDateRangeId,
  isValidWeekCode,
  resolveWeekFromDate,
} from './planWeekCore.mjs'
import { useMonthWeekConfig } from './planWeekStore'

type Props = {
  user: User
  onOpenDailyPlan?: (request: { date: string; monthlyPlanLineId: string; pid: string }) => void
  onOpenActualSource?: (request: { monthlyPlanLineId: string; actualReportIds: string[]; label: string }) => void
}
type View = 'plan' | 'entry' | 'import' | 'sync' | 'pdf' | 'weeks'

function formatMonthLabel(monthKey: string) {
  const m = /^(\d{4})-(\d{2})$/.exec(monthKey)
  if (!m) return monthKey
  const d = new Date(Number(m[1]), Number(m[2]) - 1, 1)
  return Number.isNaN(d.getTime()) ? monthKey : d.toLocaleDateString('id-ID', { month: 'long', year: 'numeric' })
}

export default function MonthlyPlanWorkspace({ user, onOpenDailyPlan, onOpenActualSource }: Props) {
  const now = witNowParts()
  const todayWit = `${now.year}-${String(now.month).padStart(2, '0')}-${String(now.day).padStart(2, '0')}`
  const initialMonth = `${now.year}-${String(now.month).padStart(2, '0')}`
  const initialWeek = resolveWeekFromDate(todayWit)

  const [requestedView, setRequestedView] = useState<View>('plan')
  const [entryMounted, setEntryMounted] = useState(false)
  const [monthKey, setMonthKey] = useState(initialMonth)
  const [week, setWeek] = useState<string>(initialWeek)
  const [entryWeek, setEntryWeek] = useState<string>(initialWeek)
  const [refreshKey, setRefreshKey] = useState(0)
  const [planMeta, setPlanMeta] = useState({ monthTotal: 0, filteredCount: 0, busy: false })
  const [infoOpen, setInfoOpen] = useState(false)
  const [calendarOpen, setCalendarOpen] = useState(false)
  const [calendarMode, setCalendarMode] = useState<'split' | 'popup'>('split')
  const infoWrapRef = useRef<HTMLDivElement>(null)

  const { weeks: monthWeeks, config: monthWeekConfig } = useMonthWeekConfig(monthKey)

  const canPlan = canViewAccess(user, 'data_plan_monthly')
  const editPlan = canEditAccess(user, 'data_plan_monthly')
  const canImport = canViewAccess(user, 'data_plan_monthly_import')
  const editImport = canEditAccess(user, 'data_plan_monthly_import')

  useEffect(() => {
    if (!monthWeeks.length) return
    const validCodes = new Set(monthWeeks.map((w) => w.code))
    if (week !== 'ALL' && !validCodes.has(week)) {
      const next = monthKey === initialMonth ? resolveWeekFromDate(todayWit, monthWeeks) : monthWeeks[0].code
      setWeek(validCodes.has(next) ? next : monthWeeks[0].code)
    }
    if (!validCodes.has(entryWeek)) {
      const next = monthKey === initialMonth ? resolveWeekFromDate(todayWit, monthWeeks) : monthWeeks[0].code
      setEntryWeek(validCodes.has(next) ? next : monthWeeks[0].code)
    }
  }, [monthKey, monthWeeks, week, entryWeek, initialMonth, todayWit])

  useEffect(() => {
    if (!infoOpen) return
    const onDocClick = (e: MouseEvent) => {
      if (infoWrapRef.current && !infoWrapRef.current.contains(e.target as Node)) setInfoOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setInfoOpen(false)
    }
    document.addEventListener('click', onDocClick)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('click', onDocClick)
      document.removeEventListener('keydown', onKey)
    }
  }, [infoOpen])

  const handlePlanSummaryChange = useCallback((next: { monthTotal: number; filteredCount: number; busy: boolean }) => {
    setPlanMeta((prev) =>
      prev.monthTotal === next.monthTotal && prev.filteredCount === next.filteredCount && prev.busy === next.busy
        ? prev
        : next,
    )
  }, [])

  const setView = useCallback((next: View) => {
    if (next === 'entry') setEntryMounted(true)
    if (next !== 'plan') setInfoOpen(false)
    setRequestedView(next)
  }, [])

  const handleEntryPeriodChange = useCallback((nextMonth: string, nextWeek: string) => {
    if (/^\d{4}-\d{2}$/.test(nextMonth)) setMonthKey(nextMonth)
    if (isValidWeekCode(nextWeek)) {
      const normalized = nextWeek.trim().toUpperCase()
      setEntryWeek(normalized)
      setWeek((current) => (current === 'ALL' ? 'ALL' : normalized))
    }
  }, [])

  const tabs = useMemo(
    () => [
      ...(canPlan ? [{ value: 'plan' as const, label: 'Plan per Periode' }] : []),
      ...(canPlan && editPlan ? [{ value: 'entry' as const, label: '＋ Tambah Pekerjaan' }] : []),
      ...(canPlan || canImport ? [{ value: 'import' as const, label: 'Update / Import Excel' }] : []),
      ...(canImport ? [{ value: 'sync' as const, label: 'Sinkron Master' }] : []),
      ...(canPlan ? [{ value: 'pdf' as const, label: 'Laporan PDF' }] : []),
      ...(canPlan ? [{ value: 'weeks' as const, label: 'Atur Week' }] : []),
    ],
    [canPlan, editPlan, canImport],
  )

  if (!canPlan && !canImport) return null

  const fallbackView: View = canPlan ? 'plan' : 'import'
  const view: View = tabs.some((t) => t.value === requestedView) ? requestedView : fallbackView
  const activeEntryWeek = week === 'ALL' ? entryWeek : week
  const activeWeekLabel = week === 'ALL'
    ? `Semua Week (${monthWeeks.length}W)`
    : `${week} · ${formatWeekDateRangeId(monthKey, week, monthWeeks)}`

  return (
    <section className={'plan-subworkspace monthly-plan-workspace' + (calendarOpen && calendarMode === 'split' ? ' is-calendar-split-open' : '')}>
      <div className="monthly-top-command-bar">
        <PageTabs<View>
          ariaLabel="Menu Monthly Plan"
          className="monthly-sub-tabs"
          value={view}
          onChange={setView}
          options={tabs}
        />
        {view === 'plan' && (
          <div className="monthly-top-period-controls">
            <input
              type="month"
              className="monthly-top-month-input"
              aria-label="Periode Bulan"
              value={monthKey}
              onChange={(e) => {
                if (/^\d{4}-\d{2}$/.test(e.target.value)) setMonthKey(e.target.value)
              }}
            />
            <select
              className="monthly-top-week-select"
              aria-label="Week"
              value={week}
              onChange={(e) => {
                const next = e.target.value
                setWeek(next)
                if (isValidWeekCode(next)) setEntryWeek(next)
              }}
            >
              <option value="ALL">Semua W</option>
              {monthWeeks.map((x) => (
                <option key={x.code} value={x.code}>
                  {x.code} ({x.startDay}–{x.endDay})
                </option>
              ))}
            </select>
            {canPlan && (
              <button
                type="button"
                className="monthly-week-settings-shortcut ux-bounce-glass"
                aria-label="Atur rentang tanggal Week"
                title={`Atur rentang tanggal Week (${monthWeekConfig.isCustom ? 'Custom' : 'Default'})`}
                onClick={() => setView('weeks')}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <rect x="3" y="5" width="18" height="16" rx="2.5" />
                  <path d="M8 3v4M16 3v4M3 10h18M8 14h3M13 14h3M8 17.5h3" />
                </svg>
              </button>
            )}
            <div ref={infoWrapRef} className={'ua-info-wrap monthly-info-wrap' + (infoOpen ? ' is-open' : '')} onMouseLeave={() => setInfoOpen(false)}>
              <button
                type="button"
                className="ua-info-btn monthly-info-btn ux-bounce-glass"
                aria-label="Informasi Monthly Plan"
                aria-expanded={infoOpen}
                onClick={(e) => {
                  e.stopPropagation()
                  setInfoOpen((v) => !v)
                }}
              >
                i
              </button>
              <div className="ua-info-popover monthly-info-popover" role="tooltip">
                <strong>MONTHLY PLAN · PLAN PER PERIODE</strong>
                <div style={{ marginTop: 4 }}>
                  Periode aktif: <b>{formatMonthLabel(monthKey)} · {activeWeekLabel}</b>
                </div>
                <div style={{ marginTop: 4 }}>
                  Kalender Week: <b>{monthWeekConfig.isCustom ? `Custom (${monthWeeks.length} Week)` : 'Default (4 Week)'}</b>
                </div>
                <div style={{ marginTop: 4 }}>
                  Monthly {monthKey}: <b>{planMeta.monthTotal} Plan Line</b> ({planMeta.filteredCount} tampil pada filter aktif).
                </div>
                <div style={{ marginTop: 6 }}>Actual sistem = Actual Plan terhubung + progress manual/historis.</div>
                <div style={{ marginTop: 6 }}>Pencarian cepat mencari langsung di bulan aktif (hemat kuota); klik &lsquo;Cari lintas bulan&rsquo; (min. 3 karakter) untuk mencari lintas bulan.</div>
              </div>
            </div>
            <YinYangRefreshButton busy={planMeta.busy} label="Refresh" compact onClick={() => setRefreshKey((x) => x + 1)} />
          </div>
        )}
      </div>

      {view === 'plan' && (
        <div key="plan" className="period-workspace ui-view-transition">
          {!editPlan && <div className="alert">Mode Hanya Lihat: input, edit, update, cancel, dan hapus Monthly Plan dinonaktifkan.</div>}

          <MonthlyPlanListPanel
            user={user}
            selectedMonth={monthKey}
            selectedWeek={week}
            compact
            refreshKey={refreshKey}
            onSummaryChange={handlePlanSummaryChange}
            onOpenDailyPlan={onOpenDailyPlan}
            onOpenActualSource={onOpenActualSource}
          />
        </div>
      )}

      {canPlan && editPlan && (entryMounted || view === 'entry') && (
        <div className={view === 'entry' ? 'ui-view-transition' : ''} hidden={view !== 'entry'}>
          <MonthlyPlanWebEntryPanel
            user={user}
            selectedMonth={monthKey}
            selectedWeek={activeEntryWeek}
            allowPeriodEdit
            onPeriodChange={handleEntryPeriodChange}
            onSaved={() => setRefreshKey((x) => x + 1)}
            onBackToList={() => setView('plan')}
          />
        </div>
      )}

      {view === 'import' && (
        <div key="import" className="ui-view-transition">
          <MonthlyPlanImportPanel
            user={user}
            selectedMonth={monthKey}
            selectedWeek={week}
            canUploadImport={editImport}
            onImported={() => setRefreshKey((x) => x + 1)}
          />
        </div>
      )}

      {view === 'sync' && (
        <div key="sync" className="ui-view-transition">
          {editImport ? (
            <MonthlyPlanMasterSyncPanel user={user} />
          ) : (
            <div className="panel">
              <div className="alert">Mode Hanya Lihat: Sinkron Master dinonaktifkan.</div>
            </div>
          )}
        </div>
      )}

      {view === 'pdf' && (
        <div key="pdf" className="period-workspace ui-view-transition">
          <div className="panel monthly-period-bar-card">
            <div className="monthly-period-bar monthly-period-bar-pdf">
              <label className="monthly-period-field">
                <span>Bulan Laporan PDF</span>
                <input
                  type="month"
                  aria-label="Bulan Laporan PDF"
                  value={monthKey}
                  onChange={(e) => {
                    if (/^\d{4}-\d{2}$/.test(e.target.value)) setMonthKey(e.target.value)
                  }}
                />
              </label>
              <div className="monthly-period-badge">
                <span>PERIODE LAPORAN</span>
                <strong>{formatMonthLabel(monthKey)}</strong>
              </div>
              <button type="button" className="monthly-secondary-cta" onClick={() => setView('plan')}>
                ← Kembali ke Plan per Periode
              </button>
            </div>
          </div>
          <MonthlyPlanPdfReport monthKey={monthKey} />
        </div>
      )}

      {view === 'weeks' && (
        <div key="weeks" className="period-workspace ui-view-transition">
          <MonthlyPlanWeekSettingsPanel
            user={user}
            selectedMonth={monthKey}
            onSelectMonth={(nextMonth) => {
              if (/^\d{4}-\d{2}$/.test(nextMonth)) setMonthKey(nextMonth)
            }}
            onBackToList={() => setView('plan')}
            onSaved={() => setRefreshKey((x) => x + 1)}
          />
        </div>
      )}

      {canPlan && (
        <MonthlyPlanCalendarOverlay
          monthKey={monthKey}
          selectedWeek={view === 'entry' ? activeEntryWeek : week}
          refreshKey={refreshKey}
          todayWit={todayWit}
          open={calendarOpen}
          mode={calendarMode}
          onOpenChange={setCalendarOpen}
          onModeChange={setCalendarMode}
        />
      )}
    </section>
  )
}
