/**
 * Unified Laporan page (PRD Fase 4 + Tahap 7 Visual & Interactive Upgrade):
 * Combines Summary and Calendar Rekap into one page with two tabs via PageTabs,
 * carrying the selected period (monthKey YYYY-MM) seamlessly between tabs and
 * supporting click-to-jump from 3D Isometric Daily Productivity pillars to Calendar Rekap.
 */
import { useEffect, useState } from 'react'
import { canViewAccess } from './accessControl'
import PageTabs, { type PageTabOption } from './components/PageTabs'
import PlanCalendarRecap from './PlanCalendarRecap'
import PlanOfflineBanner from './PlanOfflineBanner'
import PlanSummaryDashboard from './PlanSummaryDashboard'
import type { DailyPlanJump } from './dailyPlanWorkspaceTypes'
import type { User } from './types'
import { witMonthKey } from './witTime'

export type ReportTab = 'summary' | 'calendar'

type Props = {
  user: User
  initialTab?: ReportTab
  calendarAnchor?: { date: string; monthView: boolean }
  onOpenDaily?: (request: DailyPlanJump) => void
  onTabChange?: (tab: ReportTab) => void
}

export default function ReportsWorkspace({
  user,
  initialTab = 'summary',
  calendarAnchor,
  onOpenDaily,
  onTabChange,
}: Props) {
  const canSummary = canViewAccess(user, 'data_plan_summary')
  const canCalendar =
    canViewAccess(user, 'data_plan_summary') ||
    canViewAccess(user, 'data_plan_daily') ||
    canViewAccess(user, 'data_plan_actual')

  const [tab, setTab] = useState<ReportTab>(() => {
    if (initialTab === 'calendar' && canCalendar) return 'calendar'
    if (canSummary) return 'summary'
    return 'calendar'
  })
  const [sharedMonth, setSharedMonth] = useState<string>(
    () => calendarAnchor?.date?.slice(0, 7) || witMonthKey(),
  )
  const [jumpedDate, setJumpedDate] = useState<string>('')

  useEffect(() => {
    if (initialTab === 'calendar' && canCalendar) setTab('calendar')
    else if (initialTab === 'summary' && canSummary) setTab('summary')
  }, [initialTab, canSummary, canCalendar])

  useEffect(() => {
    if (calendarAnchor?.date && /^\d{4}-\d{2}/.test(calendarAnchor.date)) {
      setSharedMonth(calendarAnchor.date.slice(0, 7))
      setJumpedDate('')
      if (canCalendar) setTab('calendar')
    }
  }, [calendarAnchor, canCalendar])

  const options: PageTabOption<ReportTab>[] = [
    ...(canSummary ? [{ value: 'summary' as const, label: 'Summary' }] : []),
    ...(canCalendar ? [{ value: 'calendar' as const, label: 'Calendar Rekap' }] : []),
  ]

  if (!options.length) return null

  const activeTab: ReportTab =
    tab === 'summary' && canSummary
      ? 'summary'
      : tab === 'calendar' && canCalendar
        ? 'calendar'
        : options[0].value

  function handleTabChange(next: ReportTab) {
    setTab(next)
    onTabChange?.(next)
  }

  function handleSelectDateFromChart(date: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !canCalendar) return
    setSharedMonth(date.slice(0, 7))
    setJumpedDate(date)
    setTab('calendar')
    onTabChange?.('calendar')
  }

  const calendarInitialDate =
    jumpedDate && jumpedDate.startsWith(sharedMonth)
      ? jumpedDate
      : calendarAnchor?.date && calendarAnchor.date.startsWith(sharedMonth)
        ? calendarAnchor.date
        : `${sharedMonth}-01`

  const calendarInitialMode = jumpedDate
    ? 'day'
    : calendarAnchor?.monthView
      ? 'month'
      : calendarAnchor
        ? 'day'
        : 'month'

  return (
    <section className="prd-reports-workspace">
      <PlanOfflineBanner />
      <div className="prd-reports-period-bar">
        <PageTabs
          ariaLabel="Tab Laporan"
          value={activeTab}
          options={options}
          onChange={handleTabChange}
        />
        <label>
          <span>Periode Laporan</span>
          <input
            type="month"
            aria-label="Periode Laporan (terbawa antar tab)"
            value={sharedMonth}
            onChange={event => {
              if (/^\d{4}-\d{2}$/.test(event.target.value)) {
                setSharedMonth(event.target.value)
                setJumpedDate('')
              }
            }}
          />
        </label>
      </div>
      {activeTab === 'summary' ? (
        <PlanSummaryDashboard
          externalMonthKey={sharedMonth}
          onMonthKeyChange={setSharedMonth}
          onSelectDate={canCalendar ? handleSelectDateFromChart : undefined}
        />
      ) : (
        <PlanCalendarRecap
          key={`${sharedMonth}:${jumpedDate || calendarAnchor?.date || ''}`}
          initialDate={calendarInitialDate}
          initialMode={calendarInitialMode}
          onOpenDaily={onOpenDaily}
          onMonthChange={setSharedMonth}
        />
      )}
    </section>
  )
}