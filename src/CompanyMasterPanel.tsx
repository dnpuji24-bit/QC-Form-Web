import { useEffect, useMemo, useState } from 'react'
import { collection, doc, getDocs, serverTimestamp, setDoc } from 'firebase/firestore'
import { firebaseAuth, firestoreDb } from './firebase'
import { FALLBACK_COMPANIES, companyDocId, normalizeCompanyCode, normalizePrefix, type CompanyRecord } from './companyMaster'
import type { User } from './types'
import { canEditAccess } from './accessControl'
import YinYangRefreshButton from './YinYangRefreshButton'
import PlanOfflineBanner from './PlanOfflineBanner'
import ExcelExportMenu from './components/ExcelExportMenu'
import { TableSkeletonRows } from './components/TableSkeletonRows'
import { TablePaginationFooter } from './components/TablePaginationFooter'
import { useProgressiveRows } from './hooks/useProgressiveRows'
import { SCHEMA_COMPANY_PREFIX } from './excelExchange'
import { bumpMasterCollectionVersion, getCachedMasterCollection } from './masterDataCache'

type Props={user:User}
type FormState={code:string;name:string;prefixes:string;active:boolean}
const EMPTY:FormState={code:'',name:'',prefixes:'',active:true}

function dataFromDoc(id:string,data:Record<string,unknown>):CompanyRecord{
  return{
    id,
    code:normalizeCompanyCode(String(data.code||id)),
    name:String(data.name||''),
    prefixes:Array.isArray(data.prefixes)?data.prefixes.map(item=>normalizePrefix(String(item))).filter(Boolean):[],
    active:data.active!==false,
  }
}

export default function CompanyMasterPanel({user}:Props){
  const[companies,setCompanies]=useState<CompanyRecord[]>([])
  const[form,setForm]=useState<FormState>(EMPTY)
  const[editingId,setEditingId]=useState<string|null>(null)
  const[busy,setBusy]=useState(false)
  const[message,setMessage]=useState('')
  const[usingFallback,setUsingFallback]=useState(false)
  const canEdit=canEditAccess(user,'data_company')

  async function load(forceRefresh=false){
    if(!firestoreDb){setCompanies(FALLBACK_COMPANIES);setUsingFallback(true);setMessage('Firestore belum tersedia. Menampilkan mapping default sementara.');return}
    setBusy(true)
    try{
      const docs=await getCachedMasterCollection('master_companies',{db:firestoreDb,forceRefresh})
      const rows=docs.map(item=>dataFromDoc(item.id,item.data)).sort((a,b)=>a.code.localeCompare(b.code))
      if(rows.length){setCompanies(rows);setUsingFallback(false);setMessage('')}
      else{setCompanies(FALLBACK_COMPANIES);setUsingFallback(true);setMessage('Master Company belum berisi data. Mapping GPA / JAGF ditampilkan sebagai default sementara; simpan melalui form agar menjadi data Firestore.')}
    }catch(error){
      setCompanies(FALLBACK_COMPANIES);setUsingFallback(true);setMessage(`${error instanceof Error?error.message:'Master Company belum dapat dibaca.'} Mapping GPA / JAGF tetap tersedia untuk preview.`)
    }finally{setBusy(false)}
  }

  useEffect(()=>{void load()},[])

  const companyPager=useProgressiveRows(companies,{getId:c=>c.id})

  const duplicatePrefixes=useMemo(()=>{
    const owner=new Map<string,string>(),duplicates=new Set<string>()
    for(const company of companies.filter(item=>!item.fallback||!usingFallback))for(const prefix of company.prefixes){
      const p=normalizePrefix(prefix),previous=owner.get(p)
      if(previous&&previous!==company.id)duplicates.add(p);else owner.set(p,company.id)
    }
    return duplicates
  },[companies,usingFallback])

  function startEdit(company:CompanyRecord){
    setEditingId(company.fallback?null:company.id)
    setForm({code:company.code,name:company.name,prefixes:company.prefixes.join(', '),active:company.active})
    setMessage(company.fallback?'Default sementara dimuat ke form. Klik Simpan untuk membuat Master Company GPA di Firestore.':'')
  }

  function reset(){setEditingId(null);setForm(EMPTY)}

  async function save(){
    if(!canEdit){setMessage('Hak akses Edit Company & Prefix belum diberikan.');return}
    if(!firestoreDb||!firebaseAuth?.currentUser){setMessage('Firebase Auth / Firestore belum siap. Login ulang lalu coba kembali.');return}
    const code=normalizeCompanyCode(form.code),name=form.name.trim()
    const prefixes=[...new Set(form.prefixes.split(/[;,\s]+/).map(normalizePrefix).filter(Boolean))]
    if(!code||!name||!prefixes.length){setMessage('Company Code, Nama Perusahaan, dan minimal satu Prefix PID wajib diisi.');return}
    const targetId=editingId||companyDocId(code)
    const conflict=companies.find(company=>company.id!==targetId&&company.prefixes.some(prefix=>prefixes.includes(normalizePrefix(prefix))))
    if(conflict){setMessage(`Prefix bentrok dengan ${conflict.code}: ${conflict.prefixes.filter(prefix=>prefixes.includes(normalizePrefix(prefix))).join(', ')}`);return}
    setBusy(true)
    try{
      await setDoc(doc(firestoreDb,'master_companies',targetId),{
        code,name,prefixes,active:form.active,
        updatedAt:serverTimestamp(),updatedBy:user.username,
        ...(editingId?{}:{createdAt:serverTimestamp(),createdBy:user.username}),
      },{merge:true})
      await bumpMasterCollectionVersion('master_companies',firestoreDb)
      setMessage(`${code} berhasil disimpan.`);reset();await load(true)
    }catch(error){setMessage(error instanceof Error?error.message:'Gagal menyimpan Master Company.')}
    finally{setBusy(false)}
  }

  async function importCompaniesFromExcel(importedRows:Array<Record<string,unknown>>){
    if(!canEdit)throw new Error('Hak akses Edit Company & Prefix belum diberikan.')
    if(!firestoreDb||!firebaseAuth?.currentUser)throw new Error('Firebase Auth / Firestore belum siap.')
    let applied=0,skipped=0
    for(const item of importedRows){
      const code=normalizeCompanyCode(String(item.code||''))
      const name=String(item.name||'').trim()
      const prefixes=[...new Set(String(item.prefixesText||'').split(/[;,\s]+/).map(normalizePrefix).filter(Boolean))]
      if(!code||!name||!prefixes.length){skipped++;continue}
      await setDoc(doc(firestoreDb,'master_companies',companyDocId(code)),{
        code,name,prefixes,active:item.active!==false,
        updatedAt:serverTimestamp(),updatedBy:user.username,
      },{merge:true})
      applied++
    }
    if(applied>0)await bumpMasterCollectionVersion('master_companies',firestoreDb)
    await load(true)
    return {applied,skipped,message:`Impor Company & Prefix selesai: ${applied} diterapkan${skipped?`, ${skipped} dilewati`:''}.`}
  }

  return <section>
    <PlanOfflineBanner />
    <div className="section-head"><div><div className="eyebrow">MASTER DATA</div><h2>Company & Prefix PID</h2></div><span className="badge">MSG Group</span></div>
    <div className="panel form-stack">
      <h3>{editingId?'Edit Company':'Tambah Company / Prefix'}</h3>
      <p className="muted">Mapping ini dikelola manual. Contoh: prefix <strong>JAGF</strong> → <strong>GPA</strong>. PID yang prefix-nya belum terdaftar akan ditolak pada import Master Paddock.</p>
      <div className="form-grid">
        <label>Company Code<input value={form.code} disabled={busy||Boolean(editingId)} placeholder="GPA" onChange={e=>setForm(v=>({...v,code:e.target.value.toUpperCase()}))}/></label>
        <label>Nama Perusahaan<input value={form.name} disabled={busy} placeholder="PT Global Papua Abadi" onChange={e=>setForm(v=>({...v,name:e.target.value}))}/></label>
        <label>Prefix PID<input value={form.prefixes} disabled={busy} placeholder="JAGF, ABCF" onChange={e=>setForm(v=>({...v,prefixes:e.target.value.toUpperCase()}))}/><span className="muted">Pisahkan beberapa prefix dengan koma.</span></label>
        <label>Status<select value={form.active?'ACTIVE':'INACTIVE'} disabled={busy} onChange={e=>setForm(v=>({...v,active:e.target.value==='ACTIVE'}))}><option value="ACTIVE">ACTIVE</option><option value="INACTIVE">INACTIVE</option></select></label>
      </div>
      <div className="row-actions"><button type="button" className="primary" disabled={busy||!canEdit} onClick={()=>void save()}>{busy?'Memproses…':'Simpan Company'}</button><button type="button" disabled={busy} onClick={reset}>Reset</button><YinYangRefreshButton busy={busy} label="Refresh" onClick={()=>void load()}/></div>
      {!canEdit&&<div className="alert">Mode Hanya Lihat: perubahan Company & Prefix dinonaktifkan.</div>}
      {message&&<div className="alert">{message}</div>}
    </div>

    <div className="panel">
      <div className="section-head"><div><h3>Daftar Company</h3><p className="muted">Nonaktifkan mapping yang tidak lagi dipakai; jangan menghapus histori perusahaan.</p></div><div className="row-actions"><ExcelExportMenu schema={SCHEMA_COMPANY_PREFIX} allRows={companies.map(c=>({code:c.code,name:c.name,prefixesText:c.prefixes.join(', '),active:c.active}))} user={user} onStatus={setMessage} onImportRows={canEdit?importCompaniesFromExcel:undefined}/><span className="badge">{companies.length} company</span></div></div>
      <div className="table-wrap"><table><thead><tr><th>Code</th><th>Perusahaan</th><th>Prefix PID</th><th>Status</th><th>Aksi</th></tr></thead><tbody>
        {busy&&!companies.length?<TableSkeletonRows columns={5} label="Memuat Master Company…"/>:companyPager.visibleRows.map(company=><tr key={company.id}><td><strong>{company.code}</strong>{company.fallback&&<div className="muted">default sementara</div>}</td><td>{company.name}</td><td>{company.prefixes.length?<div className="row-actions">{company.prefixes.map(prefix=><span key={prefix} className="badge">{prefix}</span>)}</div>:'-'}{company.prefixes.some(prefix=>duplicatePrefixes.has(normalizePrefix(prefix)))&&<div className="muted">⚠ prefix duplikat</div>}</td><td>{company.active?'ACTIVE':'INACTIVE'}</td><td><button type="button" disabled={!canEdit||busy} onClick={()=>startEdit(company)}>Edit</button></td></tr>)}
        {!busy&&!companies.length&&<tr><td colSpan={5} className="empty">Belum ada Master Company.</td></tr>}
      </tbody></table></div>
      <TablePaginationFooter visibleCount={companyPager.visibleCount} totalCount={companyPager.totalCount} hasMore={companyPager.hasMore} loading={busy} itemLabel="company" onLoadMore={companyPager.loadMore}/>
    </div>
  </section>
}