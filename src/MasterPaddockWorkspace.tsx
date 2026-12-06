import { useEffect, useState } from 'react'
import MasterPaddockImportPanelV2 from './MasterPaddockImportPanelV2'
import MasterPaddockListPanel from './MasterPaddockListPanel'
import PageTabs from './components/PageTabs'
import PlanOfflineBanner from './PlanOfflineBanner'
import type { User } from './types'
import { canEditAccess, canViewAccess } from './accessControl'

type Props={user:User}

type View='list'|'import'

export default function MasterPaddockWorkspace({user}:Props){
  const[view,setView]=useState<View>('list')
  const canList=canViewAccess(user,'data_master_paddock_list'),canImport=canViewAccess(user,'data_master_paddock_import'),editImport=canEditAccess(user,'data_master_paddock_import')
  useEffect(()=>{if(view==='list'&&!canList)setView(canImport?'import':'list');if(view==='import'&&!canImport)setView(canList?'list':'import')},[view,canList,canImport])
  return <section>
    <PlanOfflineBanner />
    <PageTabs<View>
      ariaLabel="Menu Master Paddock"
      value={view}
      onChange={setView}
      options={[
        ...(canList?[{value:'list' as const,label:'Daftar Paddock'}]:[]),
        ...(canImport?[{value:'import' as const,label:'Update / Import'}]:[]),
      ]}
    />
    {view==='list'?<MasterPaddockListPanel user={user}/>:(editImport?<MasterPaddockImportPanelV2 user={user}/>:<div className="panel"><div className="alert">Mode Hanya Lihat: Update / Import Master Paddock dinonaktifkan.</div></div>)}
  </section>
}
