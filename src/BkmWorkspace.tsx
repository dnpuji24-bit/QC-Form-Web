import {useEffect,useMemo,useRef,useState,type ClipboardEvent,type KeyboardEvent,type ReactNode} from 'react'
import {Alert,AutoComplete,Button,Input,InputNumber,Modal,Popover,Select,Tooltip,message as antdMessage} from 'antd'
import {firebaseAuth} from './firebase'
import {canEditAccess} from './accessControl'
import {bkmAvailableCandidates,type BkmCandidate} from './bkmAggregation.mjs'
import {bkmManualCandidate,type BkmActivity,type BkmPaddock} from './bkmRealization.mjs'
import {loadBkmCandidates,listBkm,saveBkm,loadBkmFormat,saveBkmFormat,syncBkmToActualPlan,type BkmDocument,type BkmInputRow,type BkmMaterialEntry,type BkmTotalInput} from './bkmFirestore'
import {flushBkmOfflineQueue,queueBkmRecapOffline} from './planAndBkmOfflineSync'
import {bkmOperationCandidate,bkmOperationFields,bkmOperationIncomplete,bkmOperationRows,operationFieldLimits,type BkmOperationFields,type BkmResolvedRow} from './bkmOperation'
import {buildBkmActualPlan,buildCleanedBkmDocument,ensureBkmRowKeys,extractBkmRecapWoNumbers,normalizeBkmShift,resolveActualQuantity,shouldAutoSyncBkmSource,sortAndFilterBkmRecaps,summarizeBkmRecapJobs,type BkmRecapSortBy,type BkmRecapSortDir} from './bkmActualSync.mjs'
import {BKM_PAPER_SIZES,DEFAULT_BKM_PDF_LAYOUT,buildBkmPrintPageCss,computeBkmPdfMetrics,normalizeBkmPdfLayout,type BkmPaperSize,type BkmPdfLayoutConfig,type BkmPdfOrientation} from './bkmPdfLayout.mjs'
import {buildBkmPdfDocument,type BkmPdfRecapInput} from './bkmPdfBuilder.mjs'
import {blankMaterial,hasMaterial} from './bkmMaterial'
import {buildBkmWithdrawalMaterialGrid,reconcileBkmMaterialRow,recomputeMaterialSheetShi,type BkmMaterialReconciliation} from './bkmMaterialSource.mjs'
import type {User} from './types'
import {witToday} from './witTime'
import {TableSkeletonRows} from './components/TableSkeletonRows'
import {TablePaginationFooter} from './components/TablePaginationFooter'
import {useProgressiveRows} from './hooks/useProgressiveRows'
import {buildBkmBulkArchiveName,buildBkmBulkFileName,buildStoreZip,resolveBkmBulkTargets} from './bkmBulkExport.mjs'
import './bkm.css'

type BkmGlobalFormat={
 sheetTitle:string
 operationColumns:string[]
 materialColumns:string[]
 pdfLayout:BkmPdfLayoutConfig
}

function ToolbarIcon({name}:{name:'save'|'excel'|'print'|'info'|'check'|'clear'|'copy'|'trash'|'send'|'pdf'|'clean'|'sync'|'draft'}){
 const paths={
  save:'M5 3h12l4 4v14H3V3h2zm2 0v7h10V3M7 21v-7h10v7',
  excel:'M5 3h10l4 4v14H5z M15 3v5h4 M8 11l5 7m0-7l-5 7',
  print:'M7 8V3h10v5M7 17H3V8h18v9h-4M7 13h10v8H7z M17 11h1',
  info:'M12 11v6m0-10h.01 M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0',
  check:'m5 12 4 4L19 6',
  clear:'M6 6l12 12M18 6L6 18',
  copy:'M8 8h12v12H8z M4 16V4h12',
  trash:'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
  send:'M22 2 11 13 M22 2 15 22 11 13 2 9 22 2',
  pdf:'M6 2h9l5 5v15H6z M15 2v5h5 M9 13h6 M9 17h4',
  clean:'M20 20H7L3 16c-.8-.8-.8-2 0-2.8L13.4 2.8c.8-.8 2-.8 2.8 0L21 7.6c.8.8.8 2 0 2.8L11.5 20 M8.5 7.5l8 8',
  sync:'M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8 M3 3v5h5 M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16 M16 16h5v5',
  draft:'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z M14 3v5h5 M12 11v6 M9.5 14.5 12 17l2.5-2.5',
 }
 return <svg aria-hidden="true" focusable="false" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]}/></svg>
}
const today=()=>witToday()
function shiftIsoDate(baseIso:string,deltaDays:number){
 const d=new Date(baseIso+'T00:00:00Z')
 if(Number.isNaN(d.getTime()))return baseIso
 d.setUTCDate(d.getUTCDate()+deltaDays)
 return d.toISOString().slice(0,10)
}
const makeRowKey=()=>((globalThis.crypto?.randomUUID?.()||'r_'+Date.now().toString(36)+'_'+Math.random().toString(36).slice(2,8)).replace(/[^A-Za-z0-9_-]/g,'').slice(0,24))
const blank=(extraCount=0):BkmInputRow=>({rowKey:makeRowKey(),filterWo:'',candidate:null,bkm:'',shift:'',note:'',extra:Array(extraCount).fill(''),hiManual:true,hiOverride:null,hkOverride:null,operationFields:{}})
const initial=(format?:BkmGlobalFormat):BkmDocument=>{
 const opCols=format?.operationColumns||[],matCols=format?.materialColumns||[]
 return {
  id:'',revision:0,date:today(),company:'',division:'UnM',number:'',
  sheetTitle:format?.sheetTitle||'REKAP BUKU KERJA MANDOR',
  rows:Array.from({length:10},()=>blank(opCols.length)),
  operationColumns:[...opCols],
  materialColumns:[...matCols],
  materialEntries:matCols.length?Array.from({length:10},()=>blankMaterial(matCols.length)):undefined,
 }
}
const format=(n:number|null|undefined)=>n===null||n===undefined?'':n.toLocaleString('id-ID',{maximumFractionDigits:4})
const formatPercent=(n:number|null)=>n===null?'':n.toLocaleString('id-ID',{maximumFractionDigits:0})+'%'
const operationGrid=(doc:BkmDocument)=>bkmOperationRows(doc.rows,doc.company)
const actualRows=(doc:BkmDocument)=>operationGrid(doc).filter(row=>row.candidate)
const autoMaterial=(doc:BkmDocument):BkmMaterialEntry[]=>{
 const seen=new Set<string>()
 const rows:BkmMaterialEntry[]=[]
 const colCount=doc.materialColumns?.length||0
 for(const r of actualRows(doc)){
  const pid=r.candidate!.pid.trim().toUpperCase()
  const wo=r.candidate!.wo.trim().toUpperCase()
  const pairKey=JSON.stringify([pid,wo])
  if(seen.has(pairKey))continue
  seen.add(pairKey)
  for(const m of r.candidate!.material){
   rows.push({
    pid:r.candidate!.pid,
    code:m.code,
    name:m.name,
    unit:m.unit,
    hi:m.hi,
    shi:m.shi,
    wo:r.candidate!.wo,
    bkm:r.bkm,
    note:m.yonyouNumbers?.length?`Pengambilan ${m.yonyouNumbers.join(', ')}`:'Dari Pengambilan Material',
    extra:Array(colCount).fill(''),
   })
  }
 }
 return rows
}
function materialGrid(doc:BkmDocument){
 const colCount=doc.materialColumns?.length||0
 if(doc.materialEntries?.length)return doc.materialEntries.map(m=>({...m,extra:Array.from({length:colCount},(_,j)=>m.extra?.[j]||'')})
 )
 const automatic=doc.materialEntries??autoMaterial(doc)
 const normalized=automatic.map(m=>({...m,extra:Array.from({length:colCount},(_,j)=>m.extra?.[j]||'')}))
 return [...normalized,...Array.from({length:Math.max(0,10-normalized.length)},()=>blankMaterial(colCount))]
}
const materialValues=(m:BkmMaterialEntry,i:number,extraCount=m.extra.length)=>[i+1,m.pid,m.code,m.name,m.unit,m.hi??'',m.shi??'',m.wo,m.bkm,m.note,...Array.from({length:extraCount},(_,j)=>m.extra?.[j]||'')]
const effective=(r:BkmResolvedRow,field:'hk'|'target'|'hi'|'shi')=>field==='hk'?(r.hkOverride??r.candidate?.hk??null):field==='target'?(r.candidate?.wo?r.candidate.target:null):field==='hi'?r.realization.hi:r.realization.balance
const notes=(r:BkmInputRow)=>[r.note,...(r.candidate?.warnings||[])].filter(Boolean).join(' · ')
const effectiveShift=(r:BkmInputRow)=>normalizeBkmShift(r.shift||r.candidate?.shift)
function operationUnit(rows:BkmInputRow[]){
 const units=new Set(rows.map(row=>row.candidate?.uom.trim()||''))
 return units.size===1?[...units][0]:null
}
function total(rows:BkmResolvedRow[],field:'hk'|'target'|'shi'){
 const entries=field==='hk'?rows:rows.filter(row=>!row.repeatedWork)
 return entries.length&&(field==='hk'||operationUnit(rows)!==null)&&entries.every(r=>effective(r,field)!==null)?
  entries.reduce((sum,row)=>sum+(effective(row,field)??0),0):null
}
const unitKey=(unit:string)=>unit.trim().toLowerCase()
function operationSummary(rows:BkmResolvedRow[],input?:BkmTotalInput){
 const units=[...new Map(rows.flatMap(row=>{
  const unit=row.candidate?.uom.trim()
  return unit?[[unitKey(unit),unit] as const]:[]
 })).values()]
 const selected=input?units.find(unit=>unitKey(unit)===unitKey(input.uom)):undefined
 const unit=selected??(units.length===1?units[0]:'')
 const quantities=unit?rows.filter(row=>unitKey(row.candidate?.uom||'')===unitKey(unit))
  .map(row=>effective(row,'hi')).filter(value=>value!==null):[]
 const automatic=quantities.length?quantities.reduce((sum,value)=>sum+value,0):null
 const hi=selected?input?.hiOverride??automatic:automatic
 return {units,unit,hi,hk:total(rows,'hk'),target:total(rows,'target'),shi:total(rows,'shi')}
}
const values=(r:BkmResolvedRow,i:number,extraCount=0)=>{
 const c=r.candidate,a=r.realization
 const extra=Array.from({length:extraCount},(_,j)=>r.extra?.[j]||'')
 return [i+1,c?.operationCode||'',c?.description||'',c?.pid||'',c?.area??'',effective(r,'hk')??'',c?.uom||'',effective(r,'target')??'',a.hi??'',a.balance??'',a.progress!=null?a.progress/100:'',c?.wo||'',r.bkm,effectiveShift(r),notes(r),...extra]
}
const opHeaders=['No','Opr Code','Desc','Paddock / Block','Luas Area','Jml HK','UoM','Luas WO','HI','SHI','%','No WO','No BKM','Shift','Keterangan']
const matHeaders=['No','Block/Paddock','No Material','Nama Material','UoM','Qty HI','Qty SHI','No WO','No BKM','Keterangan']

function triggerBlobDownload(blob:Blob,fileName:string){
 const url=URL.createObjectURL(blob)
 const a=document.createElement('a');a.href=url;a.download=fileName;document.body.appendChild(a)
 try{a.click()}finally{a.remove();window.setTimeout(()=>URL.revokeObjectURL(url),1000)}
}

async function buildBkmWorkbookBytes(report:BkmDocument,sheetTitle?:string,pdfLayout?:BkmPdfLayoutConfig){
 const {buildBkmWorkbook}=await import('./bkmTemplateWorkbook.mjs')
 const rows=actualRows(report)
 const summary=operationSummary(rows,report.operationTotal)
 const opExtra=report.operationColumns||[],matExtra=report.materialColumns||[]
 const wb=buildBkmWorkbook({
  number:report.number,company:report.company,division:report.division,date:report.date,
  sheetTitle:sheetTitle||report.sheetTitle||'REKAP BUKU KERJA MANDOR',
  operations:operationGrid(report).map((r,i)=>values(r,i,opExtra.length)),
  operationColumns:opExtra,
  materials:materialGrid(report).map((m,i)=>materialValues(m,i,matExtra.length)),
  materialColumns:matExtra,
  exactRowCounts:true,
  totals:['Total','','','','',summary.hk,summary.unit,summary.target,summary.hi,summary.shi],
  pdfLayout,
 })
 const buffer=await wb.xlsx.writeBuffer()
 return {bytes:new Uint8Array(buffer),rowCount:rows.length}
}

async function downloadExcel(report:BkmDocument,user?:User,sheetTitle?:string,pdfLayout?:BkmPdfLayoutConfig){
 const {bytes,rowCount}=await buildBkmWorkbookBytes(report,sheetTitle,pdfLayout)
 const fileName='Rekap-BKM-'+report.date+'.xlsx'
 triggerBlobDownload(new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),fileName)
 const [{logExcelExchangeAudit},{archiveExcelToPrivateStorage}]=await Promise.all([import('./excelExchange'),import('./qcExcelStorageClient')])
 const archived=await archiveExcelToPrivateStorage({direction:'export',pageKey:'rekap_bkm',formatVersion:'v1',fileName,bytes:bytes.buffer})
 await logExcelExchangeAudit({user,modul:'rekap_bkm',jenis:'ekspor',berkas:fileName,versiFormat:'v1',jumlahBaris:rowCount,jumlahGagal:0,status:'BERHASIL',berkasStoragePath:archived?.objectPath,storageBucket:archived?.bucket})
}

function toBkmPdfRecapInput(doc:BkmDocument,fallbackTitle='REKAP BUKU KERJA MANDOR'):BkmPdfRecapInput{
 const opExtra=doc.operationColumns||[],matExtra=doc.materialColumns||[]
 const allOps=operationGrid(doc),allMats=materialGrid(doc)
 const summary=operationSummary(allOps.filter(row=>row.candidate),doc.operationTotal)
 const formatCell=(v:unknown,colIdx:number)=>{
  if(colIdx===10&&typeof v==='number')return formatPercent(v*100)
  if(typeof v==='number')return format(v)
  return v===null||v===undefined?'':String(v)
 }
 return {
  sheetTitle:doc.sheetTitle||fallbackTitle||'REKAP BUKU KERJA MANDOR',
  number:doc.number||'',
  company:doc.company||'',
  division:doc.division||'',
  date:doc.date||'',
  inputtedByLabel:doc.inputtedByLabel||'',
  operationColumns:[...opExtra],
  materialColumns:[...matExtra],
  operationRows:allOps.map((r,i)=>({
   cells:values(r,i,opExtra.length).map((v,j)=>formatCell(v,j)),
   isEmpty:!(r.candidate||r.bkm.trim()||r.note.trim()||(r.extra||[]).some(Boolean)),
  })),
  materialRows:allMats.map((m,i)=>({
   cells:materialValues(m,i,matExtra.length).map(v=>typeof v==='number'?format(v):(v===null||v===undefined?'':String(v))),
   isEmpty:!hasMaterial(m),
  })),
  totals:{
   hk:summary.hk!==null?format(summary.hk):'',
   unit:summary.unit||'',
   target:summary.target!==null?format(summary.target):'',
   hi:summary.hi!==null?format(summary.hi):'',
   shi:summary.shi!==null?format(summary.shi):'',
  },
 }
}

async function downloadBkmPdf(report:BkmDocument,sheetTitle:string,layout:BkmPdfLayoutConfig){
 const {jsPDF}=await import('jspdf')
 const recap=toBkmPdfRecapInput(report,sheetTitle)
 const {pdf,pageCount}=buildBkmPdfDocument(jsPDF,[recap],layout,{bulkMode:false})
 pdf.save('Rekap-BKM-'+(report.date||'rekap')+'.pdf')
 return {pageCount}
}

// Balanced widths in cm (total 34.0 cm) so No WO stays 1-line and Keterangan is roomy.
const opPaperWidths=[1.05,2.05,3.9,2.8,1.55,1.45,1.2,1.65,1.55,1.65,1.3,3.15,2.45,1.3,6.95]
const matPaperWidths=[1.2,3.55,3.25,6.8,1.55,2.05,2.2,3.75,3.25,6.4]
const toCssPixels=(cm:number)=>cm*96/2.54
const baseMatEntryWidths=matPaperWidths.map(toCssPixels)
const gridWidth=(widths:number[])=>widths.reduce((sum,width)=>sum+width,0)
function EntryCols({widths}:{widths:number[]}){return <colgroup>{widths.map((w,i)=><col key={i} style={{width:w}}/>)}</colgroup>}
function PaperCols({widths}:{widths:number[]}){
 const sum=gridWidth(widths)
 return <colgroup>{widths.map((v,i)=><col key={i} style={{width:(v/sum*100)+'%'}}/>)}</colgroup>
}
function SheetHeading({title,columns,extraColumns=0}:{title:string;columns:number;extraColumns?:number}){
 return <>
  <tr className="bkm-sheet-band"><th colSpan={columns}>{title}</th>{extraColumns>0&&<td colSpan={extraColumns}/>}</tr>
  <tr className="bkm-sheet-gap" aria-hidden="true"><td colSpan={columns+extraColumns}/></tr>
 </>
}
function OperationHeader({extra=[],actions=false,addColSlot,onRemoveCol}:{extra?:string[];actions?:boolean;addColSlot?:ReactNode;onRemoveCol?:(index:number)=>void}){
 const extraEndCols=(actions?1:0)+(addColSlot?1:0)
 return <thead>
  <SheetHeading title="Operation" columns={opHeaders.length+extra.length} extraColumns={extraEndCols}/>
  <tr className="bkm-sheet-header">
   <th scope="col" className="bkm-frozen-no" rowSpan={3}>No</th>
   <th colSpan={2}>Pekerjaan</th><th colSpan={2}>Field</th><th colSpan={6}>Target Kerja</th>
   {opHeaders.slice(11).map(h=><th scope="col" rowSpan={3} key={h}>{h}</th>)}
   {extra.map((h,idx)=><th scope="col" rowSpan={3} key={h}><span className="bkm-th-extra">{h}{onRemoveCol&&<button type="button" className="bkm-col-remove" title={'Hapus kolom '+h} aria-label={'Hapus kolom Operation '+h} onClick={()=>onRemoveCol(idx)}>×</button>}</span></th>)}
   {actions&&<th scope="col" rowSpan={3}>Aksi</th>}
   {addColSlot&&<th scope="col" rowSpan={3} className="bkm-add-col-th">{addColSlot}</th>}
  </tr>
  <tr className="bkm-sheet-header">
   {opHeaders.slice(1,8).map(h=><th scope="col" rowSpan={2} key={h}>{h}</th>)}
   <th colSpan={3}>Actual</th>
  </tr>
  <tr className="bkm-sheet-header">{opHeaders.slice(8,11).map(h=><th scope="col" key={h}>{h}</th>)}</tr>
 </thead>
}
function MaterialHeader({extra,actions=false,addColSlot,onRemoveCol}:{extra:string[];actions?:boolean;addColSlot?:ReactNode;onRemoveCol?:(index:number)=>void}){
 return <thead>
  <SheetHeading title="Material" columns={matHeaders.length} extraColumns={extra.length+(actions?1:0)+(addColSlot?1:0)}/>
  <tr className="bkm-sheet-header">
   {matHeaders.map((h,i)=><th scope="col" className={i===0?'bkm-frozen-no':undefined} key={h}>{h}</th>)}
   {extra.map((h,idx)=><th scope="col" key={h}><span className="bkm-th-extra">{h}{onRemoveCol&&<button type="button" className="bkm-col-remove" title={'Hapus kolom '+h} aria-label={'Hapus kolom Material '+h} onClick={()=>onRemoveCol(idx)}>×</button>}</span></th>)}
   {actions&&<th scope="col">Aksi</th>}
   {addColSlot&&<th scope="col" className="bkm-add-col-th">{addColSlot}</th>}
  </tr>
 </thead>
}
function BkmPaperSheet({report,sheetTitle='REKAP BUKU KERJA MANDOR',pdfLayout=DEFAULT_BKM_PDF_LAYOUT,onEditMaterial}:{
 report:BkmDocument;sheetTitle?:string;pdfLayout?:BkmPdfLayoutConfig;onEditMaterial?:()=>void;
}){
 const opExtra=report.operationColumns||[],matExtra=report.materialColumns||[]
 const allOps=operationGrid(report),allMats=materialGrid(report)
 const ops=pdfLayout.hideEmptyRows?allOps.filter((r,i)=>r.candidate||r.bkm.trim()||r.note.trim()||(r.extra||[]).some(Boolean)||i===0):allOps
 const mats=pdfLayout.hideEmptyRows?allMats.filter((m,i)=>hasMaterial(m)||i===0):allMats
 const opWidths=[...opPaperWidths,...opExtra.map(()=>3.2)]
 const matWidths=[...matPaperWidths,...matExtra.map(()=>3.2)]
 return <>
  <h2 className="bkm-sheet-title">{sheetTitle.trim()||'REKAP BUKU KERJA MANDOR'}</h2>
  <div className="bkm-print-meta">{[['No',report.number],['PT',report.company],['Divisi',report.division],['Tanggal',report.date]].map(([k,v])=><div key={k}><b>{k}</b><span>: {v}</span></div>)}</div>
  <table className="bkm-print-table bkm-sheet-grid bkm-operation-sheet"><PaperCols widths={opWidths}/><OperationHeader extra={opExtra}/>
   <tbody>{ops.map((row,i)=><tr key={row.rowKey||i}>{values(row,i,opExtra.length).map((v,j)=><td className={j>0&&typeof v==='number'?'bkm-sheet-numeric':undefined} key={j}>{j===10&&typeof v==='number'?formatPercent(v*100):typeof v==='number'?format(v):v}</td>)}</tr>)}</tbody>
   <OperationTotal rows={allOps.filter(row=>row.candidate)} input={report.operationTotal} extraOpCount={opExtra.length}/>
  </table>
  {onEditMaterial&&pdfLayout.showMaterialTable&&<Button className="bkm-paper-material-edit" onClick={onEditMaterial}>Isi Material</Button>}
  {pdfLayout.showMaterialTable&&<table className="bkm-print-table bkm-sheet-grid bkm-material-sheet"><PaperCols widths={matWidths}/><MaterialHeader extra={matExtra}/>
   <tbody>{mats.map((m,i)=><tr key={i}>{materialValues(m,i,matExtra.length).map((v,j)=><td className={j>0&&typeof v==='number'?'bkm-sheet-numeric':undefined} key={j}>{typeof v==='number'?format(v):v}</td>)}</tr>)}</tbody>
  </table>}
  {pdfLayout.showSignature&&<table className="bkm-sign"><thead><tr><th>Disetujui Oleh</th><th>Diverifikasi oleh,</th><th>Dibuat oleh,</th></tr></thead><tbody><tr><td/><td/><td/></tr></tbody><tfoot><tr><th>General Manager</th><th>Manager</th><th>Asisten</th></tr></tfoot></table>}
 </>
}
function Paper({report,onEditMaterial,sheetTitle='REKAP BUKU KERJA MANDOR',pdfLayout=DEFAULT_BKM_PDF_LAYOUT,onPdfLayoutChange,onResetLayout,pdfBusy=false,onDownloadPdf,onPrintBrowser}:{
 report:BkmDocument;onEditMaterial?:()=>void;sheetTitle?:string;pdfLayout?:BkmPdfLayoutConfig;
 onPdfLayoutChange?:(patch:Partial<BkmPdfLayoutConfig>)=>void;onResetLayout?:()=>void;pdfBusy?:boolean;
 onDownloadPdf?:()=>void;onPrintBrowser?:()=>void;
}){
 const opExtra=report.operationColumns||[],matExtra=report.materialColumns||[]
 const opWidths=[...opPaperWidths,...opExtra.map(()=>3.2)]
 const matWidths=[...matPaperWidths,...matExtra.map(()=>3.2)]
 const opWidthPx=gridWidth(opWidths.map(toCssPixels))
 const matWidthPx=gridWidth(matWidths.map(toCssPixels))
 const contentWidthPx=Math.max(opWidthPx,matWidthPx)
 const metrics=computeBkmPdfMetrics(pdfLayout,contentWidthPx)
 const scaleStyle=metrics.effectiveScale!==1?{
  transform:`scale(${metrics.effectiveScale})`,
  transformOrigin:'top left',
  width:contentWidthPx,
 }:{width:'100%'}

 return <div className="bkm-preview-studio">
  {onPdfLayoutChange&&<div className="bkm-pdf-controls" aria-label="Pengaturan Tata Letak PDF">
   <div className="bkm-pdf-controls-head">
    <div className="bkm-eyebrow-row">
     <span className="bkm-eyebrow-pill">PREVIEW &amp; TATA LETAK PDF</span>
     <span className="bkm-format-global-pill">Format tersimpan otomatis semua PT</span>
    </div>
   </div>
   <div className="bkm-pdf-controls-grid">
    <label>Kertas
     <select aria-label="Kertas PDF" value={pdfLayout.paperSize} onChange={e=>onPdfLayoutChange({paperSize:e.target.value as BkmPaperSize})}>
      {(Object.keys(BKM_PAPER_SIZES) as BkmPaperSize[]).map(k=><option key={k} value={k}>{BKM_PAPER_SIZES[k].label}</option>)}
     </select>
    </label>
    <label>Orientasi
     <select aria-label="Orientasi PDF" value={pdfLayout.orientation} onChange={e=>onPdfLayoutChange({orientation:e.target.value as BkmPdfOrientation})}>
      <option value="landscape">Landscape (Melebar)</option>
      <option value="portrait">Portrait (Berdiri)</option>
     </select>
    </label>
    <label>Margin
     <select aria-label="Margin PDF" value={String(pdfLayout.marginMm)} onChange={e=>onPdfLayoutChange({marginMm:Number(e.target.value)})}>
      <option value="6">Tipis (6 mm)</option>
      <option value="10">Normal (10 mm)</option>
      <option value="15">Lebar (15 mm)</option>
     </select>
    </label>
    <label>Ukuran Font
     <select aria-label="Ukuran Font PDF" value={String(pdfLayout.fontSizePt)} onChange={e=>onPdfLayoutChange({fontSizePt:Number(e.target.value)})}>
      <option value="8">Kecil (8 pt)</option>
      <option value="9.5">Sedang (9,5 pt)</option>
      <option value="11">Normal (11 pt)</option>
     </select>
    </label>
    <div className="bkm-pdf-scale-box">
     <label className="bkm-pdf-check-pill"><input type="checkbox" checked={pdfLayout.fitToWidth} onChange={e=>onPdfLayoutChange({fitToWidth:e.target.checked})}/><span>Pas 1 halaman lebar ({metrics.effectivePercent}%)</span></label>
     {!pdfLayout.fitToWidth&&<div className="bkm-pdf-slider-row"><input type="range" aria-label="Skala Manual PDF" min={55} max={115} value={pdfLayout.scalePercent} onChange={e=>onPdfLayoutChange({scalePercent:Number(e.target.value)})}/><span>{pdfLayout.scalePercent}%</span></div>}
    </div>
    <div className="bkm-pdf-toggles">
     <label className="bkm-pdf-check-pill"><input type="checkbox" checked={pdfLayout.hideEmptyRows} onChange={e=>onPdfLayoutChange({hideEmptyRows:e.target.checked})}/><span>Sembunyikan baris kosong</span></label>
     <label className="bkm-pdf-check-pill"><input type="checkbox" checked={pdfLayout.showMaterialTable} onChange={e=>onPdfLayoutChange({showMaterialTable:e.target.checked})}/><span>Tabel Material</span></label>
     <label className="bkm-pdf-check-pill"><input type="checkbox" checked={pdfLayout.showSignature} onChange={e=>onPdfLayoutChange({showSignature:e.target.checked})}/><span>Tanda Tangan</span></label>
    </div>
   </div>
   <div className="bkm-pdf-actions">
    <span className="bkm-pdf-metric-note">Area cetak: {metrics.printableWidthMm.toFixed(0)} × {metrics.printableHeightMm.toFixed(0)} mm · Skala {metrics.effectivePercent}% · Anti-potong baris · Header berulang · Anti tanda tangan yatim</span>
    <div className="bkm-pdf-action-buttons">
     {onResetLayout&&<button type="button" className="bkm-secondary-cta ux-bounce-glass" onClick={onResetLayout}>Reset Tata Letak</button>}
     {onPrintBrowser&&<button type="button" className="bkm-secondary-cta ux-bounce-glass" onClick={onPrintBrowser}><ToolbarIcon name="print"/>Cetak / PDF Browser</button>}
     {onDownloadPdf&&<button type="button" className="bkm-primary-cta ux-bounce-glass" disabled={pdfBusy} onClick={onDownloadPdf}><ToolbarIcon name="pdf"/>{pdfBusy?'Membuat PDF…':'Unduh File PDF (.pdf)'}</button>}
    </div>
   </div>
  </div>}

  <div className="bkm-paper">
   <div className="bkm-paper-page" style={{width:metrics.pageWidthPx,minHeight:metrics.pageHeightPx,padding:`${pdfLayout.marginMm}mm`}}>
    <div className="bkm-paper-scale-frame" style={{width:Math.round(contentWidthPx*metrics.effectiveScale)}}>
     <div className="bkm-paper-content" style={{...scaleStyle,['--bkm-print-font' as string]:pdfLayout.fontSizePt+'pt'}}>
      <BkmPaperSheet report={report} sheetTitle={sheetTitle} pdfLayout={pdfLayout} onEditMaterial={onEditMaterial}/>
     </div>
    </div>
   </div>
  </div>
 </div>
}
function OperationTotal({rows,input,actions=false,addColSlot=false,extraOpCount=0,onChange}:{rows:BkmResolvedRow[];input?:BkmTotalInput;actions?:boolean;addColSlot?:boolean;extraOpCount?:number;onChange?:(value:BkmTotalInput)=>void}){
 const {units,unit,hi,hk,target,shi}=operationSummary(rows,input)
 const [search,setSearch]=useState<string|null>(null)
 return <tfoot className="bkm-operation-total"><tr>
  <td colSpan={5}>Total</td>
  <td className="bkm-sheet-numeric">{format(hk)}</td>
  <td className="bkm-total-unit">{onChange?<OperationCell field="uom" label="UoM Total" value={search??unit}
   disabled={!units.length} options={units.map(value=>({value,label:value}))} onChange={setSearch}
   onSelect={option=>{setSearch(null);if(unitKey(option.value)!==unitKey(unit))onChange({uom:option.value,hiOverride:null})}}
   onCommit={()=>setSearch(null)}/>:unit}</td>
  <td className="bkm-sheet-numeric">{format(target)}</td>
  <td className="bkm-sheet-numeric">{onChange?<InputNumber size="small" variant="borderless" controls={false}
   aria-label="Total HI" title="Isi angka manual atau kosongkan untuk kembali ke total otomatis" min={0} decimalSeparator=","
   value={hi} disabled={!unit} onChange={value=>onChange({uom:unit,hiOverride:value})}/>:format(hi)}</td>
  <td className="bkm-sheet-numeric">{format(shi)}</td>
  <td/><td colSpan={4+extraOpCount}/>{actions&&<td/>}{addColSlot&&<td className="bkm-auto bkm-add-col-td"/>}
 </tr></tfoot>
}
type OperationOption={value:string;label:string;searchText?:string;detail?:string}
function numberOptions(values:string[],prefix:string):OperationOption[]{
 const numbers=new Map<string,string>()
 for(const value of values){
  const number=value.trim()
  if(number&&!numbers.has(number.toUpperCase()))numbers.set(number.toUpperCase(),number)
 }
 return [...numbers.values()].map(value=>({value,label:value,searchText:prefix+' '+value}))
}
const optionValue=(value:string)=>'\u0000'+value
const searchWords=(value:string)=>value.normalize('NFKD').replace(/\p{M}/gu,'')
 .toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim()
function searchOperationOptions(options:OperationOption[],query:string){
 const words=searchWords(query)
 if(!words)return options
 const terms=words.split(' '),compact=terms.join('')
 return options.flatMap(option=>{
  const label=searchWords(option.label).replaceAll(' ','')
  const text=searchWords(option.searchText||option.label)
  const combined=text.replaceAll(' ','')
  if(!combined.includes(compact)&&!terms.every(term=>text.includes(term)))return []
  const rank=label===compact?0:label.startsWith(compact)?1:combined.includes(compact)?2:3
  return [{option,rank}]
 }).sort((a,b)=>a.rank-b.rank).map(({option})=>option)
}
function OperationCell({field,label,value,disabled,options=[],onChange,onSelect,onCommit}:{
 field:keyof BkmOperationFields|'bkm';label:string;value:string;disabled:boolean;options?:OperationOption[];
 onChange:(value:string)=>void;onSelect?:(option:OperationOption)=>void;onCommit?:()=>void;
}){
 const [open,setOpen]=useState(false)
 const [query,setQuery]=useState('')
 const inputRef=useRef<React.ComponentRef<typeof AutoComplete>>(null)
 const props={'aria-label':label,size:'small' as const,variant:'borderless' as const,value,disabled}
 const maxLength=field==='bkm'?120:operationFieldLimits[field]
 if(!onSelect)return <Input {...props} maxLength={maxLength} onChange={event=>onChange(event.target.value)}/>
 const matches=searchOperationOptions(options,query)
 return <span style={{display:'contents'}} onKeyDownCapture={event=>{
   if(event.key!=='Tab')return
   // Leave the cell without accepting the highlighted suggestion.
   event.stopPropagation()
   setOpen(false)
   setQuery('')
   onCommit?.()
  }}><AutoComplete {...props} className={field==='pid'&&value?'bkm-paddock-filled':undefined}
  ref={inputRef} open={open&&!disabled&&matches.length>0}
  onOpenChange={next=>{setOpen(next);if(!next)setQuery('')}} onBlur={onCommit}
  defaultActiveFirstOption options={matches.map(option=>({...option,value:optionValue(option.value)}))}
  suffix={options.length>0&&<button type="button" className="bkm-dropdown-toggle" disabled={disabled}
   aria-label={'Buka pilihan '+label} aria-expanded={open&&!disabled}
   onMouseDown={event=>{event.preventDefault();event.stopPropagation()}} onClick={event=>{
    event.stopPropagation()
    if(open&&matches.length){setOpen(false);setQuery('');return}
    inputRef.current?.focus()
    setQuery('')
    setOpen(true)
   }}><span aria-hidden="true">▾</span></button>}
  popupMatchSelectWidth={field==='description'?320:240}
  filterOption={false}
  optionRender={({data})=><div>{data.label}{data.detail&&<small className="bkm-option-detail">{data.detail}</small>}</div>}
  onChange={text=>{if(!text.startsWith('\u0000')){const input=text.slice(0,maxLength);setQuery(input);setOpen(true);onChange(input)}}}
  onSelect={(_,option)=>{setOpen(false);setQuery('');onSelect({...option,value:option.value.slice(1)})}}/></span>
}

function readLocalFormat(formatKey:string):BkmGlobalFormat{
 const legacyTitle=(()=>{try{return localStorage.getItem('qc_bkm_sheet_title')||'REKAP BUKU KERJA MANDOR'}catch{return 'REKAP BUKU KERJA MANDOR'}})()
 try{
  const raw=JSON.parse(localStorage.getItem(formatKey)||'null')
  if(raw&&typeof raw==='object'){
   return {
    sheetTitle:typeof raw.sheetTitle==='string'&&raw.sheetTitle.trim()?raw.sheetTitle:legacyTitle,
    operationColumns:Array.isArray(raw.operationColumns)?raw.operationColumns.map(String).filter(Boolean).slice(0,8):[],
    materialColumns:Array.isArray(raw.materialColumns)?raw.materialColumns.map(String).filter(Boolean).slice(0,8):[],
    pdfLayout:normalizeBkmPdfLayout(raw.pdfLayout),
   }
  }
 }catch{}
 return {sheetTitle:legacyTitle,operationColumns:[],materialColumns:[],pdfLayout:DEFAULT_BKM_PDF_LAYOUT}
}

export default function BkmWorkspace({user,offlineOnly=false}:{user:User;offlineOnly?:boolean}){
 const uid=user.firebaseUid||''
 const projectId=firebaseAuth?.app.options.projectId||'default'
 const draftKey='qc_bkm_draft_v1:'+projectId+':'+uid
 const formatKey='qc_bkm_format_v1:'+projectId
 const [globalFormat,setGlobalFormat]=useState<BkmGlobalFormat>(()=>readLocalFormat(formatKey))
 const [report,setReport]=useState<BkmDocument>(()=>{
  const fmt=readLocalFormat(formatKey)
  try{
   const v=JSON.parse(localStorage.getItem(draftKey)||'null')
   if(v?.date&&Array.isArray(v.rows)){
    const rows=ensureBkmRowKeys(v.rows.map((r:BkmInputRow)=>!v.id&&r.hiManual===undefined?{...r,hiManual:true,hiOverride:r.hiOverride??null}:r))
    return {
     ...v,
     rows,
     operationColumns:Array.isArray(v.operationColumns)?v.operationColumns:(!v.id?fmt.operationColumns:[]),
     materialColumns:Array.isArray(v.materialColumns)?v.materialColumns:(!v.id?fmt.materialColumns:undefined),
     sheetTitle:v.sheetTitle||fmt.sheetTitle,
    }
   }
  }catch{}
  return initial(fmt)
 })
 const [candidates,setCandidates]=useState<BkmCandidate[]>([])
 const [masterActivities,setMasterActivities]=useState<BkmActivity[]>([])
 const [masterPaddocks,setMasterPaddocks]=useState<BkmPaddock[]>([])
 const [masterMaterials,setMasterMaterials]=useState<{code:string;name:string;unit:string}[]>([])
 const [materialWithdrawals,setMaterialWithdrawals]=useState<Array<Record<string,unknown>>>([])
 const [bkmActuals,setBkmActuals]=useState<Array<Record<string,unknown>>>([])
 const [loadedDate,setLoadedDate]=useState('')
 const [loadedAt,setLoadedAt]=useState('')
 const [sourceSyncing,setSourceSyncing]=useState(false)
 const lastAutoSyncKeyRef=useRef('')
 const [saved,setSaved]=useState<BkmDocument[]>([])
 const [selectedSavedIds,setSelectedSavedIds]=useState<string[]>([])
 const [bulkBusy,setBulkBusy]=useState<null|'excel'|'pdf'>(null)
 const [bulkProgress,setBulkProgress]=useState('')
 const bulkCancelRef=useRef(false)
 const [filterDateFrom,setFilterDateFrom]=useState(()=>report.date||today())
 const [filterDateTo,setFilterDateTo]=useState(()=>report.date||today())
 const [dataSortBy,setDataSortBy]=useState<BkmRecapSortBy>('date')
 const [dataSortDir,setDataSortDir]=useState<BkmRecapSortDir>('desc')
 const [dataSearch,setDataSearch]=useState('')
 const [view,setView]=useState<'input'|'data'|'preview'>('input')
 const [sheetTitle,setSheetTitle]=useState(()=>report.sheetTitle||globalFormat.sheetTitle||'REKAP BUKU KERJA MANDOR')
 const [pdfLayout,setPdfLayout]=useState<BkmPdfLayoutConfig>(()=>globalFormat.pdfLayout)
 const [addOpColOpen,setAddOpColOpen]=useState(false)
 const [newOpColumn,setNewOpColumn]=useState('')
 const [addColOpen,setAddColOpen]=useState(false)
 const [newColumn,setNewColumn]=useState('')
 const [syncModalOpen,setSyncModalOpen]=useState(false)
 const [summaryDoc,setSummaryDoc]=useState<BkmDocument|null>(null)
 const summaryData=useMemo(()=>summaryDoc?summarizeBkmRecapJobs({
  resolvedRows:actualRows(summaryDoc),
  bkmDocId:summaryDoc.id,
  syncedActualIds:summaryDoc.actualSync?.syncedActualIds||[],
 }):null,[summaryDoc])
 const [syncingActual,setSyncingActual]=useState(false)
 const [dirtySinceSync,setDirtySinceSync]=useState(false)
 const [dirtySinceSave,setDirtySinceSave]=useState(false)
 const [pdfBusy,setPdfBusy]=useState(false)
 const [infoOpen,setInfoOpen]=useState(false)
 const infoWrapRef=useRef<HTMLDivElement>(null)

 useEffect(()=>{
  if(!infoOpen)return
  const onDocClick=(e:MouseEvent)=>{
   if(infoWrapRef.current&&!infoWrapRef.current.contains(e.target as Node))setInfoOpen(false)
  }
  const onKey=(e:globalThis.KeyboardEvent)=>{
   if(e.key==='Escape')setInfoOpen(false)
  }
  document.addEventListener('click',onDocClick)
  document.addEventListener('keydown',onKey)
  return()=>{
   document.removeEventListener('click',onDocClick)
   document.removeEventListener('keydown',onKey)
  }
 },[infoOpen])

 useEffect(()=>{try{localStorage.setItem('qc_bkm_sheet_title',sheetTitle)}catch{}},[sheetTitle])
 const materialTable=useRef<HTMLTableElement>(null)
 const focusMaterial=useRef(false)
 useEffect(()=>{
  if(view==='input'&&focusMaterial.current){
   focusMaterial.current=false
   const first=materialTable.current?.querySelector<HTMLInputElement>('tbody input:not([disabled])')
   first?.scrollIntoView({block:'center',inline:'nearest'})
   first?.focus({preventScroll:true})
  }
 },[view])
 const [busy,setBusy]=useState(false)
 const [notice,noticeHolder]=antdMessage.useMessage()
 const [saving,setSaving]=useState(false)
 const [saveConfirmed,setSaveConfirmed]=useState(false)
 const saveLock=useRef(false)
 const successTimer=useRef<number|undefined>(undefined)
 const setMessage=(value:string)=>{if(value)void notice.open({type:value.includes('disimpan dan dikonfirmasi')||value.includes('Draft lokal tersimpan')||value.includes('Format baru')||value.includes('Actual Plan')||value.includes('Form Rekap BKM dibersihkan')||value.includes('tersinkron otomatis')?'success':'info',content:value,duration:4.5,key:'bkm-feedback'});else notice.destroy('bkm-feedback')}
 useEffect(()=>()=>{if(successTimer.current!==undefined)window.clearTimeout(successTimer.current)},[])
 const [error,setError]=useState('')
 const requestId=useRef(0)
 const canCreateOrEditBkm=canEditAccess(user,'data_plan_actual')
 const isForeignRecap=Boolean(report.id&&report.ownerUid&&report.ownerUid!==uid&&user.role!=='owner')
 const editable=canCreateOrEditBkm&&!isForeignRecap
 const [online,setOnline]=useState(()=>navigator.onLine)
 useEffect(()=>{const update=()=>setOnline(navigator.onLine);window.addEventListener('online',update);window.addEventListener('offline',update);return()=>{window.removeEventListener('online',update);window.removeEventListener('offline',update)}},[])
 const serverAvailable=online&&!offlineOnly

 useEffect(()=>{
  if(!serverAvailable||!uid)return
  let active=true
  void loadBkmFormat().then(remote=>{
   if(!active||!remote)return
   const normalized:BkmGlobalFormat={
    sheetTitle:remote.sheetTitle||'REKAP BUKU KERJA MANDOR',
    operationColumns:remote.operationColumns||[],
    materialColumns:remote.materialColumns||[],
    pdfLayout:normalizeBkmPdfLayout(remote.pdfLayout),
   }
   setGlobalFormat(normalized)
   setPdfLayout(normalized.pdfLayout)
   try{localStorage.setItem(formatKey,JSON.stringify(normalized))}catch{}
   setReport(old=>{
    if(old.id)return old
    const hasAnyRowContent=old.rows.some(r=>r.candidate||r.bkm.trim()||r.note.trim()||(r.extra||[]).some(Boolean)||Object.values(r.operationFields||{}).some(Boolean))
    if(hasAnyRowContent||(old.operationColumns?.length||0)>0||(old.materialColumns?.length||0)>0)return old
    setSheetTitle(normalized.sheetTitle)
    return {
     ...old,
     sheetTitle:normalized.sheetTitle,
     operationColumns:[...normalized.operationColumns],
     rows:old.rows.map(r=>({...r,extra:Array(normalized.operationColumns.length).fill('')})),
     materialColumns:[...normalized.materialColumns],
     materialEntries:normalized.materialColumns.length?Array.from({length:Math.max(10,old.materialEntries?.length||0)},()=>blankMaterial(normalized.materialColumns.length)):old.materialEntries,
    }
   })
  }).catch(()=>{})
  return()=>{active=false}
 },[serverAvailable,uid,formatKey])

 function persistGlobalFormat(next:BkmGlobalFormat,announce=true){
  setGlobalFormat(next)
  try{localStorage.setItem(formatKey,JSON.stringify(next))}catch{}
  if(serverAvailable&&editable){
   void saveBkmFormat(next).then(()=>{
    if(announce)setMessage('Format baru BKM tersimpan otomatis untuk semua PT.')
   }).catch(()=>{})
  }else if(announce){
   setMessage('Format baru BKM tersimpan di perangkat ini.')
  }
 }

 const grid=operationGrid(report)
 const selected=grid.filter(row=>row.candidate)
 const actualIds=selected.flatMap(r=>r.candidate!.actualIds)
 const gridMaterials=materialGrid(report)
 const operationColumns=report.operationColumns||[]
 const materialColumns=report.materialColumns||[]
 const opEntryWidths=[...opPaperWidths.map(toCssPixels),...operationColumns.map(()=>115),56,38]
 const materialWidths=[...baseMatEntryWidths,...materialColumns.map(()=>110),56,38]
 const operationFields=report.rows.map(bkmOperationFields)
 const materialPaddockOptions=[...new Set(operationFields.map(fields=>fields.pid.trim().toUpperCase()).filter(Boolean))]
  .map(pid=>({value:pid,label:pid}))
 const materialWoOptions=numberOptions(operationFields.map(fields=>fields.wo),'WO')
 const materialBkmOptions=numberOptions(report.rows.map(row=>row.bkm),'BKM')
 const validMaterials=gridMaterials.every(m=>!hasMaterial(m)||(m.pid.trim()&&m.name.trim()&&m.unit.trim()))
 const incompleteOperation=report.rows.some(row=>bkmOperationIncomplete(row,report.company))
 const valid=!incompleteOperation&&validMaterials&&!!report.company.trim()&&!!report.division.trim()&&selected.length>0&&new Set(actualIds).size===actualIds.length&&!selected.some(r=>r.candidate?.conflict||r.candidate?.company!==report.company.toUpperCase())
 const companies=[...new Set([...candidates.map(c=>c.company),...masterPaddocks.map(p=>p.company)])].sort()
 const sourceLoaded=loadedDate===report.date
 const scoped=sourceLoaded?candidates.filter(c=>c.company===report.company.toUpperCase()):[]
 const activitiesByCode=new Map(masterActivities.map(activity=>[activity.operationCode,activity]))
 const paddocksByPid=new Map(masterPaddocks.filter(p=>p.pid&&p.company===report.company.toUpperCase()).map(p=>[p.pid,p]))
 const woOptions=[...new Set(scoped.map(c=>c.wo).filter(Boolean))].sort().map(value=>({value,label:value,searchText:'WO '+value}))

 const syncPreview=useMemo(()=>buildBkmActualPlan({
  bkmDocId:report.id||'draft',
  revision:report.revision+1,
  date:report.date,
  company:report.company,
  number:report.number,
  resolvedRows:grid,
  materialEntries:report.materialEntries||[],
  username:user.username||user.fullName||'',
  existingSyncedIds:report.actualSync?.syncedActualIds||[],
 }),[report,grid,user.username,user.fullName])
 const hasPendingSync=!!report.actualSync&&(dirtySinceSync||report.revision!==report.actualSync.revision)
 const canSyncActual=serverAvailable&&editable&&valid&&!busy&&!saving&&!syncingActual
 const opSummary=useMemo(()=>operationSummary(selected,report.operationTotal),[selected,report.operationTotal])
 const materialReconciliations=useMemo<Array<BkmMaterialReconciliation|null>>(()=>{
  if(!sourceLoaded)return gridMaterials.map(()=>null)
  return gridMaterials.map((row,idx)=>reconcileBkmMaterialRow({
   row,
   allRows:gridMaterials,
   rowIndex:idx,
   date:report.date,
   withdrawals:materialWithdrawals,
   bkmActuals,
   excludeBkmDocId:report.id,
  }))
 },[sourceLoaded,gridMaterials,report.date,report.id,materialWithdrawals,bkmActuals])
 const materialMatchSummary=useMemo(()=>{
  let exact=0,under=0,over=0,none=0,filled=0
  for(let i=0;i<gridMaterials.length;i++){
   if(!hasMaterial(gridMaterials[i]))continue
   const rec=materialReconciliations[i]
   if(!rec||rec.status==='empty')continue
   filled++
   if(rec.status==='exact')exact++
   else if(rec.status==='under')under++
   else if(rec.status==='over')over++
   else if(rec.status==='no_withdrawal')none++
  }
  const activeWithdrawals=materialWithdrawals.filter(w=>w.deleted!==true&&!['cancel','cancelled','canceled','batal','dibatalkan'].includes(String(w.status??'').trim().toLowerCase())&&Number(w.qtyDiambil||0)>0).length
  return {exact,under,over,none,filled,activeWithdrawals}
 },[gridMaterials,materialReconciliations,materialWithdrawals])
 const materialDatalistOptions=useMemo(()=>{
  const seen=new Set<string>()
  const names:string[]=[]
  for(const w of materialWithdrawals){
   const name=String(w.namaMaterial??'').trim()
   const key=name.toUpperCase()
   if(name&&!seen.has(key)){seen.add(key);names.push(name)}
  }
  for(const m of masterMaterials){
   const key=m.name.trim().toUpperCase()
   if(m.name&&!seen.has(key)){seen.add(key);names.push(m.name)}
  }
  return names
 },[materialWithdrawals,masterMaterials])
 function withdrawalMaterialGrid(doc:BkmDocument){
  const colCount=doc.materialColumns?.length||0
  const minRows=Math.max(10,materialGrid(doc).length)
  if(sourceLoaded&&materialWithdrawals.length>0){
   const opRows=actualRows(doc).map(r=>({pid:r.candidate!.pid,wo:r.candidate!.wo,bkm:r.bkm}))
   return buildBkmWithdrawalMaterialGrid({
    date:doc.date,
    bkmDocId:doc.id,
    operationRows:opRows,
    materialColumnsCount:colCount,
    minRows,
    withdrawals:materialWithdrawals,
    bkmActuals,
    masterMaterials:masterMaterials.map(m=>({materialName:m.name,materialCode:m.code,unit:m.unit})),
    fallbackBkmNumber:doc.number,
   })
  }
  const rows=autoMaterial(doc)
  return [...rows,...Array.from({length:Math.max(0,minRows-rows.length)},()=>blankMaterial(colCount))]
 }

 useEffect(()=>()=>{requestId.current++},[])
 const hasInputData=Boolean(
  report.number.trim()
  ||selected.length
  ||incompleteOperation
  ||report.rows.some(r=>r.bkm.trim()||r.note.trim()||(r.extra||[]).some(Boolean))
  ||gridMaterials.some(hasMaterial)
 )
 function markDirty(){
  setDirtySinceSave(true)
  if(report.actualSync)setDirtySinceSync(true)
 }
 function cleanInputForm(){
  if(busy||!canCreateOrEditBkm||(!hasInputData&&!report.id))return
  const needsConfirm=hasInputData&&(!report.id||dirtySinceSave)&&!isForeignRecap
  if(needsConfirm&&!window.confirm('Bersihkan seluruh isian Operation, Material, dan No Rekap untuk mulai input rekap baru? Perubahan yang belum disimpan akan hilang.'))return
  const keepDate=report.date
  const keepCompany=report.company
  const shouldRefreshSource=serverAvailable&&loadedDate===keepDate&&Boolean(report.id||report.actualSync)
  setReport(old=>buildCleanedBkmDocument({
   current:old,
   format:{...globalFormat,sheetTitle},
   createBlankRow:blank,
   createBlankMaterial:blankMaterial,
  }))
  setDirtySinceSync(false)
  setDirtySinceSave(false)
  setSaveConfirmed(false)
  setError('')
  try{localStorage.removeItem(draftKey)}catch{}
  setMessage(`Form Rekap BKM dibersihkan. Siap input rekap baru (${keepCompany||'pilih PT'} · ${keepDate}).`)
  if(shouldRefreshSource){
   const token=++requestId.current
   void loadBkmCandidates(keepDate,'').then(result=>{
    if(token!==requestId.current||firebaseAuth?.currentUser?.uid!==uid)return
    setCandidates(result.candidates)
    setMasterActivities(result.masterActivities)
    setMasterPaddocks(result.masterPaddocks)
    setMasterMaterials(result.masterMaterials)
    setMaterialWithdrawals(result.withdrawals||[])
    setBkmActuals(result.bkmActuals||[])
    setLoadedDate(keepDate)
    setLoadedAt(result.loadedAt)
   }).catch(()=>{})
  }
 }
 function patchHeader<K extends 'date'|'company'|'division'|'number'>(key:K,value:string){
  if((key==='date'||key==='company')&&(selected.length||incompleteOperation)&&!window.confirm('Mengubah tanggal/PT akan mengosongkan isian pekerjaan. Lanjut?'))return
  if(key==='date'||key==='company')setDirtySinceSave(false)
  else markDirty()
  setReport(old=>({
   ...old,
   [key]:value,
   ...(key==='date'||key==='company'?{
    id:'',revision:0,actualSync:undefined,operationTotal:undefined,
    ownerUid:undefined,inputtedByLabel:undefined,inputtedByUsername:undefined,inputtedByRole:undefined,
    rows:Array.from({length:10},()=>blank(globalFormat.operationColumns.length)),
    operationColumns:[...globalFormat.operationColumns],
    materialColumns:[...globalFormat.materialColumns],
    materialEntries:globalFormat.materialColumns.length?Array.from({length:10},()=>blankMaterial(globalFormat.materialColumns.length)):undefined,
   }:{}),
  }))
  if(key==='date'||key==='company')setDirtySinceSync(false)
  if(key==='date'){requestId.current++;lastAutoSyncKeyRef.current='';setBusy(false);setSourceSyncing(false);setCandidates([]);setMaterialWithdrawals([]);setBkmActuals([]);setLoadedDate('');setLoadedAt('')}
 }
 function patch(i:number,rowPatch:Partial<BkmInputRow>){
  markDirty()
  setReport(old=>({...old,rows:old.rows.map((r,j)=>i===j?{...r,...rowPatch}:r)}))
 }
 function editOperation(i:number,row:BkmInputRow,field:keyof BkmOperationFields,value:string){
  patch(i,{operationFields:{...row.operationFields,[field]:value},
   ...(field==='description'?{activityFilter:''}:{})})
 }
 function editOperationExtra(i:number,colIndex:number,value:string){
  markDirty()
  setReport(old=>({
   ...old,
   rows:old.rows.map((r,j)=>j===i?{...r,extra:Array.from({length:(old.operationColumns||[]).length},(_,k)=>k===colIndex?value:(r.extra?.[k]||''))}:r),
  }))
 }
 function moveCell(e:KeyboardEvent<HTMLElement>,i:number,col:'bkm'|'note'){
  if(!['ArrowUp','ArrowDown','Enter'].includes(e.key)||e.shiftKey||e.ctrlKey||e.altKey||e.metaKey)return
  const next=i+(e.key==='ArrowUp'?-1:1)
  const el=document.getElementById('bkm-cell-'+next+'-'+col)
  if(el){e.preventDefault();el.focus()}
 }
 function pasteCells(e:ClipboardEvent<HTMLElement>,i:number,col:'bkm'|'note'){
  const raw=e.clipboardData.getData('text/plain')
  if(!raw.includes('\t')&&!raw.includes('\n'))return
  e.preventDefault()
  const rows=raw.replace(/\r/g,'').replace(/\n$/,'').split('\n').slice(0,100-i)
  markDirty()
  setReport(old=>{
   const colCount=(old.operationColumns||[]).length
   const next=old.rows.map(r=>({...r}))
   for(let offset=0;offset<rows.length;offset++){
    const at=i+offset
    while(next.length<=at)next.push(blank(colCount))
    const fields=rows[offset].split('\t')
    if(col==='bkm'){next[at].bkm=fields[0].slice(0,120);if(fields.length>1)next[at].note=fields[1].slice(0,800)}
    else next[at].note=fields[0].slice(0,800)
   }
   return {...old,rows:next}
  })
 }
 function applyLoadedSourceResult(
  date:string,
  result:Awaited<ReturnType<typeof loadBkmCandidates>>,
  options:{reconcileRows:boolean},
 ){
  setCandidates(result.candidates)
  setMasterActivities(result.masterActivities)
  setMasterPaddocks(result.masterPaddocks)
  setMasterMaterials(result.masterMaterials)
  setMaterialWithdrawals(result.withdrawals||[])
  setBkmActuals(result.bkmActuals||[])
  setLoadedDate(date)
  setLoadedAt(result.loadedAt)
  const names=new Map(result.masterActivities.map(activity=>[activity.operationCode,activity.description]))
  setReport(old=>{
   const autoCompany=old.company||([...new Set(result.candidates.map(c=>c.company))].length===1?result.candidates[0].company:'')
   if(!options.reconcileRows){
    return autoCompany===old.company?old:{...old,company:autoCompany}
   }
   return {
    ...old,
    company:autoCompany,
    rows:old.rows.map(row=>{
     if(!row.candidate)return row
     const source=result.candidates.find(c=>c.id===row.candidate?.id)
     if(source)return {...row,candidate:{...source,description:names.get(source.operationCode)||source.description}}
     if(row.candidate.id.startsWith('["manual",'))return row
     return {...row,candidate:null,...(Object.keys(row.operationFields||{}).length?{operationFields:bkmOperationFields(row)}:{})}
    }),
   }
  })
 }
 async function load(){
  if(!serverAvailable){setError('Muat sumber memerlukan internet.');return}
  if(selected.length&&!window.confirm('Muat ulang sumber? Pilihan lama yang tidak lagi ditemukan akan dikosongkan.'))return
  const token=++requestId.current,date=report.date
  lastAutoSyncKeyRef.current=`${uid}|${date}`
  setBusy(true);setSourceSyncing(false);setError('');setMessage('')
  try{
   const result=await loadBkmCandidates(date,report.id,{forceRefreshMaster:true})
   if(token!==requestId.current||firebaseAuth?.currentUser?.uid!==uid)return
   applyLoadedSourceResult(date,result,{reconcileRows:true})
   setMessage(result.candidates.length+' pekerjaan dari '+result.sourceCount+' record harian. Pilih PT dan pekerjaan.')
  }catch(e){if(token===requestId.current)setError(e instanceof Error?e.message:'Data gagal dimuat.')}
  finally{if(token===requestId.current){setBusy(false);setSourceSyncing(false)}}
 }
 useEffect(()=>{
  if(!serverAvailable){lastAutoSyncKeyRef.current='';return}
  if(!shouldAutoSyncBkmSource({view,serverAvailable,uid,editable,reportId:report.id,date:report.date,loadedDate}))return
  const targetDate=report.date
  const syncKey=`${uid}|${targetDate}`
  if(lastAutoSyncKeyRef.current===syncKey)return
  let active=true
  const timer=window.setTimeout(()=>{
   lastAutoSyncKeyRef.current=syncKey
   const token=++requestId.current
   setSourceSyncing(true)
   setError('')
   void loadBkmCandidates(targetDate,'').then(result=>{
    if(!active||token!==requestId.current||firebaseAuth?.currentUser?.uid!==uid)return
    applyLoadedSourceResult(targetDate,result,{reconcileRows:false})
    setMessage(`Sumber tanggal ${targetDate} tersinkron otomatis (${result.candidates.length} pekerjaan dari ${result.sourceCount} record harian).`)
   }).catch(e=>{
    if(!active||token!==requestId.current)return
    setError(e instanceof Error?e.message:'Data sumber tanggal gagal disinkronkan.')
   }).finally(()=>{
    if(active&&token===requestId.current)setSourceSyncing(false)
   })
  },220)
  return()=>{
   active=false
   window.clearTimeout(timer)
  }
 },[view,serverAvailable,uid,editable,report.id,report.date,loadedDate])
 function localSave(){
  try{
   if(!uid||firebaseAuth?.currentUser?.uid!==uid)throw Error('Akun tidak sesuai.')
   localStorage.setItem(draftKey,JSON.stringify({...report,sheetTitle}));setMessage('Draft lokal tersimpan pada perangkat ini. Belum dikirim ke Firestore.');setError('')
  }catch(e){setError(e instanceof Error?e.message:'Draft lokal tidak dapat disimpan.')}
 }
 useEffect(()=>{
  if(!serverAvailable||!uid)return
  void flushBkmOfflineQueue(user).then(res=>{
   if(res.sent>0)setMessage(`${res.sent} Rekap BKM dari antrean offline berhasil terkirim ke Firestore.`)
  }).catch(()=>{})
 },[serverAvailable,uid])

 async function save(){
  if(!editable||!valid||busy||saveLock.current)return
  const payloadDoc:BkmDocument={...report,sheetTitle}
  if(!serverAvailable){
   try{
    localSave()
    queueBkmRecapOffline(user,payloadDoc)
    setDirtySinceSave(false)
    setMessage('Offline: Rekap BKM masuk antrean kirim otomatis dan akan terkirim saat sinyal kembali.')
    setSaveConfirmed(true)
    if(successTimer.current!==undefined)window.clearTimeout(successTimer.current)
    successTimer.current=window.setTimeout(()=>setSaveConfirmed(false),2200)
   }catch(e){setError(e instanceof Error?e.message:'Rekap BKM belum dapat masuk antrean offline.')}
   return
  }
  saveLock.current=true;setSaving(true);setSaveConfirmed(false)
  setBusy(true);setError('');setMessage('')
  try{
   const result=await saveBkm(payloadDoc)
   setReport(old=>({...old,...result,sheetTitle}))
   setDirtySinceSave(false)
   setMessage('Rekap BKM disimpan dan dikonfirmasi oleh Firestore. Klik "Kirim ke Actual Plan" bila siap memposting ke Actual.')
   setSaveConfirmed(true)
   if(successTimer.current!==undefined)window.clearTimeout(successTimer.current)
   successTimer.current=window.setTimeout(()=>setSaveConfirmed(false),2200)
  }catch(e){setError(e instanceof Error?e.message:'Simpan belum berhasil. Draft tidak dihapus.')}
  finally{saveLock.current=false;setSaving(false);setBusy(false)}
 }
 function openSyncConfirm(){
  if(!canSyncActual)return
  if(!syncPreview.entries.length&&!syncPreview.toSoftDelete.length){
   setError('Isi nilai HI (> 0) minimal pada 1 baris pekerjaan sebelum mengirim ke Actual Plan.')
   return
  }
  setError('')
  setSyncModalOpen(true)
 }
 async function executeSyncActual(){
  if(!canSyncActual)return
  setSyncingActual(true);setBusy(true);setError('');setMessage('')
  try{
   const res=await syncBkmToActualPlan({...report,sheetTitle})
   setReport(old=>({...old,id:res.id,revision:res.revision,rows:res.rows,sheetTitle,actualSync:res.actualSync}))
   setDirtySinceSync(false)
   setDirtySinceSave(false)
   setSyncModalOpen(false)
   const parts=[
    res.created?`${res.created} baru`:'',
    res.updated?`${res.updated} diperbarui`:'',
    res.removed?`${res.removed} dinonaktifkan`:'',
   ].filter(Boolean).join(', ')
   setMessage(`Actual Plan tersinkron (${res.actualSync?.syncedCount??0} aktif${parts?': '+parts:''}).`)
  }catch(e){
   setError(e instanceof Error?e.message:'Gagal mengirim Rekap BKM ke Actual Plan.')
  }finally{
   setSyncingActual(false);setBusy(false)
  }
 }
 async function showSaved(from=filterDateFrom,to=filterDateTo){
  if(!serverAvailable){setError('Data Rekap server membutuhkan koneksi.');return}
  if(!from||!to){setError('Pilih Tanggal Dari dan Tanggal Sampai.');return}
  if(from>to){setError('Tanggal Dari tidak boleh lebih besar dari Tanggal Sampai.');return}
  setView('data');setBusy(true);setError('')
  try{
   const list=await listBkm(from,to)
   setSaved(list)
   setSelectedSavedIds([])
  }
  catch(e){setError(e instanceof Error?e.message:'Data Rekap belum dapat dibaca.')}
  finally{setBusy(false)}
 }
 function toggleDataSort(field:BkmRecapSortBy){
  if(dataSortBy===field){
   setDataSortDir(prev=>prev==='asc'?'desc':'asc')
  }else{
   setDataSortBy(field)
   setDataSortDir(field==='date'?'desc':'asc')
  }
 }
 const displayedSaved=useMemo(()=>sortAndFilterBkmRecaps(saved,{
  sortBy:dataSortBy,
  sortDir:dataSortDir,
  query:dataSearch,
 }),[saved,dataSortBy,dataSortDir,dataSearch])
 const savedWoMap=useMemo(()=>new Map(saved.map(d=>[d.id,extractBkmRecapWoNumbers(d)])),[saved])
 const visibleIdSet=useMemo(()=>new Set(displayedSaved.map(d=>d.id)),[displayedSaved])
 const visibleSelectedCount=useMemo(()=>selectedSavedIds.filter(id=>visibleIdSet.has(id)).length,[selectedSavedIds,visibleIdSet])
 const bulkTargets=useMemo(()=>resolveBkmBulkTargets(displayedSaved,selectedSavedIds),[displayedSaved,selectedSavedIds])
 const allSavedSelected=displayedSaved.length>0&&visibleSelectedCount===displayedSaved.length
 const someSavedSelected=visibleSelectedCount>0&&visibleSelectedCount<displayedSaved.length
 function toggleSelectSaved(id:string){
  setSelectedSavedIds(prev=>prev.includes(id)?prev.filter(x=>x!==id):[...prev,id])
 }
 function toggleSelectAllSaved(){
  setSelectedSavedIds(allSavedSelected?[]:displayedSaved.map(d=>d.id))
 }
 function clearSelectedSaved(){
  setSelectedSavedIds([])
 }
 async function handleBulkExcelZip(){
  if(!bulkTargets.length||bulkBusy||busy)return
  bulkCancelRef.current=false
  setBulkBusy('excel');setError('');setMessage('')
  try{
   const entries:{name:string;data:Uint8Array}[]=[]
   const usedNames=new Set<string>()
   let totalRows=0
   for(let i=0;i<bulkTargets.length;i++){
    if(bulkCancelRef.current){setMessage('Bulk download Excel dibatalkan.');return}
    const doc=bulkTargets[i]
    setBulkProgress(`Menyiapkan Excel ${i+1}/${bulkTargets.length}…`)
    await new Promise(resolve=>window.setTimeout(resolve,0))
    const {bytes,rowCount}=await buildBkmWorkbookBytes(doc,doc.sheetTitle||sheetTitle,pdfLayout)
    entries.push({name:buildBkmBulkFileName(doc,i,usedNames),data:bytes})
    totalRows+=rowCount
   }
   if(bulkCancelRef.current){setMessage('Bulk download Excel dibatalkan.');return}
   setBulkProgress('Mengemas arsip ZIP…')
   const zipBytes=buildStoreZip(entries)
   const zipFileName=buildBkmBulkArchiveName('zip',filterDateFrom,filterDateTo,entries.length)
   triggerBlobDownload(new Blob([zipBytes.slice().buffer],{type:'application/zip'}),zipFileName)
   try{
    const {logExcelExchangeAudit}=await import('./excelExchange')
    await logExcelExchangeAudit({user,modul:'rekap_bkm',jenis:'ekspor',berkas:zipFileName,versiFormat:'v1-bulk-zip',jumlahBaris:totalRows,jumlahGagal:0,status:'BERHASIL'})
   }catch{}
   setMessage(`Bulk Excel ZIP berhasil diunduh (${entries.length} file Excel).`)
  }catch(e){
   setError(e instanceof Error?e.message:'Bulk download Excel ZIP gagal.')
  }finally{
   setBulkBusy(null);setBulkProgress('')
  }
 }
 async function handleBulkPdf(){
  if(!bulkTargets.length||bulkBusy||busy)return
  bulkCancelRef.current=false
  setBulkBusy('pdf');setError('');setMessage('')
  try{
   const {jsPDF}=await import('jspdf')
   const recaps=bulkTargets.map(doc=>toBkmPdfRecapInput(doc,doc.sheetTitle||sheetTitle))
   const result=buildBkmPdfDocument(jsPDF,recaps,pdfLayout,{
    bulkMode:true,
    isCancelled:()=>bulkCancelRef.current,
    onProgress:(idx,total)=>{setBulkProgress(`Menyiapkan PDF ${idx}/${total}…`)},
   })
   if(result.cancelled||bulkCancelRef.current){setMessage('Bulk download PDF dibatalkan.');return}
   const pdfName=buildBkmBulkArchiveName('pdf',filterDateFrom,filterDateTo,bulkTargets.length)
   result.pdf.save(pdfName)
   setMessage(`Bulk PDF berhasil diunduh (${result.recapCount} rekap · ${result.pageCount} hal · ${BKM_PAPER_SIZES[pdfLayout.paperSize].label}, ${pdfLayout.orientation}).`)
  }catch(e){
   setError(e instanceof Error?e.message:'Bulk download PDF gagal.')
  }finally{
   setBulkBusy(null);setBulkProgress('')
  }
 }
 function applyDatePreset(preset:'today'|'7d'|'month'){
  const end=today()
  const start=preset==='today'?end:preset==='7d'?shiftIsoDate(end,-6):end.slice(0,7)+'-01'
  setFilterDateFrom(start)
  setFilterDateTo(end)
  void showSaved(start,end)
 }
 function openSaved(doc:BkmDocument){
  const rows=ensureBkmRowKeys(doc.rows)
  const foreign=Boolean(doc.id&&doc.ownerUid&&doc.ownerUid!==uid&&user.role!=='owner')
  setReport({...doc,rows})
  if(doc.sheetTitle)setSheetTitle(doc.sheetTitle)
  setDirtySinceSync(false)
  setDirtySinceSave(false)
  setView('input')
  setCandidates([]);setLoadedDate('')
  setMessage(foreign
   ?`Rekap milik ${doc.inputtedByLabel||'akun lain'} dibuka dalam mode hanya-baca (dapat dilihat, dicetak PDF, dan diekspor Excel).`
   :'Snapshot tersimpan dibuka. Muat sumber bila ingin memperbarui angka.')
 }
 function editMaterial(i:number,patch:Partial<BkmMaterialEntry>){
  markDirty()
  const shouldRecomputeShi=sourceLoaded&&!('shi' in patch)&&('hi' in patch||'pid' in patch||'name' in patch||'wo' in patch)
  setReport(old=>{
   const next=materialGrid(old).map((row,index)=>index===i?{...row,...patch}:row)
   if(!shouldRecomputeShi)return {...old,materialEntries:next}
   const computed=recomputeMaterialSheetShi(next,{
    date:old.date,
    withdrawals:materialWithdrawals,
    bkmActuals,
    excludeBkmDocId:old.id,
   })
   return {...old,materialEntries:computed}
  })
 }
 function addOperationColumn(){
  const title=newOpColumn.trim()
  if(!title||title.length>60||[...opHeaders,...operationColumns,'Aksi'].some(v=>v.toLowerCase()===title.toLowerCase())||operationColumns.length>=8)return
  const nextOpCols=[...operationColumns,title]
  markDirty()
  setReport(old=>({
   ...old,
   operationColumns:nextOpCols,
   rows:old.rows.map(r=>({...r,extra:[...Array.from({length:operationColumns.length},(_,j)=>r.extra?.[j]||''),'']})),
  }))
  setNewOpColumn('')
  persistGlobalFormat({sheetTitle,operationColumns:nextOpCols,materialColumns,pdfLayout})
 }
 function removeOperationColumn(index:number){
  const name=operationColumns[index]
  const hasValues=report.rows.some(r=>(r.extra?.[index]||'').trim())
  if(hasValues&&!window.confirm(`Hapus kolom "${name}" beserta seluruh isinya di rekap ini dan perbarui format standar?`))return
  const nextOpCols=operationColumns.filter((_,idx)=>idx!==index)
  markDirty()
  setReport(old=>({
   ...old,
   operationColumns:nextOpCols,
   rows:old.rows.map(r=>({...r,extra:(r.extra||[]).filter((_,idx)=>idx!==index)})),
  }))
  persistGlobalFormat({sheetTitle,operationColumns:nextOpCols,materialColumns,pdfLayout})
 }
 function addMaterialColumn(){
  const title=newColumn.trim()
  if(!title||title.length>60||[...matHeaders,...materialColumns,'Aksi'].some(v=>v.toLowerCase()===title.toLowerCase())||materialColumns.length>=8)return
  const nextMatCols=[...materialColumns,title]
  markDirty()
  setReport(old=>({...old,materialColumns:nextMatCols,materialEntries:materialGrid(old).map(m=>({...m,extra:[...m.extra,'']}))}))
  setNewColumn('')
  persistGlobalFormat({sheetTitle,operationColumns,materialColumns:nextMatCols,pdfLayout})
 }
 function removeMaterialColumn(index:number){
  const name=materialColumns[index]
  const hasValues=gridMaterials.some(m=>(m.extra?.[index]||'').trim())
  if(hasValues&&!window.confirm(`Hapus kolom "${name}" beserta seluruh isinya di rekap ini dan perbarui format standar?`))return
  const nextMatCols=materialColumns.filter((_,idx)=>idx!==index)
  markDirty()
  setReport(old=>({...old,materialColumns:nextMatCols,materialEntries:materialGrid(old).map(m=>({...m,extra:m.extra.filter((_,idx)=>idx!==index)}))}))
  persistGlobalFormat({sheetTitle,operationColumns,materialColumns:nextMatCols,pdfLayout})
 }
 function updatePdfLayout(patch:Partial<BkmPdfLayoutConfig>){
  const nextLayout=normalizeBkmPdfLayout({...pdfLayout,...patch})
  setPdfLayout(nextLayout)
  persistGlobalFormat({sheetTitle,operationColumns,materialColumns,pdfLayout:nextLayout},false)
 }
 function resetPdfLayout(){
  setPdfLayout(DEFAULT_BKM_PDF_LAYOUT)
  persistGlobalFormat({sheetTitle,operationColumns,materialColumns,pdfLayout:DEFAULT_BKM_PDF_LAYOUT},false)
  setMessage('Tata letak PDF dikembalikan ke standar (A4 Landscape, Pas 1 Halaman Lebar).')
 }
 function openPdfPreview(){
  setView('preview')
 }
 function printBrowserWithLayout(){
  const styleId='bkm-dynamic-page-style'
  let styleEl=document.getElementById(styleId) as HTMLStyleElement|null
  if(!styleEl){
   styleEl=document.createElement('style')
   styleEl.id=styleId
   document.head.appendChild(styleEl)
  }
  styleEl.textContent=buildBkmPrintPageCss(pdfLayout)
  document.body.classList.add('qc-bkm-print')
  window.setTimeout(()=>{
   try{window.print()}finally{document.body.classList.remove('qc-bkm-print')}
  },80)
 }
 async function exportDirectPdf(){
  setPdfBusy(true);setError('')
  try{
   const {pageCount}=await downloadBkmPdf(report,sheetTitle,pdfLayout)
   setMessage(`File PDF Rekap BKM berhasil diunduh (${pageCount} hal · ${BKM_PAPER_SIZES[pdfLayout.paperSize].label}, ${pdfLayout.orientation}).`)
  }catch(e){
   setError(e instanceof Error?e.message:'Gagal membuat file PDF.')
  }finally{
   setPdfBusy(false)
  }
 }
 const savedPager=useProgressiveRows(displayedSaved,{resetKey:`${filterDateFrom}|${filterDateTo}|${dataSortBy}|${dataSortDir}|${dataSearch}`})
 const activeRangeLabel=filterDateFrom===filterDateTo?filterDateFrom:`${filterDateFrom} s/d ${filterDateTo}`
 return <section className="bkm-workspace">
  {noticeHolder}
  {!serverAvailable&&<Alert type="warning" showIcon title="Mode offline · Rekap BKM aktif memakai draft & antrean lokal" description="Draft tetap dapat diedit, diekspor, dicetak, dan disimpan ke antrean kirim otomatis untuk dikirim saat sinyal kembali. Pengiriman ke Actual Plan memerlukan koneksi online."/>}
  <header className="bkm-modern-head">
   <div className="bkm-heading-copy">
    <div className="bkm-eyebrow-row">
     <span className="bkm-eyebrow-pill">DATA UnM · REKAP BKM</span>
     <span className="bkm-count-badge">{selected.length} pekerjaan · {report.date}</span>
     {report.id&&report.inputtedByLabel&&<span className="bkm-count-badge">Diinput: {report.inputtedByLabel}</span>}
     {report.actualSync&&<span className={'bkm-sync-badge '+(hasPendingSync?'pending':'synced')}>
      {hasPendingSync?`Actual (${report.actualSync.syncedCount}) · Belum dikirim`:`Actual tersinkron (${report.actualSync.syncedCount})`}
     </span>}
    </div>
   </div>
   <div className="bkm-output-actions">
    <Tooltip title="Export Excel"><span><Button className="bkm-icon-button bkm-excel-button ux-bounce-glass" aria-label="Export Excel" icon={<ToolbarIcon name="excel"/>} disabled={busy||!valid} onClick={()=>{void downloadExcel(report,user,sheetTitle,pdfLayout).catch(e=>setError(e instanceof Error?e.message:"Export Excel gagal."))}}/></span></Tooltip>
    <Tooltip title="Atur Tata Letak & Print / PDF"><span><Button className="bkm-icon-button bkm-print-button ux-bounce-glass" aria-label="Print / PDF" icon={<ToolbarIcon name="print"/>} disabled={busy||!valid} onClick={openPdfPreview}/></span></Tooltip>
   </div>
  </header>
  <div className="bkm-sub-tabs prd-page-tabs" role="tablist" aria-label="Sub-menu Rekap BKM">
   <button type="button" role="tab" aria-label="Input Rekap BKM" aria-selected={view==='input'} className={'prd-page-tab ux-bounce-glass'+(view==='input'?' is-active':'')} onClick={()=>setView('input')}>
    <span>Input</span>
    {selected.length>0&&<span className="prd-page-tab-badge">{selected.length}</span>}
   </button>
   <button type="button" role="tab" aria-label="Data Rekap BKM" aria-selected={view==='data'} disabled={!serverAvailable} className={'prd-page-tab ux-bounce-glass'+(view==='data'?' is-active':'')} onClick={()=>void showSaved()}>
    <span>{busy&&view==='data'?'Memuat…':'Data Rekap'}</span>
    {saved.length>0&&<span className="prd-page-tab-badge">{saved.length}</span>}
   </button>
   <button type="button" role="tab" aria-label="Preview &amp; Tata Letak PDF" aria-selected={view==='preview'} className={'prd-page-tab ux-bounce-glass'+(view==='preview'?' is-active':'')} onClick={()=>setView('preview')}>
    <span className="bkm-desktop-label">Preview &amp; Tata Letak PDF</span>
    <span className="bkm-mobile-label">Preview PDF</span>
   </button>
  </div>
  {error&&<Alert type="error" title={error} showIcon closable onClose={()=>setError('')}/>}
  {view==='data'?<div className="bkm-data-panel">
   <div className="bkm-data-toolbar">
    <div className="bkm-data-toolbar-controls">
     <label>Dari Tanggal <input type="date" aria-label="Dari Tanggal" disabled={busy||Boolean(bulkBusy)} value={filterDateFrom} max={filterDateTo||undefined} onChange={e=>setFilterDateFrom(e.target.value)}/></label>
     <label>Sampai Tanggal <input type="date" aria-label="Sampai Tanggal" disabled={busy||Boolean(bulkBusy)} value={filterDateTo} min={filterDateFrom||undefined} onChange={e=>setFilterDateTo(e.target.value)}/></label>
     <button type="button" className="bkm-primary-cta ux-bounce-glass" disabled={busy||Boolean(bulkBusy)} onClick={()=>void showSaved(filterDateFrom,filterDateTo)}>{busy?'Memuat…':'Cari rekap'}</button>
    </div>
    <div className="bkm-data-toolbar-meta">
     <div className="bkm-data-presets" role="group" aria-label="Pilih rentang tanggal cepat">
      <button type="button" className="bkm-data-preset-btn" disabled={busy||Boolean(bulkBusy)} onClick={()=>applyDatePreset('today')}>Hari ini</button>
      <button type="button" className="bkm-data-preset-btn" disabled={busy||Boolean(bulkBusy)} onClick={()=>applyDatePreset('7d')}>7 Hari</button>
      <button type="button" className="bkm-data-preset-btn" disabled={busy||Boolean(bulkBusy)} onClick={()=>applyDatePreset('month')}>Bulan ini</button>
     </div>
     <span className="bkm-count-badge">{dataSearch.trim()?`${displayedSaved.length} dari ${saved.length} rekap`:`${saved.length} rekap ditemukan`}</span>
    </div>
   </div>
   {saved.length>0&&<div className="bkm-data-sort-bar" aria-label="Cari dan urutkan data rekap">
    <div className="bkm-data-search-box">
     <input type="search" aria-label="Cari Data Rekap" placeholder="Cari No WO, Diinput Oleh, Paddock, PT…" value={dataSearch} onChange={e=>setDataSearch(e.target.value)}/>
     {dataSearch&&<button type="button" className="bkm-data-search-clear" aria-label="Hapus pencarian" onClick={()=>setDataSearch('')}>×</button>}
    </div>
    <label className="bkm-data-sort-control">
     <span>Urutkan</span>
     <select aria-label="Urutkan Data Rekap" value={`${dataSortBy}:${dataSortDir}`} onChange={e=>{const [by,dir]=e.target.value.split(':') as [BkmRecapSortBy,BkmRecapSortDir];setDataSortBy(by);setDataSortDir(dir)}}>
      <option value="date:desc">Tanggal (Terbaru)</option>
      <option value="date:asc">Tanggal (Terlama)</option>
      <option value="inputter:asc">Diinput Oleh (A–Z)</option>
      <option value="inputter:desc">Diinput Oleh (Z–A)</option>
      <option value="wo:asc">No WO (A–Z)</option>
      <option value="wo:desc">No WO (Z–A)</option>
     </select>
    </label>
   </div>}
   {displayedSaved.length>0&&<div className="bkm-bulk-bar" aria-label="Unduh massal rekap BKM">
    <div className="bkm-bulk-info">
     {visibleSelectedCount>0
      ?<><strong>{visibleSelectedCount} dari {displayedSaved.length} rekap dipilih</strong><button type="button" className="bkm-bulk-reset-btn" disabled={Boolean(bulkBusy)} onClick={clearSelectedSaved}>Reset pilihan</button></>
      :<span>Siap unduh semua <strong>{displayedSaved.length} rekap</strong> ({activeRangeLabel}) · centang baris bila ingin pilih sebagian</span>}
     {bulkProgress&&<span className="bkm-bulk-progress" role="status">{bulkProgress}<button type="button" className="bkm-bulk-cancel-btn" onClick={()=>{bulkCancelRef.current=true}}>Batal</button></span>}
    </div>
    <div className="bkm-bulk-actions">
     <button type="button" className="bkm-bulk-excel-btn ux-bounce-glass" disabled={busy||Boolean(bulkBusy)||!bulkTargets.length} onClick={()=>void handleBulkExcelZip()}>
      <ToolbarIcon name="excel"/>
      <span>{bulkBusy==='excel'?'Membuat ZIP…':`Unduh Excel ZIP (${bulkTargets.length})`}</span>
     </button>
     <button type="button" className="bkm-bulk-pdf-btn ux-bounce-glass" disabled={busy||Boolean(bulkBusy)||!bulkTargets.length} onClick={()=>void handleBulkPdf()}>
      <ToolbarIcon name="pdf"/>
      <span>{bulkBusy==='pdf'?'Membuat PDF…':`Unduh PDF (${bulkTargets.length})`}</span>
     </button>
    </div>
   </div>}
   <div className="bkm-data-table-wrap">
    <table className="bkm-data-table">
     <thead><tr>
      <th className="bkm-data-check-col"><input type="checkbox" aria-label="Pilih semua rekap" disabled={busy||Boolean(bulkBusy)||!displayedSaved.length} checked={allSavedSelected} ref={el=>{if(el)el.indeterminate=someSavedSelected}} onChange={toggleSelectAllSaved}/></th>
      <th>No</th><th>PT</th><th>Divisi</th>
      <th><button type="button" className={'bkm-sort-th-btn'+(dataSortBy==='date'?' is-active':'')} onClick={()=>toggleDataSort('date')}>Tanggal <span aria-hidden="true">{dataSortBy==='date'?(dataSortDir==='asc'?'▲':'▼'):'⇅'}</span></button></th>
      <th><button type="button" className={'bkm-sort-th-btn'+(dataSortBy==='inputter'?' is-active':'')} onClick={()=>toggleDataSort('inputter')}>Diinput Oleh <span aria-hidden="true">{dataSortBy==='inputter'?(dataSortDir==='asc'?'▲':'▼'):'⇅'}</span></button></th>
      <th><button type="button" className={'bkm-sort-th-btn'+(dataSortBy==='wo'?' is-active':'')} onClick={()=>toggleDataSort('wo')}>No WO <span aria-hidden="true">{dataSortBy==='wo'?(dataSortDir==='asc'?'▲':'▼'):'⇅'}</span></button></th>
      <th>Pekerjaan</th><th>Actual Plan</th><th>Aksi</th>
     </tr></thead>
     <tbody>{busy&&!saved.length?<TableSkeletonRows columns={10} rows={5}/>:savedPager.visibleRows.map(d=>{
      const subParts=[d.inputtedByUsername?`@${d.inputtedByUsername}`:'',d.inputtedByRole||''].filter(Boolean)
      const isChecked=selectedSavedIds.includes(d.id)
      const wos=savedWoMap.get(d.id)||[]
      return <tr key={d.id} className={isChecked?'is-selected':undefined}>
       <td className="bkm-data-check-col"><input type="checkbox" aria-label={`Pilih rekap ${d.date} ${d.company}`} disabled={Boolean(bulkBusy)} checked={isChecked} onChange={()=>toggleSelectSaved(d.id)}/></td>
       <td>{d.number||'—'}</td>
       <td><strong>{d.company}</strong></td>
       <td>{d.division}</td>
       <td>{d.date}</td>
       <td><div className="bkm-inputter-cell"><strong>{d.inputtedByLabel||'—'}</strong>{subParts.length>0&&<small>{subParts.join(' · ')}</small>}</div></td>
       <td>{wos.length>0?<span className="bkm-data-wo-chip" title={wos.join(', ')}>{wos[0]}{wos.length>1?` +${wos.length-1}`:''}</span>:'—'}</td>
       <td>{actualRows(d).length}</td>
       <td><button type="button" className={'bkm-sync-badge is-clickable'+(d.actualSync?' synced':'')} title="Lihat ringkasan pekerjaan & lokasi" aria-label={`Lihat ringkasan rekap ${d.date} ${d.company}`} onClick={()=>setSummaryDoc(d)}>{d.actualSync?`Terkirim (${d.actualSync.syncedCount})`:'Belum dikirim'}</button></td>
       <td><button type="button" className="bkm-secondary-cta ux-bounce-glass" disabled={Boolean(bulkBusy)} onClick={()=>openSaved(d)}>Buka</button></td>
      </tr>
     })}</tbody>
    </table>
   </div>
   {!saved.length&&!busy&&<p className="bkm-empty-state">Belum ada rekap yang ditampilkan untuk {activeRangeLabel}.</p>}
   {saved.length>0&&!displayedSaved.length&&!busy&&<p className="bkm-empty-state">Tidak ada rekap yang cocok dengan pencarian &ldquo;{dataSearch.trim()}&rdquo;.</p>}
   <TablePaginationFooter visibleCount={savedPager.visibleCount} totalCount={savedPager.totalCount} hasMore={savedPager.hasMore} loading={busy&&!saved.length} onLoadMore={savedPager.loadMore} itemLabel="rekap BKM"/>
  </div>:view==='preview'?<Paper report={report} sheetTitle={sheetTitle} pdfLayout={pdfLayout} onPdfLayoutChange={updatePdfLayout} onResetLayout={resetPdfLayout} pdfBusy={pdfBusy} onDownloadPdf={()=>void exportDirectPdf()} onPrintBrowser={printBrowserWithLayout} onEditMaterial={editable&&!busy?()=>{
   focusMaterial.current=true
   setView('input')
   }:undefined}/>:<>
   {isForeignRecap&&<Alert type="info" showIcon title={`Mode hanya-baca · Rekap milik ${report.inputtedByLabel||'akun lain'}`} description="Anda dapat melihat isi rekap, membuka Preview PDF, mencetak, dan mengekspor Excel. Hanya pembuat rekap atau Owner yang dapat mengubah, menyimpan, atau mengirim ulang ke Actual Plan." action={canCreateOrEditBkm?<Button size="small" className="bkm-secondary-cta ux-bounce-glass" disabled={busy} onClick={()=>{setReport(initial(globalFormat));setDirtySinceSync(false);setCandidates([]);setMaterialWithdrawals([]);setBkmActuals([]);setLoadedDate('');setLoadedAt('')}}>Rekap baru</Button>:undefined}/>}
   <div className="bkm-sheet-title-wrap">
    <h2 className="prd-sr-only">{sheetTitle.trim()||'REKAP BUKU KERJA MANDOR'}</h2>
    <Input variant="borderless" className="bkm-sheet-title bkm-sheet-title-input" aria-label="Judul Rekap BKM" disabled={busy||!editable} maxLength={120} value={sheetTitle} onChange={e=>setSheetTitle(e.target.value)} onBlur={()=>{const next=(sheetTitle.trim()||'REKAP BUKU KERJA MANDOR');if(next!==sheetTitle)setSheetTitle(next);if(next!==globalFormat.sheetTitle)persistGlobalFormat({sheetTitle:next,operationColumns,materialColumns,pdfLayout},false)}} placeholder="REKAP BUKU KERJA MANDOR"/>
    <span className="bkm-format-global-pill">Format global semua PT</span>
   </div>
   <div className="bkm-kpi-strip" aria-label="Ringkasan BKM saat ini">
    <div className="bkm-kpi-card ux-bounce-glass"><span>Pekerjaan Terisi</span><strong>{selected.length} baris</strong><small>{syncPreview.entries.length} siap diposting ke Actual</small></div>
    <div className="bkm-kpi-card is-accent ux-bounce-glass"><span>Total HK</span><strong>{opSummary.hk!==null?format(opSummary.hk):'—'}</strong><small>Akumulasi tenaga kerja</small></div>
    <div className="bkm-kpi-card is-positive ux-bounce-glass"><span>Total HI</span><strong>{opSummary.hi!==null?`${format(opSummary.hi)} ${opSummary.unit}`.trim():'—'}</strong><small>{opSummary.unit?`Satuan ${opSummary.unit}`:'Isi HI pada baris pekerjaan'}</small></div>
    <div className={'bkm-kpi-card ux-bounce-glass '+(report.actualSync?(hasPendingSync?'is-warn':'is-positive'):'')}><span>Status Actual Plan</span><strong>{report.actualSync?(hasPendingSync?'Perlu Kirim Ulang':'Terkirim'):'Belum Dikirim'}</strong><small>{report.actualSync?`${report.actualSync.syncedCount} baris aktif`:'Klik Kirim ke Actual Plan'}</small></div>
   </div>
   <div className="bkm-header-fields">
    <label>No <Input disabled={busy||!editable} value={report.number} maxLength={120} onChange={e=>patchHeader('number',e.target.value)} placeholder="Opsional"/></label>
    <label>PT <Select disabled={busy||!editable} showSearch value={report.company||undefined} placeholder="Pilih PT" options={[...new Set([...companies,report.company].filter(Boolean))].map(value=>({value,label:value}))} onChange={v=>patchHeader('company',v)}/></label>
    <label>Divisi <Input disabled={busy||!editable} value={report.division} maxLength={120} onChange={e=>patchHeader('division',e.target.value)}/></label>
    <label>Tanggal <input type="date" disabled={busy||!editable} value={report.date} onChange={e=>patchHeader('date',e.target.value)}/></label>
   </div>
   <div className="bkm-toolbar bkm-input-toolbar">
    <div className="bkm-input-actions">
     <Tooltip title={sourceSyncing?'Menyinkronkan sumber tanggal…':sourceLoaded?'Muat ulang sumber tanggal':'Muat sumber tanggal'}><span><Button className="bkm-secondary-cta bkm-mobile-icon-btn bkm-load-source-btn ux-bounce-glass" aria-label="Muat sumber tanggal" icon={<ToolbarIcon name="sync"/>} disabled={!serverAvailable||busy||!editable} loading={sourceSyncing||(busy&&!saving&&!syncingActual)} onClick={()=>void load()}><span className="bkm-desktop-label">{sourceSyncing?'Menyinkronkan…':sourceLoaded?'Muat ulang sumber':'Muat sumber tanggal'}</span></Button></span></Tooltip>
     <Tooltip title="Simpan draft lokal di perangkat ini"><span><Button className="bkm-secondary-cta bkm-mobile-icon-btn bkm-local-draft-btn ux-bounce-glass" aria-label="Simpan draft lokal" icon={<ToolbarIcon name="draft"/>} disabled={busy||!editable} onClick={localSave}><span className="bkm-desktop-label">Simpan draft lokal</span></Button></span></Tooltip>
     <Tooltip title={saving?'Sedang menyimpan':isForeignRecap?'Hanya pembuat rekap atau Owner yang dapat mengubah rekap ini':!editable?'Tidak memiliki izin edit':!valid?'Lengkapi data sebelum menyimpan':!serverAvailable?'Offline: masuk antrean kirim otomatis':'Simpan Rekap BKM (belum memposting ke Actual Plan)'}><span><Button className={'bkm-icon-button bkm-save-button ux-bounce-glass'+(saveConfirmed?' bkm-save-confirmed':'')} aria-label="Simpan Rekap" type="primary" disabled={busy||!editable||!valid} loading={saving} icon={<ToolbarIcon name={saveConfirmed?'check':'save'}/>} onClick={()=>void save()}/></span></Tooltip>
     <Button className="bkm-sync-actual-btn ux-bounce-glass" type="primary" icon={<ToolbarIcon name="send"/>} loading={syncingActual} disabled={!canSyncActual} onClick={openSyncConfirm}>
      {report.actualSync?'Perbarui Actual Plan':'Kirim ke Actual Plan'}
     </Button>
     <Tooltip title={!canCreateOrEditBkm?'Tidak memiliki izin edit':(!hasInputData&&!report.id)?'Form sudah bersih':'Bersihkan isian untuk input Rekap BKM baru di tanggal & PT yang sama'}>
      <span>
       <Button
        className="bkm-clean-btn ux-bounce-glass"
        aria-label="Clean input Rekap BKM"
        icon={<ToolbarIcon name="clean"/>}
        disabled={busy||!canCreateOrEditBkm||(!hasInputData&&!report.id)}
        onClick={cleanInputForm}
       >
        Clean
       </Button>
      </span>
     </Tooltip>
     <div ref={infoWrapRef} className={'ua-info-wrap'+(infoOpen?' is-open':'')} onMouseLeave={()=>setInfoOpen(false)}>
      <button type="button" className="ua-info-btn ux-bounce-glass" aria-label="Petunjuk Rekap BKM" aria-expanded={infoOpen} onClick={e=>{e.stopPropagation();setInfoOpen(v=>!v)}}>i</button>
      <div className="ua-info-popover" role="tooltip">
       <strong>Petunjuk Rekap BKM</strong>
       <div style={{marginTop:4}}>Memilih <b>Tanggal</b> kini otomatis menyinkronkan Daily/Monthly Plan dan Pengambilan Material tanpa perlu menekan tombol muat sumber (klik <b>Muat ulang sumber</b> bila ingin menyegarkan ulang secara manual).</div>
       <div style={{marginTop:6}}>Kolom <b>Shift</b> berada setelah No BKM (otomatis terisi dari Daily Plan bila ada). Tambahan kolom di Operation &amp; Material otomatis tersimpan sebagai format global semua PT.</div>
       <div style={{marginTop:6}}><b>Simpan Rekap</b> hanya menyimpan BKM; klik <b>Kirim ke Actual Plan</b> untuk memposting baris dengan <b>HI &gt; 0</b> ke Actual Plan.</div>
       <div style={{marginTop:6}}>Klik <b>Clean</b> setelah menyimpan rekap untuk langsung membersihkan tabel dan mulai input rekap baru pada tanggal &amp; PT yang sama tanpa memuat ulang dari awal.</div>
       <div style={{marginTop:6}}>Bagian <b>Material</b> kini menarik data dari <b>Pengambilan Material</b> untuk mencocokkan <b>HI</b> (hari ini) dan <b>SHI</b> (total terpakai sampai hari ini per paddock).</div>
      </div>
     </div>
    </div>
    <div className="bkm-toolbar-status">
     {report.actualSync&&<span className={'bkm-sync-badge '+(hasPendingSync?'pending':'synced')}>
      {hasPendingSync?`Actual Plan (${report.actualSync.syncedCount}) · Ada perubahan belum dikirim`:`Terkirim ke Actual Plan (${report.actualSync.syncedCount} baris)`}
     </span>}
     {sourceSyncing
      ?<small className="bkm-source-time">Menyinkronkan sumber tanggal {report.date}…</small>
      :loadedAt&&<small className="bkm-source-time">Tersinkron · {candidates.length} pekerjaan · {new Date(loadedAt).toLocaleString('id-ID')}</small>}
    </div>
   </div>
   <div className="bkm-grid-scroll"><table className="bkm-grid bkm-operation bkm-sheet-grid bkm-operation-sheet bkm-entry-grid" style={{width:gridWidth(opEntryWidths)}}><EntryCols widths={opEntryWidths}/><OperationHeader extra={operationColumns} actions onRemoveCol={editable&&!busy?removeOperationColumn:undefined} addColSlot={
    <Popover trigger="click" open={addOpColOpen} onOpenChange={setAddOpColOpen} placement="bottomRight" title="Tambah Kolom Operation" content={
     <div style={{display:'flex',gap:8,alignItems:'center'}}>
      <Input style={{width:180}} value={newOpColumn} onChange={e=>setNewOpColumn(e.target.value)} maxLength={60} placeholder="Judul kolom tambahan" onPressEnter={()=>{if(!busy&&editable&&newOpColumn.trim()&&operationColumns.length<8&&![...opHeaders,...operationColumns,'Aksi'].some(v=>v.toLowerCase()===newOpColumn.trim().toLowerCase())){addOperationColumn();setAddOpColOpen(false)}}}/>
      <Button type="primary" disabled={busy||!editable||!newOpColumn.trim()||operationColumns.length>=8||[...opHeaders,...operationColumns,'Aksi'].some(v=>v.toLowerCase()===newOpColumn.trim().toLowerCase())} onClick={()=>{addOperationColumn();setAddOpColOpen(false)}}>Tambah</Button>
     </div>
    }>
     <Tooltip title="Tambah kolom Operation (otomatis tersimpan jadi format baru)"><Button size="small" type="text" className="bkm-add-col-btn" aria-label="Tambah kolom Operation" disabled={busy||!editable||operationColumns.length>=8}>+</Button></Tooltip>
    </Popover>
   }/><tbody>
    {report.rows.map((r,i)=>{
     const source=r.candidate
     const resolved=grid[i]
     const {candidate:c,realization}=resolved
     const fields=operationFields[i]
     const disabled=busy||!editable
     const activityFilter=r.activityFilter||''
     const knownWo=woOptions.find(option=>option.value.toUpperCase()===fields.wo.trim().toUpperCase())?.value
     const matchesWo=knownWo?bkmAvailableCandidates(scoped,report.company,knownWo):[]
     const jobs=matchesWo.filter(job=>!activityFilter||job.operationCode===activityFilter)
     const activities=knownWo?[...new Map(matchesWo.filter(job=>job.operationCode).map(job=>
      [job.operationCode,activitiesByCode.get(job.operationCode)||job] as const)).values()]:[...activitiesByCode.values()]
     const actOptions=activities.map(a=>({value:a.operationCode,label:a.description,searchText:a.description+' '+a.operationCode,detail:activities.filter(x=>x.description===a.description).length>1?a.operationCode:''}))
     const options=knownWo?jobs.map(x=>({value:x.id,label:x.pid,searchText:[x.pid,x.description,x.wo,x.operationCode].join(' '),detail:jobs.filter(j=>j.pid===x.pid).length>1?[x.description,x.operationCode].join(' · '):''})):
      [...paddocksByPid.values()].map(p=>({value:p.pid,label:p.pid}))
     const applyCandidate=(found:BkmCandidate,filterWo:string)=>{
      const master=activitiesByCode.get(found.operationCode)
      const next=master?{...found,description:master.description}:found
      const unit=r.operationFields?.uom
      const nextShift=normalizeBkmShift(found.shift)||r.shift||''
      patch(i,{candidate:next,filterWo,activityFilter:next.operationCode,shift:nextShift,operationFields:unit===undefined?{}:{uom:unit},
       ...(next.id!==source?.id?{hiManual:true,hiOverride:null,hkOverride:null,note:next.notes}: {})})
     }
     const resetWo=(wo:string,filterWo='')=>{
      patch(i,{candidate:null,filterWo,activityFilter:'',hiManual:true,hiOverride:null,hkOverride:null,
       ...(r.note===source?.notes?{note:''}:{}),operationFields:wo?{wo}:{}})
     }
     const chooseWo=(wo:string)=>{
      const matches=bkmAvailableCandidates(scoped,report.company,wo)
      const match=matches.find(job=>job.id===source?.id)||(matches.length===1?matches[0]:undefined)
      if(match){applyCandidate(match,wo);return}
      resetWo(wo,wo)
     }
     const commitWo=()=>{
      if(r.operationFields?.wo===undefined)return
      if(knownWo){
       if(r.filterWo!==knownWo||fields.wo!==knownWo)chooseWo(knownWo)
       return
      }
      const previousWo=source?.wo||r.filterWo
      if(previousWo&&previousWo.toUpperCase()!==fields.wo.trim().toUpperCase())resetWo(fields.wo.trim())
     }
     return <tr key={r.rowKey||i}>
     <td>{i+1}</td><td className="bkm-auto">{c?.operationCode||activityFilter}</td>
     <td title={fields.description}><OperationCell field="description" label={'Description baris '+(i+1)} value={fields.description} disabled={disabled}
      options={actOptions} onChange={value=>editOperation(i,r,'description',value)}
      onSelect={option=>{
       const match=matchesWo.filter(job=>job.operationCode===option.value)
       if(knownWo&&match.length===1){applyCandidate(match[0],knownWo);return}
       const activity=activitiesByCode.get(option.value),paddock=paddocksByPid.get(fields.pid.trim().toUpperCase())
       if(!knownWo&&!fields.wo.trim()&&activity&&paddock){applyCandidate(bkmManualCandidate(paddock.company,paddock,activity),'');return}
       patch(i,{activityFilter:option.value,operationFields:{...r.operationFields,description:option.label}})
      }}/></td>
     <td className="bkm-paddock-cell" title={fields.pid}><OperationCell field="pid" label={'Paddock baris '+(i+1)} value={fields.pid} disabled={disabled}
      options={options} onChange={value=>editOperation(i,r,'pid',value)}
      onSelect={option=>{
       const found=jobs.find(job=>job.id===option.value)
       if(found&&knownWo){applyCandidate(found,knownWo);return}
       const activity=activitiesByCode.get(activityFilter),paddock=paddocksByPid.get(option.value)
       if(!fields.wo.trim()&&activity&&paddock){applyCandidate(bkmManualCandidate(paddock.company,paddock,activity),'');return}
       patch(i,{operationFields:{...r.operationFields,pid:option.label}})
      }}/></td>
     <td className="bkm-auto">{format(c?.area)}</td>
     <td><InputNumber size="small" variant="borderless" controls={false} aria-label={'HK baris '+(i+1)} min={0} step={0.5} decimalSeparator="," value={effective(resolved,'hk')} disabled={disabled||!c} onChange={v=>patch(i,{hkOverride:v})}/></td>
     <td title={fields.uom}><OperationCell field="uom" label={'UoM baris '+(i+1)} value={fields.uom} disabled={disabled} onChange={value=>editOperation(i,r,'uom',value)}/></td>
     <td className="bkm-auto">{format(effective(resolved,'target'))}</td>
     <td><InputNumber size="small" variant="borderless" aria-label={'HI baris '+(i+1)} min={0} step={1} decimalSeparator="," controls={false} value={realization.hi} disabled={disabled||!c} onChange={v=>patch(i,{hiManual:true,hiOverride:v})}/></td>
     <td className="bkm-auto">{format(realization.balance)}</td><td className="bkm-auto">{formatPercent(realization.progress)}</td>
     <td title={fields.wo}><OperationCell field="wo" label={'WO baris '+(i+1)} value={fields.wo} disabled={disabled}
      options={woOptions} onChange={value=>editOperation(i,r,'wo',value)}
      onSelect={option=>chooseWo(option.value)}
      onCommit={commitWo}/></td>
     <td><Input size="small" variant="borderless" id={'bkm-cell-'+i+'-bkm'} onKeyDown={e=>moveCell(e,i,'bkm')} onPaste={e=>pasteCells(e,i,'bkm')} aria-label={'BKM baris '+(i+1)} value={r.bkm} disabled={busy||!editable} maxLength={120} onChange={e=>patch(i,{bkm:e.target.value})}/></td>
     <td><Select size="small" variant="borderless" aria-label={'Shift baris '+(i+1)} value={r.shift??(c?.shift?normalizeBkmShift(c.shift):'')} disabled={disabled} options={[{value:'',label:'—'},{value:'1',label:'Shift 1'},{value:'2',label:'Shift 2'}]} onChange={v=>patch(i,{shift:v||''})}/></td>
     <td><div className="bkm-note-cell"><Input.TextArea size="small" variant="borderless" id={'bkm-cell-'+i+'-note'} onKeyDown={e=>moveCell(e,i,'note')} onPaste={e=>pasteCells(e,i,'note')} aria-label={'Keterangan baris '+(i+1)} value={r.note} disabled={busy||!editable} maxLength={800} autoSize={{minRows:1,maxRows:3}} onChange={e=>patch(i,{note:e.target.value})}/>{!!c?.warnings.length&&<Popover trigger="click" title="Catatan sumber" content={<div className="bkm-help-content">{c.warnings.map(w=><div key={w}>{w}</div>)}</div>}><Button size="small" type="text" className="bkm-cell-action bkm-warning-icon" aria-label={'Catatan sumber baris '+(i+1)} icon={<ToolbarIcon name="info"/>}/></Popover>}</div></td>
     {operationColumns.map((h,j)=><td key={h}><Input size="small" variant="borderless" aria-label={h+' Operation baris '+(i+1)} maxLength={800} value={r.extra?.[j]||''} disabled={disabled} onChange={e=>editOperationExtra(i,j,e.target.value)}/></td>)}
     <td><div className="bkm-cell-actions"><Tooltip title="Bersihkan"><span><Button size="small" type="text" className="bkm-cell-action" aria-label={'Bersihkan baris '+(i+1)} icon={<ToolbarIcon name="clear"/>} disabled={disabled} onClick={()=>patch(i,{...blank(operationColumns.length),rowKey:r.rowKey||makeRowKey()})}/></span></Tooltip><Tooltip title="Duplikat isian"><span><Button size="small" type="text" className="bkm-cell-action" aria-label={'Duplikat isian baris '+(i+1)} icon={<ToolbarIcon name="copy"/>} disabled={disabled||report.rows.length>=100} onClick={()=>{markDirty();setReport(old=>({...old,rows:[...old.rows.slice(0,i+1),{...r,rowKey:makeRowKey(),candidate:null,extra:[...(r.extra||Array(operationColumns.length).fill(''))],operationFields:{...fields,pid:''},hiManual:true,hiOverride:null,hkOverride:null},...old.rows.slice(i+1)]}))}}/></span></Tooltip></div></td>
     <td className="bkm-auto bkm-add-col-td"/>
    </tr>})}
   </tbody><OperationTotal rows={selected} input={report.operationTotal} actions addColSlot extraOpCount={operationColumns.length}
    onChange={busy||!editable?undefined:operationTotal=>{markDirty();setReport(old=>({...old,operationTotal}))}}/></table></div>
   {incompleteOperation&&<Alert type="warning" title="Lengkapi Desc dan Paddock pada setiap baris Operation yang diisi."/>}
   <div className="bkm-toolbar bkm-table-footer-bar">
    <Button className="bkm-secondary-cta ux-bounce-glass" disabled={!editable||report.rows.length>=100} onClick={()=>{markDirty();setReport(old=>({...old,rows:[...old.rows,blank(operationColumns.length)]}))}}>+ Tambah baris</Button>
    <Button className="bkm-secondary-cta ux-bounce-glass" disabled={!editable||report.rows.length<=1} onClick={()=>{const last=report.rows.at(-1);if(!last||(!bkmOperationCandidate(last,report.company)&&!bkmOperationIncomplete(last,report.company))||window.confirm('Hapus isian pada baris terakhir?')){markDirty();setReport(old=>({...old,rows:old.rows.slice(0,-1)}))}}}>Hapus baris terakhir</Button>
    <Button className="bkm-secondary-cta ux-bounce-glass" disabled={busy||!canCreateOrEditBkm} onClick={()=>{if(window.confirm('Buat rekap baru? Format kolom & draft lokal tetap tersimpan.')){setReport(initial(globalFormat));setDirtySinceSync(false);setCandidates([]);setMaterialWithdrawals([]);setBkmActuals([]);setLoadedDate('');setLoadedAt('')}}}>Rekap baru</Button>
    <Input style={{width:180}} disabled={busy||!editable} value={newOpColumn} onChange={e=>setNewOpColumn(e.target.value)} maxLength={60} placeholder="Kolom tambahan Operation"/>
    <Button className="bkm-secondary-cta ux-bounce-glass" disabled={busy||!editable||!newOpColumn.trim()||operationColumns.length>=8||[...opHeaders,...operationColumns,'Aksi'].some(v=>v.toLowerCase()===newOpColumn.trim().toLowerCase())} onClick={addOperationColumn}>+ Tambah kolom Operation</Button>
   </div>
   <datalist id="bkm-master-materials">{materialDatalistOptions.map((name,i)=><option key={i} value={name}/>)}</datalist>
   {sourceLoaded&&(materialWithdrawals.length>0||gridMaterials.some(hasMaterial))&&<div className="bkm-mat-match-bar" aria-label="Pencocokan Pengambilan Material">
    <div className="bkm-mat-match-title">
     <strong>Pencocokan Pengambilan Material</strong>
     <small>{materialMatchSummary.activeWithdrawals} data pengambilan aktif s/d {report.date} · HI = hari ini · SHI = total terpakai di paddock</small>
    </div>
    <div className="bkm-mat-match-pills">
     <span className="bkm-mat-match-pill is-exact">Cocok: {materialMatchSummary.exact}</span>
     <span className="bkm-mat-match-pill is-under">Ada Sisa: {materialMatchSummary.under}</span>
     {materialMatchSummary.over>0&&<span className="bkm-mat-match-pill is-over">Melebihi Pengambilan: {materialMatchSummary.over}</span>}
     {materialMatchSummary.none>0&&<span className="bkm-mat-match-pill is-none">Belum Ada Pengambilan: {materialMatchSummary.none}</span>}
    </div>
   </div>}
   <div className="bkm-grid-scroll"><table ref={materialTable} className="bkm-grid bkm-sheet-grid bkm-material-sheet bkm-entry-grid" style={{width:gridWidth(materialWidths)}}><EntryCols widths={materialWidths}/><MaterialHeader extra={materialColumns} actions onRemoveCol={editable&&!busy?removeMaterialColumn:undefined} addColSlot={
    <Popover trigger="click" open={addColOpen} onOpenChange={setAddColOpen} placement="bottomRight" title="Tambah Kolom Material" content={
     <div style={{display:'flex',gap:8,alignItems:'center'}}>
      <Input style={{width:180}} value={newColumn} onChange={e=>setNewColumn(e.target.value)} maxLength={60} placeholder="Judul kolom tambahan" onPressEnter={()=>{if(!busy&&editable&&newColumn.trim()&&materialColumns.length<8&&![...matHeaders,...materialColumns,'Aksi'].some(v=>v.toLowerCase()===newColumn.trim().toLowerCase())){addMaterialColumn();setAddColOpen(false)}}}/>
      <Button type="primary" disabled={busy||!editable||!newColumn.trim()||materialColumns.length>=8||[...matHeaders,...materialColumns,'Aksi'].some(v=>v.toLowerCase()===newColumn.trim().toLowerCase())} onClick={()=>{addMaterialColumn();setAddColOpen(false)}}>Tambah</Button>
     </div>
    }>
     <Tooltip title="Tambah kolom tambahan Material (otomatis tersimpan jadi format baru)"><Button size="small" type="text" className="bkm-add-col-btn" aria-label="Tambah kolom Material" disabled={busy||!editable||materialColumns.length>=8}>+</Button></Tooltip>
    </Popover>
   }/><tbody onClick={event=>{
    const target=event.target
    if(target instanceof Element&&!target.closest('input,button'))target.closest('td')?.querySelector<HTMLInputElement>('input:not([disabled])')?.focus()
   }}>{gridMaterials.map((m,i)=>{
    const rec=materialReconciliations[i]
    const pillMeta=rec&&rec.status!=='empty'?(
     rec.status==='exact'?{cls:'is-exact',label:'Cocok'}:
     rec.status==='under'?{cls:'is-under',label:`Sisa ${format(rec.remaining)}`}:
     rec.status==='over'?{cls:'is-over',label:`Lebih ${format(rec.remaining)}`}:
     {cls:'is-none',label:'No Ambil'}
    ):null
    return <tr key={i}>
    <td>{i+1}</td><td title={m.pid}><OperationCell field="pid" label={'Material Paddock '+(i+1)} value={m.pid}
     disabled={busy||!editable} options={materialPaddockOptions}
     onChange={value=>editMaterial(i,{pid:value})} onSelect={option=>editMaterial(i,{pid:option.value})}/></td>
    <td><Input size="small" variant="borderless" aria-label={'No Material '+(i+1)} value={m.code} disabled={busy||!editable} onChange={e=>editMaterial(i,{code:e.target.value})}/></td>
    <td><Input size="small" variant="borderless" aria-label={'Nama Material '+(i+1)} list="bkm-master-materials" value={m.name} disabled={busy||!editable} onChange={e=>{
     const name=e.target.value
     const lower=name.trim().toLowerCase()
     const match=masterMaterials.filter(x=>x.name.trim().toLowerCase()===lower)
     const wdMatch=materialWithdrawals.find(w=>String(w.namaMaterial??'').trim().toLowerCase()===lower&&(!m.pid.trim()||String(w.kodePaddock||w.lokasi||'').trim().toUpperCase()===m.pid.trim().toUpperCase()))
     const unitFromWd=wdMatch?String(wdMatch.uom??'').trim():''
     editMaterial(i,{name,...(match.length===1?{code:match[0].code,unit:match[0].unit||unitFromWd}:unitFromWd?{unit:unitFromWd}:{})})
    }}/></td>
    <td><Input size="small" variant="borderless" aria-label={'UoM Material '+(i+1)} value={m.unit} disabled={busy||!editable} onChange={e=>editMaterial(i,{unit:e.target.value})}/></td>
    <td><InputNumber size="small" variant="borderless" controls={false} aria-label={'Qty HI '+(i+1)} min={0} decimalSeparator="," value={m.hi} disabled={busy||!editable} onChange={v=>editMaterial(i,{hi:v})}/></td>
    <td><InputNumber size="small" variant="borderless" controls={false} aria-label={'Qty SHI '+(i+1)} min={0} decimalSeparator="," value={m.shi} disabled={busy||!editable} onChange={v=>editMaterial(i,{shi:v})}/></td>
    <td title={m.wo}><OperationCell field="wo" label={'No WO Material '+(i+1)} value={m.wo}
     disabled={busy||!editable} options={materialWoOptions}
     onChange={value=>editMaterial(i,{wo:value})} onSelect={option=>editMaterial(i,{wo:option.value})}/></td>
    <td title={m.bkm}><OperationCell field="bkm" label={'No BKM Material '+(i+1)} value={m.bkm}
     disabled={busy||!editable} options={materialBkmOptions}
     onChange={value=>editMaterial(i,{bkm:value})} onSelect={option=>editMaterial(i,{bkm:option.value})}/></td>
    <td><div className="bkm-note-cell">
     <Input size="small" variant="borderless" aria-label={'note Material '+(i+1)} value={m.note} disabled={busy||!editable} onChange={e=>editMaterial(i,{note:e.target.value})}/>
     {sourceLoaded&&hasMaterial(m)&&rec&&pillMeta&&<Popover trigger="click" title="Pencocokan Pengambilan Material" content={
      <div className="bkm-mat-popover-grid">
       <div className="bkm-mat-popover-row"><span>Diambil Hari Ini (HI)</span><strong>{format(rec.withdrawnToday)||'0'} {m.unit}</strong></div>
       <div className="bkm-mat-popover-row"><span>Total Diambil s/d Hari Ini</span><strong>{format(rec.withdrawnToDate)||'0'} {m.unit} ({rec.withdrawalCount}×)</strong></div>
       {rec.yonyouNumbers.length>0&&<div className="bkm-mat-popover-row"><span>No. Yonyou F1</span><strong>{rec.yonyouNumbers.join(', ')}</strong></div>}
       <div className="bkm-mat-popover-row"><span>Dipakai BKM Sebelumnya</span><strong>{format(rec.priorUsed)||'0'} {m.unit}</strong></div>
       <div className="bkm-mat-popover-row"><span>Pemakaian HI (baris ini)</span><strong>{format(m.hi??0)||'0'} {m.unit}</strong></div>
       <div className="bkm-mat-popover-row"><span>Total Dipakai SHI (s/d hari ini)</span><strong>{format(rec.totalUsedToDate)||'0'} {m.unit}</strong></div>
       <div className="bkm-mat-popover-row"><span>Sisa / Return (Diambil − SHI)</span><strong className={rec.remaining<0?'is-over':rec.remaining===0?'is-exact':undefined}>{format(rec.remaining)||'0'} {m.unit}</strong></div>
       {rec.shiMismatch&&rec.expectedShi!==null&&<div className="bkm-mat-popover-warn">
        <span>Qty SHI manual ({format(m.shi??0)||'0'}) berbeda dari hitungan ({format(rec.expectedShi)||'0'}).</span>
        {editable&&!busy&&<Button size="small" type="primary" onClick={()=>editMaterial(i,{shi:rec.expectedShi})}>Samakan SHI ({format(rec.expectedShi)||'0'})</Button>}
       </div>}
      </div>
     }><button type="button" className={'bkm-mat-match-pill '+pillMeta.cls} aria-label={'Status pengambilan material baris '+(i+1)}>{pillMeta.label}</button></Popover>}
    </div></td>
    {materialColumns.map((h,j)=><td key={h}><Input size="small" variant="borderless" aria-label={h+' Material '+(i+1)} maxLength={800} value={m.extra[j]||''} disabled={busy||!editable} onChange={e=>editMaterial(i,{extra:m.extra.map((v,k)=>k===j?e.target.value:v)})}/></td>)}
    <td><div className="bkm-cell-actions">
     <Tooltip title="Bersihkan isi baris"><span><Button size="small" type="text" className="bkm-cell-action" aria-label={'Bersihkan Material baris '+(i+1)} icon={<ToolbarIcon name="clear"/>} disabled={busy||!editable||!hasMaterial(m)} onClick={()=>editMaterial(i,blankMaterial(materialColumns.length))}/></span></Tooltip>
     <Tooltip title="Hapus baris Material"><span><Button size="small" type="text" className="bkm-cell-action" aria-label={'Hapus Material baris '+(i+1)} icon={<ToolbarIcon name="trash"/>} disabled={busy||!editable||gridMaterials.length<=1} onClick={()=>{markDirty();setReport(old=>({...old,materialEntries:materialGrid(old).filter((_,j)=>j!==i)}))}}/></span></Tooltip>
    </div></td>
    <td className="bkm-auto bkm-add-col-td"/>
   </tr>})}</tbody></table></div>
   <div className="bkm-toolbar bkm-table-footer-bar bkm-material-footer"><Button className="bkm-secondary-cta ux-bounce-glass" disabled={busy||!editable||gridMaterials.length>=100} onClick={()=>{markDirty();setReport(old=>({...old,materialEntries:[...materialGrid(old),blankMaterial(old.materialColumns?.length||0)]}))}}>+ Tambah baris Material</Button><Button className="bkm-secondary-cta ux-bounce-glass" disabled={busy||!editable} onClick={()=>{if(window.confirm('Ganti isian Material dengan data dari Pengambilan Material & hitung ulang HI/SHI?')){markDirty();setReport(old=>({...old,materialEntries:withdrawalMaterialGrid(old)}))}}}>Ambil Material dari Pengambilan</Button><Input style={{width:180}} disabled={busy||!editable} value={newColumn} onChange={e=>setNewColumn(e.target.value)} maxLength={60} placeholder="Nama kolom tambahan"/><Button className="bkm-secondary-cta ux-bounce-glass" disabled={busy||!editable||!newColumn.trim()||materialColumns.length>=8||[...matHeaders,...materialColumns,'Aksi'].some(v=>v.toLowerCase()===newColumn.trim().toLowerCase())} onClick={addMaterialColumn}>+ Tambah kolom</Button></div>
   {!validMaterials&&<Alert type="warning" title="Lengkapi Paddock, Nama Material dan UoM pada setiap baris Material yang diisi."/>}
  </>}
  <Modal open={syncModalOpen} title={report.actualSync?'Perbarui Actual Plan dari Rekap BKM':'Kirim Rekap BKM ke Actual Plan'} onCancel={()=>{if(!syncingActual)setSyncModalOpen(false)}} onOk={()=>void executeSyncActual()} okText={syncingActual?'Mengirim…':(report.actualSync?'Perbarui Actual Plan':'Kirim ke Actual Plan')} cancelText="Batal" confirmLoading={syncingActual} okButtonProps={{disabled:!syncPreview.entries.length&&!syncPreview.toSoftDelete.length}}>
   <div className="bkm-sync-modal-body">
    <p>Rekap BKM <b>{report.company}</b> · Divisi <b>{report.division}</b> · Tanggal <b>{report.date}</b>{report.number?` · No ${report.number}`:''}</p>
    <div className="bkm-sync-summary-grid">
     <div className="is-positive"><span>Baris baru</span><strong>{syncPreview.toCreate.length}</strong></div>
     <div className="is-accent"><span>Diperbarui</span><strong>{syncPreview.toUpdate.length}</strong></div>
     <div className="is-warn"><span>Dinonaktifkan</span><strong>{syncPreview.toSoftDelete.length}</strong></div>
     <div className="is-muted"><span>Dilewati</span><strong>{syncPreview.skipped.length}</strong></div>
    </div>
    {syncPreview.entries.length>0&&<div className="bkm-sync-list">
     <strong>Pekerjaan yang diposting ke Actual Plan:</strong>
     <ul>{syncPreview.entries.map(item=>{
      const qty=resolveActualQuantity(item.payload)
      const resultLabel=qty.isArea
       ?`HI ${format(qty.areaHa)} Ha`
       :`Hasil ${format(qty.outputQty)} ${qty.outputUnit} (non-luasan · 0 Ha)`
      return <li key={item.docId}>{String(item.payload.pid)} · {String(item.payload.description)} · Shift {String(item.payload.shift)} · {resultLabel} · HK {format(Number(item.payload.manpower))}{(Array.isArray(item.payload.materials)&&item.payload.materials.length)?` · ${item.payload.materials.length} material`:''}</li>
     })}</ul>
    </div>}
    {syncPreview.skipped.length>0&&<div className="bkm-sync-skipped">
     <strong>Dilewati (tidak masuk Actual):</strong>
     <ul>{syncPreview.skipped.map((s,idx)=><li key={idx}>Baris {s.rowIndex+1} ({s.pid||'—'} · {s.description||'—'}): {s.reason}</li>)}</ul>
    </div>}
   </div>
  </Modal>
  <Modal
   open={Boolean(summaryDoc&&summaryData)}
   title="Ringkasan Pekerjaan & Lokasi"
   onCancel={()=>setSummaryDoc(null)}
   footer={[
    <Button key="close" className="bkm-secondary-cta ux-bounce-glass" onClick={()=>setSummaryDoc(null)}>Tutup</Button>,
    summaryDoc?<Button key="open" type="primary" className="bkm-primary-cta ux-bounce-glass" onClick={()=>{const target=summaryDoc;setSummaryDoc(null);openSaved(target)}}>Buka Rekap</Button>:null,
   ]}
  >
   {summaryDoc&&summaryData&&<div className="bkm-recap-summary-body">
    <p className="bkm-recap-summary-meta">
     <b>{summaryDoc.company||'—'}</b> · Divisi <b>{summaryDoc.division||'—'}</b> · Tanggal <b>{summaryDoc.date}</b>{summaryDoc.number?` · No ${summaryDoc.number}`:''}
     {summaryDoc.inputtedByLabel?` · Diinput: ${summaryDoc.inputtedByLabel}`:''}
    </p>
    <div className="bkm-recap-summary-pills">
     <span className="bkm-count-badge">{summaryData.totalRows} baris pekerjaan</span>
     <span className="bkm-count-badge">{summaryData.uniqueGroups} grup unik (WO &amp; Lokasi)</span>
     <span className={'bkm-sync-badge'+(summaryDoc.actualSync?' synced':'')}>{summaryDoc.actualSync?`Terkirim (${summaryDoc.actualSync.syncedCount})`:'Belum dikirim'}</span>
    </div>
    {summaryData.items.length>0?<div className="bkm-recap-summary-list">
     {summaryData.items.map(item=><div key={item.key} className="bkm-recap-summary-item">
      <div className="bkm-recap-summary-item-head">
       <strong>{item.pid}</strong>
       <span className="bkm-recap-summary-wo">{item.wo?`WO: ${item.wo}`:'Tanpa WO'}</span>
       <span className="bkm-recap-summary-count">{item.rowCount>1?`${item.rowCount} baris`:'1 baris'}</span>
      </div>
      <div className="bkm-recap-summary-activity">{item.activities.length?item.activities.join(', '):'—'}</div>
      <div className="bkm-recap-summary-foot">
       {item.outputsByUnit.length>0&&<span>Hasil HI: <b>{item.outputsByUnit.map(o=>`${format(o.total)} ${o.unit}`).join(' · ')}</b></span>}
       {item.totalHk!==null&&<span>Total HK: <b>{format(item.totalHk)}</b></span>}
       {item.shifts.length>0&&<span>Shift: <b>{item.shifts.join(', ')}</b></span>}
      </div>
     </div>)}
    </div>:<p className="bkm-empty-state">Tidak ada baris pekerjaan pada rekap ini.</p>}
   </div>}
  </Modal>
 </section>
}