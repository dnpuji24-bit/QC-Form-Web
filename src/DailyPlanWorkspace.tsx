import { useCallback, useEffect, useState } from 'react'
import DailyPlanImportPanel from './DailyPlanImportPanel'
import DailyPlanListPanel from './DailyPlanListPanel'
import DailyPlanWebEntryPanel from './DailyPlanWebEntryPanel'
import type { DailyComposerRequest, DailyPlanJump } from './dailyPlanWorkspaceTypes'
import type { User } from './types'
import { canEditAccess, canViewAccess } from './accessControl'
import PlanInputScene, { type PlanShiftFilter, type PlanStatusFilter } from './PlanInputScene'
import DailyActionIcon from './DailyPlanActionIcon'
import ActualPlanWebEntryPanel from './ActualPlanWebEntryPanel'
import PageTabs from './components/PageTabs'
import { readPlanDraft } from './planInputUtils'
import { witToday } from './witTime'

type Props={user:User;jumpRequest?:DailyPlanJump|null}
type View='plan'|'entry'|'review'|'import'

function initialDraftCount(username:string){
  const raw=readPlanDraft<{works?:unknown[]} | null>('plan_daily_web_draft_'+username,null)
  return Array.isArray(raw?.works)?raw.works.length:0
}

export default function DailyPlanWorkspace({user,jumpRequest}:Props){
  const[requestedView,setRequestedView]=useState<View>('plan')
  const[entryMounted,setEntryMounted]=useState(false)
  const[draftCount,setDraftCount]=useState(()=>initialDraftCount(user.username))
  const[shift,setShift]=useState<PlanShiftFilter>('all'),[status,setStatus]=useState<PlanStatusFilter>('all')
  const[selectedDate,setSelectedDate]=useState(jumpRequest?.date||witToday())
  const[refreshKey,setRefreshKey]=useState(0)
  const[composerRequest,setComposerRequest]=useState<DailyComposerRequest>(null)
  const[monthlyFocus,setMonthlyFocus]=useState(jumpRequest?.monthlyPlanLineId||'')
  const[dailyFocus,setDailyFocus]=useState(jumpRequest?.dailyPlanId||'')
  const[actualInput,setActualInput]=useState<{date:string;ids:string[];groupKey?:string}|null>(null)
  const editActual=canEditAccess(user,'data_plan_actual')
  const canPlan=canViewAccess(user,'data_plan_daily')
  const editPlan=canEditAccess(user,'data_plan_daily')
  const canImport=canViewAccess(user,'data_plan_daily_import')
  const editImport=canEditAccess(user,'data_plan_daily_import')

  useEffect(()=>{
    if(!jumpRequest){setDailyFocus('');setMonthlyFocus('');return}
    setRequestedView('plan');setSelectedDate(jumpRequest.date);setMonthlyFocus(jumpRequest.monthlyPlanLineId);setDailyFocus(jumpRequest.dailyPlanId||'')
  },[jumpRequest])

  const openView=useCallback((next:View)=>{
    if(next==='entry'||next==='review')setEntryMounted(true)
    setRequestedView(next)
  },[])

  function changed(){setRefreshKey(x=>x+1)}
  function openActual(ids:string[],groupKey?:string){
    setActualInput({date:selectedDate,ids,groupKey})
    requestAnimationFrame(()=>document.getElementById('daily-actual-entry')?.scrollIntoView({
      block:'nearest',behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',
    }))
  }

  if (!canPlan && !canImport) return null

  const availableViews:View[]=[
    ...(canPlan ? ['plan' as const] : []),
    ...(canPlan && editPlan ? ['entry' as const, 'review' as const] : []),
    ...(canImport ? ['import' as const] : []),
  ]
  const view:View = availableViews.includes(requestedView) ? requestedView : availableViews[0]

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

  const showScene = view !== 'import'

  return <section className="plan-subworkspace daily-plan-workspace">
    <PageTabs<View>
      ariaLabel="Menu Daily Plan"
      className="plan-sub-tabs"
      value={view}
      onChange={openView}
      options={[
        ...(canPlan ? [{value: 'plan' as const, label: 'Daily per Tanggal'}] : []),
        ...(canPlan && editPlan ? [
          {value: 'entry' as const, label: 'Input Daily'},
          {value: 'review' as const, label: draftCount > 0 ? `Periksa Hasil Plan (${draftCount})` : 'Periksa Hasil Plan'},
        ] : []),
        ...(canImport ? [{value: 'import' as const, label: 'Update / Import Excel'}] : []),
      ]}
    />

    {showScene ? <PlanInputScene kind="daily" date={selectedDate} shift={shift} status={status}
      onDate={date=>{setDailyFocus('');setSelectedDate(date)}} onShift={setShift} onStatus={setStatus}
      showRealization={canViewAccess(user,'data_plan_actual')||canViewAccess(user,'data_plan_summary')}>
      {editPlan && (entryMounted || view === 'entry' || view === 'review') && (
        <div id="daily-plan-editor" className="plan-scene-editor" hidden={view !== 'entry' && view !== 'review'}>
          <DailyPlanWebEntryPanel
            user={user}
            selectedDate={selectedDate}
            initialShift={shift==='2'?'2':'1'}
            onDateChange={date=>{if(date)setSelectedDate(date)}}
            onSaved={changed}
            composerRequest={composerRequest}
            onComposerRequestHandled={()=>setComposerRequest(null)}
            activeSection={view==='review'?'review':'entry'}
            onDraftCountChange={setDraftCount}
            onRequestReviewTab={()=>openView('review')}
            onRequestEntryTab={()=>openView('entry')}
          />
        </div>
      )}
      {view==='plan' && <>
        {!editPlan&&<div className="alert">Mode Hanya Lihat: input dan perubahan Daily Plan dinonaktifkan.</div>}
        <DailyPlanListPanel user={user} onCopyToActual={editActual?openActual:undefined}
          renderActualEditor={key=>key===actualInput?.groupKey?actualEditor:null} shiftFilter={shift} statusFilter={status}
          selectedDate={selectedDate} compact refreshKey={refreshKey} focusMonthlyPlanLineId={monthlyFocus} focusDailyPlanId={dailyFocus}
          focusPid={jumpRequest?.pid||''} onClearMonthlyFocus={()=>{setMonthlyFocus('');setDailyFocus('')}} onChanged={changed}
          onEditGroup={group=>{openView('entry');setComposerRequest({mode:'edit-saved',group})}}
          onDuplicateGroup={group=>{openView('entry');setComposerRequest({mode:'duplicate-saved',group})}} readOnly={!editPlan}/>
        {!actualInput?.groupKey&&actualEditor}
      </>}
    </PlanInputScene> : <DailyPlanImportPanel user={user} selectedDate={selectedDate} canUploadImport={editImport} onImported={changed}/>}
  </section>
}