import { useEffect, useMemo, useState } from 'react'
import { collection, doc, getDocs, serverTimestamp, writeBatch } from 'firebase/firestore'
import { firebaseAuth, firestoreDb } from './firebase'
import { FALLBACK_COMPANIES, type CompanyRecord } from './companyMaster'
import YinYangRefreshButton from './YinYangRefreshButton'
import ExcelExportMenu from './components/ExcelExportMenu'
import { TableSkeletonRows } from './components/TableSkeletonRows'
import { TablePaginationFooter } from './components/TablePaginationFooter'
import { useDebouncedValue } from './hooks/useDebouncedValue'
import { useProgressiveRows } from './hooks/useProgressiveRows'
import { SCHEMA_MASTER_PADDOCK } from './excelExchange'
import { canEditAccess } from './accessControl'
import { bumpMasterCollectionVersion, getCachedMasterCollection } from './masterDataCache'
import type { User } from './types'

type ProgressEntry={date:string;areaHa:number;stage?:string}
type VarietyArea={variety:string;areaHa:number}
type PaddockRow={
  pid:string
  companyCode:string
  companyPrefix:string
  farm:string
  block:string
  paddock:string
  variety:string
  varietyBreakdown:VarietyArea[]
  varietyAreaTotalHa:number
  blockLc:string
  areaPlantedHa:number
  currentStage:string
  harvestedCurrentStageHa:number
  remainingHarvestCurrentStageHa:number
  lastHarvestDate:string|null
  active:boolean
  sourceFileName:string
  lastImportBatchId:string
  plantProgress:ProgressEntry[]
  harvestProgress:ProgressEntry[]
}

type ImportLog={
  batchId:string
  companyCode:string
  companyName:string
  farmScope:string
  sourceFileName:string
  created:number
  updated:number
  unchanged:number
  warnings:number
  importedBy:string
  importedAt:string
}

function companyFromData(id:string,data:Record<string,unknown>):CompanyRecord{
  return{id,code:String(data.code||id).toUpperCase(),name:String(data.name||''),prefixes:Array.isArray(data.prefixes)?data.prefixes.map(item=>String(item).toUpperCase()).filter(Boolean):[],active:data.active!==false}
}
function numberValue(value:unknown){const number=Number(value||0);return Number.isFinite(number)?number:0}
function dateValue(value:unknown){
  if(!value)return''
  if(typeof value==='string')return value
  if(typeof value==='object'&&value!==null&&'toDate' in value&&typeof (value as {toDate?:unknown}).toDate==='function'){
    try{return((value as {toDate:()=>Date}).toDate()).toISOString()}catch{return''}
  }
  return''
}
function progressFromData(value:unknown):ProgressEntry[]{
  if(!Array.isArray(value))return[]
  return value.map(item=>{
    const row=(item&&typeof item==='object'?item:{}) as Record<string,unknown>
    return{date:String(row.date||''),areaHa:numberValue(row.areaHa),stage:row.stage?String(row.stage):undefined}
  }).filter(item=>item.date&&item.areaHa>=0).sort((a,b)=>a.date.localeCompare(b.date))
}
function varietyFromData(value:unknown):VarietyArea[]{
  if(!Array.isArray(value))return[]
  return value.map(item=>{const row=(item&&typeof item==='object'?item:{}) as Record<string,unknown>;return{variety:String(row.variety||'').trim(),areaHa:numberValue(row.areaHa)}}).filter(item=>item.variety&&item.areaHa>=0).sort((a,b)=>b.areaHa-a.areaHa||a.variety.localeCompare(b.variety,undefined,{numeric:true}))
}
function paddockFromData(id:string,data:Record<string,unknown>):PaddockRow{
  const varietyBreakdown=varietyFromData(data.varietyBreakdown),varietyAreaTotalHa=numberValue(data.varietyAreaTotalHa)||varietyBreakdown.reduce((sum,item)=>sum+item.areaHa,0)
  return{
    pid:String(data.pid||id),companyCode:String(data.companyCode||''),companyPrefix:String(data.companyPrefix||''),farm:String(data.farm||''),block:String(data.block||''),paddock:String(data.paddock||''),variety:String(data.variety||''),varietyBreakdown,varietyAreaTotalHa,blockLc:String(data.blockLc||''),areaPlantedHa:numberValue(data.areaPlantedHa),currentStage:String(data.currentStage||'PC'),harvestedCurrentStageHa:numberValue(data.harvestedCurrentStageHa),remainingHarvestCurrentStageHa:numberValue(data.remainingHarvestCurrentStageHa),lastHarvestDate:data.lastHarvestDate?String(data.lastHarvestDate):null,active:data.active!==false,sourceFileName:String(data.sourceFileName||''),lastImportBatchId:String(data.lastImportBatchId||''),plantProgress:progressFromData(data.plantProgress),harvestProgress:progressFromData(data.harvestProgress)
  }
}
function logFromData(id:string,data:Record<string,unknown>):ImportLog{
  return{batchId:String(data.batchId||id),companyCode:String(data.companyCode||''),companyName:String(data.companyName||''),farmScope:String(data.farmScope||'ALL'),sourceFileName:String(data.sourceFileName||''),created:numberValue(data.created),updated:numberValue(data.updated),unchanged:numberValue(data.unchanged),warnings:numberValue(data.warnings),importedBy:String(data.importedBy||''),importedAt:dateValue(data.importedAt)}
}
function formatDate(value:string|null){if(!value)return'-';const date=new Date(value);return Number.isNaN(date.getTime())?value:date.toLocaleDateString('id-ID',{day:'2-digit',month:'2-digit',year:'numeric'})}
function formatDateTime(value:string){if(!value)return'-';const date=new Date(value);return Number.isNaN(date.getTime())?value:date.toLocaleString('id-ID',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'})}
function formatHa(value:number,digits=2){return `${new Intl.NumberFormat('id-ID',{minimumFractionDigits:digits,maximumFractionDigits:digits}).format(value)} Ha`}
function inRange(date:string,from:string,to:string){if(!date)return false;return(!from||date>=from)&&(!to||date<=to)}
function progressInRange(events:ProgressEntry[],from:string,to:string){return events.reduce((sum,item)=>sum+(inRange(item.date,from,to)?item.areaHa:0),0)}

export default function MasterPaddockListPanel({user}:{user?:User}={}){
  const[rows,setRows]=useState<PaddockRow[]>([])
  const[companies,setCompanies]=useState<CompanyRecord[]>(FALLBACK_COMPANIES)
  const[logs,setLogs]=useState<ImportLog[]>([])
  const[busy,setBusy]=useState(false),[message,setMessage]=useState('')
  const[company,setCompany]=useState('ALL'),[farm,setFarm]=useState('ALL'),[stage,setStage]=useState('ALL'),[query,setQuery]=useState(''),[searchOpen,setSearchOpen]=useState(false)
  const debouncedQuery=useDebouncedValue(query)
  const[dateFrom,setDateFrom]=useState(''),[dateTo,setDateTo]=useState('')

  async function load(forceRefresh=false){
    if(!firestoreDb){setMessage('Firestore belum tersedia.');return}
    setBusy(true);setMessage('Memuat Master Paddock Firestore…')
    try{
      const[paddockDocs,companyDocs,logSnap]=await Promise.all([
        getCachedMasterCollection('master_paddocks',{db:firestoreDb,forceRefresh}),
        getCachedMasterCollection('master_companies',{db:firestoreDb,forceRefresh}),
        getDocs(collection(firestoreDb,'master_import_logs')),
      ])
      const nextRows=paddockDocs.map(item=>paddockFromData(item.id,item.data)).sort((a,b)=>a.pid.localeCompare(b.pid,undefined,{numeric:true}))
      const nextCompanies=companyDocs.map(item=>companyFromData(item.id,item.data)).filter(item=>item.active).sort((a,b)=>a.code.localeCompare(b.code))
      const nextLogs=logSnap.docs.map(item=>logFromData(item.id,item.data() as Record<string,unknown>)).sort((a,b)=>b.importedAt.localeCompare(a.importedAt)).slice(0,20)
      setRows(nextRows);if(nextCompanies.length)setCompanies(nextCompanies);setLogs(nextLogs);setMessage(`Rekapan Firestore siap: ${nextRows.length} Master Paddock.`)
    }catch(error){setMessage(error instanceof Error?error.message:'Master Paddock Firestore gagal dimuat.')}finally{setBusy(false)}
  }

  useEffect(()=>{void load()},[])

  const farmOptions=useMemo(()=>[...new Set(rows.filter(row=>company==='ALL'||row.companyCode===company).map(row=>row.farm).filter(Boolean))].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true})),[rows,company])
  const stageOptions=useMemo(()=>[...new Set(rows.map(row=>row.currentStage).filter(Boolean))].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true})),[rows])
  const searchSuggestions=useMemo(()=>{
    const source=rows.filter(row=>(company==='ALL'||row.companyCode===company)&&(farm==='ALL'||row.farm===farm)&&(stage==='ALL'||row.currentStage===stage))
    const values=new Set<string>()
    source.forEach(row=>{values.add(row.pid);if(row.variety)values.add(row.variety);row.varietyBreakdown.forEach(item=>values.add(item.variety));if(row.block)values.add(row.block);if(row.paddock)values.add(row.paddock)})
    return[...values].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true})).slice(0,800)
  },[rows,company,farm,stage])
  const visibleSmartSuggestions=useMemo(()=>{
    const needle=query.trim().toLowerCase()
    const matched=needle?searchSuggestions.filter(item=>item.toLowerCase().includes(needle)):searchSuggestions
    return matched.slice(0,18)
  },[searchSuggestions,query])
  const filtered=useMemo(()=>{
    const needle=debouncedQuery.trim().toLowerCase(),hasDate=Boolean(dateFrom||dateTo)
    return rows.filter(row=>{
      const base=(company==='ALL'||row.companyCode===company)&&(farm==='ALL'||row.farm===farm)&&(stage==='ALL'||row.currentStage===stage)&&(!needle||`${row.pid} ${row.companyCode} ${row.farm} ${row.block} ${row.paddock} ${row.variety} ${row.varietyBreakdown.map(item=>item.variety).join(' ')}`.toLowerCase().includes(needle))
      if(!base)return false
      if(!hasDate)return true
      return row.plantProgress.some(item=>inRange(item.date,dateFrom,dateTo))||row.harvestProgress.some(item=>inRange(item.date,dateFrom,dateTo))
    })
  },[rows,company,farm,stage,debouncedQuery,dateFrom,dateTo])
  const rowPager=useProgressiveRows(filtered,{getId:r=>r.pid,resetKey:`${company}|${farm}|${stage}|${debouncedQuery}|${dateFrom}|${dateTo}`})
  const totalArea=useMemo(()=>filtered.reduce((sum,row)=>sum+row.areaPlantedHa,0),[filtered])
  const totalHarvest=useMemo(()=>filtered.reduce((sum,row)=>sum+row.harvestedCurrentStageHa,0),[filtered])
  const plantRangeTotal=useMemo(()=>filtered.reduce((sum,row)=>sum+progressInRange(row.plantProgress,dateFrom,dateTo),0),[filtered,dateFrom,dateTo])
  const harvestRangeTotal=useMemo(()=>filtered.reduce((sum,row)=>sum+progressInRange(row.harvestProgress,dateFrom,dateTo),0),[filtered,dateFrom,dateTo])
  const activeCount=useMemo(()=>filtered.filter(row=>row.active).length,[filtered])
  const hasProgressHistory=useMemo(()=>rows.some(row=>row.plantProgress.length||row.harvestProgress.length),[rows])
  const farmSummary=useMemo(()=>{
    const map=new Map<string,{company:string;farm:string;pids:number;area:number;plantRange:number;harvestRange:number;pc:number;r1:number;r2:number}>()
    filtered.forEach(row=>{const key=`${row.companyCode}__${row.farm}`,item=map.get(key)||{company:row.companyCode,farm:row.farm,pids:0,area:0,plantRange:0,harvestRange:0,pc:0,r1:0,r2:0};item.pids+=1;item.area+=row.areaPlantedHa;item.plantRange+=progressInRange(row.plantProgress,dateFrom,dateTo);item.harvestRange+=progressInRange(row.harvestProgress,dateFrom,dateTo);if(row.currentStage==='PC')item.pc+=1;if(row.currentStage==='R1')item.r1+=1;if(row.currentStage==='R2')item.r2+=1;map.set(key,item)})
    return[...map.values()].sort((a,b)=>a.company.localeCompare(b.company)||a.farm.localeCompare(b.farm,undefined,{numeric:true}))
  },[filtered,dateFrom,dateTo])

  function chooseCompany(value:string){setCompany(value);setFarm('ALL')}
  function reset(){setQuery('');setCompany('ALL');setFarm('ALL');setStage('ALL');setDateFrom('');setDateTo('')}

  const canImportPaddock=Boolean(user&&canEditAccess(user,'data_master_paddock_import'))

  async function importPaddocksFromExcel(importedRows:Array<Record<string,unknown>>){
    if(!canImportPaddock||!user)throw new Error('Hak akses Impor Master Paddock belum diberikan.')
    if(!firestoreDb||!firebaseAuth?.currentUser)throw new Error('Firebase belum siap.')
    let applied=0,skipped=0
    for(let i=0;i<importedRows.length;i+=400){
      const batch=writeBatch(firestoreDb)
      let ops=0
      for(const item of importedRows.slice(i,i+400)){
        const pid=String(item.pid||'').trim().toUpperCase()
        if(!pid){skipped++;continue}
        batch.set(doc(firestoreDb,'master_paddocks',pid),{
          pid,
          companyCode:String(item.companyCode||'').trim().toUpperCase(),
          farm:String(item.farm||'').trim(),
          block:String(item.block||'').trim(),
          paddock:String(item.paddock||pid).trim(),
          variety:String(item.variety||'').trim(),
          areaPlantedHa:Number(item.areaPlantedHa||0)||0,
          currentStage:String(item.currentStage||'PC').trim().toUpperCase(),
          active:item.active!==false,
          updatedAt:serverTimestamp(),
          updatedBy:user.username,
        },{merge:true})
        ops++;applied++
      }
      if(ops)await batch.commit()
    }
    if(applied>0)await bumpMasterCollectionVersion('master_paddocks',firestoreDb)
    await load(true)
    return {applied,skipped,message:`Impor Master Paddock selesai: ${applied} diterapkan${skipped?`, ${skipped} dilewati`:''}.`}
  }

  return <section>
    <div className="section-head"><div><div className="eyebrow">FIRESTORE MASTER</div><h2>Daftar Paddock</h2><p className="muted">Rekapan Master Paddock yang sudah benar-benar tersimpan di Firestore. Area Plan mengambil <strong>jumlah Progres (Ha) by PID</strong> pada crop cycle aktif. Area Paddock (Ha) hanya disimpan sebagai referensi sumber.</p></div><div className="row-actions"><ExcelExportMenu schema={SCHEMA_MASTER_PADDOCK} allRows={rows as unknown as Array<Record<string,unknown>>} filteredRows={filtered as unknown as Array<Record<string,unknown>>} user={user} onStatus={setMessage} onImportRows={canImportPaddock?importPaddocksFromExcel:undefined}/><YinYangRefreshButton busy={busy} label="Refresh" onClick={()=>void load(true)}/></div></div>
    {message&&<div className="alert">{message}</div>}
    <div className="panel premium-filter-panel master-filter-panel">
      <div className="record-filters premium-record-filters">
        <div className="lg-wrap" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node|null))setSearchOpen(false)}}>
          <div className="ss-input-box">
            <input value={query} autoComplete="off" onFocus={()=>setSearchOpen(true)} onChange={e=>{setQuery(e.target.value);setSearchOpen(true)}} placeholder="Smart search PID / variety / block…"/>
            {query&&<button type="button" className="ss-clear" aria-label="Bersihkan pencarian" onMouseDown={e=>e.preventDefault()} onClick={()=>{setQuery('');setSearchOpen(false)}}>×</button>}
          </div>
          {searchOpen&&<div className="lg-menu" role="listbox">
            <div className="lg-menu-head"><span>Pilihan SmartSearch</span><span>{visibleSmartSuggestions.length} cocok</span></div>
            {visibleSmartSuggestions.length?visibleSmartSuggestions.map(item=><button key={item} type="button" className={'lg-opt'+(item.toLowerCase()===query.trim().toLowerCase()?' selected':'')} onMouseDown={e=>e.preventDefault()} onClick={()=>{setQuery(item);setSearchOpen(false)}}><span>{item}</span><span className="lg-opt-pick">Pilih</span></button>):<div className="lg-empty">Tidak ada pilihan yang cocok dengan &ldquo;{query}&rdquo;.</div>}
          </div>}
        </div>
        <select value={company} onChange={e=>chooseCompany(e.target.value)}><option value="ALL">Semua Company</option>{companies.map(item=><option key={item.id} value={item.code}>{item.code} - {item.name}</option>)}</select>
        <select value={farm} onChange={e=>setFarm(e.target.value)}><option value="ALL">Semua Farm</option>{farmOptions.map(item=><option key={item} value={item}>Farm {item}</option>)}</select>
        <select value={stage} onChange={e=>setStage(e.target.value)}><option value="ALL">Semua Stage</option>{stageOptions.map(item=><option key={item} value={item}>{item}</option>)}</select>
        <button type="button" onClick={reset}>Reset</button>
      </div>
      <div className="form-grid premium-date-filters">
        <label className="premium-filter-field"><span>Progress dari tanggal</span><input type="date" value={dateFrom} max={dateTo||undefined} onChange={e=>setDateFrom(e.target.value)}/></label>
        <label className="premium-filter-field"><span>Progress sampai tanggal</span><input type="date" value={dateTo} min={dateFrom||undefined} onChange={e=>setDateTo(e.target.value)}/></label>
        <div><strong>Filter Progress Date</strong><p className="muted" style={{margin:'7px 0 0'}}>Rentang ini menghitung Progres (Ha) Area Plant dan Progres (Ha) Area Geometri Area Harvest pada tanggal yang dipilih.</p></div>
      </div>
      {!hasProgressHistory&&<div className="alert">Riwayat progress per tanggal belum tersimpan pada Master Paddock lama. Upload ulang file Administrasi melalui tab Update / Import agar filter tanggal dapat digunakan.</div>}
    </div>
    <div className="stats-grid">
      <div className="stat"><span>PID</span><strong>{filtered.length}</strong></div>
      <div className="stat"><span>Area Plan / Σ Progress</span><strong>{formatHa(totalArea,2)}</strong></div>
      <div className="stat"><span>Plant Progress {dateFrom||dateTo?'Rentang':'Tersimpan'}</span><strong>{formatHa(plantRangeTotal,2)}</strong></div>
      <div className="stat"><span>Harvest Progress {dateFrom||dateTo?'Rentang':'Tersimpan'}</span><strong>{formatHa(harvestRangeTotal,2)}</strong></div>
      <div className="stat"><span>Harvest Stage Aktif</span><strong>{formatHa(totalHarvest,2)}</strong></div>
      <div className="stat"><span>Active</span><strong>{activeCount}</strong></div>
    </div>
    <div className="panel">
      <div className="section-head"><div><h3>Rekap per Farm</h3><p className="muted">Mengikuti filter Company, Farm, Stage, smart search, dan Progress Date.</p></div></div>
      <div className="table-wrap"><table><thead><tr><th>Company</th><th>Farm</th><th>PID</th><th>Area Plan</th><th>Plant Progress</th><th>Harvest Progress</th><th>PC</th><th>R1</th><th>R2</th></tr></thead><tbody>{farmSummary.map(item=><tr key={`${item.company}-${item.farm}`}><td>{item.company}</td><td>{item.farm||'-'}</td><td>{item.pids}</td><td>{formatHa(item.area,4)}</td><td>{formatHa(item.plantRange,4)}</td><td>{formatHa(item.harvestRange,4)}</td><td>{item.pc}</td><td>{item.r1}</td><td>{item.r2}</td></tr>)}{!farmSummary.length&&<tr><td colSpan={9} className="empty">Belum ada Master Paddock sesuai filter.</td></tr>}</tbody></table></div>
    </div>
    <div className="panel">
      <div className="section-head"><div><h3>Detail Master Paddock</h3><p className="muted">{filtered.length} paddock cocok. Luas per variety dan Total Progress PID dihitung dari penjumlahan Progres (Ha) Area Plant pada crop cycle aktif. Baris Sulam ikut dihitung; Area Paddock hanya referensi.</p></div></div>
      <div className="table-wrap"><table><thead><tr><th>Company</th><th>Farm</th><th>PID</th><th>Block</th><th>Paddock</th><th>Variety / Luas Tertanam</th><th>Total Variety</th><th>Total Progress PID</th><th>Sisa ke Total</th><th>Plant Progress</th><th>Harvest Progress</th><th>Stage</th><th>Harvest Stage</th><th>Sisa Stage</th><th>Last Harvest</th><th>Source</th></tr></thead><tbody>{busy&&!rows.length?<TableSkeletonRows columns={16} label="Memuat Master Paddock…"/>:rowPager.visibleRows.map(row=>{const varietyTotal=row.varietyAreaTotalHa||row.varietyBreakdown.reduce((sum,item)=>sum+item.areaHa,0),areaGap=Math.max(row.areaPlantedHa-varietyTotal,0);return <tr key={row.pid}><td>{row.companyCode}</td><td>{row.farm||'-'}</td><td><strong>{row.pid}</strong></td><td>{row.block||'-'}</td><td>{row.paddock||'-'}</td><td>{row.varietyBreakdown.length?<div className="status-stack">{row.varietyBreakdown.map(item=><span key={item.variety}><strong>{item.variety}</strong> · {formatHa(item.areaHa,4)}</span>)}</div>:<div className="status-stack"><span><strong>{row.variety||'-'}</strong></span>{row.variety&&<small>Upload ulang Master Paddock untuk merekam luas per variety.</small>}</div>}</td><td>{varietyTotal>0?formatHa(varietyTotal,4):'-'}</td><td><strong>{formatHa(row.areaPlantedHa,4)}</strong></td><td>{varietyTotal>0?formatHa(areaGap,4):'-'}</td><td>{formatHa(progressInRange(row.plantProgress,dateFrom,dateTo),4)}</td><td>{formatHa(progressInRange(row.harvestProgress,dateFrom,dateTo),4)}</td><td><span className="badge">{row.currentStage}</span></td><td>{formatHa(row.harvestedCurrentStageHa,4)}</td><td>{formatHa(row.remainingHarvestCurrentStageHa,4)}</td><td>{formatDate(row.lastHarvestDate)}</td><td>{row.sourceFileName||'-'}</td></tr>})}{!busy&&!filtered.length&&<tr><td colSpan={16} className="empty">Belum ada Master Paddock tersimpan atau tidak ada data sesuai filter.</td></tr>}</tbody></table></div>
      <TablePaginationFooter visibleCount={rowPager.visibleCount} totalCount={rowPager.totalCount} hasMore={rowPager.hasMore} loading={busy} itemLabel="paddock" onLoadMore={rowPager.loadMore}/>
    </div>
    <div className="panel">
      <div className="section-head"><div><h3>Riwayat Import Terakhir</h3><p className="muted">20 batch Master Paddock terbaru.</p></div></div>
      <div className="table-wrap"><table><thead><tr><th>Waktu</th><th>Batch</th><th>Company</th><th>Farm</th><th>File</th><th>Create</th><th>Update</th><th>Tidak berubah</th><th>Warning</th><th>Oleh</th></tr></thead><tbody>{logs.map(log=><tr key={log.batchId}><td>{formatDateTime(log.importedAt)}</td><td>{log.batchId}</td><td>{log.companyCode}</td><td>{log.farmScope==='ALL'?'Semua':log.farmScope}</td><td>{log.sourceFileName||'-'}</td><td>{log.created}</td><td>{log.updated}</td><td>{log.unchanged}</td><td>{log.warnings}</td><td>{log.importedBy||'-'}</td></tr>)}{!logs.length&&<tr><td colSpan={10} className="empty">Belum ada riwayat import.</td></tr>}</tbody></table></div>
    </div>
  </section>
}