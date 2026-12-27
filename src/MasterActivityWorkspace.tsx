import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { doc, serverTimestamp, writeBatch } from 'firebase/firestore'
import * as XLSX from 'xlsx'
import MasterActivityImportPanel from './MasterActivityImportPanel'
import MasterActivityListPanel from './MasterActivityListPanel'
import MasterActivityManagePanel from './MasterActivityManagePanel'
import MasterOperationalResourcePanel from './MasterOperationalResourcePanel'
import PageTabs from './components/PageTabs'
import PlanOfflineBanner from './PlanOfflineBanner'
import type { User } from './types'
import { canEditAccess, canViewAccess } from './accessControl'
import { logExcelExchangeAudit } from './excelExchange'
import { firebaseAuth, firestoreDb } from './firebase'
import {
  loadOperationalResources,
  OPERATIONAL_RESOURCE_COLLECTIONS,
  type OperationalResource,
} from './masterOperationalResources'
import { unitDocId } from './resourceMasterImport'

type Props={user:User}
type View='list'|'manage'|'resource'|'import'
type ExportImportTarget='activity'|'unit'|'unit_number'
type PreviewStatus='CREATE'|'UPDATE'|'SKIP'|'WARNING'
type ResourcePreviewRow={
  status:PreviewStatus
  name:string
  secondary:string
  active:boolean
  note:string
  existingId?:string
}

function normalizeKey(v:unknown){
  return String(v??'').trim().toLowerCase().replace(/\s+/g,' ')
}
function slugDocId(v:string){
  const s=v.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'')
  return s.slice(0,80)
}
function canWriteOperationalUnitResource(user:User){
  if(canEditAccess(user,'data_master_activity_resources'))return true
  const role=String(user.role||'').trim().toLowerCase()
  return (role==='owner'||role==='asisten')&&canEditAccess(user,'data_unit_dispatch')
}

function ResourceExportImportPanel({
  user,
  target,
  onOpenResource,
}:{
  user:User
  target:'unit'|'unit_number'
  onOpenResource:()=>void
}){
  const [rows,setRows]=useState<OperationalResource[]>([])
  const [unitParents,setUnitParents]=useState<OperationalResource[]>([])
  const [busy,setBusy]=useState(false)
  const [message,setMessage]=useState('')
  const [preview,setPreview]=useState<ResourcePreviewRow[]>([])
  const [fileName,setFileName]=useState('')
  const [statusFilter,setStatusFilter]=useState<'ALL'|PreviewStatus>('ALL')
  const fileRef=useRef<HTMLInputElement>(null)

  const isUnit=target==='unit'
  const title=isUnit?'Jenis Unit / Equipment':'Nomor Unit'
  const collectionName=OPERATIONAL_RESOURCE_COLLECTIONS[target]
  const canWriteResource=canWriteOperationalUnitResource(user)

  const load=useCallback(async()=>{
    setBusy(true)
    try{
      const list=await loadOperationalResources(target,false)
      setRows(list)
      if(!isUnit){
        const parents=await loadOperationalResources('unit',false)
        setUnitParents(parents)
      }
    }catch(err){
      setMessage(err instanceof Error?err.message:`Gagal memuat ${title}.`)
    }finally{
      setBusy(false)
    }
  },[target,isUnit,title])

  useEffect(()=>{
    setPreview([])
    setFileName('')
    setStatusFilter('ALL')
    setMessage('')
    void load()
  },[load])

  function exportExcel(){
    const header=isUnit
      ?['Jenis Unit / Equipment','Implement / Keterangan','Status']
      :['No. Unit','Jenis Unit / Equipment','Status']
    const body=rows.map(r=>isUnit
      ?[r.name,r.implement||'',r.active?'AKTIF':'NONAKTIF']
      :[r.name,r.parentUnitName||'',r.active?'AKTIF':'NONAKTIF']
    )
    const ws=XLSX.utils.aoa_to_sheet([header,...body])
    ws['!cols']=[{wch:28},{wch:28},{wch:14}]
    const wb=XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb,ws,isUnit?'Jenis Unit':'Nomor Unit')
    const outName=`${isUnit?'Master_Jenis_Unit_Equipment':'Master_Nomor_Unit'}_${new Date().toISOString().slice(0,10)}.xlsx`
    XLSX.writeFile(wb,outName)
    void logExcelExchangeAudit({
      user,
      modul:collectionName,
      jenis:'ekspor',
      berkas:outName,
      versiFormat:'v1',
      jumlahBaris:rows.length,
      jumlahGagal:0,
      status:'BERHASIL',
    })
    setMessage(`Ekspor Excel ${title} (${rows.length} data) selesai: ${outName}`)
  }

  function downloadTemplate(){
    const header=isUnit
      ?['Jenis Unit / Equipment','Implement / Keterangan','Status']
      :['No. Unit','Jenis Unit / Equipment','Status']
    const sample=isUnit
      ?[['Boom Sprayer 24m','SPRAY · 24m','AKTIF'],['Fertilizer Spreader 2T','FERTILIZER','AKTIF']]
      :[['JD-6155M-03','Boom Sprayer 24m','AKTIF'],['FRT-NH-02','Fertilizer Spreader 2T','AKTIF']]
    const ws=XLSX.utils.aoa_to_sheet([header,...sample])
    ws['!cols']=[{wch:28},{wch:28},{wch:14}]
    const wb=XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb,ws,isUnit?'Templat Jenis Unit':'Templat Nomor Unit')
    const outName=`Templat_${isUnit?'Jenis_Unit_Equipment':'Nomor_Unit'}_v1.xlsx`
    XLSX.writeFile(wb,outName)
    setMessage(`Templat Excel ${title} diunduh: ${outName}`)
  }

  async function handleFileChange(e:ChangeEvent<HTMLInputElement>){
    const file=e.target.files?.[0]
    e.target.value=''
    if(!file)return
    if(!canWriteResource){
      setMessage(`Hak akses Edit Master Resource (atau Unit Dispatch untuk Owner/Asisten) diperlukan untuk mengimpor ${title}.`)
      return
    }
    setBusy(true)
    setMessage('')
    try{
      const buf=await file.arrayBuffer()
      const wb=XLSX.read(buf,{type:'array'})
      const firstSheet=wb.SheetNames[0]
      if(!firstSheet)throw new Error('Sheet Excel kosong.')
      const raw=XLSX.utils.sheet_to_json<Record<string,unknown>>(wb.Sheets[firstSheet],{defval:''})
      const existingByName=new Map(rows.map(r=>[normalizeKey(r.name),r]))
      const existingByPair=new Map(rows.map(r=>[`${normalizeKey(r.parentUnitName)}|${normalizeKey(r.name)}`,r]))
      const parentByName=new Map(unitParents.map(p=>[normalizeKey(p.name),p]))
      const seenInFile=new Set<string>()
      const nextPreview:ResourcePreviewRow[]=[]

      for(const item of raw){
        const entries=Object.entries(item)
        const pick=(re:RegExp)=>String(entries.find(([k])=>re.test(k))?.[1]??'').trim()
        const name=isUnit
          ?pick(/jenis|equipment|unit|nama/i)
          :pick(/no\.?\s*unit|nomor|kode|code|nama/i)
        const secondary=isUnit
          ?pick(/implement|keterangan|spec|spesifikasi|tipe/i)
          :pick(/jenis|equipment|induk|parent/i)
        const statusRaw=pick(/status|aktif/i).toUpperCase()
        const active=statusRaw?!(statusRaw==='NONAKTIF'||statusRaw==='INACTIVE'||statusRaw==='FALSE'||statusRaw==='0'):true

        if(!name)continue
        const key=isUnit?normalizeKey(name):`${normalizeKey(secondary)}|${normalizeKey(name)}`
        if(seenInFile.has(key)){
          nextPreview.push({status:'WARNING',name,secondary,active,note:'Duplikat di dalam file Excel yang sama.'})
          continue
        }
        seenInFile.add(key)

        const existing=isUnit
          ?existingByName.get(normalizeKey(name))
          :(existingByPair.get(key)||existingByName.get(normalizeKey(name)))
        if(!isUnit&&secondary&&!parentByName.has(normalizeKey(secondary))){
          nextPreview.push({status:'WARNING',name,secondary,active,existingId:existing?.id,note:`Jenis Unit "${secondary}" belum terdaftar di Master Jenis Unit.`})
          continue
        }
        if(!existing){
          nextPreview.push({status:'CREATE',name,secondary,active,note:`Data ${title} baru siap ditambahkan.`})
        }else{
          const oldSec=isUnit?(existing.implement||''):(existing.parentUnitName||'')
          if(oldSec===secondary&&existing.active===active){
            nextPreview.push({status:'SKIP',name,secondary,active,existingId:existing.id,note:'Identik dengan data aktif di server.'})
          }else{
            nextPreview.push({status:'UPDATE',name,secondary,active,existingId:existing.id,note:`Perubahan terdeteksi (${oldSec||'-'} → ${secondary||'-'}, ${existing.active?'AKTIF':'NONAKTIF'} → ${active?'AKTIF':'NONAKTIF'}).`})
          }
        }
      }
      setFileName(file.name)
      setPreview(nextPreview)
      setStatusFilter('ALL')
      setMessage(`Preview Perubahan siap dari ${file.name}: ${nextPreview.length} baris terbaca.`)
    }catch(err){
      setMessage(err instanceof Error?err.message:'Gagal membaca file Excel.')
    }finally{
      setBusy(false)
    }
  }

  async function applyImport(){
    if(!canWriteResource){
      setMessage(`Hak akses Edit Master Resource (atau Unit Dispatch untuk Owner/Asisten) diperlukan untuk menyimpan ${title}.`)
      return
    }
    if(!firestoreDb||!firebaseAuth?.currentUser){
      setMessage('Firebase belum siap untuk menyimpan perubahan.')
      return
    }
    const actionable=preview.filter(r=>r.status==='CREATE'||r.status==='UPDATE')
    const warningCount=preview.filter(r=>r.status==='WARNING').length
    if(!actionable.length){
      setMessage('Tidak ada baris CREATE atau UPDATE yang perlu diterapkan.')
      return
    }
    setBusy(true)
    try{
      const parentByName=new Map(unitParents.map(p=>[normalizeKey(p.name),p]))
      let applied=0
      const CHUNK=400
      for(let i=0;i<actionable.length;i+=CHUNK){
        const slice=actionable.slice(i,i+CHUNK)
        const batch=writeBatch(firestoreDb)
        let batchOps=0
        for(const row of slice){
          const parent=isUnit?undefined:parentByName.get(normalizeKey(row.secondary))
          const docId=row.existingId||(isUnit
            ?slugDocId(row.name)
            :unitDocId(parent?.name||row.secondary||'unit',row.name))
          if(!docId)continue
          batch.set(doc(firestoreDb,collectionName,docId),{
            name:row.name,
            active:row.active,
            ...(isUnit
              ?{implement:row.secondary}
              :{parentUnitName:parent?.name||row.secondary,parentUnitId:parent?.id||''}),
            updatedAt:serverTimestamp(),
            updatedBy:user.username,
            source:'EXCEL_ROUNDTRIP',
          },{merge:true})
          batchOps++
          applied++
        }
        if(batchOps>0)await batch.commit()
      }
      await logExcelExchangeAudit({
        user,
        modul:collectionName,
        jenis:'impor',
        berkas:fileName||`${collectionName}.xlsx`,
        versiFormat:'v1',
        jumlahBaris:applied,
        jumlahGagal:warningCount,
        status:warningCount>0?'SEBAGIAN':'BERHASIL',
      })
      setMessage(`Import ${title} berhasil diterapkan: ${applied} data disimpan.`)
      setPreview([])
      setFileName('')
      await load()
    }catch(err){
      setMessage(err instanceof Error?err.message:`Gagal menerapkan import ${title}.`)
    }finally{
      setBusy(false)
    }
  }

  const counts=useMemo(()=>({
    CREATE:preview.filter(r=>r.status==='CREATE').length,
    UPDATE:preview.filter(r=>r.status==='UPDATE').length,
    SKIP:preview.filter(r=>r.status==='SKIP').length,
    WARNING:preview.filter(r=>r.status==='WARNING').length,
  }),[preview])
  const visiblePreview=statusFilter==='ALL'?preview:preview.filter(r=>r.status===statusFilter)

  return <>
    <div className="panel form-stack">
      <div className="section-head">
        <div>
          <div className="eyebrow">EXPORT / IMPORT KHUSUS</div>
          <h3>{title}</h3>
          <p className="muted">Ekspor data aktif, unduh templat, atau lakukan Impor Balik Excel untuk melihat Preview Perubahan sebelum disimpan.</p>
        </div>
        <div className="excel-pill-bar">
          <button type="button" className="excel-pill-btn" disabled={busy} onClick={exportExcel}>Ekspor Excel ({rows.length})</button>
          <button type="button" className="excel-pill-btn" disabled={busy} onClick={downloadTemplate}>Templat Excel</button>
          {canWriteResource&&<button type="button" className="excel-pill-btn" disabled={busy} onClick={()=>fileRef.current?.click()}>Impor Balik Excel</button>}
          <span className="excel-pill-count">{rows.length} data</span>
        </div>
      </div>
      <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" style={{display:'none'}} onChange={e=>void handleFileChange(e)}/>
      {!canWriteResource&&<div className="alert">Mode Hanya Ekspor: izin Edit Master Resource (atau Unit Dispatch untuk Owner/Asisten) dibutuhkan untuk mengimpor {title}.</div>}
      {message&&<div className="alert">{message}</div>}
      <div className="row-actions">
        {canWriteResource&&<button type="button" className="primary" disabled={busy} onClick={()=>fileRef.current?.click()}>{fileName?`Ganti File (${fileName})`:`Pilih File Excel ${title}`}</button>}
        <button type="button" disabled={busy} onClick={onOpenResource}>Lihat di Master Resource</button>
      </div>
    </div>

    {preview.length>0&&<>
      <div className="stats-grid">
        <button type="button" className="stat stat-button" onClick={()=>setStatusFilter(statusFilter==='CREATE'?'ALL':'CREATE')}><span>Create (Baru)</span><strong>{counts.CREATE}</strong></button>
        <button type="button" className="stat stat-button" onClick={()=>setStatusFilter(statusFilter==='UPDATE'?'ALL':'UPDATE')}><span>Update</span><strong>{counts.UPDATE}</strong></button>
        <button type="button" className="stat stat-button" onClick={()=>setStatusFilter(statusFilter==='SKIP'?'ALL':'SKIP')}><span>Tidak Berubah</span><strong>{counts.SKIP}</strong></button>
        <button type="button" className="stat stat-button" onClick={()=>setStatusFilter(statusFilter==='WARNING'?'ALL':'WARNING')}><span>Warning</span><strong>{counts.WARNING}</strong></button>
      </div>
      <div className="panel">
        <div className="section-head">
          <div>
            <h3>Preview Perubahan — {title}</h3>
            <p className="muted">Menampilkan {visiblePreview.length} dari {preview.length} baris ({statusFilter}).</p>
          </div>
          <div className="row-actions">
            {statusFilter!=='ALL'&&<button type="button" onClick={()=>setStatusFilter('ALL')}>Tampilkan Semua</button>}
            <button type="button" className="primary" disabled={busy||!canWriteResource||(counts.CREATE+counts.UPDATE)===0} onClick={()=>void applyImport()}>Terapkan Import ({counts.CREATE+counts.UPDATE})</button>
          </div>
        </div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Status</th><th>{isUnit?'Jenis Unit / Equipment':'No. Unit'}</th><th>{isUnit?'Implement / Keterangan':'Jenis Unit Induk'}</th><th>Status Aktif</th><th>Catatan Perubahan</th></tr></thead>
            <tbody>
              {visiblePreview.map((row,idx)=><tr key={`${row.name}-${idx}`}>
                <td><span className="badge">{row.status}</span></td>
                <td><strong>{row.name}</strong></td>
                <td>{row.secondary||'-'}</td>
                <td><span className="badge">{row.active?'AKTIF':'NONAKTIF'}</span></td>
                <td>{row.note}</td>
              </tr>)}
            </tbody>
          </table>
        </div>
      </div>
    </>}
  </>
}

export default function MasterActivityWorkspace({user}:Props){
  const[view,setView]=useState<View>('list')
  const[exportTarget,setExportTarget]=useState<ExportImportTarget>('activity')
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
        ...(allowed.import?[{value:'import' as const,label:'Export / Import'}]:[]),
      ]}
    />
    {view==='list'?<MasterActivityListPanel user={user} readOnly={!canEditAccess(user,'data_master_activity_list')}/>:view==='manage'?(canEditAccess(user,'data_master_activity_manage')?<MasterActivityManagePanel user={user}/>:<div className="panel"><div className="alert">Mode Hanya Lihat: Kelola Master dinonaktifkan.</div></div>):view==='resource'?(canEditAccess(user,'data_master_activity_resources')?<MasterOperationalResourcePanel user={user}/>:<div className="panel"><div className="alert">Mode Hanya Lihat: Master Resource dinonaktifkan.</div></div>):(canEditAccess(user,'data_master_activity_import')?<>
      <div className="mam-sub-tabs mam-export-tabs" role="tablist" aria-label="Pilih target Export atau Import">
        <button type="button" className={'mam-sub-tab'+(exportTarget==='activity'?' is-active':'')} onClick={()=>setExportTarget('activity')}>Master Activity</button>
        <button type="button" className={'mam-sub-tab'+(exportTarget==='unit'?' is-active':'')} onClick={()=>setExportTarget('unit')}>Jenis Unit / Equipment</button>
        <button type="button" className={'mam-sub-tab'+(exportTarget==='unit_number'?' is-active':'')} onClick={()=>setExportTarget('unit_number')}>Nomor Unit</button>
      </div>
      {exportTarget==='activity'?<MasterActivityImportPanel user={user} onOpenManage={()=>setView('manage')}/>:<ResourceExportImportPanel user={user} target={exportTarget} onOpenResource={()=>setView('resource')}/>}
    </>:<div className="panel"><div className="alert">Mode Hanya Lihat: Export / Import dinonaktifkan.</div></div>)}
  </section>
}