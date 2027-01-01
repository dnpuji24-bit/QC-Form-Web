import { useEffect, useMemo, useRef, useState } from 'react'
import { getUserProfileDoc } from './userRepository'
import * as XLSX from 'xlsx'
import { collection, doc, getDocs, serverTimestamp, writeBatch } from 'firebase/firestore'
import { firebaseAuth, firestoreDb } from './firebase'
import { FALLBACK_COMPANIES, findCompanyByPrefix, pidPrefix, type CompanyRecord } from './companyMaster'
import type { User } from './types'
import { logExcelExchangeAudit } from './excelExchange'
import { canEditAccess } from './accessControl'
import { bumpMasterCollectionVersion } from './masterDataCache'

type Props={user:User}
type SheetRow=Record<string,unknown>
type ImportStatus='CREATE'|'UPDATE'|'NO_CHANGE'
type IssueLevel='ERROR'|'WARNING'|'INFO'
type Issue={level:IssueLevel;pid?:string;message:string}
type StageSummary={stage:string;areaHa:number;startDate:string|null;endDate:string|null;rows:number}
type ProgressEntry={date:string;areaHa:number;stage?:string}
type VarietyArea={variety:string;areaHa:number}
type ParsedMaster={
  pid:string;companyCode:string;companyPrefix:string;cycleId:string;cycleNumber:number
  region:string;farm:string;block:string;paddock:string;blockLc:string;variety:string;varietyBreakdown:VarietyArea[];varietyAreaTotalHa:number
  areaPlantedHa:number;plantStartDate:string;plantEndDate:string;currentStage:string
  harvestedCurrentStageHa:number;harvestStartCurrentStage:string|null;lastHarvestDate:string|null
  remainingHarvestCurrentStageHa:number;harvestProgressCurrentStagePct:number;harvestStages:StageSummary[]
  plantProgress:ProgressEntry[];harvestProgress:ProgressEntry[]
  sourcePlantRows:number;sourceHarvestRows:number;sourceAreaPaddockRef:number|null;active:boolean
}
type PreviewRow=ParsedMaster&{status:ImportStatus;changes:string[]}
type ParsedFile={rows:ParsedMaster[];issues:Issue[];fileName:string;plantRowCount:number;harvestRowCount:number;companyCode:string}
type TimedRow={date:Date;row:SheetRow;sourceRow:number}
type FirestoreProfile={active?:boolean;role?:string;username?:string}

const PLANT_SHEET='Area Plant'
const HARVEST_SHEET='Area Harvest'
const CHANGE_FIELDS:(keyof ParsedMaster)[]=['companyCode','companyPrefix','region','farm','block','paddock','blockLc','variety','varietyBreakdown','varietyAreaTotalHa','areaPlantedHa','plantStartDate','plantEndDate','currentStage','harvestedCurrentStageHa','harvestStartCurrentStage','lastHarvestDate','remainingHarvestCurrentStageHa','cycleId','active','plantProgress','harvestProgress']

function normalized(value:string){return value.trim().toLowerCase().replace(/\s+/g,' ')}
function rowValue(row:SheetRow,...names:string[]){const lookup=new Map(Object.keys(row).map(key=>[normalized(key),row[key]]));for(const name of names){const value=lookup.get(normalized(name));if(value!==undefined)return value}return undefined}
function text(value:unknown){return value===null||value===undefined?'':String(value).trim()}
function numberValue(value:unknown){if(typeof value==='number'&&Number.isFinite(value))return value;const raw=text(value);if(!raw)return 0;const cleaned=raw.includes(',')?raw.replace(/\./g,'').replace(',','.'):raw;const parsed=Number(cleaned);return Number.isFinite(parsed)?parsed:NaN}
function excelDate(value:unknown){
  if(value instanceof Date&&!Number.isNaN(value.getTime()))return value
  if(typeof value==='number'&&value>0&&value<100000){const parts=XLSX.SSF.parse_date_code(value);if(parts)return new Date(Date.UTC(parts.y,parts.m-1,parts.d,parts.H||0,parts.M||0,Math.floor(parts.S||0)))}
  const raw=text(value);if(!raw)return null
  const dmy=raw.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/);if(dmy)return new Date(Date.UTC(Number(dmy[3]),Number(dmy[2])-1,Number(dmy[1])))
  const parsed=new Date(raw);return Number.isNaN(parsed.getTime())?null:parsed
}
function isoDay(date:Date|null){return date?date.toISOString().slice(0,10):null}
function compactDay(date:Date){return date.toISOString().slice(0,10).replaceAll('-','')}
function round(value:number,digits=4){const factor=10**digits;return Math.round((value+Number.EPSILON)*factor)/factor}
function latest<T extends TimedRow>(rows:T[]){return [...rows].sort((a,b)=>a.date.getTime()-b.date.getTime()).at(-1)}
function getSheetRows(workbook:XLSX.WorkBook,name:string){const sheet=workbook.Sheets[name];if(!sheet)throw new Error(`Sheet "${name}" tidak ditemukan. Gunakan file Administrasi dengan sheet ${PLANT_SHEET} dan ${HARVEST_SHEET}.`);return XLSX.utils.sheet_to_json<SheetRow>(sheet,{defval:null,raw:true})}
function pidParts(pid:string){const parts=pid.split('-');return parts.length>=4?{region:parts[0],farm:parts[1],block:parts[2],paddock:parts.slice(3).join('-')}:{region:'',farm:'',block:'',paddock:''}}
function sameValue(a:unknown,b:unknown,key:keyof ParsedMaster){
  if(Array.isArray(a)||Array.isArray(b))return JSON.stringify(a??[])===JSON.stringify(b??[])
  if(typeof a==='number'||typeof b==='number')return Math.abs(Number(a||0)-Number(b||0))<0.0001
  if(key==='active')return Boolean(a)===Boolean(b)
  return String(a??'')===String(b??'')
}
function displayChange(key:keyof ParsedMaster){const labels:Partial<Record<keyof ParsedMaster,string>>={companyCode:'company',companyPrefix:'prefix company',areaPlantedHa:'total progres / plan',currentStage:'stage',harvestedCurrentStageHa:'luas harvest stage',variety:'variety utama',varietyBreakdown:'luas per variety',varietyAreaTotalHa:'total luas variety',blockLc:'Block LC',cycleId:'crop cycle',plantStartDate:'awal tanam',plantEndDate:'akhir tanam',lastHarvestDate:'harvest terakhir',plantProgress:'riwayat progress tanam',harvestProgress:'riwayat progress harvest'};return labels[key]||String(key)}
function companyFromData(id:string,data:Record<string,unknown>):CompanyRecord{return{id,code:String(data.code||id).toUpperCase(),name:String(data.name||''),prefixes:Array.isArray(data.prefixes)?data.prefixes.map(item=>String(item).toUpperCase()).filter(Boolean):[],active:data.active!==false}}
function progressSeries(rows:TimedRow[],kind:'plant'|'harvest'):ProgressEntry[]{
  const map=new Map<string,ProgressEntry>()
  for(const item of rows){
    const date=isoDay(item.date);if(!date)continue
    const stage=text(rowValue(item.row,'Planting Stage (pc,r1,r2..)'))
    const area=kind==='plant'?numberValue(rowValue(item.row,'Progres (Ha)','Progress (Ha)','Progres (Ha) ')):numberValue(rowValue(item.row,'Progres (Ha) Area Geometri','Progress (Ha) Area Geometri','Progres (Ha)','Progress (Ha)'))
    if(!Number.isFinite(area)||area<0)continue
    const key=`${date}__${stage}`
    const previous=map.get(key)
    map.set(key,{date,areaHa:round((previous?.areaHa||0)+area),...(stage?{stage}:{})})
  }
  return[...map.values()].sort((a,b)=>a.date.localeCompare(b.date)||String(a.stage||'').localeCompare(String(b.stage||''),undefined,{numeric:true}))
}

function plantingRowKind(row:SheetRow):'PRIMARY'|'SUPPLEMENTAL'|'IGNORE'{
  const workGroup=normalized(text(rowValue(row,'Work Group'))),workMethod=normalized(text(rowValue(row,'Work Method (COA)','Work Method'))),stage=normalized(text(rowValue(row,'Planting Stage (pc,r1,r2..)')))
  const activity=`${workGroup} ${workMethod}`.trim()
  if(activity.includes('harvest'))return'IGNORE'
  if(activity.includes('sulam'))return'SUPPLEMENTAL'
  if(activity.includes('plant')||activity.includes('tanam'))return'PRIMARY'
  if(!activity&&stage==='pc')return'PRIMARY'
  return'IGNORE'
}
function isPrimaryPlantingRow(row:SheetRow){return plantingRowKind(row)!=='IGNORE'}
function isSupplementalPlantingRow(row:SheetRow){return plantingRowKind(row)==='SUPPLEMENTAL'}

function varietyBreakdownFromRows(rows:TimedRow[]):VarietyArea[]{
  const map=new Map<string,number>()
  for(const item of rows){
    const variety=text(rowValue(item.row,'Variety'))||'Tanpa Variety'
    const area=numberValue(rowValue(item.row,'Progres (Ha)','Progress (Ha)','Progres (Ha) '))
    if(!Number.isFinite(area)||area<0)continue
    map.set(variety,round((map.get(variety)||0)+area))
  }
  return[...map.entries()].map(([variety,areaHa])=>({variety,areaHa:round(areaHa)})).filter(item=>item.areaHa>0).sort((a,b)=>b.areaHa-a.areaHa||a.variety.localeCompare(b.variety,undefined,{numeric:true}))
}

function parseWorkbook(buffer:ArrayBuffer,fileName:string,companies:CompanyRecord[],selected:CompanyRecord):ParsedFile{
  const workbook=XLSX.read(buffer,{type:'array',cellDates:true})
  const plantRaw=getSheetRows(workbook,PLANT_SHEET),harvestRaw=getSheetRows(workbook,HARVEST_SHEET)
  const issues:Issue[]=[],plantByPid=new Map<string,TimedRow[]>(),harvestByPid=new Map<string,TimedRow[]>()

  function validCompany(pid:string,source:string,rowNumber:number){
    const prefix=pidPrefix(pid),mapped=findCompanyByPrefix(companies,prefix)
    if(!mapped){issues.push({level:'ERROR',pid,message:`${source} baris ${rowNumber}: prefix ${prefix||'-'} belum terdaftar di Master Company.`});return false}
    if(mapped.code!==selected.code){issues.push({level:'ERROR',pid,message:`${source} baris ${rowNumber}: PID ${pid} terdaftar ke ${mapped.code}, sedangkan scope upload ${selected.code}.`});return false}
    return true
  }

  let ignoredNonPlantRows=0
  plantRaw.forEach((row,index)=>{
    const pid=text(rowValue(row,'PID')),sourceRow=index+2
    if(!pid){issues.push({level:'ERROR',message:`Area Plant baris ${sourceRow}: PID kosong.`});return}
    if(!validCompany(pid,'Area Plant',sourceRow))return
    if(!isPrimaryPlantingRow(row)){ignoredNonPlantRows+=1;return}
    const progress=numberValue(rowValue(row,'Progres (Ha)','Progress (Ha)','Progres (Ha) '))
    if(!Number.isFinite(progress)||progress<0){issues.push({level:'ERROR',pid,message:`Area Plant baris ${sourceRow}: Progres (Ha) tidak valid.`});return}
    const date=excelDate(rowValue(row,'Progress Date'));if(!date){issues.push({level:'ERROR',pid,message:`Area Plant baris ${sourceRow}: Progress Date tidak valid.`});return}
    const rows=plantByPid.get(pid)||[];rows.push({date,row,sourceRow});plantByPid.set(pid,rows)
  })

  if(ignoredNonPlantRows>0)issues.push({level:'INFO',message:`Area Plant: ${ignoredNonPlantRows} baris non-planting/harvest diabaikan. Baris Sulam tetap dihitung sebagai progress tanam tambahan pada PID/cycle yang sama.`})

  harvestRaw.forEach((row,index)=>{
    const pid=text(rowValue(row,'PID')),sourceRow=index+2
    if(!pid){issues.push({level:'WARNING',message:`Area Harvest baris ${sourceRow}: PID kosong, dilewati.`});return}
    if(!validCompany(pid,'Area Harvest',sourceRow))return
    const progress=numberValue(rowValue(row,'Progres (Ha) Area Geometri','Progress (Ha) Area Geometri','Progres (Ha)','Progress (Ha)'))
    if(!Number.isFinite(progress)||progress<0){issues.push({level:'WARNING',pid,message:`Area Harvest baris ${sourceRow}: progres harvest tidak valid, dilewati.`});return}
    const date=excelDate(rowValue(row,'Harvest Date'));if(!date){issues.push({level:'WARNING',pid,message:`Area Harvest baris ${sourceRow}: Harvest Date tidak valid, dilewati.`});return}
    const rows=harvestByPid.get(pid)||[];rows.push({date,row,sourceRow});harvestByPid.set(pid,rows)
  })

  for(const pid of harvestByPid.keys())if(!plantByPid.has(pid))issues.push({level:'WARNING',pid,message:'PID ada di Area Harvest tetapi tidak ada di Area Plant; tidak dibuat sebagai Master Paddock.'})

  const masters:ParsedMaster[]=[]
  for(const [pid,plantRowsUnsorted] of [...plantByPid.entries()].sort(([a],[b])=>a.localeCompare(b))){
    const plantRows=[...plantRowsUnsorted].sort((a,b)=>a.date.getTime()-b.date.getTime()),harvestRows=[...(harvestByPid.get(pid)||[])].sort((a,b)=>a.date.getTime()-b.date.getTime())
    const events=[...plantRows.map(item=>({...item,event:'plant' as const,supplemental:isSupplementalPlantingRow(item.row)})),...harvestRows.map(item=>({...item,event:'harvest' as const,supplemental:false}))].sort((a,b)=>a.date.getTime()-b.date.getTime()||(a.event==='plant'?-1:1))
    let cycle=0,harvestSeenSincePlant=false
    const plantCycles=new Map<number,TimedRow[]>(),harvestCycles=new Map<number,TimedRow[]>()
    for(const event of events){
      if(event.event==='plant'){
        if(cycle===0)cycle=1;else if(harvestSeenSincePlant&&!event.supplemental){cycle+=1;harvestSeenSincePlant=false}
        const rows=plantCycles.get(cycle)||[];rows.push(event);plantCycles.set(cycle,rows)
      }else{
        if(cycle===0){issues.push({level:'WARNING',pid,message:`Harvest ${isoDay(event.date)} terjadi sebelum Area Plant pertama dan tidak dipakai pada cycle aktif.`});continue}
        const rows=harvestCycles.get(cycle)||[];rows.push(event);harvestCycles.set(cycle,rows);harvestSeenSincePlant=true
      }
    }
    const currentCycle=Math.max(...plantCycles.keys()),currentPlants=plantCycles.get(currentCycle)||[],currentHarvests=harvestCycles.get(currentCycle)||[]
    if(!currentPlants.length){issues.push({level:'ERROR',pid,message:'Tidak ada Area Plant valid untuk cycle aktif.'});continue}
    const primaryPlants=currentPlants.filter(item=>!isSupplementalPlantingRow(item.row)),metaRows=primaryPlants.length?primaryPlants:currentPlants
    const plantStart=new Date(Math.min(...currentPlants.map(r=>r.date.getTime()))),plantEnd=new Date(Math.max(...currentPlants.map(r=>r.date.getTime()))),currentMeta=latest(metaRows)!,parts=pidParts(pid)
    const areaValues=currentPlants.map(item=>numberValue(rowValue(item.row,'Area Paddock (Ha)','Area Paddock'))).filter(value=>Number.isFinite(value)&&value>0)
    const distinctAreas=[...new Set(areaValues.map(value=>round(value)))]
    if(distinctAreas.length>1)issues.push({level:'WARNING',pid,message:`Cycle aktif memiliki beberapa nilai Area Paddock (Ha): ${distinctAreas.join(', ')}. Nilai ini disimpan hanya sebagai referensi sumber.`})
    const sourceAreaPaddock=[...metaRows].reverse().map(item=>numberValue(rowValue(item.row,'Area Paddock (Ha)','Area Paddock'))).find(value=>Number.isFinite(value)&&value>0)||null
    const currentPlantProgress=round(currentPlants.reduce((sum,item)=>sum+numberValue(rowValue(item.row,'Progres (Ha)','Progress (Ha)','Progres (Ha) ')),0))
    const areaPlanted=currentPlantProgress
    if(areaPlanted<=0)issues.push({level:'ERROR',pid,message:'Total Progres (Ha) Area Plant pada cycle aktif tidak valid atau 0.'})
    if(sourceAreaPaddock&&Math.abs(areaPlanted-sourceAreaPaddock)>Math.max(0.05,sourceAreaPaddock*0.02))issues.push({level:'INFO',pid,message:`Total Progres Area Plant cycle aktif (${areaPlanted.toFixed(4)} Ha) berbeda dari Area Paddock referensi (${round(sourceAreaPaddock).toFixed(4)} Ha). Area Plan mengikuti jumlah Progres (Ha) by PID.`})
    const blockLcs=[...new Set(currentPlants.map(item=>text(rowValue(item.row,'Block LC'))).filter(Boolean))],varieties=[...new Set(currentPlants.map(item=>text(rowValue(item.row,'Variety'))).filter(Boolean))],varietyBreakdown=varietyBreakdownFromRows(currentPlants),varietyAreaTotalHa=round(varietyBreakdown.reduce((sum,item)=>sum+item.areaHa,0))
    if(blockLcs.length>1)issues.push({level:'WARNING',pid,message:`Cycle aktif memiliki beberapa Block LC: ${blockLcs.join(', ')}. Master memakai nilai dari baris tanam terbaru.`})
    if(varieties.length>1)issues.push({level:'INFO',pid,message:`Cycle aktif memiliki beberapa Variety: ${varietyBreakdown.map(item=>`${item.variety} ${item.areaHa.toFixed(4)} Ha`).join(', ')}. Semua variety dan luas tertanamnya disimpan pada Master Paddock.`})

    const latestHarvest=latest(currentHarvests),currentStage=latestHarvest?text(rowValue(latestHarvest.row,'Planting Stage (pc,r1,r2..)'))||'PC':'PC',stageGroups=new Map<string,TimedRow[]>()
    currentHarvests.forEach(item=>{const stage=text(rowValue(item.row,'Planting Stage (pc,r1,r2..)'))||'UNKNOWN',rows=stageGroups.get(stage)||[];rows.push(item);stageGroups.set(stage,rows)})
    const harvestStages:StageSummary[]=[...stageGroups.entries()].map(([stage,rows])=>({stage,areaHa:round(rows.reduce((sum,item)=>sum+numberValue(rowValue(item.row,'Progres (Ha) Area Geometri','Progress (Ha) Area Geometri','Progres (Ha)','Progress (Ha)')),0)),startDate:isoDay(new Date(Math.min(...rows.map(item=>item.date.getTime())))),endDate:isoDay(new Date(Math.max(...rows.map(item=>item.date.getTime())))),rows:rows.length})).sort((a,b)=>a.stage.localeCompare(b.stage,undefined,{numeric:true}))
    const currentStageSummary=harvestStages.find(item=>item.stage===currentStage),harvestedCurrent=round(currentStageSummary?.areaHa||0),remaining=round(Math.max(areaPlanted-harvestedCurrent,0)),progressPct=areaPlanted>0?round(harvestedCurrent/areaPlanted*100,2):0
    if(areaPlanted>0&&harvestedCurrent>areaPlanted*1.02)issues.push({level:'WARNING',pid,message:`Luas harvest ${currentStage} (${harvestedCurrent.toFixed(4)} Ha) lebih besar dari Area Paddock (${areaPlanted.toFixed(4)} Ha).`})
    if(currentCycle>1)issues.push({level:'INFO',pid,message:`Terdeteksi crop cycle ke-${currentCycle}; Area Plant setelah harvest lama dipisahkan otomatis dari cycle sebelumnya.`})
    const harvestAreaValues=currentHarvests.map(item=>numberValue(rowValue(item.row,'Area Paddock (Ha)','Area Paddock'))).filter(value=>Number.isFinite(value)&&value>0)
    const latestHarvestArea=[...harvestAreaValues].reverse()[0]
    if(sourceAreaPaddock&&latestHarvestArea&&Math.abs(latestHarvestArea-sourceAreaPaddock)>Math.max(0.05,sourceAreaPaddock*0.02))issues.push({level:'WARNING',pid,message:`Area Paddock referensi Area Harvest (${round(latestHarvestArea).toFixed(4)} Ha) berbeda dengan Area Plant (${round(sourceAreaPaddock).toFixed(4)} Ha). Area Plan tetap mengikuti jumlah Progres (Ha), bukan kolom Area Paddock.`})
    masters.push({pid,companyCode:selected.code,companyPrefix:pidPrefix(pid),cycleId:`${pid}-C${currentCycle}-${compactDay(plantStart)}`,cycleNumber:currentCycle,region:parts.region||text(rowValue(currentMeta.row,'Region')),farm:parts.farm||text(rowValue(currentMeta.row,'Farm')),block:parts.block||text(rowValue(currentMeta.row,'Block')),paddock:parts.paddock||text(rowValue(currentMeta.row,'Paddock')),blockLc:text(rowValue(currentMeta.row,'Block LC')),variety:text(rowValue(currentMeta.row,'Variety')),varietyBreakdown,varietyAreaTotalHa,areaPlantedHa:areaPlanted,plantStartDate:isoDay(plantStart)!,plantEndDate:isoDay(plantEnd)!,currentStage,harvestedCurrentStageHa:harvestedCurrent,harvestStartCurrentStage:currentStageSummary?.startDate||null,lastHarvestDate:currentStageSummary?.endDate||null,remainingHarvestCurrentStageHa:remaining,harvestProgressCurrentStagePct:progressPct,harvestStages,plantProgress:progressSeries(plantRows,'plant'),harvestProgress:progressSeries(harvestRows,'harvest'),sourcePlantRows:currentPlants.length,sourceHarvestRows:currentHarvests.length,sourceAreaPaddockRef:sourceAreaPaddock?round(sourceAreaPaddock):null,active:true})
  }
  return{rows:masters,issues,fileName,plantRowCount:plantRaw.length,harvestRowCount:harvestRaw.length,companyCode:selected.code}
}

async function firebaseWriterContext(appUser:User){
  const db=firestoreDb,auth=firebaseAuth;if(!db||!auth)throw new Error('Firebase belum terkonfigurasi.')
  const current=auth.currentUser;if(!current)throw new Error('Firebase Auth belum terhubung. Login ulang ke QC Web agar bridge Firebase aktif.')
  const snapshot=await getUserProfileDoc(current.uid,{db:db});if(!snapshot.exists())throw new Error('Profil Firebase user tidak ditemukan.')
  const profile=snapshot.data() as FirestoreProfile;if(profile.active!==true)throw new Error('Profil Firebase tidak aktif.')
  if(!canEditAccess(appUser,'data_master_paddock_import'))throw new Error('Hak akses Edit Update / Import Master Paddock belum diberikan.')
  return{db,username:profile.username||appUser.username,current}
}

async function compareWithFirestore(parsed:ParsedMaster[]){
  if(!firestoreDb)throw new Error('Firestore belum tersedia.')
  const snapshot=await getDocs(collection(firestoreDb,'master_paddocks')),existing=new Map(snapshot.docs.map(item=>[item.id,item.data() as Record<string,unknown>]))
  return parsed.map<PreviewRow>(row=>{const previous=existing.get(row.pid);if(!previous)return{...row,status:'CREATE',changes:['paddock baru']};const changes:string[]=[];for(const key of CHANGE_FIELDS)if(!sameValue(previous[key],row[key],key))changes.push(displayChange(key));return{...row,status:changes.length?'UPDATE':'NO_CHANGE',changes}})
}

export default function MasterPaddockImportPanelV2({user}:Props){
  const[companies,setCompanies]=useState<CompanyRecord[]>(FALLBACK_COMPANIES)
  const[companySource,setCompanySource]=useState<'FIRESTORE'|'DEFAULT'>('DEFAULT')
  const[selectedCode,setSelectedCode]=useState(FALLBACK_COMPANIES[0].code)
  const[farmScope,setFarmScope]=useState('ALL')
  const[parsed,setParsed]=useState<ParsedFile|null>(null)
  const[preview,setPreview]=useState<PreviewRow[]>([])
  const[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[filter,setFilter]=useState<'ALL'|ImportStatus>('ALL')
  const[qualityFilter,setQualityFilter]=useState<'ALL'|'WARNING'|'ERROR'>('ALL')
  const previewRef=useRef<HTMLDivElement|null>(null),qualityRef=useRef<HTMLDivElement|null>(null)

  useEffect(()=>{(async()=>{
    if(!firestoreDb)return
    try{const snap=await getDocs(collection(firestoreDb,'master_companies')),rows=snap.docs.map(item=>companyFromData(item.id,item.data() as Record<string,unknown>)).filter(item=>item.active);if(rows.length){setCompanies(rows);setCompanySource('FIRESTORE');setSelectedCode(current=>rows.some(item=>item.code===current)?current:rows[0].code)}}catch{setCompanies(FALLBACK_COMPANIES);setCompanySource('DEFAULT')}
  })()},[])

  const selectedCompany=useMemo(()=>companies.find(item=>item.code===selectedCode)||companies[0],[companies,selectedCode])
  const farmOptions=useMemo(()=>parsed?[...new Set(parsed.rows.map(row=>row.farm).filter(Boolean))].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true})):[],[parsed])
  const scopedRows=useMemo(()=>parsed?.rows.filter(row=>farmScope==='ALL'||row.farm===farmScope)||[],[parsed,farmScope])
  const counts=useMemo(()=>({create:preview.filter(r=>r.status==='CREATE').length,update:preview.filter(r=>r.status==='UPDATE').length,same:preview.filter(r=>r.status==='NO_CHANGE').length,errors:parsed?.issues.filter(i=>i.level==='ERROR').length||0,warnings:parsed?.issues.filter(i=>i.level==='WARNING').length||0}),[preview,parsed])
  const visible=useMemo(()=>preview.filter(row=>filter==='ALL'||row.status===filter).slice(0,200),[preview,filter])
  const visibleIssues=useMemo(()=>parsed?.issues.filter(issue=>qualityFilter==='ALL'||issue.level===qualityFilter).slice(0,200)||[],[parsed,qualityFilter])

  useEffect(()=>{if(!parsed)return;setPreview(scopedRows.map(row=>({...row,status:'CREATE' as const,changes:['Firestore belum dibandingkan']})))},[farmScope])

  function jumpPreview(next:'ALL'|ImportStatus){setFilter(next);requestAnimationFrame(()=>previewRef.current?.scrollIntoView({behavior:'smooth',block:'start'}))}
  function jumpQuality(next:'ALL'|'WARNING'|'ERROR'){setQualityFilter(next);requestAnimationFrame(()=>qualityRef.current?.scrollIntoView({behavior:'smooth',block:'start'}))}

  async function chooseFile(file:File|null){
    if(!file||!selectedCompany)return
    setBusy(true);setMessage('Membaca file Administrasi…');setParsed(null);setPreview([]);setFarmScope('ALL');setFilter('ALL');setQualityFilter('ALL')
    try{
      const result=parseWorkbook(await file.arrayBuffer(),file.name,companies,selectedCompany);setParsed(result)
      const initial=result.rows.map(row=>({...row,status:'CREATE' as const,changes:['Firestore belum dibandingkan']}));setPreview(initial)
      setMessage(`File terbaca untuk ${selectedCompany.code}: ${result.rows.length} PID dari ${result.plantRowCount} baris Area Plant dan ${result.harvestRowCount} baris Area Harvest. Area Plan memakai jumlah Progres (Ha) by PID pada crop cycle aktif; Area Paddock (Ha) hanya disimpan sebagai referensi.`)
      if(result.issues.some(issue=>issue.level==='ERROR'))return
      try{await firebaseWriterContext(user);const next=await compareWithFirestore(result.rows);setPreview(next);setMessage(`Preview ${selectedCompany.code} siap: ${next.filter(r=>r.status==='CREATE').length} baru, ${next.filter(r=>r.status==='UPDATE').length} berubah, ${next.filter(r=>r.status==='NO_CHANGE').length} tidak berubah.`)}catch(error){setMessage(`${error instanceof Error?error.message:'Firestore belum dapat dibandingkan'} File tetap berhasil divalidasi; import belum dijalankan.`)}
    }catch(error){setMessage(error instanceof Error?error.message:'File Excel gagal dibaca.')}finally{setBusy(false)}
  }

  async function refreshComparison(){
    if(!parsed||counts.errors>0||!scopedRows.length)return
    setBusy(true);setMessage(`Membandingkan ${scopedRows.length} paddock ${selectedCompany.code}${farmScope==='ALL'?'':` Farm ${farmScope}`} dengan Firestore…`)
    try{await firebaseWriterContext(user);const next=await compareWithFirestore(scopedRows);setPreview(next);setMessage(`Perbandingan selesai: ${next.filter(r=>r.status==='CREATE').length} CREATE, ${next.filter(r=>r.status==='UPDATE').length} UPDATE, ${next.filter(r=>r.status==='NO_CHANGE').length} tidak berubah.`)}catch(error){setMessage(error instanceof Error?error.message:'Perbandingan Firestore gagal.')}finally{setBusy(false)}
  }

  async function importToFirestore(){
    if(!parsed||counts.errors>0||!scopedRows.length)return
    setBusy(true);setMessage('Verifikasi sebelum import…')
    try{
      const context=await firebaseWriterContext(user),checked=await compareWithFirestore(scopedRows);setPreview(checked)
      const changed=checked.filter(row=>row.status!=='NO_CHANGE');if(!changed.length){setMessage('Tidak ada perubahan yang perlu ditulis ke Firestore.');return}
      const scopeLabel=farmScope==='ALL'?'Semua Farm':`Farm ${farmScope}`
      const confirmation=window.prompt(`Company: ${selectedCompany.code} - ${selectedCompany.name}\nScope: ${scopeLabel}\n\nAkan menulis ${changed.length} Master Paddock (${changed.filter(r=>r.status==='CREATE').length} baru, ${changed.filter(r=>r.status==='UPDATE').length} update).\nArea Plan diambil dari total Progres (Ha) by PID pada crop cycle aktif. Area Paddock (Ha) disimpan sebagai referensi sumber.\nData yang hilang dari file TIDAK akan dihapus.\n\nKetik IMPORT untuk melanjutkan.`)
      if(confirmation!=='IMPORT'){setMessage('Import dibatalkan. Tidak ada data Firestore yang diubah.');return}
      const batchId=`PADDOCK-${selectedCompany.code}-${new Date().toISOString().replace(/[-:TZ.]/g,'').slice(0,14)}`;let written=0
      for(let start=0;start<changed.length;start+=250){
        const batch=writeBatch(context.db),chunk=changed.slice(start,start+250)
        for(const row of chunk){
          batch.set(doc(context.db,'master_paddocks',row.pid),{pid:row.pid,companyCode:row.companyCode,companyPrefix:row.companyPrefix,region:row.region,farm:row.farm,block:row.block,paddock:row.paddock,blockLc:row.blockLc,variety:row.variety,varietyBreakdown:row.varietyBreakdown,varietyAreaTotalHa:row.varietyAreaTotalHa,areaPlantedHa:row.areaPlantedHa,plantStartDate:row.plantStartDate,plantEndDate:row.plantEndDate,currentStage:row.currentStage,harvestedCurrentStageHa:row.harvestedCurrentStageHa,harvestStartCurrentStage:row.harvestStartCurrentStage,lastHarvestDate:row.lastHarvestDate,remainingHarvestCurrentStageHa:row.remainingHarvestCurrentStageHa,harvestProgressCurrentStagePct:row.harvestProgressCurrentStagePct,plantProgress:row.plantProgress,harvestProgress:row.harvestProgress,currentCycleId:row.cycleId,active:row.active,sourceAreaPaddockRef:row.sourceAreaPaddockRef,sourceFileName:parsed.fileName,lastImportBatchId:batchId,updatedAt:serverTimestamp(),updatedBy:context.username},{merge:true})
          batch.set(doc(context.db,'paddock_cycles',row.cycleId),{cycleId:row.cycleId,pid:row.pid,companyCode:row.companyCode,companyPrefix:row.companyPrefix,cycleNumber:row.cycleNumber,areaPlantedHa:row.areaPlantedHa,plantStartDate:row.plantStartDate,plantEndDate:row.plantEndDate,blockLc:row.blockLc,variety:row.variety,varietyBreakdown:row.varietyBreakdown,varietyAreaTotalHa:row.varietyAreaTotalHa,currentStage:row.currentStage,harvestStages:row.harvestStages,active:true,sourceFileName:parsed.fileName,lastImportBatchId:batchId,updatedAt:serverTimestamp(),updatedBy:context.username},{merge:true})
        }
        await batch.commit();written+=chunk.length;setMessage(`Import berjalan ${written}/${changed.length} paddock…`)
      }
      const logBatch=writeBatch(context.db);logBatch.set(doc(context.db,'master_import_logs',batchId),{batchId,type:'master_paddock',companyCode:selectedCompany.code,companyName:selectedCompany.name,farmScope,sourceFileName:parsed.fileName,created:changed.filter(r=>r.status==='CREATE').length,updated:changed.filter(r=>r.status==='UPDATE').length,unchanged:checked.filter(r=>r.status==='NO_CHANGE').length,warnings:counts.warnings,importedBy:context.username,importedAt:serverTimestamp()});await logBatch.commit()
      await bumpMasterCollectionVersion('master_paddocks',context.db)
      await logExcelExchangeAudit({user,modul:'master_paddock',jenis:'impor',berkas:parsed.fileName,versiFormat:'v1',jumlahBaris:checked.length,jumlahGagal:counts.warnings,status:counts.warnings?'SEBAGIAN':'BERHASIL'})
      const after=await compareWithFirestore(scopedRows);setPreview(after)
      setMessage(`Import selesai. ${written} Master Paddock ${selectedCompany.code} (${scopeLabel}) ditulis ke Firestore. Area Plan sekarang memakai jumlah Progres (Ha) by PID dan riwayat Progress Date sudah tersimpan.`)
    }catch(error){setMessage(error instanceof Error?error.message:'Import Master Paddock gagal.')}finally{setBusy(false)}
  }

  return <section>
    <div className="section-head"><div><div className="eyebrow">MASTER DATA</div><h2>Import Master Paddock</h2></div><span className="badge">Company scoped</span></div>
    <div className="panel form-stack">
      <h3>Scope Upload</h3>
      <p className="muted">Pilih Company terlebih dahulu. Farm dapat dipilih setelah file dibaca. <strong>Area Plan / Total PID = jumlah Progres (Ha) pada crop cycle aktif.</strong> Luas per variety juga dijumlahkan dari <strong>Progres (Ha)</strong>; Sulam ikut dihitung sebagai progress tanam tambahan. Area Paddock (Ha) hanya menjadi referensi sumber.</p>
      <div className="form-grid">
        <label>Company<select value={selectedCode} disabled={busy||Boolean(parsed)} onChange={e=>{setSelectedCode(e.target.value);setParsed(null);setPreview([])}}>{companies.map(company=><option key={company.id} value={company.code}>{company.code} - {company.name}</option>)}</select></label>
        <label>Farm<select value={farmScope} disabled={busy||!parsed} onChange={e=>setFarmScope(e.target.value)}><option value="ALL">Semua Farm</option>{farmOptions.map(farm=><option key={farm} value={farm}>Farm {farm}</option>)}</select></label>
      </div>
      {companySource==='DEFAULT'&&<div className="alert">Master Company Firestore belum dapat dibaca. Preview memakai mapping default sementara <strong>JAGF → GPA</strong>.</div>}
      <label>File Data Update Paddock (.xlsx / .xls)<input type="file" accept=".xlsx,.xls" disabled={busy||!selectedCompany} onChange={e=>void chooseFile(e.target.files?.[0]||null)}/></label>
      <div className="row-actions"><button type="button" disabled={busy||!parsed||counts.errors>0||!scopedRows.length} onClick={()=>void refreshComparison()}>Bandingkan Firestore</button><button type="button" className="primary" disabled={busy||!parsed||counts.errors>0||!preview.length} onClick={()=>void importToFirestore()}>{busy?'Memproses…':'Confirm Import Firestore'}</button></div>
      {message&&<div className="alert">{message}</div>}
    </div>
    {parsed&&<>
      <div className="stats-grid">
        <Stat label="PID File" value={parsed.rows.length} onClick={()=>jumpPreview('ALL')}/>
        <Stat label="Scope" value={scopedRows.length} onClick={()=>jumpPreview('ALL')}/>
        <Stat label="Paddock baru" value={counts.create} onClick={()=>jumpPreview('CREATE')}/>
        <Stat label="Update" value={counts.update} onClick={()=>jumpPreview('UPDATE')}/>
        <Stat label="Tidak berubah" value={counts.same} onClick={()=>jumpPreview('NO_CHANGE')}/>
        <Stat label="Warning" value={counts.warnings} onClick={()=>jumpQuality('WARNING')}/>
        <Stat label="Error" value={counts.errors} onClick={()=>jumpQuality('ERROR')}/>
      </div>
      <div className="panel" ref={previewRef}><div className="section-head"><div><h3>Preview Perubahan</h3><p className="muted">Klik kartu ringkasan untuk memfilter baris. Area Plan pada tabel berasal dari <strong>jumlah Progres (Ha) by PID</strong> pada crop cycle aktif; Area Paddock hanya referensi.</p></div><select value={filter} onChange={e=>setFilter(e.target.value as 'ALL'|ImportStatus)}><option value="ALL">Semua</option><option value="CREATE">CREATE</option><option value="UPDATE">UPDATE</option><option value="NO_CHANGE">NO CHANGE</option></select></div>
        <div className="table-wrap"><table><thead><tr><th>Status</th><th>Company</th><th>Farm</th><th>PID</th><th>Cycle</th><th>Variety / Luas</th><th>Total Variety</th><th>Total Progress PID</th><th>Stage</th><th>Harvest Stage</th><th>Perubahan</th></tr></thead><tbody>{visible.map(row=><tr key={row.pid}><td><span className="badge">{row.status}</span></td><td>{row.companyCode}</td><td>{row.farm}</td><td>{row.pid}</td><td>{row.cycleId}</td><td><div className="status-stack">{row.varietyBreakdown.length?row.varietyBreakdown.map(item=><span key={item.variety}><strong>{item.variety}</strong> · {item.areaHa.toFixed(4)} Ha</span>):<span>{row.variety||'-'}</span>}</div></td><td>{row.varietyAreaTotalHa.toFixed(4)} Ha</td><td><strong>{row.areaPlantedHa.toFixed(4)} Ha</strong></td><td>{row.currentStage}</td><td>{row.harvestedCurrentStageHa.toFixed(4)} Ha</td><td>{row.changes.join(', ')||'-'}</td></tr>)}{!visible.length&&<tr><td colSpan={11} className="empty">Tidak ada baris pada filter ini.</td></tr>}</tbody></table></div>
      </div>
      <div className="panel" ref={qualityRef}><div className="section-head"><div><h3>Data Quality</h3><p className="muted">Warning tidak selalu memblokir import. Error harus diselesaikan terlebih dahulu.</p></div><select value={qualityFilter} onChange={e=>setQualityFilter(e.target.value as 'ALL'|'WARNING'|'ERROR')}><option value="ALL">Semua</option><option value="WARNING">WARNING</option><option value="ERROR">ERROR</option></select></div><div className="table-wrap"><table><thead><tr><th>Level</th><th>PID</th><th>Catatan</th></tr></thead><tbody>{visibleIssues.map((issue,index)=><tr key={`${issue.pid||'file'}-${index}`}><td>{issue.level}</td><td>{issue.pid||'-'}</td><td>{issue.message}</td></tr>)}{!visibleIssues.length&&<tr><td colSpan={3} className="empty">Tidak ada catatan pada filter ini.</td></tr>}</tbody></table></div></div>
    </>}
  </section>
}

function Stat({label,value,onClick}:{label:string;value:number;onClick:()=>void}){return <button type="button" className="stat stat-button" onClick={onClick}><span>{label}</span><strong>{value}</strong><small>Klik untuk lihat baris</small></button>}
