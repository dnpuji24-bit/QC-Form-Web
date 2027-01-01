import { useEffect, useMemo, useState } from 'react'
import { getUserProfileDoc } from './userRepository'
import { collection, doc, getDocs, serverTimestamp, setDoc } from 'firebase/firestore'
import { firebaseAuth, firestoreDb } from './firebase'
import type { User } from './types'
import { canEditAccess } from './accessControl'
import YinYangRefreshButton from './YinYangRefreshButton'
import ExcelExportMenu from './components/ExcelExportMenu'
import { TableSkeletonRows } from './components/TableSkeletonRows'
import { TablePaginationFooter } from './components/TablePaginationFooter'
import { useDebouncedValue } from './hooks/useDebouncedValue'
import { useProgressiveRows } from './hooks/useProgressiveRows'
import { SCHEMA_MASTER_ACTIVITY } from './excelExchange'
import { bumpMasterCollectionVersion, getCachedMasterCollection } from './masterDataCache'

type ActivityComponent={sequence:number;label:string;activeIngredient:string;dosePerHa:number;unit:string}
type ActivityRow={
  id:string;activityCode:string;description:string;activity:string;type:string;activityCategory:string
  companyScope:string;active:boolean;components:ActivityComponent[];sourceFileName:string
}
type MaterialRow={id:string;materialName:string;activeIngredient:string;unit:string;category:string;active:boolean}
type ImportLog={batchId:string;companyScope:string;sourceFileName:string;activityCreated:number;activityUpdated:number;activityUnchanged:number;materialCreated:number;materialUpdated:number;materialUnchanged:number;warnings:number;importedBy:string;importedAt:string}
type FirestoreProfile={active?:boolean;role?:string;username?:string}

function text(value:unknown){return value===null||value===undefined?'':String(value).trim()}
function numberValue(value:unknown){const parsed=Number(value||0);return Number.isFinite(parsed)?parsed:0}
function normalize(value:string){return value.trim().toLowerCase().replace(/\s+/g,' ')}
function componentFromData(value:unknown):ActivityComponent[]{
  if(!Array.isArray(value))return[]
  return value.map((item,index)=>{const row=(item&&typeof item==='object'?item:{}) as Record<string,unknown>;return{sequence:numberValue(row.sequence)||index+1,label:text(row.label),activeIngredient:text(row.activeIngredient),dosePerHa:numberValue(row.dosePerHa),unit:text(row.unit)}}).filter(item=>item.activeIngredient&&item.dosePerHa>0).sort((a,b)=>a.sequence-b.sequence)
}
function activityFromData(id:string,data:Record<string,unknown>):ActivityRow{return{id,activityCode:text(data.activityCode),description:text(data.description),activity:text(data.activity),type:text(data.type).toUpperCase(),activityCategory:text(data.activityCategory).toUpperCase(),companyScope:text(data.companyScope)||'GLOBAL',active:data.active===true,components:componentFromData(data.components),sourceFileName:text(data.sourceFileName)}}
function materialFromData(id:string,data:Record<string,unknown>):MaterialRow{return{id,materialName:text(data.materialName),activeIngredient:text(data.activeIngredient),unit:text(data.unit),category:text(data.category).toUpperCase(),active:data.active!==false}}
function timestampValue(value:unknown){if(value&&typeof value==='object'&&'toDate' in value&&typeof (value as {toDate?:unknown}).toDate==='function'){try{return((value as {toDate:()=>Date}).toDate()).toISOString()}catch{return''}}return text(value)}
function logFromData(id:string,data:Record<string,unknown>):ImportLog{return{batchId:text(data.batchId)||id,companyScope:text(data.companyScope)||'GLOBAL',sourceFileName:text(data.sourceFileName),activityCreated:numberValue(data.activityCreated),activityUpdated:numberValue(data.activityUpdated),activityUnchanged:numberValue(data.activityUnchanged),materialCreated:numberValue(data.materialCreated),materialUpdated:numberValue(data.materialUpdated),materialUnchanged:numberValue(data.materialUnchanged),warnings:numberValue(data.warnings),importedBy:text(data.importedBy),importedAt:timestampValue(data.importedAt)}}
function formatDose(value:number){return new Intl.NumberFormat('id-ID',{minimumFractionDigits:0,maximumFractionDigits:4}).format(value)}
function formatDateTime(value:string){if(!value)return'-';const date=new Date(value);return Number.isNaN(date.getTime())?value:date.toLocaleString('id-ID',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'})}
function doseKey(value:number){return String(Number(Number(value).toFixed(8)))}
function componentKey(component:ActivityComponent){return normalize(component.activeIngredient)+'|'+doseKey(component.dosePerHa)+'|'+normalize(component.unit)}
async function writerContext(appUser:User){
  const db=firestoreDb,auth=firebaseAuth
  if(!db||!auth)throw new Error('Firebase belum tersedia.')
  const current=auth.currentUser
  if(!current)throw new Error('Sesi Firebase belum aktif. Login ulang lalu coba lagi.')
  const snap=await getUserProfileDoc(current.uid,{db:db})
  if(!snap.exists())throw new Error('Profil Firebase user tidak ditemukan.')
  const profile=snap.data() as FirestoreProfile
  if(profile.active!==true)throw new Error('Profil Firebase tidak aktif.')
  if(!canEditAccess(appUser,'data_master_activity_list'))throw new Error('Hak akses Edit Daftar Activity belum diberikan.')
  return{db,username:profile.username||current.email||'unknown'}
}

export default function MasterActivityListPanel({user,readOnly=false}:{user:User;readOnly?:boolean}){
  const[activities,setActivities]=useState<ActivityRow[]>([]),[materials,setMaterials]=useState<MaterialRow[]>([]),[logs,setLogs]=useState<ImportLog[]>([])
  const[busy,setBusy]=useState(false),[message,setMessage]=useState('')
  const[query,setQuery]=useState(''),[searchOpen,setSearchOpen]=useState(false),[type,setType]=useState('ALL'),[category,setCategory]=useState('ALL'),[status,setStatus]=useState('ALL'),[scope,setScope]=useState('ALL')
  const debouncedQuery=useDebouncedValue(query)
  const[selectedId,setSelectedId]=useState(''),[editMode,setEditMode]=useState(false),[editComponents,setEditComponents]=useState<ActivityComponent[]>([])

  async function load(nextMessage='',forceRefresh=false){
    if(!firestoreDb){setMessage('Firestore belum tersedia.');return}
    setBusy(true);setMessage('Memuat Master Activity…')
    try{
      const[activityDocs,materialDocs,logSnap]=await Promise.all([
        getCachedMasterCollection('master_activities',{db:firestoreDb,forceRefresh}),
        getCachedMasterCollection('master_materials',{db:firestoreDb,forceRefresh}),
        getDocs(collection(firestoreDb,'master_activity_import_logs')),
      ])
      const nextActivities=activityDocs.map(item=>activityFromData(item.id,item.data)).sort((a,b)=>a.activity.localeCompare(b.activity)||a.description.localeCompare(b.description,undefined,{numeric:true}))
      const nextMaterials=materialDocs.map(item=>materialFromData(item.id,item.data)).sort((a,b)=>a.materialName.localeCompare(b.materialName))
      const nextLogs=logSnap.docs.map(item=>logFromData(item.id,item.data() as Record<string,unknown>)).sort((a,b)=>b.importedAt.localeCompare(a.importedAt)).slice(0,10)
      setActivities(nextActivities);setMaterials(nextMaterials);setLogs(nextLogs)
      setSelectedId(current=>current&&nextActivities.some(row=>row.id===current)?current:'')
      setEditMode(false);setEditComponents([])
      setMessage(nextMessage||`Master Activity siap: ${nextActivities.length} Activity, ${nextMaterials.length} Material.`)
    }catch(error){setMessage(error instanceof Error?error.message:'Master Activity gagal dimuat.')}finally{setBusy(false)}
  }

  useEffect(()=>{void load()},[])

  const ingredientProducts=useMemo(()=>{
    const map=new Map<string,MaterialRow[]>()
    materials.filter(item=>item.active).forEach(item=>{const key=normalize(item.activeIngredient),rows=map.get(key)||[];rows.push(item);map.set(key,rows)})
    return map
  },[materials])
  const typeOptions=useMemo(()=>[...new Set(activities.map(item=>item.type).filter(Boolean))].sort(),[activities])
  const categoryOptions=useMemo(()=>[...new Set(activities.map(item=>item.activityCategory).filter(Boolean))].sort(),[activities])
  const scopeOptions=useMemo(()=>[...new Set(activities.map(item=>item.companyScope).filter(Boolean))].sort(),[activities])
  const searchSuggestions=useMemo(()=>{
    const values=new Set<string>()
    activities.forEach(row=>{[row.activityCode,row.description,row.activity,...row.components.map(component=>component.activeIngredient)].filter(Boolean).forEach(value=>values.add(value))})
    materials.forEach(row=>{if(row.materialName)values.add(row.materialName)})
    return [...values].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true})).slice(0,400)
  },[activities,materials])

  const filtered=useMemo(()=>{
    const needle=normalize(debouncedQuery)
    return activities.filter(item=>{
      if(type!=='ALL'&&item.type!==type)return false
      if(category!=='ALL'&&item.activityCategory!==category)return false
      if(scope!=='ALL'&&item.companyScope!==scope)return false
      if(status==='ACTIVE'&&!item.active)return false
      if(status==='INACTIVE'&&item.active)return false
      if(!needle)return true
      const products=item.components.flatMap(component=>(ingredientProducts.get(normalize(component.activeIngredient))||[]).map(product=>product.materialName))
      return normalize(`${item.activityCode} ${item.description} ${item.activity} ${item.type} ${item.activityCategory} ${item.components.map(component=>component.activeIngredient).join(' ')} ${products.join(' ')}`).includes(needle)
    })
  },[activities,ingredientProducts,debouncedQuery,type,category,status,scope])
  const rowPager=useProgressiveRows(filtered,{getId:r=>r.id,resetKey:`${debouncedQuery}|${type}|${category}|${status}|${scope}`})
  const counts=useMemo(()=>({active:activities.filter(item=>item.active).length,inactive:activities.filter(item=>!item.active).length,spray:activities.filter(item=>item.type==='SPRAY').length,fertilizer:activities.filter(item=>item.type==='FERTILIZER').length}),[activities])
  const selected=useMemo(()=>activities.find(row=>row.id===selectedId)||null,[activities,selectedId])
  const selectedProducts=useMemo(()=>selected?selected.components.reduce((total,component)=>total+(ingredientProducts.get(normalize(component.activeIngredient))||[]).length,0):0,[selected,ingredientProducts])

  function reset(){setQuery('');setType('ALL');setCategory('ALL');setStatus('ALL');setScope('ALL')}
  function selectAndScroll(id:string){setSelectedId(id);setEditMode(false);setEditComponents([]);requestAnimationFrame(()=>document.getElementById('activity-composition-detail')?.scrollIntoView({behavior:'smooth',block:'start'}))}
  function startCompositionEdit(){if(!selected)return;setEditComponents(selected.components.map(component=>({...component})));setEditMode(true);setMessage('Mode edit aktif. Ubah Dosis / Ha atau Satuan lalu klik Simpan Perubahan.')}
  function cancelCompositionEdit(){setEditMode(false);setEditComponents([]);setMessage('Perubahan komposisi dibatalkan.')}
  function patchEditComponent(index:number,patch:Partial<ActivityComponent>){setEditComponents(current=>current.map((component,i)=>i===index?{...component,...patch}:component))}
  async function saveCompositionEdit(){
    if(!selected){setMessage('Pilih Activity terlebih dahulu.');return}
    const cleaned=editComponents.map((component,index)=>({...component,sequence:index+1,dosePerHa:Number(component.dosePerHa),unit:component.unit.trim()}))
    const ownKeys=new Set<string>()
    for(const component of cleaned){
      if(!Number.isFinite(component.dosePerHa)||component.dosePerHa<=0||!component.unit){setMessage('DITOLAK: Dosis / Ha harus lebih dari 0 dan Satuan wajib diisi.');return}
      const key=componentKey(component)
      if(ownKeys.has(key)){setMessage('DITOLAK: '+component.activeIngredient+' dosis '+formatDose(component.dosePerHa)+' '+component.unit+'/Ha sudah ada di Activity ini.');return}
      ownKeys.add(key)
      const matchingMaterial=materials.some(material=>material.active&&normalize(material.activeIngredient)===normalize(component.activeIngredient)&&normalize(material.unit)===normalize(component.unit))
      if(!matchingMaterial){setMessage('DITOLAK: '+component.activeIngredient+' belum memiliki Master Bahan ACTIVE dengan satuan '+component.unit+'. Ubah satuan Master Bahan terlebih dahulu atau pilih satuan yang tersedia.');return}
    }
    setBusy(true);setMessage('Menyimpan perubahan dosis dan satuan…')
    try{
      const context=await writerContext(user)
      await setDoc(doc(context.db,'master_activities',selected.id),{components:cleaned,componentCount:cleaned.length,active:cleaned.length>0,updatedAt:serverTimestamp(),updatedBy:context.username,source:'WEB_MANUAL_EDIT_DETAIL'},{merge:true})
      await bumpMasterCollectionVersion('master_activities',context.db)
      await load('Komposisi '+selected.description+' berhasil diperbarui.',true)
      setSelectedId(selected.id)
    }catch(error){setMessage(error instanceof Error?error.message:'Komposisi gagal diperbarui.')}finally{setBusy(false)}
  }
  function filterStatus(next:'ACTIVE'|'INACTIVE'){setStatus(next);setType('ALL');setSelectedId('')}
  function filterType(next:'SPRAY'|'FERTILIZER'){setType(next);setStatus('ALL');setSelectedId('')}

  const mapActivityExport=(row:ActivityRow)=>({
    activityCode:row.activityCode,description:row.description,activity:row.activity,
    type:row.type,activityCategory:row.activityCategory,companyScope:row.companyScope,
    componentsText:row.components.map(c=>`${c.activeIngredient} ${c.dosePerHa} ${c.unit}/Ha`).join('; '),
    active:row.active,
  })

  const canImportActivity=!readOnly&&canEditAccess(user,'data_master_activity_import')
  async function importActivitiesFromExcel(importedRows:Array<Record<string,unknown>>){
    if(!canImportActivity)throw new Error('Hak akses Impor Master Activity belum diberikan.')
    const context=await writerContext(user)
    let applied=0,skipped=0
    for(const item of importedRows){
      const description=text(item.description),activity=text(item.activity)||description
      if(!description){skipped++;continue}
      const code=text(item.activityCode)
      const docId=(code||description).toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,90)
      if(!docId){skipped++;continue}
      await setDoc(doc(context.db,'master_activities',docId),{
        activityCode:code,description,activity,
        type:text(item.type).toUpperCase()||'OTHERS',
        activityCategory:text(item.activityCategory).toUpperCase()||'OTHER',
        companyScope:text(item.companyScope).toUpperCase()||'GLOBAL',
        active:item.active!==false,
        source:'EXCEL_ROUNDTRIP',updatedAt:serverTimestamp(),updatedBy:context.username,
      },{merge:true})
      applied++
    }
    if(applied>0)await bumpMasterCollectionVersion('master_activities',context.db)
    await load(`Impor Master Activity selesai: ${applied} diterapkan${skipped?`, ${skipped} dilewati`:''}.`,true)
    return {applied,skipped}
  }

  return <section className="master-activity-list">
    <div className="section-head master-activity-titlebar"><div><div className="eyebrow">FIRESTORE MASTER</div><h2>Daftar Master Activity</h2></div><div className="row-actions"><ExcelExportMenu schema={SCHEMA_MASTER_ACTIVITY} allRows={activities.map(mapActivityExport)} filteredRows={filtered.map(mapActivityExport)} user={user} onStatus={setMessage} onImportRows={canImportActivity?importActivitiesFromExcel:undefined}/><YinYangRefreshButton busy={busy} label="Refresh" onClick={()=>void load('',true)}/></div></div>
    {message&&<div className="alert">{message}</div>}

    <div className="panel premium-filter-panel master-filter-panel">
      <div className="record-filters premium-record-filters">
        <div className="lg-wrap" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node|null))setSearchOpen(false)}}>
          <div className="ss-input-box">
            <input value={query} autoComplete="off" onFocus={()=>setSearchOpen(true)} onChange={e=>{setQuery(e.target.value);setSearchOpen(true)}} placeholder="Cari Activity / bahan aktif / produk…"/>
            {query&&<button type="button" className="ss-clear" aria-label="Bersihkan pencarian" onMouseDown={e=>e.preventDefault()} onClick={()=>{setQuery('');setSearchOpen(false)}}>×</button>}
          </div>
          {searchOpen&&(()=>{
            const needle=query.trim().toLowerCase()
            const matched=(needle?searchSuggestions.filter(item=>item.toLowerCase().includes(needle)):searchSuggestions).slice(0,18)
            return <div className="lg-menu" role="listbox">
              <div className="lg-menu-head"><span>Pilihan SmartSearch Activity</span><span>{matched.length} cocok</span></div>
              {matched.length?matched.map(item=><button key={item} type="button" className={'lg-opt'+(item.toLowerCase()===needle?' selected':'')} onMouseDown={e=>e.preventDefault()} onClick={()=>{setQuery(item);setSearchOpen(false)}}><span>{item}</span><span className="lg-opt-pick">Pilih</span></button>):<div className="lg-empty">Tidak ada pilihan yang cocok dengan &ldquo;{query}&rdquo;.</div>}
            </div>
          })()}
        </div>
        <select value={type} onChange={e=>setType(e.target.value)}><option value="ALL">Semua Type</option>{typeOptions.map(item=><option key={item} value={item}>{item}</option>)}</select>
        <select value={category} onChange={e=>setCategory(e.target.value)}><option value="ALL">Semua Category</option>{categoryOptions.map(item=><option key={item} value={item}>{item}</option>)}</select>
        <select value={scope} onChange={e=>setScope(e.target.value)}><option value="ALL">Semua Scope</option>{scopeOptions.map(item=><option key={item} value={item}>{item}</option>)}</select>
        <select value={status} onChange={e=>setStatus(e.target.value)}><option value="ALL">Semua Status</option><option value="ACTIVE">ACTIVE</option><option value="INACTIVE">INACTIVE</option></select>
        <button type="button" onClick={reset}>Reset</button>
      </div>
    </div>

    <div className="stats-grid">
      <button type="button" className="stat stat-button" onClick={reset}><span>Total Activity</span><strong>{activities.length}</strong><small>Semua</small></button>
      <button type="button" className="stat stat-button" onClick={()=>filterStatus('ACTIVE')}><span>ACTIVE</span><strong>{counts.active}</strong><small>Siap dipakai Plan</small></button>
      <button type="button" className="stat stat-button" onClick={()=>filterStatus('INACTIVE')}><span>INACTIVE</span><strong>{counts.inactive}</strong><small>Tidak muncul di Plan</small></button>
      <button type="button" className="stat stat-button" onClick={()=>filterType('SPRAY')}><span>SPRAY</span><strong>{counts.spray}</strong><small>Filter SPRAY</small></button>
      <button type="button" className="stat stat-button" onClick={()=>filterType('FERTILIZER')}><span>FERTILIZER</span><strong>{counts.fertilizer}</strong><small>Filter FERTILIZER</small></button>
      <div className="stat"><span>Master Material</span><strong>{materials.length}</strong><small>{materials.filter(row=>row.active).length} ACTIVE</small></div>
    </div>

    <div className="panel master-activity-table-panel">
      <div className="section-head master-activity-table-head"><div><h3>Daftar Activity</h3></div><span className="badge">{filtered.length} activity</span></div>
      <div className="table-wrap master-activity-table-wrap"><table><thead><tr><th>Code</th><th>Deskripsi</th><th>Activity</th><th>Type / Category</th><th>Scope</th><th>Status</th><th>Bahan</th><th>Detail</th></tr></thead><tbody>
        {busy&&!activities.length?<TableSkeletonRows columns={8} label="Memuat Master Activity…"/>:rowPager.visibleRows.map(row=><tr key={row.id}>
          <td><strong>{row.activityCode||'-'}</strong></td>
          <td><strong>{row.description}</strong></td>
          <td>{row.activity}</td>
          <td><div><strong>{row.type}</strong></div><div className="muted">{row.activityCategory}</div></td>
          <td>{row.companyScope}</td>
          <td><span className="badge">{row.active?'ACTIVE':'INACTIVE'}</span><div className="muted">{row.active?'Siap Plan':'Tidak dipilih Plan'}</div></td>
          <td>{row.components.length?<><strong>{row.components.length} bahan</strong><div className="muted">{row.components.map(component=>component.activeIngredient).join(' • ')}</div></>:<span className="muted">Belum ada komposisi</span>}</td>
          <td><button type="button" onClick={()=>selectAndScroll(row.id)}>{selectedId===row.id?'Sedang dilihat':'Lihat Komposisi'}</button></td>
        </tr>)}
        {!busy&&!filtered.length&&<tr><td colSpan={8} className="empty">Belum ada Activity sesuai filter.</td></tr>}
      </tbody></table></div>
      <TablePaginationFooter visibleCount={rowPager.visibleCount} totalCount={rowPager.totalCount} hasMore={rowPager.hasMore} loading={busy} itemLabel="activity" onLoadMore={rowPager.loadMore}/>
    </div>

    <div className="panel" id="activity-composition-detail">
      <div className="section-head"><div><div className="eyebrow">DETAIL AUTO-RECIPE</div><h3>Komposisi Bahan & Dosis / Ha</h3><p className="muted">Ini adalah komposisi yang nantinya ikut otomatis saat user memilih Activity di Plan.</p></div>{selected&&<div className="row-actions">{!readOnly&&(!editMode?<button type="button" className="primary" onClick={startCompositionEdit}>Edit Dosis & Satuan</button>:<><button type="button" className="primary" disabled={busy} onClick={()=>void saveCompositionEdit()}>{busy?'Menyimpan…':'Simpan Perubahan'}</button><button type="button" onClick={cancelCompositionEdit}>Batal</button></>)}<button type="button" onClick={()=>{setSelectedId('');setEditMode(false);setEditComponents([])}}>Tutup Detail</button></div>}</div>
      {!selected?<div className="empty">Pilih <strong>Lihat Komposisi</strong> pada salah satu Activity.</div>:<>
        <div className="stats-grid">
          <div className="stat"><span>Activity Code</span><strong style={{fontSize:'1.1rem'}}>{selected.activityCode||'-'}</strong><small>{selected.description}</small></div>
          <div className="stat"><span>Status</span><strong style={{fontSize:'1.1rem'}}>{selected.active?'ACTIVE':'INACTIVE'}</strong><small>{selected.active?'Siap dipakai Plan':'Tidak muncul di Plan'}</small></div>
          <div className="stat"><span>Type</span><strong style={{fontSize:'1.1rem'}}>{selected.type}</strong><small>{selected.activityCategory}</small></div>
          <div className="stat"><span>Scope</span><strong style={{fontSize:'1.1rem'}}>{selected.companyScope}</strong><small>{selected.activity}</small></div>
          <div className="stat"><span>Jumlah Bahan</span><strong>{selected.components.length}</strong><small>komponen / Ha</small></div>
          <div className="stat"><span>Produk Tersedia</span><strong>{selectedProducts}</strong><small>produk ACTIVE yang cocok</small></div>
        </div>
        {selected.components.length?<div className="table-wrap"><table><thead><tr><th>Urutan</th><th>Bahan Aktif / Komposisi Utama</th><th>Dosis / Ha</th><th>Satuan</th><th>Produk ACTIVE yang dapat digunakan</th><th>Kesiapan</th></tr></thead><tbody>{(editMode?editComponents:selected.components).map((component,index)=>{const products=ingredientProducts.get(normalize(component.activeIngredient))||[],unitOptions=[...new Set(products.map(product=>product.unit).filter(Boolean))].sort();return <tr key={selected.id+'-'+component.sequence+'-'+component.activeIngredient}><td><strong>{index+1}</strong></td><td><strong>{component.activeIngredient}</strong></td><td>{editMode?<input className="activity-recipe-inline-input" type="number" min="0" step="any" value={component.dosePerHa||''} onChange={e=>patchEditComponent(index,{dosePerHa:Number(e.target.value)})}/>:<strong>{formatDose(component.dosePerHa)}</strong>}</td><td>{editMode?<><input className="activity-recipe-inline-input" list={'activity-unit-options-'+index} value={component.unit} onChange={e=>patchEditComponent(index,{unit:e.target.value})} placeholder="Liter / Kg"/><datalist id={'activity-unit-options-'+index}>{unitOptions.map(unit=><option key={unit} value={unit}/>)}</datalist></>:<>{component.unit}/Ha</>}</td><td>{products.length?products.map(product=><div key={product.id}>{product.materialName}<span className="muted"> — {product.category} · {product.unit}</span></div>):<span className="muted">Belum ada produk ACTIVE yang cocok</span>}</td><td><span className="badge">{products.length?'SIAP':'REVIEW'}</span></td></tr>})}</tbody></table></div>:<div className="alert">Activity ini belum mempunyai komposisi bahan/dosis sehingga tetap INACTIVE dan tidak akan muncul pada pilihan Plan.</div>}
        <div className="panel" style={{marginTop:12}}><strong>Preview saat dipilih di Plan</strong><div style={{marginTop:8}}><div><strong>{selected.description}</strong> — {selected.activity} · {selected.type} · {selected.activityCategory}</div>{selected.components.length?selected.components.map((component,index)=><div key={`preview-${index}`} className="muted">{index+1}. {component.activeIngredient} — {formatDose(component.dosePerHa)} {component.unit}/Ha</div>):<div className="muted">Tidak ada komposisi.</div>}</div></div>
      </>}
    </div>

    <div className="panel">
      <div className="section-head"><div><h3>Riwayat Import Master Activity</h3><p className="muted">10 import terakhir.</p></div></div>
      <div className="table-wrap"><table><thead><tr><th>Waktu</th><th>Scope</th><th>File</th><th>Activity C/U/S</th><th>Material C/U/S</th><th>Warning</th><th>Oleh</th></tr></thead><tbody>{logs.map(log=><tr key={log.batchId}><td>{formatDateTime(log.importedAt)}</td><td>{log.companyScope}</td><td>{log.sourceFileName||'-'}</td><td>{log.activityCreated}/{log.activityUpdated}/{log.activityUnchanged}</td><td>{log.materialCreated}/{log.materialUpdated}/{log.materialUnchanged}</td><td>{log.warnings}</td><td>{log.importedBy||'-'}</td></tr>)}{!logs.length&&<tr><td colSpan={7} className="empty">Belum ada riwayat import Master Activity.</td></tr>}</tbody></table></div>
    </div>
  </section>
}