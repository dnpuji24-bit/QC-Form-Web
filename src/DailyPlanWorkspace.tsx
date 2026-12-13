import { useEffect, useState } from 'react'
import DailyPlanImportPanel from './DailyPlanImportPanel'
import DailyPlanListPanel from './DailyPlanListPanel'
import DailyPlanWebEntryPanel from './DailyPlanWebEntryPanel'
import type { DailyComposerRequest, DailyPlanJump } from './dailyPlanWorkspaceTypes'
import type { User } from './types'
import { canEditAccess, canViewAccess } from './accessControl'
import PlanPeriodExcelExport from './PlanPeriodExcelExportPanel'
import PlanInputScene, { type PlanShiftFilter, type PlanStatusFilter } from './PlanInputScene'
import DailyActionIcon from './DailyPlanActionIcon'
import ActualPlanWebEntryPanel from './ActualPlanWebEntryPanel'
import PageTabs from './components/PageTabs'
import { witToday } from './witTime'

type Props={user:User;jumpRequest?:DailyPlanJump|null}
type View='plan'|'import'

export default function DailyPlanWorkspace({user,jumpRequest}:Props){
  const[requestedView,setView]=useState<View>('plan')
  // Mount on first use, then retain the draft when the form is collapsed.
  const[editorOpen,setEditorOpen]=useState<boolean|null>(null)
  const[shift,setShift]=useState<PlanShiftFilter>('all'),[status,setStatus]=useState<PlanStatusFilter>('all')
  const[selectedDate,setSelectedDate]=useState(jumpRequest?.date||witToday())
  const[refreshKey,setRefreshKey]=useState(0)
  const[composerRequest,setComposerRequest]=useState<DailyComposerRequest>(null)
  const[monthlyFocus,setMonthlyFocus]=useState(jumpRequest?.monthlyPlanLineId||'')
  const[dailyFocus,setDailyFocus]=useState(jumpRequest?.dailyPlanId||'')
  const[actualInput,setActualInput]=useState<{date:string;ids:string[];groupKey?:string}|null>(null)
  const editActual=canEditAccess(user,'data_plan_actual')
  useEffect(()=>{
    if(!jumpRequest){setDailyFocus('');setMonthlyFocus('');return}
    setView('plan');setSelectedDate(jumpRequest.date);setMonthlyFocus(jumpRequest.monthlyPlanLineId);setDailyFocus(jumpRequest.dailyPlanId||'')
  },[jumpRequest])
  function changed(){setRefreshKey(x=>x+1)}
  function openActual(ids:string[],groupKey?:string){
    setActualInput({date:selectedDate,ids,groupKey})
    requestAnimationFrame(()=>document.getElementById('daily-actual-entry')?.scrollIntoView({
      block:'nearest',behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',
    }))
  }
  const canPlan=canViewAccess(user,'data_plan_daily'),editPlan=canEditAccess(user,'data_plan_daily'),canImport=canViewAccess(user,'data_plan_daily_import'),editImport=canEditAccess(user,'data_plan_daily_import')
  if (!canPlan && !canImport) return null
  const view = !canPlan ? 'import' : !canImport ? 'plan' : requestedView
  const actualEditor=editActual&&actualInput?.date===selectedDate&&<section id="daily-actual-entry" className="plan-scene-editor daily-inline-actual-sheet">
    <div className="daily-inline-actual-head">
      <div>
        <span className="eyebrow">INPUT ACTUAL LANGSUNG DARI DAILY PLAN</span>
        <strong>Hasil yang disimpan langsung masuk ke menu Actual Plan</strong>
      </div>
      <button type="button" className="plan-glyph" aria-label="Tutup Input Aktual" title="Tutup Input Aktual" onClick={()=>setActualInput(null)}><DailyActionIcon name="close"/></button>
    </div>
    <ActualPlanWebEntryPanel key={selectedDate+'_'+(actualInput.groupKey||'all')+'_'+actualInput.ids.join('_')} user={user} prefillDailyPlanIds={actualInput.ids} prefillAsEditor
      selectedDate={selectedDate} draftScope={'daily_'+selectedDate} onSaved={()=>{changed();setActualInput(null)}}/>
  </section>
  return <section className="plan-subworkspace">
    <PageTabs<View>
      ariaLabel="Menu Daily Plan"
      value={view}
      onChange={setView}
      options={[
        ...(canPlan ? [{value: 'plan' as const, label: 'Daily per Tanggal'}] : []),
        ...(canImport ? [{value: 'import' as const, label: 'Update / Import Excel'}] : []),
      ]}
    />
    {view==='plan'?<PlanInputScene kind="daily" date={selectedDate} shift={shift} status={status}
      onDate={date=>{setDailyFocus('');setSelectedDate(date)}} onShift={setShift} onStatus={setStatus}
      showRealization={canViewAccess(user,'data_plan_actual')||canViewAccess(user,'data_plan_summary')}
      action={editPlan&&<button type="button" className={'plan-glyph '+(!editorOpen?'plan-primary':'')} aria-expanded={editorOpen===true}
        aria-controls="daily-plan-editor" title={editorOpen?'Tutup form':'Tambah rencana'} aria-label={editorOpen?'Tutup form':'Tambah rencana'}
        onClick={()=>setEditorOpen(open=>!open)}><DailyActionIcon name={editorOpen?'close':'plus'}/></button>}>
      <div className="plan-period-export-row"><PlanPeriodExcelExport kind="daily" /></div>
      {editPlan&&<div id="daily-plan-editor" className="plan-scene-editor" hidden={!editorOpen}>{editorOpen!==null&&<DailyPlanWebEntryPanel user={user} selectedDate={selectedDate} initialShift={shift==='2'?'2':'1'} onDateChange={date=>{if(date)setSelectedDate(date)}} onSaved={changed} composerRequest={composerRequest} onComposerRequestHandled={()=>setComposerRequest(null)}/>}</div>}
      {!editPlan&&<div className="alert">Mode Hanya Lihat: input dan perubahan Daily Plan dinonaktifkan.</div>}
      <DailyPlanListPanel user={user} onCopyToActual={editActual?openActual:undefined}
        renderActualEditor={key=>key===actualInput?.groupKey?actualEditor:null} shiftFilter={shift} statusFilter={status}
        selectedDate={selectedDate} compact refreshKey={refreshKey} focusMonthlyPlanLineId={monthlyFocus} focusDailyPlanId={dailyFocus}
        focusPid={jumpRequest?.pid||''} onClearMonthlyFocus={()=>{setMonthlyFocus('');setDailyFocus('')}} onChanged={changed}
        onEditGroup={group=>{setEditorOpen(true);setComposerRequest({mode:'edit-saved',group})}}
        onDuplicateGroup={group=>{setEditorOpen(true);setComposerRequest({mode:'duplicate-saved',group})}} readOnly={!editPlan}/>
      {!actualInput?.groupKey&&actualEditor}
    </PlanInputScene>:<><div className="plan-period-export-row"><PlanPeriodExcelExport kind="daily" /></div>{editImport?<DailyPlanImportPanel user={user}/>:<div className="panel"><div className="alert">Mode Hanya Lihat: Update / Import Excel dinonaktifkan.</div></div>}</>}
  </section>
}