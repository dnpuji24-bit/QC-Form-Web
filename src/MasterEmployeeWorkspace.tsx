import {useEffect,useMemo,useRef,useState} from 'react'
import {collection,doc,getDocFromServer,getDocs,getDocsFromServer,serverTimestamp,writeBatch} from 'firebase/firestore'
import {firebaseAuth,firestoreDb} from './firebase'
import {canEditEmployeesAccess,canViewAccess} from './accessControl'
import {bumpMasterCollectionVersion,getCachedMasterCollection} from './masterDataCache'
import {getUserProfileDoc} from './userRepository'
import type {User} from './types'
import MasterResourceImportPanel from './MasterResourceImportPanel'
import PageTabs from './components/PageTabs'
import PlanOfflineBanner from './PlanOfflineBanner'
import ExcelExportMenu from './components/ExcelExportMenu'
import { TableSkeletonRows } from './components/TableSkeletonRows'
import { TablePaginationFooter } from './components/TablePaginationFooter'
import { useDebouncedValue } from './hooks/useDebouncedValue'
import { useProgressiveRows } from './hooks/useProgressiveRows'
import { SCHEMA_MASTER_KARYAWAN } from './excelExchange'
import { planEmployeeImport, type ExistingEmployeeRecord } from './resourceMasterImport'
import {
  ORG_ZOOM_MAX,
  ORG_ZOOM_MIN,
  buildOrgChartTree,
  clampOrgZoom,
  computeFitOrgZoom,
  resolveManualSupervisorAssignment,
  stepOrgZoom,
  type OrgTreeNode,
} from './orgChart'

type Employee={
  id:string
  employeeId:string
  fullName:string
  jobTitle:string
  joinDate:string
  unitCode:string
  reserveStatus:string
  implement:string
  front:string
  frontRaw:string
  shift:string
  shiftRaw:string
  supervisorEmployeeId:string
  supervisorName:string
  workGroup:string
  needsReview:boolean
}
type Tab='list'|'orgchart'|'coord'
type CoordPair={id:string;fromRole:string;toRole:string;note:string}
const COORD_STORAGE_KEY='qc_org_coord_pairs_v1'
const txt=(value:unknown)=>String(value??'').trim()

function OrgIcon({group=false}:{group?:boolean}){
  return group
    ?<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5s-3 1.34-3 3 1.34 3 3 3zm-8 0c1.66 0 2.99-1.34 2.99-3S9.66 5 8 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5c0-2.33-4.67-3.5-7-3.5zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5z"/></svg>
    :<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 12c2.7 0 4.8-2.1 4.8-4.8S14.7 2.4 12 2.4 7.2 4.5 7.2 7.2 9.3 12 12 12zm0 2.4c-3.2 0-9.6 1.6-9.6 4.8v2.4h19.2v-2.4c0-3.2-6.4-4.8-9.6-4.8z"/></svg>
}

function OrgBranch({
  node,
  coordPairs,
  groupLeaves,
  canEdit,
  onSelectEmployee,
  dockedPeers=[],
  isRoot=false,
}:{
  node:OrgTreeNode
  coordPairs:CoordPair[]
  groupLeaves:boolean
  canEdit:boolean
  onSelectEmployee:(emp:Employee)=>void
  dockedPeers?:OrgTreeNode[]
  isRoot?:boolean
}){
  const e=node.employee as Employee
  const hasCoord=(role:string)=>Boolean(role.trim()&&coordPairs.some(p=>p.fromRole.trim().toLowerCase()===role.trim().toLowerCase()||p.toRole.trim().toLowerCase()===role.trim().toLowerCase()))
  const leaders=groupLeaves?node.children.filter(c=>c.children.length>0):node.children
  const leaves=groupLeaves?node.children.filter(c=>c.children.length===0):[]
  const leafGroups=new Map<string,OrgTreeNode[]>()
  for(const lf of leaves){
    const key=(lf.employee.jobTitle||'ANGGOTA TIM').trim().toUpperCase()
    const bucket=leafGroups.get(key)||[]
    bucket.push(lf)
    leafGroups.set(key,bucket)
  }

  const renderCard=(emp:Employee,peerBadge=false)=><div
    className="org-card"
    data-role={emp.jobTitle||''}
    onClick={()=>{if(canEdit)onSelectEmployee(emp)}}
    title={canEdit?'Klik untuk atur jabatan & atasan':emp.fullName}
  >
    <div className="org-card-top">
      <div className="org-gold-badge"><OrgIcon group={peerBadge}/></div>
      <div className="org-card-role">
        {emp.jobTitle||'JABATAN BELUM DIISI'}
        {(peerBadge||hasCoord(emp.jobTitle))&&<span className="org-coord-pill">KOORDINASI</span>}
      </div>
    </div>
    <div className="org-card-body">
      <div className="org-card-name">{emp.fullName}</div>
      <div className="org-card-meta">
        <span>{emp.employeeId||'Tanpa NIK'}</span>
        {emp.front&&<span>· {emp.front}</span>}
        {emp.shift&&<span>· Shift {emp.shift}</span>}
        {emp.unitCode&&<span>· {emp.unitCode}</span>}
        {isRoot&&emp.supervisorName&&<span>· Atasan: {emp.supervisorName}{emp.supervisorEmployeeId?` (${emp.supervisorEmployeeId})`:''}</span>}
      </div>
    </div>
  </div>

  return <li>
    {dockedPeers.length>0
      ?<div className="org-root-pair">{renderCard(e,false)}{dockedPeers.map(peer=><div key={peer.employee.id}>{renderCard(peer.employee as Employee,true)}</div>)}</div>
      :renderCard(e,false)}
    {(leaders.length>0||leafGroups.size>0)&&<ul>
      {leaders.map(child=><OrgBranch key={child.employee.id} node={child} coordPairs={coordPairs} groupLeaves={groupLeaves} canEdit={canEdit} onSelectEmployee={onSelectEmployee}/>)}
      {[...leafGroups.entries()].map(([roleTitle,members])=>members.length===1
        ?<OrgBranch key={members[0].employee.id} node={members[0]} coordPairs={coordPairs} groupLeaves={groupLeaves} canEdit={canEdit} onSelectEmployee={onSelectEmployee}/>
        :<li key={`grp-${e.id}-${roleTitle}`}>
          <div className="org-card org-card-group" data-role={roleTitle}>
            <div className="org-card-top">
              <div className="org-gold-badge"><OrgIcon group/></div>
              <div className="org-card-role">{roleTitle} ({members.length}){hasCoord(roleTitle)&&<span className="org-coord-pill">KOORDINASI</span>}</div>
            </div>
            <div className="org-card-body">
              <ol className="org-card-group-list">
                {members.map(m=><li key={m.employee.id} onClick={()=>{if(canEdit)onSelectEmployee(m.employee as Employee)}} style={{cursor:canEdit?'pointer':'default'}}>
                  {m.employee.fullName} <span className="muted">({m.employee.employeeId||'No NIK'}{m.employee.shift?` · S${m.employee.shift}`:''})</span>
                </li>)}
              </ol>
            </div>
          </div>
        </li>
      )}
    </ul>}
  </li>
}

export default function MasterEmployeeWorkspace({user}:{user:User}){
  const [rows,setRows]=useState<Employee[]>([]),[busy,setBusy]=useState(false),[message,setMessage]=useState('')
  const [search,setSearch]=useState(''),[showImport,setShowImport]=useState(false)
  const debouncedSearch=useDebouncedValue(search)
  const [tab,setTab]=useState<Tab>('list')
  const [editing,setEditing]=useState<Employee|null>(null)
  const [editJobTitle,setEditJobTitle]=useState('')
  const [editSupervisorName,setEditSupervisorName]=useState('')
  const [editSupervisorNik,setEditSupervisorNik]=useState('')
  const [supSuggestOpen,setSupSuggestOpen]=useState(false)
  const [editError,setEditError]=useState('')
  const [savingOrg,setSavingOrg]=useState(false)
  const [searchOpen,setSearchOpen]=useState(false)
  const [orgGroupLeaves,setOrgGroupLeaves]=useState(true)
  const [coordPairs,setCoordPairs]=useState<CoordPair[]>(()=>{
    try{const raw=JSON.parse(localStorage.getItem(COORD_STORAGE_KEY)||'[]');return Array.isArray(raw)?raw:[]}catch{return[]}
  })
  const [coordFromRole,setCoordFromRole]=useState('')
  const [coordToRole,setCoordToRole]=useState('')
  const [coordNote,setCoordNote]=useState('')
  const orgInnerRef=useRef<HTMLDivElement>(null)
  const orgSvgRef=useRef<SVGSVGElement>(null)
  const orgScrollRef=useRef<HTMLDivElement>(null)
  const [orgZoom,setOrgZoom]=useState<number>(1)
  const [orgStageSize,setOrgStageSize]=useState<{w:number;h:number}|null>(null)
  const orgZoomRef=useRef<number>(1)
  orgZoomRef.current=orgZoom
  const listScrollRef=useRef<HTMLDivElement>(null)
  const listInnerRef=useRef<HTMLDivElement>(null)
  const [listZoom,setListZoom]=useState<number>(1)
  const [listStageSize,setListStageSize]=useState<{w:number;h:number}|null>(null)
  const [listViewportW,setListViewportW]=useState<number>(0)
  const listZoomRef=useRef<number>(1)
  listZoomRef.current=listZoom
  const isListScaled=listZoom!==1

  function fitOrgToViewport(){
    const scroll=orgScrollRef.current,inner=orgInnerRef.current
    if(!scroll||!inner)return
    const fit=computeFitOrgZoom(scroll.clientWidth,inner.offsetWidth,16)
    setOrgZoom(fit)
    scroll.scrollTo({left:0,top:0})
  }

  function fitListToViewport(){
    const scroll=listScrollRef.current,inner=listInnerRef.current
    if(!scroll||!inner)return
    const table=inner.querySelector('table')
    const naturalW=table?table.offsetWidth:inner.offsetWidth
    if(naturalW<=scroll.clientWidth){
      setListZoom(1)
    }else{
      setListZoom(computeFitOrgZoom(scroll.clientWidth,naturalW,4))
    }
    scroll.scrollTo({left:0,top:0})
  }

  useEffect(()=>{try{localStorage.setItem(COORD_STORAGE_KEY,JSON.stringify(coordPairs))}catch{}},[coordPairs])

  const canEdit=canEditEmployeesAccess(user)

  async function load(forceRefresh=false){
    if(!firestoreDb)return
    setBusy(true);setMessage('')
    try{
      const docs=await getCachedMasterCollection('master_employees',{db:firestoreDb,forceRefresh})
      setRows(docs.map(x=>{const d=x.data;return{id:x.id,employeeId:txt(d.employeeId),
        fullName:txt(d.fullName),jobTitle:txt(d.jobTitle),joinDate:txt(d.joinDate),
        unitCode:txt(d.unitCode),reserveStatus:txt(d.sourceReserveStatus),
        implement:txt(d.implement),front:txt(d.front),frontRaw:txt(d.frontRaw),
        shift:txt(d.shift),shiftRaw:txt(d.shiftRaw),
        supervisorEmployeeId:txt(d.supervisorEmployeeId),
        supervisorName:txt(d.supervisorName),
        workGroup:txt(d.workGroup),needsReview:d.needsReview===true||!txt(d.employeeId)}})
        .sort((a,b)=>a.fullName.localeCompare(b.fullName,'id',{numeric:true})))
    }catch(e){setMessage(e instanceof Error?e.message:'Master Karyawan gagal dimuat.')}
    finally{setBusy(false)}
  }
  useEffect(()=>{void load()},[])

  const filtered=useMemo(()=>{
    const q=debouncedSearch.trim().toLowerCase()
    return rows.filter(x=>!q||[x.employeeId,x.fullName,x.jobTitle,x.unitCode,x.implement,x.front,x.shift,x.supervisorName,x.supervisorEmployeeId].some(v=>v.toLowerCase().includes(q)))
  },[rows,debouncedSearch])

  const rowPager=useProgressiveRows(filtered,{getId:r=>r.id,resetKey:debouncedSearch})

  const orgRoots=useMemo(()=>buildOrgChartTree(rows),[rows])
  const roleOptions=useMemo(()=>[...new Set(rows.map(r=>r.jobTitle.trim()).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'id')),[rows])
  const smartSuggestions=useMemo(()=>{
    const vals=new Set<string>()
    rows.forEach(r=>{
      if(r.fullName)vals.add(r.fullName)
      if(r.employeeId)vals.add(r.employeeId)
      if(r.jobTitle)vals.add(r.jobTitle)
      if(r.unitCode)vals.add(r.unitCode)
    })
    const needle=search.trim().toLowerCase()
    return [...vals].filter(v=>!needle||v.toLowerCase().includes(needle)).sort((a,b)=>a.localeCompare(b,'id',{numeric:true})).slice(0,18)
  },[rows,search])

  const supervisorSuggestions=useMemo(()=>{
    if(!editing)return []
    const needle=editSupervisorName.trim().toLowerCase()
    return rows
      .filter(r=>r.id!==editing.id)
      .filter(r=>!needle||[r.fullName,r.employeeId,r.jobTitle].some(v=>v.toLowerCase().includes(needle)))
      .slice(0,15)
  },[rows,editing,editSupervisorName])

  const matchedSupervisorEmp=useMemo(()=>{
    const cleanNik=editSupervisorNik.trim().toUpperCase()
    if(cleanNik){
      const byNik=rows.find(r=>r.employeeId.trim().toUpperCase()===cleanNik)
      if(byNik)return byNik
    }
    const cleanName=editSupervisorName.trim().toLowerCase().replace(/\s+/g,' ')
    if(cleanName&&!cleanNik){
      return rows.find(r=>r.id!==editing?.id&&r.fullName.trim().toLowerCase().replace(/\s+/g,' ')===cleanName)||null
    }
    return null
  },[rows,editing,editSupervisorNik,editSupervisorName])

  function addCoordPair(){
    const fromRole=coordFromRole.trim(),toRole=coordToRole.trim()
    if(!fromRole||!toRole){setMessage('Pilih Jabatan Pertama dan Jabatan Kedua terlebih dahulu.');return}
    if(fromRole.toLowerCase()===toRole.toLowerCase()){setMessage('Jabatan Pertama dan Jabatan Kedua tidak boleh sama.');return}
    const exists=coordPairs.some(p=>
      (p.fromRole.toLowerCase()===fromRole.toLowerCase()&&p.toRole.toLowerCase()===toRole.toLowerCase())||
      (p.fromRole.toLowerCase()===toRole.toLowerCase()&&p.toRole.toLowerCase()===fromRole.toLowerCase())
    )
    if(exists){setMessage('Pasangan garis koordinasi tersebut sudah ada.');return}
    setCoordPairs(prev=>[...prev,{id:'cp-'+Date.now(),fromRole,toRole,note:coordNote.trim()||'Garis Koordinasi'}])
    setCoordNote('')
    setMessage(`Garis koordinasi "${fromRole} ↔ ${toRole}" ditambahkan.`)
  }
  function removeCoordPair(id:string){
    setCoordPairs(prev=>prev.filter(p=>p.id!==id))
    setMessage('Garis koordinasi dihapus.')
  }

  useEffect(()=>{
    if(tab!=='orgchart')return
    const draw=()=>{
      const inner=orgInnerRef.current,svg=orgSvgRef.current
      if(!inner||!svg)return
      const naturalW=inner.offsetWidth
      const naturalH=inner.offsetHeight
      if(naturalW>0&&naturalH>0){
        setOrgStageSize(prev=>prev&&prev.w===naturalW&&prev.h===naturalH?prev:{w:naturalW,h:naturalH})
      }
      const z=orgZoom>0?orgZoom:1
      const base=inner.getBoundingClientRect()
      const cards=Array.from(inner.querySelectorAll<HTMLElement>('.org-card[data-role]'))
      let markup=''
      coordPairs.forEach((pair,idx)=>{
        const a=cards.find(c=>(c.dataset.role||'').trim().toLowerCase()===pair.fromRole.trim().toLowerCase())
        const b=cards.find(c=>(c.dataset.role||'').trim().toLowerCase()===pair.toRole.trim().toLowerCase())
        if(!a||!b||a===b)return
        const ra=a.getBoundingClientRect(),rb=b.getBoundingClientRect()
        const left=ra.left<=rb.left?ra:rb,right=ra.left<=rb.left?rb:ra
        const sameRow=Math.abs(left.top-right.top)/z<44
        const ax=(left.right-base.left)/z,ay=(left.top+left.height/2-base.top)/z
        const bx=(right.left-base.left)/z,by=(right.top+right.height/2-base.top)/z
        let lx=0,ly=0
        if(sameRow&&bx>ax+8){
          lx=(ax+bx)/2;ly=(ay+by)/2-10
          markup+=`<path class="org-coord-path" d="M ${ax} ${ay} L ${bx} ${by}"/><circle class="org-coord-dot" cx="${ax}" cy="${ay}" r="3"/><circle class="org-coord-dot" cx="${bx}" cy="${by}" r="3"/>`
        }else{
          const sx=(left.left+left.width/2-base.left)/z,sy=(left.bottom-base.top)/z
          const ex=(right.left+right.width/2-base.left)/z,ey=(right.top-base.top)/z
          const midY=(sy+ey)/2+(idx%2===0?-8:8)
          lx=(sx+ex)/2;ly=midY-8
          markup+=`<path class="org-coord-path" d="M ${sx} ${sy} L ${sx} ${midY} L ${ex} ${midY} L ${ex} ${ey}"/><circle class="org-coord-dot" cx="${sx}" cy="${sy}" r="3"/><circle class="org-coord-dot" cx="${ex}" cy="${ey}" r="3"/>`
        }
        markup+=`<rect class="org-coord-label-bg" x="${lx-28}" y="${ly-9}" width="56" height="15" rx="7.5"/><text class="org-coord-label-txt" x="${lx}" y="${ly+1.5}" text-anchor="middle">Koordinasi</text>`
      })
      svg.innerHTML=markup
    }
    const raf=requestAnimationFrame(draw)
    window.addEventListener('resize',draw)
    return()=>{cancelAnimationFrame(raf);window.removeEventListener('resize',draw)}
  },[tab,orgRoots,coordPairs,orgGroupLeaves,orgZoom])

  useEffect(()=>{
    if(tab!=='orgchart')return
    const el=orgScrollRef.current
    if(!el)return
    let startDist=0
    let startZoom=1
    const touchDist=(t:TouchList)=>{
      const dx=t[0].clientX-t[1].clientX
      const dy=t[0].clientY-t[1].clientY
      return Math.hypot(dx,dy)
    }
    const onTouchStart=(e:TouchEvent)=>{
      if(e.touches.length===2){
        startDist=touchDist(e.touches)
        startZoom=orgZoomRef.current
      }
    }
    const onTouchMove=(e:TouchEvent)=>{
      if(e.touches.length===2&&startDist>0){
        e.preventDefault()
        const next=clampOrgZoom(startZoom*(touchDist(e.touches)/startDist))
        setOrgZoom(next)
      }
    }
    const onTouchEnd=()=>{startDist=0}
    const onWheel=(e:WheelEvent)=>{
      if(!e.ctrlKey&&!e.metaKey)return
      e.preventDefault()
      const delta=e.deltaY<0?0.08:-0.08
      setOrgZoom(clampOrgZoom(orgZoomRef.current+delta))
    }
    el.addEventListener('touchstart',onTouchStart,{passive:true})
    el.addEventListener('touchmove',onTouchMove,{passive:false})
    el.addEventListener('touchend',onTouchEnd,{passive:true})
    el.addEventListener('touchcancel',onTouchEnd,{passive:true})
    el.addEventListener('wheel',onWheel,{passive:false})
    return()=>{
      el.removeEventListener('touchstart',onTouchStart)
      el.removeEventListener('touchmove',onTouchMove)
      el.removeEventListener('touchend',onTouchEnd)
      el.removeEventListener('touchcancel',onTouchEnd)
      el.removeEventListener('wheel',onWheel)
    }
  },[tab,orgRoots.length])

  useEffect(()=>{
    if(tab!=='list')return
    const measureViewport=()=>{
      const scroll=listScrollRef.current
      if(!scroll)return
      const w=scroll.clientWidth
      if(w>0)setListViewportW(prev=>prev===w?prev:w)
    }
    const measureStage=()=>{
      const inner=listInnerRef.current
      if(!inner)return
      const w=inner.offsetWidth
      const h=inner.offsetHeight
      if(w>0&&h>0){
        setListStageSize(prev=>prev&&prev.w===w&&prev.h===h?prev:{w,h})
      }
    }
    const onResize=()=>{
      measureViewport()
      measureStage()
    }
    const raf=requestAnimationFrame(onResize)
    window.addEventListener('resize',onResize)
    let ro:ResizeObserver|null=null
    if(typeof ResizeObserver!=='undefined'&&listInnerRef.current){
      ro=new ResizeObserver(()=>{measureStage()})
      ro.observe(listInnerRef.current)
    }
    return()=>{
      cancelAnimationFrame(raf)
      window.removeEventListener('resize',onResize)
      ro?.disconnect()
    }
  },[tab,rowPager.visibleRows.length,debouncedSearch,canEdit,busy,listZoom])

  useEffect(()=>{
    if(tab!=='list')return
    const el=listScrollRef.current
    if(!el)return
    let startDist=0
    let startZoom=1
    const touchDist=(t:TouchList)=>{
      const dx=t[0].clientX-t[1].clientX
      const dy=t[0].clientY-t[1].clientY
      return Math.hypot(dx,dy)
    }
    const onTouchStart=(e:TouchEvent)=>{
      if(e.touches.length===2){
        startDist=touchDist(e.touches)
        startZoom=listZoomRef.current
      }
    }
    const onTouchMove=(e:TouchEvent)=>{
      if(e.touches.length===2&&startDist>0){
        e.preventDefault()
        setListZoom(clampOrgZoom(startZoom*(touchDist(e.touches)/startDist)))
      }
    }
    const onTouchEnd=()=>{startDist=0}
    const onWheel=(e:WheelEvent)=>{
      if(!e.ctrlKey&&!e.metaKey)return
      e.preventDefault()
      const delta=e.deltaY<0?0.08:-0.08
      setListZoom(clampOrgZoom(listZoomRef.current+delta))
    }
    el.addEventListener('touchstart',onTouchStart,{passive:true})
    el.addEventListener('touchmove',onTouchMove,{passive:false})
    el.addEventListener('touchend',onTouchEnd,{passive:true})
    el.addEventListener('touchcancel',onTouchEnd,{passive:true})
    el.addEventListener('wheel',onWheel,{passive:false})
    return()=>{
      el.removeEventListener('touchstart',onTouchStart)
      el.removeEventListener('touchmove',onTouchMove)
      el.removeEventListener('touchend',onTouchEnd)
      el.removeEventListener('touchcancel',onTouchEnd)
      el.removeEventListener('wheel',onWheel)
    }
  },[tab,rows.length])

  function startEditHierarchy(emp:Employee){
    setEditing(emp)
    setEditJobTitle(emp.jobTitle)
    setEditSupervisorName(emp.supervisorName)
    setEditSupervisorNik(emp.supervisorEmployeeId)
    setSupSuggestOpen(false)
    setEditError('')
  }

  function handleManualSupervisorNameChange(value:string){
    setEditSupervisorName(value)
    setSupSuggestOpen(true)
    setEditError('')
    // Unlink previous employee NIK if user edits the text to a different name.
    if(editSupervisorNik){
      const currentLinked=rows.find(r=>r.employeeId.trim().toUpperCase()===editSupervisorNik.trim().toUpperCase())
      if(currentLinked&&currentLinked.fullName.trim().toLowerCase()!==value.trim().toLowerCase()){
        setEditSupervisorNik('')
      }
    }
  }

  function pickSuggestedSupervisor(emp:Employee){
    setEditSupervisorName(emp.fullName)
    setEditSupervisorNik(emp.employeeId)
    setSupSuggestOpen(false)
    setEditError('')
  }

  async function saveHierarchy(){
    if(!editing||!firestoreDb||!canEdit)return
    const resolved=resolveManualSupervisorAssignment(rows,editing.id,editSupervisorName,editSupervisorNik)
    if(!resolved.ok){setEditError(resolved.reason);return}
    const cleanJob=editJobTitle.trim()
    const nextSupNik=resolved.supervisorEmployeeId
    const nextSupName=resolved.supervisorName
    if(cleanJob===editing.jobTitle&&nextSupNik===editing.supervisorEmployeeId&&nextSupName===editing.supervisorName){
      setEditError('Belum ada perubahan jabatan atau atasan langsung.')
      return
    }
    const actorUid=firebaseAuth?.currentUser?.uid||user.firebaseUid||''
    const actorName=user.username||user.fullName
    setSavingOrg(true);setEditError('')
    try{
      const batch=writeBatch(firestoreDb)
      batch.update(doc(firestoreDb,'master_employees',editing.id),{
        jobTitle:cleanJob,
        supervisorEmployeeId:nextSupNik,
        supervisorName:nextSupName,
        updatedByUid:actorUid,
        updatedBy:user.username,
        updatedAt:serverTimestamp(),
      })
      batch.set(doc(collection(firestoreDb,'employee_org_audit')),{
        employeeDocId:editing.id,
        employeeId:editing.employeeId,
        employeeName:editing.fullName,
        actorUid,
        actorName,
        beforeJobTitle:editing.jobTitle,
        afterJobTitle:cleanJob,
        beforeSupervisorEmployeeId:editing.supervisorEmployeeId,
        afterSupervisorEmployeeId:nextSupNik,
        beforeSupervisorName:editing.supervisorName,
        afterSupervisorName:nextSupName,
        createdAt:serverTimestamp(),
      })
      await batch.commit()
      await bumpMasterCollectionVersion('master_employees',firestoreDb)
      setEditing(null)
      setMessage(`Struktur pelaporan ${editing.fullName} berhasil diperbarui dan tercatat di Riwayat.`)
      await load(true)
    }catch(e){
      setEditError(e instanceof Error?e.message:'Gagal menyimpan jabatan/atasan langsung.')
    }finally{setSavingOrg(false)}
  }

  async function verifyServerEmployeeEditPermission(actorUid:string){
    if(!firestoreDb)throw new Error('Firebase belum siap.')
    const profileSnap=await getUserProfileDoc(actorUid,{db:firestoreDb,source:'server'})
    const pData=profileSnap.exists()?profileSnap.data():null
    const status=String(pData?.status||'')
    const serverRole=String(pData?.role||'')
    if(!pData||pData.active!==true||!['approved','APPROVED'].includes(status)){
      throw new Error('Akun tidak aktif atau belum disetujui di server.')
    }
    if(serverRole==='owner')return String(pData.username||user.username||'')
    if(!['asisten','admin','manager'].includes(serverRole)){
      throw new Error('Peran Anda tidak diizinkan memperbarui Master Karyawan di server.')
    }
    const roleSnap=await getDocFromServer(doc(firestoreDb,'role_access',serverRole))
    const perms=(roleSnap.exists()&&roleSnap.data()?.permissions&&typeof roleSnap.data().permissions==='object')
      ?roleSnap.data().permissions as Record<string,string>:{}
    if(perms.data_master_employees!=='edit'){
      throw new Error('Izin Edit Master Karyawan untuk peran Anda tidak aktif di server.')
    }
    return String(pData.username||user.username||'')
  }

  async function importEmployeesFromExcel(importedRows:Array<Record<string,unknown>>){
    if(!canEdit)throw new Error('Hak akses Edit Master Karyawan belum diberikan.')
    if(!firestoreDb||!firebaseAuth?.currentUser)throw new Error('Firebase belum siap.')
    const actorUid=firebaseAuth.currentUser.uid
    const actorUsername=await verifyServerEmployeeEditPermission(actorUid)
    const snap=await getDocsFromServer(collection(firestoreDb,'master_employees'))
    const existingList:ExistingEmployeeRecord[]=snap.docs.map(x=>{const d=x.data();return{
      id:x.id,employeeId:txt(d.employeeId),fullName:txt(d.fullName),jobTitle:txt(d.jobTitle),
      unitCode:txt(d.unitCode),reserveStatus:txt(d.sourceReserveStatus),
      front:txt(d.front),shift:txt(d.shift),
      supervisorEmployeeId:txt(d.supervisorEmployeeId),supervisorName:txt(d.supervisorName),
    }})
    // Pass 1 & Pass 2 via unified planner: Impor Balik Excel khusus memperbarui karyawan eksisting.
    const plan=planEmployeeImport(
      importedRows.map((item,idx)=>({
        rowNumber:typeof item.rowNumber==='number'?item.rowNumber:idx+2,
        employeeId:item.employeeId,
        fullName:item.fullName,
        jobTitle:item.jobTitle,
        supervisorEmployeeId:item.supervisorEmployeeId,
        supervisorName:item.supervisorName,
        unitCode:item.unitCode,
        front:item.front,
        shift:item.shift,
        reserveStatus:item.reserveStatus,
      })),
      existingList,
      'update_existing',
    )
    let applied=0
    for(let i=0;i<plan.toWrite.length;i+=70){
      const chunk=plan.toWrite.slice(i,i+70)
      const batch=writeBatch(firestoreDb)
      for(const candidate of chunk){
        const ref=doc(firestoreDb,'master_employees',candidate.docId)
        batch.update(ref,{
          employeeId:candidate.employeeId,fullName:candidate.fullName,jobTitle:candidate.jobTitle,
          supervisorEmployeeId:candidate.supervisorEmployeeId,supervisorName:candidate.supervisorName,
          front:candidate.front,shift:candidate.shift,unitCode:candidate.unitCode,
          ...(candidate.reserveStatus?{sourceReserveStatus:candidate.reserveStatus}:{}),
          incomplete:candidate.incomplete,needsReview:candidate.needsReview,
          updatedByUid:actorUid,updatedBy:actorUsername,updatedAt:serverTimestamp(),
        })
      }
      await batch.commit()
      applied+=chunk.length
    }
    if(applied>0)await bumpMasterCollectionVersion('master_employees',firestoreDb)
    await load(true)
    const rejectedItems=plan.rejected.map(r=>({
      rowNumber:r.rowNumber,
      identifier:[r.nik,r.fullName].filter(Boolean).join(' · ')||'—',
      reason:r.reason,
    }))
    return {
      applied,
      skipped:rejectedItems.length,
      totalRead:plan.totalRead,
      incompleteCount:plan.incompleteCount,
      rejectedItems,
      message:`Impor Balik Excel selesai — Terbaca: ${plan.totalRead}, Diperbarui: ${applied}, Ditolak: ${rejectedItems.length}${plan.incompleteCount?` (${plan.incompleteCount} belum lengkap tetap tersimpan)`:''}.`,
    }
  }

  if(!canViewAccess(user,'data_master_employees'))return <p>Anda belum memiliki akses Master Karyawan.</p>
  return <section className="master-employee-workspace">
    <PlanOfflineBanner />
    <div className="section-head emp-workspace-head">
      <div><div className="eyebrow">DATA UnM / MASTER KARYAWAN</div><h2>Master Karyawan &amp; Struktur Organisasi</h2>
        <p className="muted">Identitas, jabatan, atasan langsung, Front, Shift, dan bagan organisasi pelaporan.</p></div>
      <div className="row-actions">
        <ExcelExportMenu
          schema={SCHEMA_MASTER_KARYAWAN}
          allRows={rows as unknown as Array<Record<string,unknown>>}
          filteredRows={filtered as unknown as Array<Record<string,unknown>>}
          user={user}
          importHint="Khusus memperbarui data karyawan yang sudah terdaftar berdasarkan NIK (validasi atasan dua tahap). NIK yang belum terdaftar akan ditolak — gunakan tombol 'Import Karyawan' untuk menambah karyawan baru."
          onStatus={setMessage}
          onImportRows={canEdit?importEmployeesFromExcel:undefined}
        />
        <button type="button" disabled={busy} onClick={()=>void load()}>↻ Refresh</button>
        {canEdit&&<button type="button" onClick={()=>setShowImport(v=>!v)}>{showImport?'Tutup Import':'Import Karyawan'}</button>}
      </div>
    </div>

    <PageTabs<Tab>
      ariaLabel="Tab Master Karyawan"
      value={tab}
      onChange={setTab}
      options={[
        {value:'list',label:'Daftar Karyawan',badge:rows.length},
        {value:'orgchart',label:'Bagan Organisasi',badge:orgRoots.length},
        {value:'coord',label:'Garis Koordinasi',badge:coordPairs.length},
      ]}
    />

    {message&&<p className="alert" role="status">{message}</p>}
    {canEdit&&showImport&&<MasterResourceImportPanel user={user} kind="employee" onImported={()=>void load()}/>}

    {editing&&<div className="panel form-stack" style={{marginBottom:12}}>
      <h3>Atur Jabatan &amp; Atasan Langsung — {editing.fullName}</h3>
      <label>Jabatan
        <input value={editJobTitle} onChange={e=>setEditJobTitle(e.target.value)} placeholder="Contoh: Mandor Spraying / Asisten Lapangan"/>
      </label>
      <div style={{display:'grid',gap:5}}>
        <label htmlFor="emp-edit-supervisor-name">Atasan Langsung (ketik manual atau pilih dari daftar)</label>
        <div className="lg-wrap" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node|null))setSupSuggestOpen(false)}}>
          <div className="ss-input-box">
            <input
              id="emp-edit-supervisor-name"
              autoComplete="off"
              value={editSupervisorName}
              onFocus={()=>setSupSuggestOpen(true)}
              onChange={e=>handleManualSupervisorNameChange(e.target.value)}
              placeholder="Ketik nama atasan (boleh di luar daftar karyawan) atau pilih saran…"
            />
            {(editSupervisorName||editSupervisorNik)&&<button
              type="button"
              className="ss-clear"
              aria-label="Kosongkan atasan langsung"
              onMouseDown={e=>e.preventDefault()}
              onClick={()=>{setEditSupervisorName('');setEditSupervisorNik('');setSupSuggestOpen(false);setEditError('')}}
            >×</button>}
          </div>
          {supSuggestOpen&&<div className="lg-menu" role="listbox">
            <div className="lg-menu-head">
              <span>Saran Karyawan Terdaftar</span>
              <span>{supervisorSuggestions.length} cocok</span>
            </div>
            {supervisorSuggestions.length
              ?supervisorSuggestions.map(r=><button
                key={r.id}
                type="button"
                className={'lg-opt'+(editSupervisorNik&&r.employeeId===editSupervisorNik?' selected':'')}
                onMouseDown={e=>e.preventDefault()}
                onClick={()=>pickSuggestedSupervisor(r)}
              >
                <span>{r.fullName}{r.employeeId?` (${r.employeeId})`:''}{r.jobTitle?` — ${r.jobTitle}`:''}</span>
                <span className="lg-opt-pick">Pilih</span>
              </button>)
              :<div className="lg-empty">
                {editSupervisorName.trim()
                  ?<>Nama &ldquo;{editSupervisorName.trim()}&rdquo; tidak ada di daftar karyawan — tetap bisa disimpan sebagai atasan manual.</>
                  :'Belum ada karyawan lain di daftar. Anda tetap bisa mengetik nama atasan secara manual.'}
              </div>}
          </div>}
        </div>
        <small className="muted">
          {matchedSupervisorEmp
            ?`Terhubung ke karyawan terdaftar: ${matchedSupervisorEmp.fullName}${matchedSupervisorEmp.employeeId?` (${matchedSupervisorEmp.employeeId})`:''}${matchedSupervisorEmp.jobTitle?` — ${matchedSupervisorEmp.jobTitle}`:''}.`
            :editSupervisorName.trim()
              ?'Mode input manual: nama atasan di luar daftar karyawan terdaftar akan disimpan apa adanya.'
              :'Kosongkan jika pimpinan puncak atau belum ditentukan.'}
        </small>
      </div>
      <label>NIK Atasan Langsung (Opsional · angka 0–9)
        <input
          inputMode="numeric"
          value={editSupervisorNik}
          onChange={e=>{setEditSupervisorNik(e.target.value);setEditError('')}}
          placeholder="Opsional — otomatis terisi bila pilih dari daftar, atau kosongkan untuk atasan eksternal"
        />
      </label>
      {editError&&<div className="alert danger" role="alert">{editError}</div>}
      <div className="row-actions">
        <button type="button" className="primary" disabled={savingOrg} onClick={()=>void saveHierarchy()}>{savingOrg?'Menyimpan…':'Simpan Struktur'}</button>
        <button type="button" disabled={savingOrg} onClick={()=>setEditing(null)}>Batal</button>
      </div>
    </div>}

    {tab==='coord'?<div className="form-stack" style={{marginTop:12}}>
      <div className="panel form-stack">
        <div className="section-head">
          <div>
            <h3>Pengaturan Garis Koordinasi Antar Jabatan</h3>
            <p className="muted">Hubungkan dua jabatan dengan garis koordinasi (putus-putus), misalnya <strong>Manager ↔ KTU</strong>.</p>
          </div>
          <button type="button" onClick={()=>setTab('orgchart')}>Lihat di Bagan Organisasi →</button>
        </div>
        <div className="form-grid">
          <label>Jabatan Pertama
            <select value={coordFromRole} onChange={e=>setCoordFromRole(e.target.value)}>
              <option value="">— Pilih Jabatan Pertama —</option>
              {roleOptions.map(role=><option key={`from-${role}`} value={role}>{role}</option>)}
            </select>
          </label>
          <label>Jabatan Kedua (Rekan Koordinasi)
            <select value={coordToRole} onChange={e=>setCoordToRole(e.target.value)}>
              <option value="">— Pilih Jabatan Kedua —</option>
              {roleOptions.map(role=><option key={`to-${role}`} value={role}>{role}</option>)}
            </select>
          </label>
          <label>Keterangan Koordinasi (Opsional)
            <input value={coordNote} onChange={e=>setCoordNote(e.target.value)} placeholder="Contoh: Koordinasi Administrasi & BKM"/>
          </label>
        </div>
        <div className="row-actions">
          <button type="button" className="primary" onClick={addCoordPair}>+ Tambah Garis Koordinasi</button>
        </div>
      </div>
      <div className="panel">
        <div className="section-head"><h3>Daftar Garis Koordinasi Aktif</h3><span className="badge">{coordPairs.length} pasangan</span></div>
        <div className="table-wrap">
          <table><thead><tr><th>Jabatan Pertama</th><th>Hubungan</th><th>Jabatan Kedua</th><th>Keterangan</th><th>Aksi</th></tr></thead>
            <tbody>
              {coordPairs.map(pair=><tr key={pair.id}>
                <td><strong>{pair.fromRole}</strong></td>
                <td><span className="org-line-dash"/> <span className="badge">Koordinasi</span></td>
                <td><strong>{pair.toRole}</strong></td>
                <td>{pair.note||'—'}</td>
                <td><button type="button" onClick={()=>removeCoordPair(pair.id)}>Hapus</button></td>
              </tr>)}
              {!coordPairs.length&&<tr><td colSpan={5} className="empty">Belum ada garis koordinasi antar jabatan yang diatur.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>:tab==='orgchart'?(()=>{
      const dockedMap=new Map<string,OrgTreeNode[]>()
      const skipRootIds=new Set<string>()
      orgRoots.forEach(root=>{
        if(!root.children.length)return
        orgRoots.forEach(other=>{
          if(other.employee.id===root.employee.id||skipRootIds.has(other.employee.id)||other.children.length>0)return
          const paired=coordPairs.some(cp=>
            (cp.fromRole.toLowerCase()===root.employee.jobTitle.trim().toLowerCase()&&cp.toRole.toLowerCase()===other.employee.jobTitle.trim().toLowerCase())||
            (cp.toRole.toLowerCase()===root.employee.jobTitle.trim().toLowerCase()&&cp.fromRole.toLowerCase()===other.employee.jobTitle.trim().toLowerCase())
          )
          if(paired){
            const list=dockedMap.get(root.employee.id)||[]
            list.push(other)
            dockedMap.set(root.employee.id,list)
            skipRootIds.add(other.employee.id)
          }
        })
      })
      const visibleRoots=orgRoots.filter(r=>!skipRootIds.has(r.employee.id))
      return <div className="org-board" style={{marginTop:12}}>
        <div className="section-head" style={{position:'relative',zIndex:2,marginBottom:8}}>
          <span className="badge">Otomatis dari Master Karyawan ({rows.length} personel)</span>
          <div className="row-actions">
            <button type="button" onClick={()=>setTab('coord')}>⚙ Atur Garis Koordinasi ({coordPairs.length})</button>
            <button type="button" onClick={()=>setOrgGroupLeaves(v=>!v)}>{orgGroupLeaves?'Mode: Kelompokkan Tim':'Mode: Kartu Per Orang'}</button>
          </div>
        </div>
        <div className="org-board-header">
          <div className="org-board-kicker">STRUKTUR ORGANISASI</div>
          <h3 className="org-board-title">UNIT &amp; MANPOWER · MASTER KARYAWAN</h3>
          <div className="org-board-sub">Klik kartu karyawan mana saja untuk mengubah jabatan atau atasan langsung secara real-time.</div>
        </div>
        {busy&&<p className="muted" style={{textAlign:'center'}}>Memuat bagan organisasi…</p>}
        {!busy&&!visibleRoots.length&&<p className="muted" style={{textAlign:'center'}}>Belum ada data karyawan untuk ditampilkan.</p>}
        {visibleRoots.length>0&&<>
          <div className="org-zoom-toolbar">
            <div className="org-zoom-bar" role="group" aria-label="Kontrol zoom bagan organisasi">
              <button
                type="button"
                className="org-zoom-btn"
                aria-label="Zoom out bagan"
                title="Perkecil bagan"
                disabled={orgZoom<=ORG_ZOOM_MIN}
                onClick={()=>setOrgZoom(v=>stepOrgZoom(v,-1))}
              >−</button>
              <button
                type="button"
                className="org-zoom-readout"
                aria-label="Reset zoom ke 100%"
                title="Klik untuk reset ke 100%"
                onClick={()=>setOrgZoom(1)}
              >{Math.round(orgZoom*100)}%</button>
              <button
                type="button"
                className="org-zoom-btn"
                aria-label="Zoom in bagan"
                title="Perbesar bagan"
                disabled={orgZoom>=ORG_ZOOM_MAX}
                onClick={()=>setOrgZoom(v=>stepOrgZoom(v,1))}
              >+</button>
              <button
                type="button"
                className="org-zoom-fit-btn"
                aria-label="Sesuaikan lebar layar"
                title="Sesuaikan seluruh bagan dengan lebar layar"
                onClick={fitOrgToViewport}
              >Pas</button>
            </div>
            <span className="org-zoom-hint">Cubiti 2 jari di HP atau Ctrl + scroll di desktop untuk zoom</span>
          </div>
          <div className="org-canvas-scroll" ref={orgScrollRef}>
            <div
              className="org-zoom-stage"
              style={orgStageSize?{width:Math.ceil(orgStageSize.w*orgZoom),height:Math.ceil(orgStageSize.h*orgZoom)}:undefined}
            >
              <div
                className={'org-canvas-inner'+(orgStageSize?' is-scaled':'')}
                ref={orgInnerRef}
                style={{transform:`scale(${orgZoom})`,transformOrigin:'top left'}}
              >
                <svg className="org-coord-svg" ref={orgSvgRef}/>
                <ul className="org-tree-ul">
                  {visibleRoots.map(root=><OrgBranch key={root.employee.id} node={root} coordPairs={coordPairs} groupLeaves={orgGroupLeaves} canEdit={canEdit} onSelectEmployee={startEditHierarchy} dockedPeers={dockedMap.get(root.employee.id)||[]} isRoot/>)}
                </ul>
              </div>
            </div>
          </div>
        </>}
        <div className="org-legend">
          <div className="org-legend-items">
            <span><strong>KETERANGAN :</strong></span>
            <span><span className="org-line-solid"/> Garis Komando (Atasan Langsung)</span>
            <span><span className="org-line-dash"/> Garis Koordinasi Antar Jabatan ({coordPairs.length?coordPairs.map(p=>`${p.fromRole} ↔ ${p.toRole}`).join(' · '):'Belum diatur'})</span>
          </div>
        </div>
      </div>
    })():(()=>{
      const missingNikCount=rows.filter(x=>!x.employeeId).length
      const cadanganCount=rows.filter(x=>x.reserveStatus.toUpperCase()==='CADANGAN').length
      const reviewCount=rows.filter(x=>x.needsReview).length
      const kpis=[
        {label:'Total Karyawan',value:rows.length,warn:false},
        {label:'Employee ID Kosong',value:missingNikCount,warn:missingNikCount>0},
        {label:'Status Cadangan',value:cadanganCount,warn:false},
        {label:'Perlu Review',value:reviewCount,warn:reviewCount>0},
      ]
      return <div className="panel emp-list-panel">
        <div className="emp-kpi-strip">
          {kpis.map(x=><div key={x.label} className={'emp-kpi-card'+(x.warn?' is-warn':'')}>
            <span className="emp-kpi-label">{x.label}</span>
            <strong className="emp-kpi-value">{x.value}</strong>
          </div>)}
        </div>
        <div className="emp-list-toolbar">
          <div className="emp-search-field">
            <label htmlFor="emp-smart-search" className="emp-search-label">Cari karyawan</label>
            <div className="lg-wrap" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node|null))setSearchOpen(false)}}>
              <div className="ss-input-box">
                <input id="emp-smart-search" autoComplete="off" value={search} onFocus={()=>setSearchOpen(true)} onChange={e=>{setSearch(e.target.value);setSearchOpen(true)}} placeholder="Cari NIK / nama / jabatan / unit / Front / Shift / atasan…"/>
                {search&&<button type="button" className="ss-clear" aria-label="Bersihkan pencarian" onMouseDown={e=>e.preventDefault()} onClick={()=>{setSearch('');setSearchOpen(false)}}>×</button>}
              </div>
              {searchOpen&&<div className="lg-menu" role="listbox">
                <div className="lg-menu-head"><span>Pilihan SmartSearch Karyawan</span><span>{smartSuggestions.length} cocok</span></div>
                {smartSuggestions.length?smartSuggestions.map(item=><button key={item} type="button" className={'lg-opt'+(item.toLowerCase()===search.trim().toLowerCase()?' selected':'')} onMouseDown={e=>e.preventDefault()} onClick={()=>{setSearch(item);setSearchOpen(false)}}><span>{item}</span><span className="lg-opt-pick">Pilih</span></button>):<div className="lg-empty">Tidak ada pilihan yang cocok dengan &ldquo;{search}&rdquo;.</div>}
              </div>}
            </div>
          </div>
          <div className="emp-zoom-wrap">
            <div className="org-zoom-bar emp-zoom-bar" role="group" aria-label="Kontrol zoom daftar karyawan">
              <button
                type="button"
                className="org-zoom-btn"
                aria-label="Zoom out daftar karyawan"
                title="Perkecil tabel karyawan"
                disabled={listZoom<=ORG_ZOOM_MIN}
                onClick={()=>setListZoom(v=>stepOrgZoom(v,-1))}
              >−</button>
              <button
                type="button"
                className="org-zoom-readout"
                aria-label="Reset zoom daftar karyawan ke 100%"
                title="Klik untuk reset ke 100%"
                onClick={()=>setListZoom(1)}
              >{Math.round(listZoom*100)}%</button>
              <button
                type="button"
                className="org-zoom-btn"
                aria-label="Zoom in daftar karyawan"
                title="Perbesar tabel karyawan"
                disabled={listZoom>=ORG_ZOOM_MAX}
                onClick={()=>setListZoom(v=>stepOrgZoom(v,1))}
              >+</button>
              <button
                type="button"
                className="org-zoom-fit-btn"
                aria-label="Sesuaikan lebar tabel karyawan"
                title="Sesuaikan seluruh kolom tabel dengan lebar layar"
                onClick={fitListToViewport}
              >Pas</button>
            </div>
            <span className="emp-zoom-meta">{filtered.length}/{rows.length}</span>
            <span className="emp-zoom-hint">Cubiti 2 jari / Ctrl+scroll</span>
          </div>
        </div>
        <div className="table-wrap emp-table-scroll" ref={listScrollRef}>
          <div
            className="emp-table-zoom-stage"
            style={isListScaled&&listStageSize?{width:Math.ceil(listStageSize.w*listZoom),height:Math.ceil(listStageSize.h*listZoom)}:undefined}
          >
            <div
              className={'emp-table-zoom-inner'+(isListScaled?' is-scaled':'')}
              ref={listInnerRef}
              style={isListScaled?{transform:`scale(${listZoom})`,transformOrigin:'top left',minWidth:listViewportW>0?listViewportW:undefined}:undefined}
            >
              <table className="emp-list-table"><thead><tr>
                <th className="emp-col-nik">Employee ID</th>
                <th className="emp-col-name">Nama</th>
                <th className="emp-col-role">Jabatan</th>
                <th className="emp-col-sup">Atasan Langsung</th>
                <th className="emp-col-code">Unit Code</th>
                <th className="emp-col-code">Front</th>
                <th className="emp-col-shift">Shift</th>
                <th className="emp-col-status">Status</th>
                {canEdit&&<th className="emp-col-action">Aksi</th>}
              </tr></thead>
                <tbody>{busy&&!rows.length?<TableSkeletonRows columns={canEdit?9:8} label="Memuat Master Karyawan…"/>:rowPager.visibleRows.map(x=>{
                  const statusTone=x.reserveStatus?'active':x.needsReview?'warn':'muted'
                  const statusLabel=x.reserveStatus||(x.needsReview?'Perlu Review':'Belum ditentukan')
                  return <tr key={x.id}>
                    <td className="emp-col-nik">{x.employeeId||<span className="emp-nik-empty">Belum ada</span>}</td>
                    <td className="emp-col-name"><strong>{x.fullName}</strong></td>
                    <td className="emp-col-role">{x.jobTitle||'—'}</td>
                    <td className="emp-col-sup">{x.supervisorName?(x.supervisorEmployeeId?`${x.supervisorName} (${x.supervisorEmployeeId})`:x.supervisorName):(x.supervisorEmployeeId||'—')}</td>
                    <td className="emp-col-code">{x.unitCode||'—'}</td>
                    <td className="emp-col-code">{x.front||x.frontRaw||'—'}</td>
                    <td className="emp-col-shift">{x.shift||x.shiftRaw||'—'}</td>
                    <td className="emp-col-status"><span className={`emp-status-chip is-${statusTone}`}>{statusLabel}</span></td>
                    {canEdit&&<td className="emp-col-action"><button type="button" className="emp-row-action-btn" onClick={()=>startEditHierarchy(x)}>Atur Atasan</button></td>}
                  </tr>
                })}</tbody>
              </table>
            </div>
          </div>
        </div>
        {!filtered.length&&!busy&&<p className="muted">{rows.length?'Tidak ada karyawan yang cocok.':'Belum ada data karyawan. Gunakan Import Karyawan untuk membaca Sheet1.'}</p>}
        <TablePaginationFooter visibleCount={rowPager.visibleCount} totalCount={rowPager.totalCount} hasMore={rowPager.hasMore} loading={busy} itemLabel="karyawan" onLoadMore={rowPager.loadMore}/>
      </div>
    })()}
  </section>
}