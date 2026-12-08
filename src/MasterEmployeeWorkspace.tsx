import {useEffect,useMemo,useState} from 'react'
import {collection,doc,getDocs,getDocsFromServer,serverTimestamp,writeBatch} from 'firebase/firestore'
import {firebaseAuth,firestoreDb} from './firebase'
import {canEditAccess,canViewAccess} from './accessControl'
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
import { identityKey } from './resourceMasterImport'
import {buildOrgChartTree,validateSupervisorAssignment,type OrgTreeNode} from './orgChart'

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
type Tab='list'|'orgchart'
const txt=(value:unknown)=>String(value??'').trim()

function OrgBranch({node}:{node:OrgTreeNode}){
  const e=node.employee
  return <div className="prd-org-node">
    <div className="prd-org-node-head">
      <div>
        <strong>{e.fullName}</strong>{' '}
        <small className="muted">({e.employeeId||'Tanpa NIK'})</small>
      </div>
      <span className="badge">{e.jobTitle||'Jabatan belum diisi'}</span>
    </div>
    <div style={{fontSize:12,color:'var(--teks-lembut)',marginTop:4}}>
      {[e.front?`Front ${e.front}`:'',e.shift?`Shift ${e.shift}`:'',node.children.length?`${node.children.length} bawahan langsung`:''].filter(Boolean).join(' · ')||'—'}
    </div>
    {node.children.length>0&&<div className="prd-org-children">
      {node.children.map(child=><OrgBranch key={child.employee.id} node={child}/>)}
    </div>}
  </div>
}

export default function MasterEmployeeWorkspace({user}:{user:User}){
  const [rows,setRows]=useState<Employee[]>([]),[busy,setBusy]=useState(false),[message,setMessage]=useState('')
  const [search,setSearch]=useState(''),[showImport,setShowImport]=useState(false)
  const debouncedSearch=useDebouncedValue(search)
  const [tab,setTab]=useState<Tab>('list')
  const [editing,setEditing]=useState<Employee|null>(null)
  const [editJobTitle,setEditJobTitle]=useState('')
  const [editSupervisorNik,setEditSupervisorNik]=useState('')
  const [editError,setEditError]=useState('')
  const [savingOrg,setSavingOrg]=useState(false)

  const canEdit=canEditAccess(user,'data_master_employees')&&(user.role==='owner'||user.role==='asisten')

  async function load(){
    if(!firestoreDb)return
    setBusy(true);setMessage('')
    try{
      const snap=await getDocs(collection(firestoreDb,'master_employees'))
      setRows(snap.docs.map(x=>{const d=x.data();return{id:x.id,employeeId:txt(d.employeeId),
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

  function startEditHierarchy(emp:Employee){
    setEditing(emp)
    setEditJobTitle(emp.jobTitle)
    setEditSupervisorNik(emp.supervisorEmployeeId)
    setEditError('')
  }

  async function saveHierarchy(){
    if(!editing||!firestoreDb||!canEdit)return
    const check=validateSupervisorAssignment(rows,editing.id,editSupervisorNik)
    if(!check.ok){setEditError(check.reason);return}
    const cleanJob=editJobTitle.trim()
    const cleanNik=editSupervisorNik.trim()
    const supEmp=cleanNik?rows.find(r=>r.employeeId.trim().toUpperCase()===cleanNik.toUpperCase()):undefined
    const nextSupNik=supEmp?supEmp.employeeId:''
    const nextSupName=supEmp?supEmp.fullName:''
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
      setEditing(null)
      setMessage(`Struktur pelaporan ${editing.fullName} berhasil diperbarui dan tercatat di Riwayat.`)
      await load()
    }catch(e){
      setEditError(e instanceof Error?e.message:'Gagal menyimpan jabatan/atasan langsung.')
    }finally{setSavingOrg(false)}
  }

  async function importEmployeesFromExcel(importedRows:Array<Record<string,unknown>>){
    if(!canEdit)throw new Error('Hak akses Edit Master Karyawan belum diberikan.')
    if(!firestoreDb||!firebaseAuth?.currentUser)throw new Error('Firebase belum siap.')
    const actorUid=firebaseAuth.currentUser.uid
    const snap=await getDocsFromServer(collection(firestoreDb,'master_employees'))
    const working:Employee[]=snap.docs.map(x=>{const d=x.data();return{
      id:x.id,employeeId:txt(d.employeeId),fullName:txt(d.fullName),jobTitle:txt(d.jobTitle),
      joinDate:txt(d.joinDate),unitCode:txt(d.unitCode),reserveStatus:txt(d.sourceReserveStatus),
      implement:txt(d.implement),front:txt(d.front),frontRaw:txt(d.frontRaw),
      shift:txt(d.shift),shiftRaw:txt(d.shiftRaw),
      supervisorEmployeeId:txt(d.supervisorEmployeeId),supervisorName:txt(d.supervisorName),
      workGroup:txt(d.workGroup),needsReview:d.needsReview===true||!txt(d.employeeId),
    }})
    const existingDocIds=new Set<string>(working.map(e=>e.id))
    const byNik=new Map<string,Employee>()
    for(const e of working)if(e.employeeId)byNik.set(e.employeeId.toUpperCase(),e)
    let skipped=0
    const staged=new Map<string,Employee>()
    // Pass 1: register all imported candidates so supervisors listed later in the sheet resolve cleanly.
    for(const item of importedRows){
      const nik=txt(item.employeeId).toUpperCase()
      const fullName=txt(item.fullName)
      if(!nik||!fullName){skipped++;continue}
      const existing=byNik.get(nik)
      const docId=existing?.id||('emp-'+identityKey(nik).toLowerCase())
      const supNik=txt(item.supervisorEmployeeId).toUpperCase()
      const candidate:Employee={
        id:docId,employeeId:nik,fullName,jobTitle:txt(item.jobTitle),joinDate:existing?.joinDate||'',
        unitCode:txt(item.unitCode),reserveStatus:txt(item.reserveStatus)||existing?.reserveStatus||'',
        implement:existing?.implement||'',front:txt(item.front),frontRaw:txt(item.front),
        shift:txt(item.shift),shiftRaw:txt(item.shift),
        supervisorEmployeeId:supNik,supervisorName:txt(item.supervisorName),
        workGroup:existing?.workGroup||'',needsReview:false,
      }
      if(!existing)working.push(candidate)
      else Object.assign(existing,candidate)
      byNik.set(nik,candidate)
      staged.set(docId,candidate)
    }
    // Pass 2: block self-reference or reporting cycles among known employees, without dropping valid NIK+Nama rows whose optional supervisor is not imported yet.
    const toWrite:Employee[]=[]
    for(const candidate of staged.values()){
      if(candidate.supervisorEmployeeId){
        if(candidate.supervisorEmployeeId===candidate.employeeId){skipped++;continue}
        if(byNik.has(candidate.supervisorEmployeeId)){
          const check=validateSupervisorAssignment(working,candidate.id,candidate.supervisorEmployeeId)
          if(!check.ok){skipped++;continue}
        }
      }
      toWrite.push(candidate)
    }
    // Pass 3: commit in chunked batches complying strictly with master_employees create/update rules.
    let applied=0
    for(let i=0;i<toWrite.length;i+=70){
      const chunk=toWrite.slice(i,i+70)
      const batch=writeBatch(firestoreDb)
      for(const candidate of chunk){
        const supEmp=candidate.supervisorEmployeeId?byNik.get(candidate.supervisorEmployeeId):undefined
        const supName=supEmp?.fullName||candidate.supervisorName
        const ref=doc(firestoreDb,'master_employees',candidate.id)
        if(existingDocIds.has(candidate.id)){
          batch.update(ref,{
            employeeId:candidate.employeeId,fullName:candidate.fullName,jobTitle:candidate.jobTitle,
            supervisorEmployeeId:candidate.supervisorEmployeeId,supervisorName:supName,
            front:candidate.front,shift:candidate.shift,unitCode:candidate.unitCode,
            ...(candidate.reserveStatus?{sourceReserveStatus:candidate.reserveStatus}:{}),
            updatedByUid:actorUid,updatedBy:user.username,updatedAt:serverTimestamp(),
          })
        }else{
          batch.set(ref,{
            employeeId:candidate.employeeId,fullName:candidate.fullName,jobTitle:candidate.jobTitle,
            supervisorEmployeeId:candidate.supervisorEmployeeId,supervisorName:supName,
            front:candidate.front,frontRaw:candidate.front,shift:candidate.shift,shiftRaw:candidate.shift,
            unitCode:candidate.unitCode,sourceReserveStatus:candidate.reserveStatus,
            identityStatus:'HAS_ID',needsReview:false,active:true,importSource:'Impor Balik Excel',
            createdByUid:actorUid,createdBy:user.username,createdAt:serverTimestamp(),
            updatedByUid:actorUid,updatedBy:user.username,updatedAt:serverTimestamp(),
          })
        }
      }
      await batch.commit()
      applied+=chunk.length
    }
    await load()
    return {applied,skipped,message:`Impor Master Karyawan selesai: ${applied} diterapkan${skipped?`, ${skipped} dilewati (tidak valid/siklus atasan)`:''}.`}
  }

  if(!canViewAccess(user,'data_master_employees'))return <p>Anda belum memiliki akses Master Karyawan.</p>
  return <section className="master-employee-workspace">
    <PlanOfflineBanner />
    <div className="section-head">
      <div><div className="eyebrow">DATA UnM / MASTER KARYAWAN</div><h2>Master Karyawan &amp; Struktur Organisasi</h2>
        <p className="muted">Identitas, jabatan, atasan langsung, Front, Shift, dan bagan organisasi pelaporan.</p></div>
      <div className="row-actions">
        <ExcelExportMenu
          schema={SCHEMA_MASTER_KARYAWAN}
          allRows={rows as unknown as Array<Record<string,unknown>>}
          filteredRows={filtered as unknown as Array<Record<string,unknown>>}
          user={user}
          onStatus={setMessage}
          onImportRows={canEdit?importEmployeesFromExcel:undefined}
        />
        <button type="button" disabled={busy} onClick={()=>void load()}>↻ Refresh</button>
        <button type="button" onClick={()=>setShowImport(v=>!v)}>{showImport?'Tutup Import':'Import Karyawan'}</button>
      </div>
    </div>

    <PageTabs<Tab>
      ariaLabel="Tab Master Karyawan"
      value={tab}
      onChange={setTab}
      options={[
        {value:'list',label:'Daftar Karyawan',badge:rows.length},
        {value:'orgchart',label:'Bagan Organisasi',badge:orgRoots.length},
      ]}
    />

    {message&&<p className="alert" role="status">{message}</p>}
    {showImport&&<MasterResourceImportPanel user={user} kind="employee" onImported={()=>void load()}/>}

    {editing&&<div className="panel form-stack" style={{marginBottom:12}}>
      <h3>Atur Jabatan &amp; Atasan Langsung — {editing.fullName}</h3>
      <label>Jabatan
        <input value={editJobTitle} onChange={e=>setEditJobTitle(e.target.value)} placeholder="Contoh: Mandor Spraying / Asisten Lapangan"/>
      </label>
      <label>Atasan Langsung (NIK)
        <select value={editSupervisorNik} onChange={e=>{setEditSupervisorNik(e.target.value);setEditError('')}}>
          <option value="">— Tidak ada (Pimpinan puncak / belum ditentukan) —</option>
          {rows.filter(r=>r.id!==editing.id&&Boolean(r.employeeId)).map(r=>
            <option key={r.id} value={r.employeeId}>{r.fullName} ({r.employeeId}) — {r.jobTitle||'Tanpa jabatan'}</option>
          )}
        </select>
      </label>
      {editError&&<div className="alert danger" role="alert">{editError}</div>}
      <div className="row-actions">
        <button type="button" className="primary" disabled={savingOrg} onClick={()=>void saveHierarchy()}>{savingOrg?'Menyimpan…':'Simpan Struktur'}</button>
        <button type="button" disabled={savingOrg} onClick={()=>setEditing(null)}>Batal</button>
      </div>
    </div>}

    {tab==='orgchart'?<div className="panel" style={{marginTop:12}}>
      <div className="section-head">
        <div><h3>Bagan Organisasi Berdasarkan Jabatan</h3><p className="muted">Dibentuk otomatis dari atasan langsung (NIK/pengawas). Validasi anti-lingkaran mencegah atasan menunjuk diri sendiri atau bawahan.</p></div>
      </div>
      {busy&&<p className="muted">Memuat bagan organisasi…</p>}
      {!busy&&!orgRoots.length&&<p className="muted">Belum ada data karyawan untuk ditampilkan.</p>}
      <div className="prd-org-tree">
        {orgRoots.map(root=><OrgBranch key={root.employee.id} node={root}/>)}
      </div>
    </div>:<div className="panel" style={{marginTop:12}}>
      <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(140px,1fr))',gap:10}}>
        {[
          {label:'Total Karyawan',value:rows.length},
          {label:'Employee ID Kosong',value:rows.filter(x=>!x.employeeId).length},
          {label:'Status Cadangan',value:rows.filter(x=>x.reserveStatus.toUpperCase()==='CADANGAN').length},
          {label:'Perlu Review',value:rows.filter(x=>x.needsReview).length}
        ].map(x=><div key={x.label} style={{borderRadius:12,background:'var(--hijau-lembut)',padding:12}}><small className="muted">{x.label}</small><strong style={{display:'block',fontSize:23}}>{x.value}</strong></div>)}
      </div>
      <label style={{display:'grid',gap:5,marginTop:12}}>Cari Employee ID, nama, jabatan, unit, Front, Shift atau atasan
        <input type="search" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Cari karyawan…"/>
      </label>
      <div className="table-wrap" style={{marginTop:12,maxHeight:620,overflow:'auto'}}>
        <table><thead><tr><th>Employee ID</th><th>Nama</th><th>Jabatan</th><th>Atasan Langsung</th><th>Unit Code</th><th>Front</th><th>Shift</th><th>Status</th>{canEdit&&<th>Aksi</th>}</tr></thead>
          <tbody>{busy&&!rows.length?<TableSkeletonRows columns={canEdit?9:8} label="Memuat Master Karyawan…"/>:rowPager.visibleRows.map(x=><tr key={x.id}>
            <td>{x.employeeId||<span style={{color:'#b45309'}}>Belum ada</span>}</td><td><strong>{x.fullName}</strong></td>
            <td>{x.jobTitle||'—'}</td>
            <td>{x.supervisorName?(x.supervisorEmployeeId?`${x.supervisorName} (${x.supervisorEmployeeId})`:x.supervisorName):'—'}</td>
            <td>{x.unitCode||'—'}</td>
            <td>{x.front||x.frontRaw||'—'}</td><td>{x.shift||x.shiftRaw||'—'}</td>
            <td>{x.reserveStatus|| (x.needsReview?'Perlu Review':'Belum ditentukan')}</td>
            {canEdit&&<td><button type="button" onClick={()=>startEditHierarchy(x)}>Atur Atasan</button></td>}
          </tr>)}</tbody>
        </table>
      </div>
      {!filtered.length&&!busy&&<p className="muted">{rows.length?'Tidak ada karyawan yang cocok.':'Belum ada data karyawan. Gunakan Import Karyawan untuk membaca Sheet1.'}</p>}
      <TablePaginationFooter visibleCount={rowPager.visibleCount} totalCount={rowPager.totalCount} hasMore={rowPager.hasMore} loading={busy} itemLabel="karyawan" onLoadMore={rowPager.loadMore}/>
    </div>}
  </section>
}
