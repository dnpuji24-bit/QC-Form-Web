import { useEffect, useMemo, useState } from 'react'
import MasterActivityImportPanel from './MasterActivityImportPanel'
import MasterActivityListPanel from './MasterActivityListPanel'
import MasterActivityManagePanel from './MasterActivityManagePanel'
import MasterOperationalResourcePanel from './MasterOperationalResourcePanel'
import PageTabs from './components/PageTabs'
import PlanOfflineBanner from './PlanOfflineBanner'
import type { User } from './types'
import { canEditAccess, canViewAccess } from './accessControl'

type Props={user:User}
type View='list'|'manage'|'resource'|'import'

export default function MasterActivityWorkspace({user}:Props){
  const[view,setView]=useState<View>('list')
  const allowed=useMemo(()=>({
    list:canViewAccess(user,'data_master_activity_list'),
    manage:canViewAccess(user,'data_master_activity_manage'),
    resource:canViewAccess(user,'data_master_activity_resources'),
    import:canViewAccess(user,'data_master_activity_import'),
  }),[user])
  useEffect(()=>{if(allowed[view])return;const first=(['list','manage','resource','import'] as View[]).find(key=>allowed[key]);if(first)setView(first)},[view,allowed])
  return <section className="master-activity-workspace">
    <PlanOfflineBanner />
    <PageTabs<View>
      ariaLabel="Menu Master Activity"
      value={view}
      onChange={setView}
      options={[
        ...(allowed.list?[{value:'list' as const,label:'Daftar Activity'}]:[]),
        ...(allowed.manage?[{value:'manage' as const,label:'Kelola Master'}]:[]),
        ...(allowed.resource?[{value:'resource' as const,label:'Master Resource'}]:[]),
        ...(allowed.import?[{value:'import' as const,label:'Update / Import Activity'}]:[]),
      ]}
    />
    {view==='list'?<MasterActivityListPanel user={user} readOnly={!canEditAccess(user,'data_master_activity_list')}/>:view==='manage'?(canEditAccess(user,'data_master_activity_manage')?<MasterActivityManagePanel user={user}/>:<div className="panel"><div className="alert">Mode Hanya Lihat: Kelola Master dinonaktifkan.</div></div>):view==='resource'?(canEditAccess(user,'data_master_activity_resources')?<MasterOperationalResourcePanel user={user}/>:<div className="panel"><div className="alert">Mode Hanya Lihat: Master Resource dinonaktifkan.</div></div>):(canEditAccess(user,'data_master_activity_import')?<MasterActivityImportPanel user={user} onOpenManage={()=>setView('manage')}/>:<div className="panel"><div className="alert">Mode Hanya Lihat: Update / Import Activity dinonaktifkan.</div></div>)}
  </section>
}
