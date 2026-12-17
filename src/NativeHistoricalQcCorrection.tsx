import {useEffect,useRef,useState} from 'react'
import {command} from './NativeUsersAccess'
import {nativePortalEnabled} from './qcNativePortalConfig'
import {qcFirestoreOnly} from './qcCutover'
import {canCorrectOperationalQc,fertilizerOwnerFirestoreEnabled} from './NativeQcArchive'
import {firebaseAuth,firestoreDb} from './firebase'
import {runQcReportCorrection} from './qcOwnerFertilizerFirestore.mjs'
import {historicalFormChanges,type CorrectionPaddock,type HistoricalForm} from './qcHistoricalForm.mjs'
import type {QcRecord,User} from './types'

export const historicalCorrectionEnabled=nativePortalEnabled&&qcFirestoreOnly&&import.meta.env.VITE_QC_NATIVE_HISTORICAL==='true'&&Boolean(import.meta.env.VITE_QC_NATIVE_ADMIN_URL)
export function canCorrectHistoricalQc(user:User,record:QcRecord){
 return historicalCorrectionEnabled&&user.role==='owner'&&Boolean(user.firebaseUid)&&/^[A-Za-z0-9_-]{1,160}$/.test(record.id)&&!record.id.startsWith('qc-v2-')&&!record.operationalSaveId&&!record.operationalPhotoManifest&&record.saveType==='uploaded'&&['spray','fertilizer'].includes(record.formType)&&record.firestoreSaveState!=='queued'
}
type Dict=Record<string,unknown>
type Difference={before:Dict;after:Dict}
type ActualDifference=Difference&{workId:string;pid:string;dailyPlanId:string}
type Review=Difference&{payload:Dict;actual:Difference|null;actualRows:ActualDifference[];actualCount:number}
const asObject=(v:unknown):Dict=>{if(!v||typeof v!=='object'||Array.isArray(v))throw Error('Respons preview tidak valid.');return v as Dict}
const str=(v:unknown)=>typeof v==='string'||typeof v==='number'?String(v):''
const labels:Record<string,string>={area:'Luas (Ha)',actualAreaHa:'Luas aktual (Ha)',resultArea:'Hasil kerja (Ha)',noted:'Catatan',catatan:'Catatan',productivityHaPerHour:'Produktivitas (Ha/jam)',averageActualDosage:'Dosis rata-rata (kg/Ha)',weightedActualDosage:'Dosis tertimbang (kg/Ha)',estUsageAdjuvant:'Estimasi adjuvant',actualPlanMaterials:'Material plan',materials:'Material',dailyVarianceHa:'Selisih luas (Ha)',notes:'Catatan Actual',pengisianList:'Pengisian pupuk',paddocks:'Realisasi per paddock'}
function asPaddock(value:unknown):CorrectionPaddock{
 const work=asObject(value)
 if(!Array.isArray(work.materials))throw Error('Daftar material per paddock tidak tersedia.')
 return {workId:str(work.workId),pid:str(work.pid),dailyPlanId:str(work.dailyPlanId),areaHa:str(work.areaHa),
  materials:work.materials.map(value=>{
   const source=asObject(value)
   return {sourceId:str(source.sourceId),index:Number(source.index),name:str(source.name),unit:str(source.unit),quantity:str(source.quantity)}
  }),
 }
}
function asDifference(value:unknown):Difference{
 const row=asObject(value)
 return {before:asObject(row.before),after:asObject(row.after)}
}
function show(v:unknown,key:string){
 if(v===null||v===undefined||v==='')return '—'
 if(key==='paddocks'&&Array.isArray(v))return v.map((value,index)=>{
  const work=asPaddock(value)
  return [work.pid||'Paddock '+(index+1),work.areaHa+' Ha',...work.materials.map(m=>m.name+' (pengisian '+m.index+') '+m.quantity+' '+m.unit)].join(' · ')
 }).join('\n')
 if(Array.isArray(v)){
  return v.map((item,i)=>{
   if(!item||typeof item!=='object'||Array.isArray(item))return 'Data lama tidak terstruktur'
   const o=item as Dict
   return key==='pengisianList'?`${i+1}. ${str(o.jenisPupuk)}: ${str(o.jumlah)} kg / ${str(o.hasilKerja)} Ha; dosis ${str(o.dosisAktual)||'—'}`:`${str(o.materialName||o.material||o.name)||'Material '+(i+1)}: ${str(o.totalMaterial)} ${str(o.unit)}`
  }).join('\n')||'—'
 }
 return typeof v==='number'||typeof v==='string'||typeof v==='boolean'?String(v):JSON.stringify(v)
}
function Diff({before,after}:{before:Dict;after:Dict}){
 return <div className="table-wrap"><table><thead><tr><th>Field</th><th>Sebelum</th><th>Sesudah</th></tr></thead><tbody>{Object.keys(after).map(k=><tr key={k}><td>{labels[k]||k}</td><td style={{whiteSpace:'pre-wrap'}}>{show(before[k],k)}</td><td style={{whiteSpace:'pre-wrap'}}>{show(after[k],k)}</td></tr>)}</tbody></table></div>
}
const errors:Record<string,string>={QC_REVISION_CONFLICT:'QC atau Actual telah berubah. Tutup form, muat data terbaru, lalu ulangi pemeriksaan.',QC_ACTUAL_LINK_CONFLICT:'Hubungan Actual Plan tidak sesuai. Laporan memerlukan pemeriksaan manual.',QC_HISTORICAL_REVIEW_REQUIRED:'Laporan atau material Actual memerlukan pemeriksaan khusus.',QC_HISTORICAL_INVALID_DATA:'Data laporan tidak valid untuk perubahan ini.',QC_FERTILIZER_PADDOCK_INVALID:'Periksa luas hasil kerja dan jumlah material per paddock. Laporan Ready atau Uploaded memerlukan luas yang lebih dari nol dan alokasi material yang sesuai.',QC_REPORT_ACCESS_DENIED:'Sesi akun belum terverifikasi untuk mengedit laporan.',QC_HISTORICAL_DISABLED:'Layanan koreksi historis belum diaktifkan.',QC_FERTILIZER_ADMIN_DISABLED:'Layanan edit laporan QC Fertilizer belum diaktifkan.',OWNER_REQUIRED:'Hanya Owner aktif yang dapat melakukan koreksi.',INVALID_COMMAND:'Isian koreksi tidak valid.'}
const errorText=(e:unknown)=>e&&typeof e==='object'&&'code'in e&&e.code==='permission-denied'
 ?'Hak Edit untuk laporan ini tidak tersedia. Periksa izin role di Users & Access.'
 :e instanceof Error?(errors[e.message]||e.message):'Permintaan gagal.'
export function NativeHistoricalQcCorrection({record,user,onClose,onSaved,operational=false}:{record:QcRecord;user:User;onClose:()=>void;onSaved:()=>void;operational?:boolean}){
 const [base,setBase]=useState<HistoricalForm|null>(null),[form,setForm]=useState<HistoricalForm|null>(null)
 const [version,setVersion]=useState(''),[reason,setReason]=useState(''),[review,setReview]=useState<Review|null>(null)
 const [busy,setBusy]=useState(true),[attempted,setAttempted]=useState(false),[saved,setSaved]=useState(false),[message,setMessage]=useState('')
 const lock=useRef(false),panel=useRef<HTMLElement|null>(null)
 const uid=user.firebaseUid
 const allowed=operational?canCorrectOperationalQc(user,record):canCorrectHistoricalQc(user,record)
 const previewAction=operational?'previewFertilizerCorrection':'previewHistoricalQc'
 const applyAction=operational?'correctFertilizerQc':'correctHistoricalQc'
 const title=operational?'Edit Laporan QC '+(record.formType==='spray'?'Spraying':'Fertilizer'):'Koreksi QC Historis'
 function send(body:Dict,expectedUid:string){
  if(!operational||!fertilizerOwnerFirestoreEnabled)return command(body,expectedUid)
  const actor=firebaseAuth?.currentUser
  if(!firestoreDb||actor?.uid!==expectedUid)throw Error('AUTH_SESSION_CHANGED')
  return runQcReportCorrection({db:firestoreDb,actor,currentUid:()=>firebaseAuth?.currentUser?.uid??null,command:body})
 }
 useEffect(()=>{
  let cancelled=false
  panel.current?.scrollIntoView({block:'start'})
  setBusy(true)
  if(!allowed||!uid){setBusy(false);setMessage('Laporan tidak memenuhi syarat koreksi.');return}
  void Promise.resolve().then(()=>send({action:previewAction,recordId:record.id},uid)).then(response=>{
   if(cancelled)return
   const r=asObject(response.record)
   if(r.id!==record.id||r.formType!==record.formType||typeof response.version!=='string'||!Array.isArray(r.fillings))throw Error('Identitas preview tidak sesuai.')
   const initial:HistoricalForm={note:str(r.note),area:str(r.area),fillings:r.fillings.map(v=>{const o=asObject(v);return {jumlah:str(o.jumlah),hasilKerja:str(o.hasilKerja),jenisPupuk:str(o.jenisPupuk)}})}
   if(Array.isArray(r.paddocks))initial.paddocks=r.paddocks.map(asPaddock)
   else if(r.editableFillings===false)initial.paddocks=[]
   setBase(initial);setForm(initial);setVersion(response.version)
  }).catch(e=>{if(!cancelled)setMessage(errorText(e))}).finally(()=>{if(!cancelled)setBusy(false)})
  return()=>{cancelled=true}
  // Parent keys this component by record ID and authenticated UID; do not overwrite a draft on realtime updates.
 },[record.id,uid,previewAction])
 function updateFilling(index:number,key:'jumlah'|'hasilKerja',value:string){
  setForm(old=>old?{...old,fillings:old.fillings.map((f,i)=>i===index?{...f,[key]:value}:f)}:old)
 }
 function updatePaddock(workId:string,update:(work:CorrectionPaddock)=>CorrectionPaddock){
  setForm(old=>old?.paddocks?{...old,paddocks:old.paddocks.map(work=>work.workId===workId?update(work):work)}:old)
 }
 async function preview(){
  if(lock.current||!base||!form||!uid||!allowed)return
  if(!navigator.onLine){setMessage('Koneksi internet diperlukan untuk preview server.');return}
  lock.current=true;setBusy(true);setMessage('')
  try{
   if(reason.trim().length<5||reason.length>300)throw Error('Alasan harus 5–300 karakter.')
   const changes=historicalFormChanges(record.formType,base,form)
   const payload={action:applyAction,recordId:record.id,operationId:crypto.randomUUID(),baseVersion:version,reason:reason.trim(),changes}
   const response=await send({...payload,action:previewAction},uid)
   if(response.version!==version||!(response.actualVersion===null||typeof response.actualVersion==='string'))throw Error('Versi preview tidak sesuai.')
   const actualRows=Array.isArray(response.actualRows)?response.actualRows.map(value=>{
    const row=asObject(value)
    return {...asDifference(row),workId:str(row.workId),pid:str(row.pid),dailyPlanId:str(row.dailyPlanId)}
   }):[]
   setReview({payload:{...payload,baseActualVersion:response.actualVersion},...asDifference(response),
    actual:response.actual===null?null:asDifference(response.actual),actualRows,actualCount:typeof response.actualCount==='number'?response.actualCount:0})
  }catch(e){setMessage(errorText(e))}finally{lock.current=false;setBusy(false)}
 }
 async function save(){
  if(lock.current||!review||!uid||saved||!allowed)return
  if(!navigator.onLine){setMessage('Koneksi internet diperlukan untuk menyimpan koreksi.');return}
  if(!attempted&&!window.confirm(review.actualCount?'Simpan perubahan yang telah diperiksa pada QC dan Actual Plan?':'Simpan perubahan koreksi QC?'))return
  lock.current=true;setBusy(true);setAttempted(true);setMessage('')
  try{await send(review.payload,uid);setSaved(true);setMessage(review.actualCount?'Koreksi terkonfirmasi. Periksa hasil di Data QC, Dashboard dan Actual Plan.':'Koreksi QC terkonfirmasi. Periksa hasil di Data QC dan Dashboard.');onSaved()}
  catch(e){setMessage(errorText(e)+' Status belum terkonfirmasi; retry memakai ID transaksi yang sama. Jika konflik, tutup dan periksa data terbaru.')}
  finally{lock.current=false;setBusy(false)}
 }
 return <section className="panel" ref={panel} aria-label={title}>
  <div className="section-head"><div><h3>{title}</h3><p>{record.formType==='spray'?'Spraying':'Fertilizer'} · {record.paddock} · {record.date}{record.noUnit?' · '+record.noUnit:''}</p></div><button disabled={busy} type="button" onClick={onClose}>Tutup</button></div>
  {busy&&<p role="status">Memproses permintaan…</p>}{message&&<p role="status">{message}</p>}
  {base&&form&&!review&&!saved&&<fieldset disabled={busy}>
   {form.paddocks?form.paddocks.map((work,index)=><fieldset key={work.workId}>
    <legend>{work.pid||'Paddock '+(index+1)}{work.dailyPlanId?' · '+work.dailyPlanId:''}</legend>
    <div className="form-grid">
     <label>Luas hasil kerja (Ha)<input type="number" min="0" step="any" value={work.areaHa} onChange={e=>{
      const areaHa=e.target.value
      updatePaddock(work.workId,current=>({...current,areaHa}))
     }}/></label>
     {work.materials.map(material=><label key={material.sourceId}>
      {material.name} · {record.formType==='fertilizer'?'Pengisian':'Bahan'} {material.index} ({material.unit})
      <input type="number" min="0" step="any" value={material.quantity} onChange={e=>{
       const quantity=e.target.value
       updatePaddock(work.workId,current=>({...current,materials:current.materials.map(source=>source.sourceId===material.sourceId?{...source,quantity}:source)}))
      }}/>
     </label>)}
    </div>
   </fieldset>):record.formType==='spray'?<label>Luas pekerjaan (Ha)<input type="number" min="0" step="any" value={form.area} onChange={e=>setForm({...form,area:e.target.value})}/></label>:<div className="table-wrap"><table><thead><tr><th>Pengisian</th><th>Pupuk</th><th>Jumlah (kg)</th><th>Hasil kerja (Ha)</th></tr></thead><tbody>{form.fillings.map((f,i)=><tr key={i}><td>{i+1}</td><td>{f.jenisPupuk||'—'}</td><td><input aria-label={'Jumlah pengisian '+(i+1)} type="number" min="0" step="any" value={f.jumlah} onChange={e=>updateFilling(i,'jumlah',e.target.value)}/></td><td><input aria-label={'Luas pengisian '+(i+1)} type="number" min="0" step="any" value={f.hasilKerja} onChange={e=>updateFilling(i,'hasilKerja',e.target.value)}/></td></tr>)}</tbody></table>{!form.fillings.length&&<p>Pengisian tidak tersedia. Catatan masih bisa diedit.</p>}</div>}
   <label>Catatan<textarea maxLength={2000} value={form.note} onChange={e=>setForm({...form,note:e.target.value})}/></label>
   <label>Alasan koreksi (wajib)<textarea maxLength={300} value={reason} onChange={e=>setReason(e.target.value)}/></label>
   <button type="button" className="primary" disabled={busy||reason.trim().length<5} onClick={()=>void preview()}>Periksa perubahan</button>
  </fieldset>}
  {review&&<div><h4>Preview QC</h4><Diff before={review.before} after={review.after}/><h4>Actual Plan</h4>
   {review.actual?<Diff {...review.actual}/>:review.actualRows.length?review.actualRows.map(row=><section key={row.workId}>
    <h5>{[row.pid,row.dailyPlanId].filter(Boolean).join(' · ')}</h5><Diff before={row.before} after={row.after}/>
   </section>):<p>{review.actualCount?review.actualCount+' baris Actual Plan akan diperbarui.':'Tidak ada dokumen Actual Plan terkait (QC baru tidak otomatis mengisi Actual Plan).'}</p>}<p>Alasan: {reason}</p>
   {!saved&&<div className="row-actions"><button type="button" disabled={busy||attempted} onClick={()=>{setReview(null);setMessage('')}}>Ubah kembali</button><button type="button" className="primary" disabled={busy} onClick={()=>void save()}>{attempted?'Retry transaksi yang sama':'Konfirmasi koreksi'}</button></div>}
  </div>}
 </section>
}
