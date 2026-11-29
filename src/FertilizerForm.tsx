import { Alert, Button, Card, Input, Statistic, Typography } from 'antd'
import { operationalQueuedRecords, operationalSaveEnabled } from './qcOperationalAdapters'
import { newOperationalQcId, isOperationalQcId, queueAvailableFertilizerUnits, type OperationalFormItem } from './qcOperationalFormBridge'
import { qcFormPhotoStagingEnabled, testFormPhotos } from './qcFormPhotoStaging'
import { useEffect, useMemo, useState } from 'react'
import { collection, getDocs } from 'firebase/firestore'
import { firebaseAuth, firestoreDb } from './firebase'
import { flushQueue, saveDraftFirestoreFirst, sendOrQueue } from './offline'
import { clearDraft, loadDraft, saveDraft } from './draftStore'
import QcSavedPhotoPicker from './QcSavedPhotoPicker'
import type { HoldInterval, MasterData, MaterialMaster, PlanMaster, QcRecord, User } from './types'
import { loadAllOperationalResources, mergeResourceNames, unitNumbersForUnit, type OperationalResource } from './masterOperationalResources'
import QcWorkOrderSmartSearch, { QcDailyPlanDetails } from './QcWorkOrderSmartSearch'
import QcMultiPaddockSection,{blankQcPaddockWork} from './QcMultiPaddockSection'
import {validateQcMultiPaddock,qcWorkMap} from './qcMultiPaddock.mjs'
import type {QcMultiPaddockWork,QcMultiMaterialSource} from './types'
import { dailyPlansForQcSession, qcShiftOneCarryoverCandidates, loadQcDailyPlans, qcShiftValue, qcWorkOrderPlans, qcExplicitWorkOrderPlan, qcMergeEligiblePlans, type QcDailyPlan } from './qcDailyPlanSource'
import { fertilizerChoices, fertilizerChoiceByName, fertilizerIngredientKey, suggestedFertilizerName, type FertilizerMasterProduct } from './qcFertilizerProducts'

type Props={token:string;user:User;master:MasterData;initialRecords?:QcRecord[];onCancelEdit?:()=>void;onSaved:(records:QcRecord[],options?:{keepEditing:boolean})=>void}
type Filling={id:string;pengisianKe:number;dosis:string;statusHose:string;jenisPupuk:string;jumlah:string;hasilKerja:string;pemerataanPupuk:string}
type Downtime={id:string;issue:string;start:string;end:string;note:string;file?:File;photoDriveUrl?:string;removePhoto?:boolean}
// Scan fields below are retained only for historical records and previously saved local drafts.
type UnitCard={id:string;recordId?:string;waitingForQc?:boolean;createdAt?:string;photoDriveUrl?:string;saveType?:string;removePhoto?:boolean;startTime:string;endTime:string;unit:string;noUnit:string;paddock:string;type:string;activity:string;dailyPlanId:string;monthlyPlanLineId:string;woSearch:string;catatan:string;multiPaddockMode:boolean;paddockWorks:QcMultiPaddockWork[];photo?:File;fillings:Filling[];downtime:Downtime[];scanReportFile?:File;scanReportDriveUrl?:string;scanConfidence?:number;scanRawText?:string;scanSourceFileName?:string;scanAppliedAt?:string;legacyScanPhotoBase64?:string}
type FertDraft={sessionId:string;date:string;shift:string;mandor:string;assistant:string;cards:UnitCard[];activeCardId:string}

const today=()=>new Date().toISOString().slice(0,10)
const nowTime=()=>new Date().toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit',hour12:false})
const uid=()=>crypto.randomUUID()
const num=(value:unknown)=>Number(String(value??'').replace(',','.'))||0
const text=(value:unknown)=>String(value??'')
const unique=(items:unknown[])=>[...new Set(items.map(String).map(x=>x.trim()).filter(Boolean))]
function minutes(value:string){const m=/^(\d{2}):(\d{2})$/.exec(value);return m?Number(m[1])*60+Number(m[2]):NaN}
function durationLabel(value:number){return`${Math.floor(value/60)}j ${String(value%60).padStart(2,'0')}m`}
function workingClockRange(startValue:string,endValue:string){
  const start=minutes(startValue),rawEnd=minutes(endValue)
  if(!Number.isFinite(start)||!Number.isFinite(rawEnd)||rawEnd===start)return null
  const overnight=rawEnd<start
  return{start,end:overnight?rawEnd+1440:rawEnd,overnight}
}
function clockWithinWorkingDay(value:string,start:number,overnight:boolean){
  const raw=minutes(value)
  if(!Number.isFinite(raw))return NaN
  return overnight&&raw<start?raw+1440:raw
}
function timingFor(card:UnitCard){
  const work=workingClockRange(card.startTime,card.endTime)
  if(!work)return{ready:false,total:0,working:0,effective:0,overnight:false,error:'Isi jam mulai dan selesai dengan benar.'}
  const{start,end,overnight}=work,working=end-start,ranges:Array<[number,number]>=[]
  for(const[i,d]of card.downtime.entries()){
    if(!d.start&&!d.end)continue
    const a=clockWithinWorkingDay(d.start,start,overnight),b=clockWithinWorkingDay(d.end,start,overnight)
    if(!Number.isFinite(a)||!Number.isFinite(b)||b<=a)return{ready:false,total:0,working,effective:0,overnight,error:`HOLD ${i+1}: jam tidak valid.`}
    if(a<start||b>end)return{ready:false,total:0,working,effective:0,overnight,error:`HOLD ${i+1}: harus berada dalam jam kerja.`}
    ranges.push([a,b])
  }
  ranges.sort((a,b)=>a[0]-b[0])
  for(let i=1;i<ranges.length;i++)if(ranges[i][0]<ranges[i-1][1])return{ready:false,total:0,working,effective:0,overnight,error:'Waktu HOLD tidak boleh bertumpuk.'}
  const total=ranges.reduce((s,[a,b])=>s+b-a,0)
  return{ready:true,total,working,effective:working-total,overnight,error:''}
}
function newFilling(index=1,source?:Partial<Filling>):Filling{return{id:uid(),pengisianKe:index,dosis:source?.dosis||'',statusHose:source?.statusHose||'Lancar',jenisPupuk:source?.jenisPupuk||'',jumlah:'',hasilKerja:'',pemerataanPupuk:''}}
function newCard():UnitCard{return{id:uid(),startTime:'',endTime:'',unit:'',noUnit:'',paddock:'',type:'',activity:'',dailyPlanId:'',monthlyPlanLineId:'',woSearch:'',catatan:'',multiPaddockMode:false,paddockWorks:[],fillings:[newFilling(1)],downtime:[]}}
function hasCardInput(card:UnitCard){return Boolean(card.recordId||card.startTime||card.endTime||card.unit||card.noUnit||card.paddock||card.activity||card.catatan||card.photo||card.photoDriveUrl||card.scanReportFile||card.scanReportDriveUrl||card.legacyScanPhotoBase64||card.downtime.some(d=>d.issue||d.start||d.end||d.note||d.file||d.photoDriveUrl)||card.fillings.some(f=>f.dosis||f.jenisPupuk||f.jumlah||f.hasilKerja||f.pemerataanPupuk)||card.paddockWorks?.length>0)}
function cardFromRecord(record:QcRecord):UnitCard{
  const rawFills=Array.isArray(record.pengisianList)?record.pengisianList as Record<string,unknown>[]:[]
  const rawDowntime=Array.isArray(record.downtimeList)?record.downtimeList as Record<string,unknown>[]:[]
  const holdPhotos=Array.isArray(record.holdIntervals)?record.holdIntervals:[]
  const fillings=rawFills.length?rawFills.map((f,i)=>({id:text(f.sourceFillingId)||uid(),pengisianKe:Number(f.pengisianKe||i+1),dosis:text(f.dosis??record.dosis),statusHose:text(f.statusHose??record.statusHose)||'Lancar',jenisPupuk:text(f.jenisPupuk??record.jenisPupuk),jumlah:text(f.jumlah),hasilKerja:text(f.hasilKerja),pemerataanPupuk:text(f.pemerataanPupuk)})):[{id:uid(),pengisianKe:1,dosis:text(record.dosis),statusHose:text(record.statusHose)||'Lancar',jenisPupuk:text(record.jenisPupuk),jumlah:text(record.jumlah),hasilKerja:text(record.hasilKerja),pemerataanPupuk:text(record.pemerataanPupuk)}]
  return{id:uid(),recordId:record.id,createdAt:text(record.createdAt),photoDriveUrl:text(record.photoDriveUrl),saveType:text(record.saveType),scanReportDriveUrl:text(record.scanReportDriveUrl),scanConfidence:Number(record.scanConfidence||0),scanRawText:text(record.scanRawText),scanSourceFileName:text(record.scanSourceFileName),scanAppliedAt:text(record.scanAppliedAt),legacyScanPhotoBase64:text(record.scanReportPhotoBase64),startTime:text(record.startTime),endTime:text(record.endTime),unit:text(record.unit),noUnit:text(record.noUnit),paddock:record.paddock||'',type:text(record.type),activity:text(record.activity),dailyPlanId:text(record.dailyPlanId),monthlyPlanLineId:text(record.monthlyPlanLineId),woSearch:text(record.woNumber)||(record.dailyPlanId?`${record.paddock||''} ${record.activity||''} ${record.dailyPlanId}`:''),catatan:text(record.catatan||record.noted).replace(/\s*\|\s*\[UNIT BERHENTI\].*$/i,''),fillings,multiPaddockMode:Boolean(record.multiPaddockMode),paddockWorks:record.paddockWorks||[],downtime:rawDowntime.map((d,i)=>({id:holdPhotos[i]?.holdId||uid(),issue:text(d.issue),start:text(d.start),end:text(d.end),note:text(d.note),photoDriveUrl:text(d.photoDriveUrl||holdPhotos[i]?.photoDriveUrl)}))}
}
function normalizePlans(master:MasterData){const raw=(master.plans||master.plan||[])as PlanMaster[];return raw.filter(p=>{const category=String(p.category||p.keterangan||'').trim().toLowerCase();if(category)return category==='fertilizer'||category==='fertiliser'||category==='pupuk';return Boolean(p.paddock&&(p.activity||p.type))})}
async function loadImageElement(file:Blob):Promise<HTMLImageElement>{const url=URL.createObjectURL(file);try{return await new Promise<HTMLImageElement>((resolve,reject)=>{const x=new Image();x.onload=()=>resolve(x);x.onerror=()=>reject(new Error('decode'));x.src=url})}finally{window.setTimeout(()=>URL.revokeObjectURL(url),0)}}
async function photoData(file?:File):Promise<string>{
  if(!file)return''
  if(file.size>6_000_000)throw new Error('Foto asli maksimal 6 MB.')
  if(!file.type.startsWith('image/'))throw new Error('File foto tidak valid. Pilih ulang dari Kamera atau Galeri.')
  let image:CanvasImageSource|undefined,width=0,height=0,bitmap:ImageBitmap|undefined
  try{
    if('createImageBitmap'in window){try{bitmap=await createImageBitmap(file);image=bitmap;width=bitmap.width;height=bitmap.height}catch{}}
    if(!image){const img=await loadImageElement(file);image=img;width=img.naturalWidth;height=img.naturalHeight}
    if(!width||!height)throw new Error('decode')
    const scale=Math.min(1,1400/width),canvas=document.createElement('canvas');canvas.width=Math.round(width*scale);canvas.height=Math.round(height*scale);const ctx=canvas.getContext('2d');if(!ctx)throw new Error('canvas');ctx.drawImage(image,0,0,canvas.width,canvas.height);let quality=.72,result=canvas.toDataURL('image/jpeg',quality);while(result.length>2_400_000&&quality>.42){quality-=.08;result=canvas.toDataURL('image/jpeg',quality)}if(result.length>2_700_000)throw new Error('Foto masih terlalu besar setelah kompresi.');return result
  }catch(error){if(error instanceof Error&&/terlalu besar/.test(error.message))throw error;throw new Error('Foto tidak dapat dibaca. Hapus foto tersebut lalu ambil/pilih ulang dari Kamera atau Galeri.')}
  finally{bitmap?.close?.()}
}

export default function FertilizerForm({token,user,master,initialRecords=[],onCancelEdit,onSaved}:Props){
  const firstInitial=initialRecords[0],editing=initialRecords.length>0,editingUploaded=initialRecords.some(r=>r.saveType==='uploaded'),draftKey=`fertilizer:${user.firebaseUid||user.username}`
  const[sessionId,setSessionId]=useState(()=>text(firstInitial?.sessionId)||`fertsession_${Date.now()}_${Math.random().toString(36).slice(2,7)}`)
  const[date,setDate]=useState(firstInitial?.date||today()),[shift,setShift]=useState(qcShiftValue(firstInitial?.shift)||'1'),[mandor,setMandor]=useState(text(firstInitial?.name)),[assistant,setAssistant]=useState(text(firstInitial?.nameOfAssistan))
  const[cards,setCards]=useState<UnitCard[]>(()=>initialRecords.length?initialRecords.map(cardFromRecord):[newCard()]),[activeCardId,setActiveCardId]=useState(()=>cards[0]?.id||''),[draftReady,setDraftReady]=useState(editing),[busy,setBusy]=useState(false),[message,setMessage]=useState('')
  const[resourceUnits,setResourceUnits]=useState<string[]>([]),[resourceUnitRows,setResourceUnitRows]=useState<OperationalResource[]>([]),[resourceUnitNumbers,setResourceUnitNumbers]=useState<OperationalResource[]>([]),[resourceShifts,setResourceShifts]=useState<string[]>([]),[resourceForemen,setResourceForemen]=useState<string[]>([]),[resourceAssistants,setResourceAssistants]=useState<string[]>([])
  const[dailyPlanRows,setDailyPlanRows]=useState<QcDailyPlan[]>([]),[dailyPlanLoading,setDailyPlanLoading]=useState(false),[dailyPlanMessage,setDailyPlanMessage]=useState(''),[loadedPlanDate,setLoadedPlanDate]=useState('')
  const[masterProducts,setMasterProducts]=useState<FertilizerMasterProduct[]>([]),[productsLoaded,setProductsLoaded]=useState(false),[productsMessage,setProductsMessage]=useState('')
  useEffect(()=>{if(editing){setDraftReady(true);return}let alive=true;const legacyKey=`fertilizer:${user.username}`;void (async()=>{let saved=await loadDraft<FertDraft>(draftKey);if(!saved&&legacyKey!==draftKey)saved=await loadDraft<FertDraft>(legacyKey);if(!alive||!saved)return;setSessionId(saved.sessionId||sessionId);setDate(saved.date||today());setShift(qcShiftValue(saved.shift)||'1');setMandor(saved.mandor||'');setAssistant(saved.assistant||'');if(saved.cards?.length){setCards(saved.cards);setActiveCardId(saved.activeCardId||saved.cards[0].id)}})().finally(()=>{if(alive)setDraftReady(true)});return()=>{alive=false}},[draftKey,editing,user.username])
  useEffect(()=>{void loadAllOperationalResources().then(resources=>{setResourceUnits(resources.units.map(x=>x.name));setResourceUnitRows(resources.units);setResourceUnitNumbers(resources.unitNumbers);setResourceShifts(resources.shifts.map(x=>x.name));setResourceForemen(resources.foremen.map(x=>x.name));setResourceAssistants(resources.assistants.map(x=>x.name))}).catch(()=>{})},[])
  useEffect(()=>{
    let alive=true
    if(!firestoreDb){setProductsMessage('Master Bahan belum tersedia.');return}
    void getDocs(collection(firestoreDb,'master_materials')).then(snap=>{
      if(!alive)return
      setMasterProducts(snap.docs.map(doc=>{
        const data=doc.data() as Record<string,unknown>
        return{materialName:String(data.materialName||'').trim(),activeIngredient:String(data.activeIngredient||'').trim(),unit:String(data.unit||'').trim(),category:String(data.category||'').trim(),active:data.active!==false}
      }))
      setProductsLoaded(true)
      setProductsMessage('')
    }).catch(error=>{
      if(alive)setProductsMessage('Master Bahan tidak dapat dimuat: '+(error instanceof Error?error.message:'coba refresh saat online')+'. Nama produk belum dapat diverifikasi.')
    })
    return()=>{alive=false}
  },[])
  useEffect(()=>{let alive=true;setLoadedPlanDate('');setDailyPlanLoading(true);setDailyPlanMessage('');void loadQcDailyPlans(date).then(rows=>{if(!alive)return;setDailyPlanRows(rows);setLoadedPlanDate(date)}).catch(error=>{if(alive){setDailyPlanRows([]);setDailyPlanMessage(error instanceof Error?error.message:'Daily Plan gagal dimuat.')}}).finally(()=>{if(alive)setDailyPlanLoading(false)});return()=>{alive=false}},[date])
  useEffect(()=>{if(!editing&&draftReady)void saveDraft<FertDraft>(draftKey,{sessionId,date,shift,mandor,assistant,cards,activeCardId}).catch(error=>setMessage(error instanceof Error?`Draft lokal gagal disimpan: ${error.message}`:'Draft lokal gagal disimpan.'))},[draftKey,editing,draftReady,sessionId,date,shift,mandor,assistant,cards,activeCardId])
  const fertDailyPlans=useMemo(()=>loadedPlanDate===date?dailyPlansForQcSession(dailyPlanRows,'fertilizer',date,shift,mandor):[],[dailyPlanRows,loadedPlanDate,date,shift,mandor]),unitTypes=useMemo(()=>mergeResourceNames(resourceUnits.length?resourceUnits:Object.keys(master.unitMap||{})),[resourceUnits,master.unitMap]),shiftOptions=useMemo(()=>mergeResourceNames(['1','2'],dailyPlanRows.map(p=>qcShiftValue(p.shift)).filter(Boolean),resourceShifts,master.shifts||[]),[dailyPlanRows,resourceShifts,master.shifts]),foremanOptions=useMemo(()=>mergeResourceNames(resourceForemen.length?resourceForemen:(master.names||[])),[resourceForemen,master.names]),assistantOptions=useMemo(()=>mergeResourceNames(resourceAssistants.length?resourceAssistants:(master.assistants||[])),[resourceAssistants,master.assistants])
  const carryoverPlans=useMemo(()=>loadedPlanDate===date?qcShiftOneCarryoverCandidates(dailyPlanRows,'fertilizer',date,shift,mandor):[],[dailyPlanRows,loadedPlanDate,date,shift,mandor])
  const woOptions=useMemo(()=>loadedPlanDate===date?qcWorkOrderPlans(dailyPlanRows,'fertilizer',date):[],[dailyPlanRows,loadedPlanDate,date])
  const selectedExplicitWoPlans=cards.map(c=>qcExplicitWorkOrderPlan(dailyPlanRows,'fertilizer',date,c.dailyPlanId))
    .filter((row):row is QcDailyPlan=>Boolean(row))
  const eligiblePlans=qcMergeEligiblePlans(fertDailyPlans,carryoverPlans,selectedExplicitWoPlans)
  const norm=(v:unknown)=>text(v).trim().toLowerCase().replace(/\s+/g,' ')
  const uniquePlan=(id:string)=>id&&eligiblePlans.filter(p=>p.dailyPlanId===id).length===1?eligiblePlans.find(p=>p.dailyPlanId===id)||null:null
  const planForCard=(c:UnitCard)=>{const p=uniquePlan(c.dailyPlanId);return p&&norm(p.pid)===norm(c.paddock)&&norm(p.activity)===norm(c.activity)?p:null}
  const multiFertilizerSources=(c:UnitCard):QcMultiMaterialSource[]=>c.fillings
    .filter(f=>num(f.jumlah)>0)
    .map(f=>({id:f.id,material:f.jenisPupuk,unit:'kg',quantity:num(f.jumlah)}))
  function changeMultiWorks(c:UnitCard,works:QcMultiPaddockWork[]){
    const first=works[0],source=woOptions.find(row=>row.dailyPlanId===first?.dailyPlanId)
    patchCard(c.id,{multiPaddockMode:true,paddockWorks:works,
      dailyPlanId:source?.dailyPlanId||'',monthlyPlanLineId:source?.monthlyPlanLineId||'',
      paddock:source?.pid||'',activity:source?.activity||'',
      type:source?(source.type||source.activityCategory||'FERTILIZER'):'',
      woSearch:source?(source.woNumber||`${source.pid} ${source.activity} ${source.dailyPlanId}`):''})
  }
  function toggleMultiPaddock(c:UnitCard,enabled:boolean){
    if(c.recordId){setMessage('Mode Multi-Paddock tidak dapat diganti setelah record disimpan.');return}
    if(enabled&&!operationalSaveEnabled){setMessage('Multi-Paddock memerlukan simpan QC atomik.');return}
    if(enabled)patchCard(c.id,{multiPaddockMode:true,paddockWorks:[blankQcPaddockWork()],
      dailyPlanId:'',monthlyPlanLineId:'',paddock:'',activity:'',type:'',woSearch:''})
    else patchCard(c.id,{multiPaddockMode:false,paddockWorks:[],
      dailyPlanId:'',monthlyPlanLineId:'',paddock:'',activity:'',type:'',woSearch:''})
  }
  const planStatus = dailyPlanLoading || (!dailyPlanMessage && loadedPlanDate !== date)
    ? 'Memuat Daily Plan…'
    : dailyPlanMessage || (!mandor.trim() ? 'Pilih mandor aktual.'
      : fertDailyPlans.length ? ''
      : woOptions.length ? 'Daily Plan untuk shift dan mandor ini kosong. Pilih sumber lain.'
      : 'Belum ada Daily Plan pada tanggal ini.')
  function planProblem(c:UnitCard){
    if(c.multiPaddockMode){
      if(!operationalSaveEnabled)return'Multi-Paddock memerlukan simpan QC atomik.'
      for(const work of c.paddockWorks||[]){
        if(!work.dailyPlanId)continue
        const selected=qcExplicitWorkOrderPlan(dailyPlanRows,'fertilizer',date,work.dailyPlanId)
        if(!selected||selected.pid!==work.pid||selected.activity!==work.activity||selected.woNumber!==work.woNumber||
            selected.monthlyPlanLineId!==work.monthlyPlanLineId)
          return'Sumber PID/Activity/Daily ID tidak cocok dengan Daily Plan pada tanggal QC.'
      }
      return ''
    }
    const p=planForCard(c)
    if(!p||p.monthlyPlanLineId!==c.monthlyPlanLineId||(p.type||p.activityCategory||'FERTILIZER')!==c.type)return 'pilih ulang Daily Plan yang cocok dengan tanggal, shift, dan mandor.'
    const previous=c.recordId?initialRecords.find(r=>r.id===c.recordId):undefined
    if(previous?.saveType==='uploaded'&&(text(previous.dailyPlanId)!==p.dailyPlanId||text(previous.monthlyPlanLineId)!==p.monthlyPlanLineId||previous.date!==date||qcShiftValue(previous.shift)!==qcShiftValue(shift)||norm(previous.name)!==norm(mandor)))return 'Daily Plan QC Uploaded tidak boleh dipindah melalui koreksi ini.'
    return ''
  }
  useEffect(()=>{
    if(!eligiblePlans.length||!draftReady||editing)return
    setCards(old=>{
      const next=old.map(c=>{
        const selected=planForCard(c)
        if(!selected)return c
        const choices=fertilizerChoices(selected,masterProducts,productsLoaded)
        let changed=false
        const fillings=c.fillings.map(f=>{
          if(f.jenisPupuk)return f
          const component=selected.materials.length===1?selected.materials[0]:selected.materials.find(m=>num(f.dosis)>0&&m.dosePerHa===num(f.dosis))||(!f.dosis?selected.materials[0]:undefined)
          if(!component)return f
          const name=suggestedFertilizerName(component,choices,productsLoaded),dose=f.dosis||String(component.dosePerHa||'')
          if(!name&&dose===f.dosis)return f
          changed=true
          return {...f,jenisPupuk:name,dosis:dose}
        })
        return changed?{...c,fillings}:c
      })
      return next.some((card,index)=>card!==old[index])?next:old
    })
  },[eligiblePlans,masterProducts,productsLoaded,draftReady,editing])
  const total=useMemo(()=>({units:cards.filter(c=>c.noUnit||c.unit).length,totalKg:cards.reduce((s,c)=>s+c.fillings.reduce((x,f)=>x+num(f.jumlah),0),0),totalHa:cards.reduce((s,c)=>s+(c.multiPaddockMode?c.paddockWorks.reduce((x,w)=>x+num(w.areaHa),0):c.fillings.reduce((x,f)=>x+num(f.hasilKerja),0)),0)}),[cards])
  const activeCard=cards.find(c=>c.id===activeCardId)||cards[0],activeIndex=Math.max(0,cards.findIndex(c=>c.id===activeCard?.id))
  function invalidateLinks(preserveWo=false){setCards(old=>old.map(c=>preserveWo&&qcExplicitWorkOrderPlan(dailyPlanRows,'fertilizer',date,c.dailyPlanId)?c:{...c,dailyPlanId:'',monthlyPlanLineId:'',type:'',woSearch:''}))}
  function changeShift(value:string){const next=qcShiftValue(value)||value;if(next!==qcShiftValue(shift))invalidateLinks(true);setShift(next)}
  function changeDate(value:string){if(value!==date&&cards.some(c=>c.multiPaddockMode&&c.recordId)){setMessage('Tanggal Multi-Paddock tersimpan tidak boleh diubah. Buat sesi QC baru.');return}if(value!==date){
    setCards(old=>old.map(c=>({...c,dailyPlanId:'',monthlyPlanLineId:'',woSearch:'',paddock:'',activity:'',
      type:'',paddockWorks:c.multiPaddockMode?[blankQcPaddockWork()]:c.paddockWorks})))
    }setDate(value)}
  function changeMandor(value:string){if(norm(value)!==norm(mandor))invalidateLinks(true);setMandor(value)}
  function patchCard(id:string,patch:Partial<UnitCard>){setCards(old=>old.map(c=>c.id===id?{...c,...patch}:c))}
  function linkDailyPlan(cardId:string,pid:string,activity:string,sourceId?:string,explicitSource?:QcDailyPlan){
    const candidates=fertDailyPlans.filter(p=>norm(p.pid)===norm(pid)&&norm(p.activity)===norm(activity))
    const selected=sourceId?(explicitSource&&explicitSource.dailyPlanId===sourceId?explicitSource:uniquePlan(sourceId)):candidates.length===1?uniquePlan(candidates[0].dailyPlanId):null
    const matched=selected&&norm(selected.pid)===norm(pid)&&norm(selected.activity)===norm(activity)?selected:null
    setCards(old=>old.map(c=>{
      if(c.id!==cardId)return c
      if(matched&&c.dailyPlanId===matched.dailyPlanId)return c.woSearch===(matched.woNumber||`${matched.pid} ${matched.activity} ${matched.dailyPlanId}`)?c:{...c,woSearch:matched.woNumber||`${matched.pid} ${matched.activity} ${matched.dailyPlanId}`}
      const first=matched?.materials[0],choices=fertilizerChoices(matched,masterProducts,productsLoaded)
      const fillings=c.fillings.map((f,i)=>({...f,jenisPupuk:i===0?suggestedFertilizerName(first,choices,productsLoaded):'',dosis:i===0&&first?String(first.dosePerHa||''):''}))
      return {...c,paddock:pid,activity,dailyPlanId:matched?.dailyPlanId||'',monthlyPlanLineId:matched?.monthlyPlanLineId||'',woSearch:matched?(matched.woNumber||`${matched.pid} ${matched.activity} ${matched.dailyPlanId}`):'',type:matched?(matched.type||matched.activityCategory||'FERTILIZER'):'',fillings}
    }))
  }
  function chooseExplicitWo(c:UnitCard,row:QcDailyPlan){
    const source=qcExplicitWorkOrderPlan(dailyPlanRows,'fertilizer',date,row.dailyPlanId)
    if(!source){setMessage('Sumber Daily tidak cocok dengan tanggal, jenis QC, PID atau Activity. Pilih ulang Daily ID.');return}
    linkDailyPlan(c.id,source.pid,source.activity,source.dailyPlanId,source)
  }
  function typeExplicitWo(c:UnitCard,value:string){
    patchCard(c.id,{woSearch:value,dailyPlanId:'',monthlyPlanLineId:'',paddock:'',
      activity:'',type:'',fillings:[newFilling(1)]})
  }
  function patchFilling(cardId:string,fillingId:string,patch:Partial<Filling>){setCards(old=>old.map(c=>c.id===cardId?{...c,fillings:c.fillings.map(f=>f.id===fillingId?{...f,...patch}:f)}:c))}
  function addFilling(cardId:string){setCards(old=>old.map(c=>c.id===cardId?{...c,fillings:[...c.fillings,newFilling(c.fillings.length+1,c.fillings[c.fillings.length-1])]}:c))}
  function removeFilling(cardId:string,fillingId:string){setCards(old=>old.map(c=>c.id===cardId?{...c,fillings:c.fillings.filter(f=>f.id!==fillingId).map((f,i)=>({...f,pengisianKe:i+1}))}:c))}
  function addUnit(){const card=newCard();setCards(old=>[...old,card]);setActiveCardId(card.id)}
  function duplicateCard(card:UnitCard){const copy:UnitCard={...card,id:uid(),recordId:undefined,waitingForQc:undefined,createdAt:undefined,saveType:undefined,noUnit:'',multiPaddockMode:false,paddockWorks:[],dailyPlanId:'',monthlyPlanLineId:'',paddock:'',activity:'',type:'',woSearch:'',photo:undefined,photoDriveUrl:undefined,removePhoto:false,scanReportFile:undefined,scanReportDriveUrl:undefined,scanConfidence:undefined,scanRawText:undefined,scanSourceFileName:undefined,scanAppliedAt:undefined,legacyScanPhotoBase64:undefined,fillings:card.fillings.map((f,i)=>({...f,id:uid(),pengisianKe:i+1,jumlah:'',hasilKerja:'',pemerataanPupuk:''})),downtime:[],catatan:''};setCards(old=>[...old,copy]);setActiveCardId(copy.id)}
  function removeCard(card:UnitCard){const remaining=cards.filter(c=>c.id!==card.id);const next=remaining.length?remaining:[newCard()];setCards(next);setActiveCardId(next[Math.max(0,Math.min(activeIndex-1,next.length-1))]?.id||next[0]?.id||'')}
  async function clearInput(confirmFirst=true){if(confirmFirst&&cards.some(hasCardInput)&&!window.confirm('Bersihkan seluruh input Fertilizer pada form ini? Data yang sudah tersimpan di Data QC tidak ikut dihapus.'))return;await clearDraft(draftKey);const fresh=newCard();setSessionId(`fertsession_${Date.now()}_${Math.random().toString(36).slice(2,7)}`);setDate(today());setShift('1');setMandor('');setAssistant('');setCards([fresh]);setActiveCardId(fresh.id);setMessage('Form input Fertilizer sudah dibersihkan.')}
  function addDowntime(cardId:string){setCards(old=>old.map(c=>c.id===cardId?{...c,downtime:[...c.downtime,{id:uid(),issue:'',start:'',end:'',note:''}]}:c))}
  function patchDowntime(cardId:string,downtimeId:string,patch:Partial<Downtime>){setCards(old=>old.map(c=>c.id===cardId?{...c,downtime:c.downtime.map(d=>d.id===downtimeId?{...d,...patch}:d)}:c))}
  function validateReady(activeCards:UnitCard[],waitingCards:UnitCard[]){
    if(!date||!mandor)return{message:'Tanggal dan Mandor wajib diisi.',cardId:activeCards[0]?.id||''}
    if(!activeCards.length)return{message:'Isi minimal satu Unit Card sebelum disimpan.',cardId:''}
    const unitKey=(c:UnitCard)=>`${c.unit}|${c.noUnit}`.toLowerCase()
    const seen=new Set(waitingCards.filter(c=>c.unit&&c.noUnit).map(unitKey))
    for(let i=0;i<activeCards.length;i++){
      const c=activeCards[i]
      if(!c.paddock||!c.unit||!c.noUnit||!c.activity)return{message:`Unit ${i+1}: lengkapi Paddock, Unit, No. Unit, dan Activity.`,cardId:c.id}
      const problem=planProblem(c);if(problem)return{message:`Unit ${c.noUnit||i+1}: ${problem}`,cardId:c.id}
      if(c.multiPaddockMode){
        const totalArea=c.paddockWorks.reduce((sum,w)=>sum+num(w.areaHa),0)
        const problemMulti=validateQcMultiPaddock(c.paddockWorks,multiFertilizerSources(c),
          {ready:true,totalArea})
        if(problemMulti)return{message:`Unit ${c.noUnit||i+1}: ${problemMulti}`,cardId:c.id}
      }
      const key=unitKey(c)
      if(seen.has(key))return{message:`Unit ${i+1}: ${c.noUnit} sudah digunakan pada unit lain.`,cardId:c.id}
      seen.add(key)
      if(!c.fillings.length)return{message:`Unit ${i+1}: minimal satu pengisian.`,cardId:c.id}
      for(const f of c.fillings){
        if(!f.jenisPupuk||num(f.dosis)<=0)return{message:`Unit ${c.noUnit||i+1} Pengisian ${f.pengisianKe}: Jenis Pupuk dan Dosis Target wajib diisi.`,cardId:c.id}
        if(num(f.jumlah)<=0||num(f.hasilKerja)<=0)return{message:`Unit ${c.noUnit||i+1} Pengisian ${f.pengisianKe}: Jumlah pupuk dan Hasil Kerja wajib lebih dari 0 sebelum status Ready.`,cardId:c.id}
      }
      const timing=timingFor(c)
      if(!timing.ready)return{message:`Unit ${c.noUnit||i+1}: ${timing.error}`,cardId:c.id}
    }
    return null
  }
  function showReadyProblem(problem:{message:string;cardId:string}){if(problem.cardId)setActiveCardId(problem.cardId);setMessage(problem.message);window.setTimeout(()=>document.querySelector('.active-unit-card')?.scrollIntoView({behavior:'smooth',block:'start'}),60)}
  async function testSelectedPhotos(){
    if(editing||busy)return
    setBusy(true);setMessage('')
    try{
      const selected=cards.find(c=>c.id===activeCardId)
      if(!selected)throw new Error('Pilih Unit Card terlebih dahulu.')
      const inputs:Array<{kind:'main'|'hold'|'scan';dataUrl:string;holdId?:string}>=[]
      if(selected.photo&&!selected.removePhoto)inputs.push({kind:'main',dataUrl:await photoData(selected.photo)})
      for(const d of selected.downtime)if(d.file&&!d.removePhoto)inputs.push({kind:'hold',holdId:d.id,dataUrl:await photoData(d.file)})
      if(selected.scanReportFile)inputs.push({kind:'scan',dataUrl:await photoData(selected.scanReportFile)})
      const result=await testFormPhotos('fertilizer',inputs)
      setMessage('UJI FOTO SAJA: '+result.count+' foto private terverifikasi. ID uji: '+result.recordId+'. QC operasional tidak disimpan.')
    }catch(error){setMessage(error instanceof Error?error.message:'Uji foto gagal.')}
    finally{setBusy(false)}
  }
  async function saveAll(saveType:'draft'|'ready'){
    if(busy)return
    const activeCards=cards.filter(card=>!card.waitingForQc&&hasCardInput(card)),localDraft:FertDraft={sessionId,date,shift,mandor,assistant,cards,activeCardId}
    if(!activeCards.length&&cards.some(card=>card.waitingForQc)){
      setMessage('Isian unit yang tertahan tetap tersedia di form. Setelah antreannya terkonfirmasi, buka laporan unit dari Data QC sebelum mengoreksi. Anda masih bisa menambahkan unit lain.')
      return
    }
    const serverCards=saveType==='draft'?activeCards.filter(c=>Boolean(date&&mandor&&c.paddock)):activeCards
    setBusy(true)
    setMessage('')
    try{
      if(saveType==='draft'&&!editing)await saveDraft(draftKey,localDraft)
      if(saveType==='draft'&&!serverCards.length){setMessage('Draft Fertilizer tersimpan di perangkat. Isi Tanggal, Mandor, dan Paddock agar Draft juga muncul di Data QC.');return}
      const operational=operationalSaveEnabled&&serverCards.every(c=>!c.recordId||isOperationalQcId(c.recordId))
      const operationalId=(card:UnitCard)=>card.recordId||newOperationalQcId(sessionId,card.id)
      const existingJobs=operational&&serverCards.length?await operationalQueuedRecords():[]
      const existingIds=new Set(existingJobs.map(job=>job.record.id))
      const pendingIds=new Set(serverCards.map(operationalId).filter(id=>existingIds.has(id)))
      const candidates=serverCards.filter(card=>!pendingIds.has(operationalId(card)))
      if(saveType==='ready'&&(candidates.length||!pendingIds.size)){
        const waitingCards=cards.filter(card=>card.waitingForQc||pendingIds.has(operationalId(card)))
        const problem=validateReady(candidates,waitingCards)
        if(problem){showReadyProblem(problem);return}
      }
      if(saveType==='draft'){
        const invalid=candidates.find(c=>planProblem(c))
        if(invalid){showReadyProblem({message:(editing?'Draft belum diperbarui. ':'Draft lokal tersimpan. ')+planProblem(invalid),cardId:invalid.id});return}
      }
      if(candidates.some(c=>c.multiPaddockMode)&&!operationalSaveEnabled){setMessage('Multi-Paddock memerlukan simpan QC atomik.');return}
      if(candidates.some(c=>c.recordId&&isOperationalQcId(c.recordId))&&!operational){setMessage('Sesi QC baru tidak boleh dicampur dengan QC lama.');return}
      const operationalItems:OperationalFormItem[]=[]
      const records:QcRecord[]=[],savedIds=new Map<string,{recordId:string;saveType:string}>();let queued=0,firestoreFirstCount=0
      for(const card of candidates){
        const cardDailyPlan=planForCard(card)
        if(!cardDailyPlan||planProblem(card))throw Error('Daily Plan tidak cocok; pilih ulang pekerjaan sebelum menyimpan.')
        const multiSources=card.multiPaddockMode?multiFertilizerSources(card):[]
        const multiArea=card.multiPaddockMode?card.paddockWorks.reduce((sum,w)=>sum+num(w.areaHa),0):0
        const multiProblem=card.multiPaddockMode&&saveType==='ready'?
          validateQcMultiPaddock(card.paddockWorks,multiSources,{ready:true,totalArea:multiArea}):''
        if(multiProblem)throw Error(multiProblem)
        const downtimeText=card.downtime.filter(d=>d.issue||d.start||d.end||d.note).map(d=>`${d.issue||'Issue'} ${d.start||'-'}-${d.end||'-'}${d.note?`: ${d.note}`:''}`).join(' | '),catatan=[card.catatan.trim(),downtimeText?`[UNIT BERHENTI] ${downtimeText}`:''].filter(Boolean).join(' | '),pengisianList=card.fillings.map(f=>({pengisianKe:f.pengisianKe,sourceFillingId:f.id,dosis:num(f.dosis),statusHose:f.statusHose,jenisPupuk:f.jenisPupuk,jumlah:num(f.jumlah),hasilKerja:num(f.hasilKerja),dosisAktual:num(f.hasilKerja)>0?Math.round(num(f.jumlah)/num(f.hasilKerja)*100)/100:0,pemerataanPupuk:f.pemerataanPupuk})),actualDoses=pengisianList.map(f=>Number(f.dosisAktual)||0).filter(v=>v>0),averageActualDosage=actualDoses.length?Math.round(actualDoses.reduce((s,v)=>s+v,0)/actualDoses.length*100)/100:0,totalKgForDose=pengisianList.reduce((s,f)=>s+Number(f.jumlah||0),0),totalHaForDose=pengisianList.reduce((s,f)=>s+Number(f.hasilKerja||0),0),weightedActualDosage=totalHaForDose>0?Math.round(totalKgForDose/totalHaForDose*100)/100:0,timing=timingFor(card),productivityHaPerHour=timing.ready&&timing.effective>0?Math.round(((card.multiPaddockMode?multiArea:totalHaForDose)/(timing.effective/60))*100)/100:0,first=pengisianList[0],uploaded=card.saveType==='uploaded',holdIntervals:HoldInterval[]=await Promise.all(card.downtime.map(async d=>({holdId:d.id,start:d.start,end:d.end,reason:d.issue,windSpeed:'',note:d.note,photoBase64:d.removePhoto?'':d.file?await photoData(d.file):'',photoDriveUrl:d.removePhoto?'':d.photoDriveUrl||''}))),downtimeList=card.downtime.map(({file,removePhoto,...d})=>d),recordId=card.recordId||(operational?newOperationalQcId(sessionId,card.id):`fert_${sessionId}_${card.id}`)
        const record:QcRecord={id:recordId,sessionId,formType:'fertilizer',date,shift,name:mandor,nameOfAssistan:assistant,status:'Working',dailyPlanId:card.dailyPlanId,monthlyPlanLineId:card.monthlyPlanLineId,dailyPlanLinkStatus:card.dailyPlanId?'LINKED':'NOT_FOUND',plannedDailyAreaHa:cardDailyPlan?.areaHa||0,dailyPlanSourceType:cardDailyPlan?.sourceType||'',woNumber:cardDailyPlan?.woNumber||'',plannedShift:cardDailyPlan?.plannedShift||'',dailyShift:cardDailyPlan?.shift||'',dailyForeman:cardDailyPlan?.foreman||'',operationCode:cardDailyPlan?.operationCode||'',coaCode:cardDailyPlan?.coaCode||'',department:cardDailyPlan?.department||'',catalogActivityId:cardDailyPlan?.catalogActivityId||'',activityCode:cardDailyPlan?.activityCode||'',actualAreaHa:card.multiPaddockMode?multiArea:totalHaForDose,
          multiPaddockMode:card.multiPaddockMode,
          paddockWorks:card.multiPaddockMode?card.paddockWorks:[],
          paddockWorkById:card.multiPaddockMode?qcWorkMap(card.paddockWorks):{},
          multiMaterialSources:multiSources,companyCode:cardDailyPlan?.companyCode||'',farm:cardDailyPlan?.farm||'',dailyPlanningOrder:cardDailyPlan?.planningOrder||0,actualPlanMaterials:(cardDailyPlan?.materials||[]).map(m=>({...m,totalMaterial:Number((m.dosePerHa*(card.multiPaddockMode?multiArea:totalHaForDose)).toFixed(4))})),startTime:card.startTime,endTime:card.endTime,workingDurationMinutes:timing.ready?timing.working:0,holdTotalMinutes:timing.ready?timing.total:0,effectiveWorkingMinutes:timing.ready?timing.effective:0,productivityHaPerHour,paddock:card.paddock,unit:card.unit,noUnit:card.noUnit,type:card.type||'Fertilizer',activity:card.activity,jenisPupuk:first?.jenisPupuk||'',dosis:first?.dosis||0,statusHose:first?.statusHose||'',pengisianList,downtimeList,holdIntervals,catatan,noted:catatan,photoBase64:card.removePhoto?'':await photoData(card.photo),photoDriveUrl:card.removePhoto?'':card.photoDriveUrl||'',scanReportPhotoBase64:card.scanReportFile?await photoData(card.scanReportFile):!operational?(card.legacyScanPhotoBase64||''):'',scanReportDriveUrl:card.scanReportDriveUrl||'',scanConfidence:card.scanConfidence||0,scanRawText:card.scanRawText||'',scanSourceFileName:card.scanSourceFileName||'',scanAppliedAt:card.scanAppliedAt||(card.scanReportFile&&card.scanConfidence?new Date().toISOString():''),averageActualDosage,weightedActualDosage,saveType:uploaded?'uploaded':saveType,inputtedBy:user.username,...(!card.recordId&&firebaseAuth?.currentUser?.uid?{ownerUid:firebaseAuth.currentUser.uid}:{}),createdAt:card.createdAt||new Date().toISOString(),clientRevision:crypto.randomUUID()}
        if(operational){
          const previous=card.recordId?initialRecords.find(r=>r.id===card.recordId):undefined
          if(card.recordId&&!previous)throw Error('Buka kembali Draft dari Data QC setelah sinkronisasi.')
          operationalItems.push({record,previous,removeMain:card.removePhoto,removedHoldIds:card.downtime.filter(h=>h.removePhoto).map(h=>h.id),replaceHoldIds:card.downtime.filter(h=>h.file&&!h.removePhoto).map(h=>h.id)})
          continue
        }
        const result=saveType==='draft'&&!uploaded?await saveDraftFirestoreFirst(token,record):await sendOrQueue(token,uploaded?'finalizeRecord':'syncRecord',record);if(result.queued)queued++;if(result.firestoreFirst)firestoreFirstCount++
        const nextSaveType=result.queued?(uploaded?'upload_queued':saveType==='draft'?'draft_queued':record.saveType):record.saveType
        records.push({...record,saveType:nextSaveType,firestoreSaveState:result.firestoreFirst?'confirmed':result.queued?'queued':'confirmed'});savedIds.set(card.id,{recordId,saveType:String(nextSaveType)})
      }
      if(operational){
        const {records:queuedRecords,pendingRecordIds}=operationalItems.length
          ?await queueAvailableFertilizerUnits(operationalItems)
          :{records:[],pendingRecordIds:[]}
        for(const id of pendingRecordIds)pendingIds.add(id)
        const queuedIds=new Set(queuedRecords.map(record=>record.id))
        const remaining=cards.flatMap(card=>{
          const id=operationalId(card)
          if(queuedIds.has(id))return []
          return [pendingIds.has(id)?{...card,waitingForQc:true}:card]
        })
        const waiting=remaining.filter(card=>card.waitingForQc)
        if(waiting.length){
          const nextActive=remaining.find(card=>card.id===activeCardId)?.id||remaining[0].id
          setCards(remaining);setActiveCardId(nextActive)
          if(queuedRecords.length)onSaved(queuedRecords,{keepEditing:true})
          const labels=unique(waiting.map(card=>card.noUnit)).join(', ')||`${waiting.length} unit`
          const outcome=`${queuedRecords.length} unit baru masuk antrean. Isian ${labels} tetap di form karena ada simpanan sebelumnya yang sedang diproses. Buka laporan unit itu dari Data QC setelah terkonfirmasi untuk melanjutkan koreksi.`
          if(editing){setMessage(outcome)}
          else{
            const retainedDraft={...localDraft,cards:remaining,activeCardId:nextActive}
            await saveDraft<FertDraft>(draftKey,retainedDraft).then(
              ()=>setMessage(outcome),
              ()=>setMessage(outcome+' Draft lokal belum berhasil disimpan. Biarkan form terbuka untuk mempertahankan isian.'),
            )
          }
        }else{
          onSaved(queuedRecords)
          if(!editing){
            await clearDraft(draftKey)
            const fresh=newCard();setCards([fresh]);setActiveCardId(fresh.id);setSessionId(`fertsession_${Date.now()}_${Math.random().toString(36).slice(2,7)}`)
          }
          setMessage(`${queuedRecords.length} unit tersimpan dalam antrean. Buka Data QC setelah konfirmasi untuk melanjutkan edit.`)
        }
        if(navigator.onLine)void flushQueue(token).catch(()=>{})
        return
      }
      onSaved(records)
      if(saveType==='draft'&&!editingUploaded){
        await clearDraft(draftKey)
        if(!editing){const fresh=newCard();setCards([fresh]);setActiveCardId(fresh.id);setSessionId(`fertsession_${Date.now()}_${Math.random().toString(36).slice(2,7)}`);setDate(today());setShift('1');setMandor('');setAssistant('')}
        setMessage(queued?`Draft ${records.length} unit tersimpan di perangkat; ${queued} menunggu konfirmasi Firestore. Form input sudah dibersihkan.`:firestoreFirstCount===records.length?`Draft ${records.length} unit tersimpan di Firestore; form input sudah dibersihkan. Sinkronisasi Spreadsheet berjalan di belakang.`:`Draft ${records.length} unit tersimpan; form input sudah dibersihkan.`)
        return
      }
      await clearDraft(draftKey)
      setMessage(queued?`${records.length} unit tersimpan di perangkat; ${queued} menunggu konfirmasi Firestore.`:editingUploaded?'Koreksi berhasil disimpan.':`${records.length} unit berhasil disimpan.`)
      if(!editing){const fresh=newCard();setCards([fresh]);setActiveCardId(fresh.id);setSessionId(`fertsession_${Date.now()}_${Math.random().toString(36).slice(2,7)}`)}
    }catch(error){setMessage(error instanceof Error?error.message:'Gagal menyimpan sesi Fertilizer.')}finally{setBusy(false)}
  }

  const card=activeCard,selectedCarryover=card?carryoverPlans.find(p=>p.dailyPlanId===card.dailyPlanId):undefined,selectedWoPlan=card?selectedExplicitWoPlans.find(p=>p.dailyPlanId===card.dailyPlanId):undefined,visiblePlans=qcMergeEligiblePlans(fertDailyPlans,selectedCarryover?[selectedCarryover]:[],selectedWoPlan?[selectedWoPlan]:[]),paddocks=unique(visiblePlans.map(p=>p.pid)),sourceOptions=card?fertDailyPlans.filter(p=>norm(p.pid)===norm(card.paddock)&&norm(p.activity)===norm(card.activity)&&uniquePlan(p.dailyPlanId)):[],carryOptions=carryoverPlans.filter(p=>uniquePlan(p.dailyPlanId)),numbers=card?unique((()=>{const linked=unitNumbersForUnit(resourceUnitNumbers,card.unit,resourceUnitRows).map(x=>x.name);return linked.length?linked:(card.unit?(master.unitMap?.[card.unit]||[]):[])})()):[],activities=card?unique(visiblePlans.filter(p=>!card.paddock||p.pid===card.paddock).map(p=>p.activity)):[],matchingPlan=card?planForCard(card):null,fertilizerOptions=card?.multiPaddockMode?
  [...new Map(card.paddockWorks.flatMap(w=>{
    const source=woOptions.find(row=>row.dailyPlanId===w.dailyPlanId)
    return source?fertilizerChoices(source,masterProducts,productsLoaded):[]
  }).map(option=>[option.name,option] as const)).values()]:
  fertilizerChoices(matchingPlan,masterProducts,productsLoaded),fertilizerNames=unique(fertilizerOptions.map(option=>option.name)),missingBrands=fertilizerOptions.filter(option=>!option.commercial),cardKg=card?card.fillings.reduce((s,f)=>s+num(f.jumlah),0):0,cardHa=card?(card.multiPaddockMode?card.paddockWorks.reduce((s,w)=>s+num(w.areaHa),0):card.fillings.reduce((s,f)=>s+num(f.hasilKerja),0)):0,cardActualDoses=card?card.fillings.map(f=>num(f.hasilKerja)>0?num(f.jumlah)/num(f.hasilKerja):0).filter(v=>v>0):[],cardAverageDose=cardActualDoses.length?cardActualDoses.reduce((s,v)=>s+v,0)/cardActualDoses.length:0,cardWeightedDose=cardHa?cardKg/cardHa:0,timing=card?timingFor(card):{ready:false,total:0,working:0,effective:0,overnight:false,error:''},cardProductivity=timing.ready&&timing.effective>0?cardHa/(timing.effective/60):0
  return <section className="qc-form-shell qc-fertilizer-form">
    <div className="qc-entry-heading">
      <Typography.Title level={2}>{editingUploaded?'Koreksi Fertilizer Uploaded':editing?'Edit Daily Session Fertilizer':'Input Fertilizer per Unit'}</Typography.Title>
      {!editing&&<Button htmlType="button" disabled={busy} onClick={()=>void clearInput(true)}>Clear Input</Button>}
    </div>
    <Card className="qc-entry-session">
      <div className="session-bar">
        <label>Tanggal<Input type="date" value={date} onChange={e=>changeDate(e.target.value)}/></label>
        <label>Shift<select aria-label="Shift" value={shift} onChange={e=>changeShift(e.target.value)}>{shiftOptions.map(x=><option key={x} value={x}>{x}</option>)}</select></label>
        <label>Mandor<Input list="fert-resource-foremen" value={mandor} onChange={e=>changeMandor(e.target.value)} placeholder="Ketik nama mandor"/><datalist id="fert-resource-foremen">{foremanOptions.map(x=><option key={x} value={x}/>)}</datalist></label>
        <label>Asisten<select aria-label="Asisten" value={assistant} onChange={e=>setAssistant(e.target.value)}><option value="">Pilih…</option>{assistantOptions.map(x=><option key={x}>{x}</option>)}</select></label>
      </div>
    </Card>
    {planStatus && <p className="qc-entry-source" role="status" aria-busy={dailyPlanLoading}>{planStatus}</p>}
    <div className="unit-tab-shell"><div className="unit-tab-rail" role="tablist" aria-label="Daftar unit">{cards.map((c,i)=><button type="button" role="tab" aria-selected={c.id===card?.id} className={`unit-tab ${c.id===card?.id?'active':''}`} key={c.id} onClick={()=>setActiveCardId(c.id)}><span>UNIT {i+1}</span><strong>{c.noUnit||'Belum dipilih'}</strong><small>{c.paddock||'Paddock -'}</small></button>)}<button type="button" className="unit-tab add-tab" onClick={addUnit}><span>+</span><strong>Tambah Unit</strong><small>Unit baru</small></button></div></div>
    {message&&<Alert className="qc-entry-feedback" title={message} type="info" showIcon />}
    {card&&<article className="unit-card active-unit-card"><div className="unit-card-head"><div><div className="eyebrow">UNIT {activeIndex+1} DARI {cards.length}</div><h3>{card.noUnit||'Unit belum dipilih'}</h3><p>{card.paddock||'Paddock -'} • {card.activity||'Activity -'}{card.waitingForQc?' • Menunggu konfirmasi QC':card.saveType==='uploaded'?' • Uploaded':card.recordId?' • Draft tersimpan':''}</p></div><div className="row-actions"><Button htmlType="button" disabled={card.waitingForQc} onClick={()=>duplicateCard(card)}>Duplikat</Button>{!editing&&<Button htmlType="button" danger onClick={()=>removeCard(card)}>Hapus Unit</Button>}</div></div>
      <div className="qc-multi-mode-controls">
          <label><input type="checkbox" checked={Boolean(card.multiPaddockMode)}
            disabled={busy||editingUploaded||Boolean(card.recordId)||!operationalSaveEnabled}
            onChange={e=>toggleMultiPaddock(card,e.target.checked)}/>
            Multi-Paddock
          </label>

        </div>
        <div className="qc-wo-workflow" hidden={card.multiPaddockMode}><QcWorkOrderSmartSearch rows={woOptions} value={card.woSearch||''}
          selectedId={card.dailyPlanId} disabled={busy||editingUploaded}
          onQuery={value=>typeExplicitWo(card,value)}
          onSelect={row=>chooseExplicitWo(card,row)}
          onClear={()=>typeExplicitWo(card,'')}/>
          {matchingPlan && <QcDailyPlanDetails key={matchingPlan.dailyPlanId} plan={matchingPlan} shift={shift} mandor={mandor} />}
          {matchingPlan&&qcShiftValue(matchingPlan.shift)!==qcShiftValue(shift)&&
            <small className="qc-wo-shift-notice">Lintas shift: sumber Daily Shift {matchingPlan.shift} → QC Aktual Shift {shift}. Periksa ulang produk dan dosis pengisian.</small>}
        </div>
        <div className="form-grid qc-daily-program-grid"><label>Jenis Unit<input list="fert-resource-units" value={card.unit} onChange={e=>patchCard(card.id,{unit:e.target.value,noUnit:''})} placeholder="Ketik S untuk Stool Splitter"/><datalist id="fert-resource-units">{unitTypes.map(x=><option key={x} value={x}/>)}</datalist></label><label>No. Unit<select value={card.noUnit} onChange={e=>patchCard(card.id,{noUnit:e.target.value})}><option value="">Pilih…</option>{numbers.map(x=><option key={x}>{x}</option>)}</select></label><label hidden={card.multiPaddockMode}>Paddock<select value={card.paddock} onChange={e=>{const pid=e.target.value,nextActivities=unique(fertDailyPlans.filter(p=>p.pid===pid).map(p=>p.activity)),activity=nextActivities.length===1?nextActivities[0]:'';if(activity)linkDailyPlan(card.id,pid,activity);else linkDailyPlan(card.id,pid,'')}}><option value="">Pilih dari Daily Plan…</option>{paddocks.map(x=><option key={x}>{x}</option>)}</select></label><label hidden={card.multiPaddockMode}>Activity<select value={card.activity} onChange={e=>linkDailyPlan(card.id,card.paddock,e.target.value)}><option value="">Pilih…</option>{activities.map(x=><option key={x}>{x}</option>)}</select></label><label hidden={card.multiPaddockMode}>Type<input readOnly value={card.type||matchingPlan?.type||matchingPlan?.activityCategory||''}/></label><label hidden={card.multiPaddockMode}>Daily Plan ID<input readOnly value={matchingPlan?.dailyPlanId||''} placeholder="Pilih Daily Plan"/></label><label hidden={card.multiPaddockMode}>Monthly Plan ID<input readOnly value={matchingPlan?.monthlyPlanLineId||''} placeholder="Otomatis dari Daily Plan"/></label>{matchingPlan?.pidNotes&&<div className="qc-daily-pid-note form-grid-note">ℹ️ {matchingPlan.pidNotes}</div>}</div>
      <div className="qc-daily-link-grid" hidden={card.multiPaddockMode}>{sourceOptions.length>1&&<label>Pilih Daily Plan ID<select aria-label="Pilih Daily Plan ID" value={sourceOptions.some(p=>p.dailyPlanId===card.dailyPlanId)?card.dailyPlanId:''} onChange={e=>{if(e.target.value)linkDailyPlan(card.id,card.paddock,card.activity,e.target.value)}}><option value="">Pilih sumber secara eksplisit…</option>{sourceOptions.map(p=><option key={p.dailyPlanId} value={p.dailyPlanId}>{p.dailyPlanId} — {p.description}</option>)}</select></label>}{qcShiftValue(shift)==='2'&&<label>Daily Plan sumber Shift 1<select aria-label="Daily Plan sumber Shift 1" value={selectedCarryover?.dailyPlanId||''} onChange={e=>{const p=carryOptions.find(x=>x.dailyPlanId===e.target.value);if(p)linkDailyPlan(card.id,p.pid,p.activity,p.dailyPlanId);else if(selectedCarryover)linkDailyPlan(card.id,'','')}}><option value="">Pilih eksplisit untuk lanjut pekerjaan Shift 1…</option>{carryOptions.map(p=><option key={p.dailyPlanId} value={p.dailyPlanId}>{p.dailyPlanId} — {p.pid} — {p.description} — {p.foreman}</option>)}</select></label>}{matchingPlan&&<small>Periksa jenis pupuk dan dosis jika mengganti sumber.</small>}</div>
      {card.multiPaddockMode&&<QcMultiPaddockSection kind="fertilizer" rows={woOptions}
        works={card.paddockWorks||[]} sources={multiFertilizerSources(card)}
        unitName={card.noUnit||card.unit}
        disabled={busy||editingUploaded}
        lockedMembership={Boolean(card.recordId&&card.saveType!=='draft')}
        onChange={works=>changeMultiWorks(card,works)}/>}
      <Card className="qc-entry-detail" styles={{ body: { padding: 0 } }}><section className="subpanel working-section"><div className="section-head"><div><div className="eyebrow">WORKING • PENGISIAN</div><h4>Hasil kerja unit</h4></div><Button htmlType="button" onClick={()=>addFilling(card.id)}>+ Tambah Pengisian</Button></div><div className="form-grid fertilizer-working-time"><label>Jam mulai<div className="inline-field"><input type="time" value={card.startTime} onChange={e=>patchCard(card.id,{startTime:e.target.value})}/><Button htmlType="button" onClick={()=>patchCard(card.id,{startTime:nowTime()})}>Saat ini</Button></div></label><label>Jam selesai<div className="inline-field"><input type="time" value={card.endTime} onChange={e=>patchCard(card.id,{endTime:e.target.value})}/><Button htmlType="button" onClick={()=>patchCard(card.id,{endTime:nowTime()})}>Saat ini</Button></div></label></div>{timing.ready?<div className="stats-grid fertilizer-working-stats"><TimingStat label={timing.overnight?'Total Working · lintas hari':'Total Working'} value={durationLabel(timing.working)}/><TimingStat label="Total HOLD" value={durationLabel(timing.total)}/><TimingStat label="Working Efektif" value={durationLabel(timing.effective)}/><TimingStat label="Produktivitas" value={`${cardProductivity.toLocaleString('id-ID',{minimumFractionDigits:2,maximumFractionDigits:2})} Ha/Jam`}/></div>:<div className="alert fertilizer-timing-alert">{timing.error}</div>}<div className="filling-list">{card.fillings.map(f=>{const actual=num(f.hasilKerja)>0?num(f.jumlah)/num(f.hasilKerja):0;return <div className="filling-row fertilizer-filling-row" key={f.id}><strong>#{f.pengisianKe}</strong><label>Dosis Target<input type="number" step=".01" value={f.dosis} onChange={e=>patchFilling(card.id,f.id,{dosis:e.target.value})}/></label><label>Hose<select value={f.statusHose} onChange={e=>patchFilling(card.id,f.id,{statusHose:e.target.value})}><option>Lancar</option><option>Tidak Lancar</option></select></label><label>Jenis Pupuk (Merk Dagang)<input list={`fert-${card.id}-${f.id}`} value={f.jenisPupuk} placeholder={productsLoaded?'Pilih produk dari Master Bahan':'Memuat Master Bahan…'} onChange={e=>{const value=e.target.value,choice=fertilizerChoiceByName(value,fertilizerOptions);patchFilling(card.id,f.id,{jenisPupuk:value,dosis:choice?String(choice.dosePerHa):f.dosis})}}/><datalist id={`fert-${card.id}-${f.id}`}>{fertilizerNames.map(x=><option value={x} key={x}/>)}</datalist>{productsMessage&&<small className="qc-fertilizer-product-hint">{productsMessage}</small>}{productsLoaded&&missingBrands.length>0&&<small className="qc-fertilizer-product-hint">Produk dagang belum terdaftar untuk: {missingBrands.map(x=>x.ingredient).join(', ')}. Periksa Master Bahan.</small>}{productsLoaded&&fertilizerOptions.some(option=>!option.commercial)&&<small className="qc-fertilizer-product-hint">Komposisi tanpa produk dagang ACTIVE masih ditampilkan sebagai cadangan.</small>}</label><label>Jumlah (Kg)<input type="number" step=".01" value={f.jumlah} onChange={e=>patchFilling(card.id,f.id,{jumlah:e.target.value})}/></label><label>Hasil Kerja (Ha)<input type="number" step=".01" value={f.hasilKerja} onChange={e=>patchFilling(card.id,f.id,{hasilKerja:e.target.value})}/></label><label>Dosis Aktual<input readOnly value={actual?actual.toFixed(2):''}/></label><label>Meratakan Pupuk<select value={f.pemerataanPupuk} onChange={e=>patchFilling(card.id,f.id,{pemerataanPupuk:e.target.value})}><option value="">Pilih…</option><option>1</option><option>2</option><option>3</option><option>4</option><option>&gt;4</option></select></label>{card.fillings.length>1&&<Button htmlType="button" danger onClick={()=>removeFilling(card.id,f.id)}>×</Button>}</div>})}</div></section></Card>
      <Card className="qc-entry-detail" styles={{ body: { padding: 0 } }}><section className="subpanel downtime-section"><div className="section-head"><div><div className="eyebrow">HOLD • ISSUE / DOWNTIME</div><h4>Waktu unit berhenti</h4></div><Button htmlType="button" onClick={()=>addDowntime(card.id)}>+ Tambah Issue</Button></div>{!card.downtime.length&&<div className="empty compact-empty">Tidak ada issue / downtime.</div>}{card.downtime.map(d=><div className="downtime-row" key={d.id}><input placeholder="Jenis issue" value={d.issue} onChange={e=>patchDowntime(card.id,d.id,{issue:e.target.value})}/><input aria-label="Jam mulai issue" type="time" value={d.start} onChange={e=>patchDowntime(card.id,d.id,{start:e.target.value})}/><input aria-label="Jam selesai issue" type="time" value={d.end} onChange={e=>patchDowntime(card.id,d.id,{end:e.target.value})}/><input placeholder="Catatan issue" value={d.note} onChange={e=>patchDowntime(card.id,d.id,{note:e.target.value})}/><QcSavedPhotoPicker record={initialRecords.find(r=>r.id===card.recordId)} slot={'hold_'+d.id} compact onFile={file=>patchDowntime(card.id,d.id,{file,removePhoto:file?false:d.removePhoto})} onRemove={()=>patchDowntime(card.id,d.id,{file:undefined,removePhoto:true})} selectedName={d.file?.name} existing={!d.removePhoto&&Boolean(d.photoDriveUrl)} removed={d.removePhoto}/><Button htmlType="button" danger onClick={()=>patchCard(card.id,{downtime:card.downtime.filter(x=>x.id!==d.id)})}>×</Button></div>)}</section></Card>
      <Card className="qc-entry-detail" title="Foto & Catatan Unit"><div className="form-grid"><label className="span-2">Catatan<textarea rows={3} value={card.catatan} onChange={e=>patchCard(card.id,{catatan:e.target.value})}/></label><QcSavedPhotoPicker record={initialRecords.find(r=>r.id===card.recordId)} slot="main" onFile={file=>patchCard(card.id,{photo:file,removePhoto:file?false:card.removePhoto})} onRemove={()=>patchCard(card.id,{photo:undefined,removePhoto:true})} selectedName={card.photo?.name} existing={!card.removePhoto&&Boolean(card.photoDriveUrl)} removed={card.removePhoto}/></div></Card>
      <div className="unit-summary"><span>Total Pupuk<strong>{cardKg.toLocaleString('id-ID')} Kg</strong></span><span>Total Hasil<strong>{cardHa.toLocaleString('id-ID')} Ha</strong></span><span>Rata-rata Dosis Aktual<strong>{cardAverageDose?cardAverageDose.toFixed(2):'0'} Kg/Ha</strong></span><span>Dosis Total/Ha<strong>{cardWeightedDose?cardWeightedDose.toFixed(2):'0'} Kg/Ha</strong></span></div>
    </article>}
    <div className="panel session-summary"><div><span>Jumlah unit</span><strong>{total.units}</strong></div><div><span>Total pupuk</span><strong>{total.totalKg.toLocaleString('id-ID')} Kg</strong></div><div><span>Total hasil</span><strong>{total.totalHa.toLocaleString('id-ID')} Ha</strong></div></div>
    <div className="form-actions">{qcFormPhotoStagingEnabled&&!editing&&<Button htmlType="button" disabled={busy} onClick={()=>void testSelectedPhotos()}>Uji Foto Supabase (Testing)</Button>}{editing&&<Button htmlType="button" disabled={busy} onClick={onCancelEdit}>Batal Edit</Button>}{!editingUploaded&&<Button htmlType="button" disabled={busy} onClick={()=>void saveAll('draft')}>{editing?'Perbarui Draft Session':'Simpan Draft Semua Unit'}</Button>}<Button type="primary" htmlType="button" disabled={busy} onClick={()=>void saveAll('ready')}>{busy?'Menyimpan…':editingUploaded?'Simpan Koreksi Uploaded':editing?'Perbarui Session Siap Upload':'Simpan Semua Unit'}</Button></div>
  </section>
}
function TimingStat({label,value}:{label:string;value:string}){return <Statistic className="qc-entry-stat" title={label} value={value} />}
