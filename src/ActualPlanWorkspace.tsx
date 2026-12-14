import { useCallback, useEffect, useState } from 'react'
import ActualPlanImportPanel from './ActualPlanImportPanel'
import ActualPlanListPanel from './ActualPlanListPanel'
import ActualPlanWebEntryPanel from './ActualPlanWebEntryPanel'
import type { ActualComposerRequest, SavedActualRow } from './actualPlanWorkspaceTypes'
import type { User } from './types'
import { canEditAccess, canViewAccess } from './accessControl'
import PlanInputScene, { type PlanShiftFilter, type PlanStatusFilter } from './PlanInputScene'
import PageTabs from './components/PageTabs'
import { readPlanDraft } from './planInputUtils'
import { witToday } from './witTime'

type Props={user:User;prefillDailyPlanIds?:string[];jumpRequest?:{monthlyPlanLineId:string;actualReportIds:string[];label:string}|null}
type View='plan'|'entry'|'review'|'import'

function initialActualDraftCount(username:string){
  const raw=readPlanDraft<{works?:unknown[]} | null>('plan_actual_web_draft_'+username,null)
  return Array.isArray(raw?.works)?raw.works.length:0
}

export default function ActualPlanWorkspace({user,prefillDailyPlanIds=[],jumpRequest=null}:Props){
  const[requestedView,setRequestedView]=useState<View>('plan')
  const[entryMounted,setEntryMounted]=useState(false)
  const[draftCount,setDraftCount]=useState(()=>initialActualDraftCount(user.username))
  const[shift,setShift]=useState<PlanShiftFilter>('all'),[status,setStatus]=useState<PlanStatusFilter>('all')
  const[selectedDate,setSelectedDate]=useState(witToday())
  const[refreshKey,setRefreshKey]=useState(0)
  const[composerRequest,setComposerRequest]=useState<ActualComposerRequest>(null)

  const canPlan=canViewAccess(user,'data_plan_actual')
  const editPlan=canEditAccess(user,'data_plan_actual')
  const canImport=canViewAccess(user,'data_plan_actual_import')
  const editImport=canEditAccess(user,'data_plan_actual_import')

  const openView=useCallback((next:View)=>{
    if(next==='entry'||next==='review')setEntryMounted(true)
    setRequestedView(next)
  },[])

  useEffect(()=>{
    if(prefillDailyPlanIds.length){openView('entry')}
    else if(jumpRequest){setRequestedView('plan')}
  },[prefillDailyPlanIds.join('|'),jumpRequest?.monthlyPlanLineId,jumpRequest?.actualReportIds.join('|'),openView])

  function editActual(row:SavedActualRow){setSelectedDate(row.date);openView('entry');setComposerRequest({mode:'edit-saved',row})}
  function duplicateActual(row:SavedActualRow){setSelectedDate(row.date);openView('entry');setComposerRequest({mode:'duplicate-saved',row})}
  function changed(){setRefreshKey(x=>x+1)}

  if (!canPlan && !canImport) return null

  const availableViews:View[]=[
    ...(canPlan ? ['plan' as const] : []),
    ...(canPlan && editPlan ? ['entry' as const, 'review' as const] : []),
    ...(canImport ? ['import' as const] : []),
  ]
  const view:View = availableViews.includes(requestedView) ? requestedView : availableViews[0]
  const showScene = view !== 'import'

  return <section className="plan-subworkspace actual-plan-workspace">
    <PageTabs<View>
      ariaLabel="Menu Actual Plan"
      className="plan-sub-tabs"
      value={view}
      onChange={openView}
      options={[
        ...(canPlan ? [{value: 'plan' as const, label: 'Actual per Tanggal'}] : []),
        ...(canPlan && editPlan ? [
          {value: 'entry' as const, label: 'Input Actual Plan'},
          {value: 'review' as const, label: draftCount > 0 ? `Periksa Hasil Actual (${draftCount})` : 'Periksa Hasil Actual'},
        ] : []),
        ...(canImport ? [{value: 'import' as const, label: 'Update / Import Excel'}] : []),
      ]}
    />

    {showScene ? <PlanInputScene kind="actual" date={selectedDate} shift={shift} status={status}
      onDate={date=>{setSelectedDate(date)}} onShift={setShift} onStatus={setStatus}>
      {editPlan && (entryMounted || view === 'entry' || view === 'review') && (
        <div id="actual-plan-editor" className="plan-scene-editor" hidden={view !== 'entry' && view !== 'review'}>
          <ActualPlanWebEntryPanel
            user={user}
            prefillDailyPlanIds={prefillDailyPlanIds}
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
        {!editPlan&&<div className="alert">Mode Hanya Lihat: input dan perubahan Actual Plan dinonaktifkan.</div>}
        <ActualPlanListPanel user={user} shiftFilter={shift} statusFilter={status} selectedDate={selectedDate} compact refreshKey={refreshKey} onEditActual={editActual} onDuplicateActual={duplicateActual} onChanged={changed} readOnly={!editPlan} jumpRequest={jumpRequest}/>
      </>}
    </PlanInputScene> : <ActualPlanImportPanel user={user} selectedDate={selectedDate} canUploadImport={editImport} onImported={changed}/>}
  </section>
}
