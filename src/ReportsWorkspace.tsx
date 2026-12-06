/**
 * Unified Laporan page (PRD Fase 4):
 * Combines Summary and Calendar Rekap into one page with two tabs via PageTabs,
 * carrying the selected period (monthKey YYYY-MM) seamlessly between tabs.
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

  useEffect(() => {
    if (initialTab === 'calendar' && canCalendar) setTab('calendar')
    else if (initialTab === 'summary' && canSummary) setTab('summary')
  }, [initialTab, canSummary, canCalendar])

  useEffect(() => {
    if (calendarAnchor?.date && /^\d{4}-\d{2}/.test(calendarAnchor.date)) {
      setSharedMonth(calendarAnchor.date.slice(0, 7))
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

  const calendarInitialDate =
    calendarAnchor?.date && calendarAnchor.date.startsWith(sharedMonth)
      ? calendarAnchor.date
      : `${sharedMonth}-01`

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
              }
            }}
          />
        </label>
      </div>
      {activeTab === 'summary' ? (
        <PlanSummaryDashboard
          externalMonthKey={sharedMonth}
          onMonthKeyChange={setSharedMonth}
        />
      ) : (
        <PlanCalendarRecap
          key={`${sharedMonth}:${calendarAnchor?.date || ''}`}
          initialDate={calendarInitialDate}
          initialMode={calendarAnchor?.monthView ? 'month' : calendarAnchor ? 'day' : 'month'}
          onOpenDaily={onOpenDaily}
          onMonthChange={setSharedMonth}
        />
      )}
    </section>
  )
}
