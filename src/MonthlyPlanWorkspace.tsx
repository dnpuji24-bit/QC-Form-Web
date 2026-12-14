import { useCallback, useMemo, useState } from 'react'
import MonthlyPlanImportPanel from './MonthlyPlanImportPanel'
import MonthlyPlanListPanel from './MonthlyPlanListPanel'
import MonthlyPlanMasterSyncPanel from './MonthlyPlanMasterSyncPanel'
import MonthlyPlanPdfReport from './MonthlyPlanPdfReport'
import MonthlyPlanWebEntryPanel from './MonthlyPlanWebEntryPanel'
import PageTabs from './components/PageTabs'
import type { User } from './types'
import { canEditAccess, canViewAccess } from './accessControl'
import { witNowParts } from './witTime'

type Props={user:User;onOpenDailyPlan?:(request:{date:string;monthlyPlanLineId:string;pid:string})=>void;onOpenActualSource?:(request:{monthlyPlanLineId:string;actualReportIds:string[];label:string})=>void}
type View='plan'|'entry'|'import'|'sync'|'pdf'
const WEEKS=['W1','W2','W3','W4'] as const
function currentWeek(day:number){return day<=7?'W1':day<=15?'W2':day<=22?'W3':'W4'}
function formatMonthLabel(monthKey:string){
  const m=/^(\d{4})-(\d{2})$/.exec(monthKey)
  if(!m)return monthKey
  const d=new Date(Number(m[1]),Number(m[2])-1,1)
  return Number.isNaN(d.getTime())?monthKey:d.toLocaleDateString('id-ID',{month:'long',year:'numeric'})
}

export default function MonthlyPlanWorkspace({user,onOpenDailyPlan,onOpenActualSource}:Props){
  const now=witNowParts()
  const initialMonth=now.year+'-'+String(now.month).padStart(2,'0')
  const initialWeek=currentWeek(now.day)
  const[requestedView,setRequestedView]=useState<View>('plan')
  const[entryMounted,setEntryMounted]=useState(false)
  const[monthKey,setMonthKey]=useState(initialMonth)
  const[week,setWeek]=useState<string>(initialWeek)
  const[entryWeek,setEntryWeek]=useState<string>(initialWeek)
  const[refreshKey,setRefreshKey]=useState(0)

  const canPlan=canViewAccess(user,'data_plan_monthly')
  const editPlan=canEditAccess(user,'data_plan_monthly')
  const canImport=canViewAccess(user,'data_plan_monthly_import')
  const editImport=canEditAccess(user,'data_plan_monthly_import')

  const setView=useCallback((next:View)=>{
    if(next==='entry')setEntryMounted(true)
    setRequestedView(next)
  },[])

  const openEntry=useCallback(()=>{
    setEntryMounted(true)
    setRequestedView('entry')
  },[])

  const handleEntryPeriodChange=useCallback((nextMonth:string,nextWeek:string)=>{
    if(/^\d{4}-\d{2}$/.test(nextMonth))setMonthKey(nextMonth)
    if((WEEKS as readonly string[]).includes(nextWeek)){
      setEntryWeek(nextWeek)
      setWeek(current=>current==='ALL'?'ALL':nextWeek)
    }
  },[])

  const tabs=useMemo(()=>[
    ...(canPlan ? [{value: 'plan' as const, label: 'Plan per Periode'}] : []),
    ...(canPlan && editPlan ? [{value: 'entry' as const, label: '＋ Tambah Pekerjaan'}] : []),
    ...(canImport ? [{value: 'import' as const, label: 'Update / Import Excel'}] : []),
    ...(canImport ? [{value: 'sync' as const, label: 'Sinkron Master'}] : []),
    ...(canPlan ? [{value: 'pdf' as const, label: 'Laporan PDF'}] : []),
  ],[canPlan,editPlan,canImport])

  if (!canPlan && !canImport) return null

  const fallbackView:View=canPlan?'plan':'import'
  const view:View=tabs.some(t=>t.value===requestedView)?requestedView:fallbackView
  const activeEntryWeek=week==='ALL'?entryWeek:week

  return <section className="plan-subworkspace monthly-plan-workspace">
    <PageTabs<View>
      ariaLabel="Menu Monthly Plan"
      className="monthly-sub-tabs"
      value={view}
      onChange={setView}
      options={tabs}
    />

    {view==='plan'&&<div key="plan" className="period-workspace ui-view-transition">
      <div className="panel monthly-period-bar-card">
        <div className="monthly-period-bar">
          <label className="monthly-period-field">
            <span>Periode Bulan</span>
            <input
              type="month"
              aria-label="Periode Bulan"
              value={monthKey}
              onChange={e=>{if(/^\d{4}-\d{2}$/.test(e.target.value))setMonthKey(e.target.value)}}
            />
          </label>
          <label className="monthly-period-field">
            <span>Week</span>
            <select aria-label="Week" value={week} onChange={e=>{const next=e.target.value;setWeek(next);if((WEEKS as readonly string[]).includes(next))setEntryWeek(next)}}>
              <option value="ALL">Semua Week (W1–W4)</option>
              {WEEKS.map(x=><option key={x} value={x}>{x}</option>)}
            </select>
          </label>
          <div className="monthly-period-badge">
            <span>PERIODE AKTIF</span>
            <strong>{formatMonthLabel(monthKey)} · {week==='ALL'?'Semua Week':week}</strong>
          </div>
        </div>
      </div>

      {!editPlan&&<div className="alert">Mode Hanya Lihat: input, edit, update, cancel, dan hapus Monthly Plan dinonaktifkan.</div>}

      <MonthlyPlanListPanel
        user={user}
        selectedMonth={monthKey}
        selectedWeek={week}
        compact
        refreshKey={refreshKey}
        onOpenDailyPlan={onOpenDailyPlan}
        onOpenActualSource={onOpenActualSource}
        onAddWork={editPlan?openEntry:undefined}
        onOpenPdfReport={()=>setView('pdf')}
      />
    </div>}

    {canPlan&&editPlan&&(entryMounted||view==='entry')&&<div className={view==='entry'?'ui-view-transition':''} hidden={view!=='entry'}>
      <MonthlyPlanWebEntryPanel
        user={user}
        selectedMonth={monthKey}
        selectedWeek={activeEntryWeek}
        allowPeriodEdit
        onPeriodChange={handleEntryPeriodChange}
        onSaved={()=>setRefreshKey(x=>x+1)}
        onBackToList={()=>setView('plan')}
      />
    </div>}

    {view==='import'&&<div key="import" className="ui-view-transition">
      {editImport?<MonthlyPlanImportPanel user={user}/>:<div className="panel"><div className="alert">Mode Hanya Lihat: Update / Import Excel dinonaktifkan.</div></div>}
    </div>}

    {view==='sync'&&<div key="sync" className="ui-view-transition">
      {editImport?<MonthlyPlanMasterSyncPanel user={user}/>:<div className="panel"><div className="alert">Mode Hanya Lihat: Sinkron Master dinonaktifkan.</div></div>}
    </div>}

    {view==='pdf'&&<div key="pdf" className="period-workspace ui-view-transition">
      <div className="panel monthly-period-bar-card">
        <div className="monthly-period-bar monthly-period-bar-pdf">
          <label className="monthly-period-field">
            <span>Bulan Laporan PDF</span>
            <input
              type="month"
              aria-label="Bulan Laporan PDF"
              value={monthKey}
              onChange={e=>{if(/^\d{4}-\d{2}$/.test(e.target.value))setMonthKey(e.target.value)}}
            />
          </label>
          <div className="monthly-period-badge">
            <span>PERIODE LAPORAN</span>
            <strong>{formatMonthLabel(monthKey)}</strong>
          </div>
          <button type="button" className="monthly-secondary-cta" onClick={()=>setView('plan')}>← Kembali ke Plan per Periode</button>
        </div>
      </div>
      <MonthlyPlanPdfReport monthKey={monthKey}/>
    </div>}
  </section>
}

