import {multiFertilizerInputs,multiFertilizerPatch,checkMultiActuals} from './qcMultiFertilizerCorrection.mjs'
import {qcMultiMaterialRows} from './qcMultiPaddock.mjs'

const round=(v,n=2)=>{if(!Number.isFinite(v))throw Error('QC_HISTORICAL_INVALID_DATA');return Number(v.toFixed(n))}
export const num=v=>{if((typeof v!=='number'&&typeof v!=='string')||String(v).trim()===''||!Number.isFinite(Number(v))||Number(v)<0)throw Error('QC_HISTORICAL_INVALID_DATA');return Number(v)}
export const optional=v=>v===undefined||v===null||v===''?0:num(v)
export const areaOf=r=>num(r.actualAreaHa??r.area??r.resultArea)
export function historicalPatch(row,changes){
 if(!changes||typeof changes!=='object'||Array.isArray(changes)||!Object.keys(changes).length)throw Error('INVALID_COMMAND')
 const keys=Object.keys(changes),allowed=row.formType==='spray'?['note','area']:['note','fillings']
 if(keys.some(k=>!allowed.includes(k)))throw Error('INVALID_COMMAND')
 const p={}
 if('note'in changes){
  if(typeof changes.note!=='string'||changes.note.length>2000||changes.note.includes('[UNIT BERHENTI]'))throw Error('INVALID_COMMAND')
  if(row.formType==='fertilizer'){
   const suffix=String(row.catatan||row.noted||'').match(/(?:^|\s*\|\s*)\[UNIT BERHENTI\].*$/is)?.[0]?.replace(/^\s*\|\s*/,'')||''
   p.catatan=[changes.note.trim(),suffix].filter(Boolean).join(' | ');p.noted=p.catatan
  }else p.noted=changes.note.trim()
 }
 if('area'in changes||'fillings'in changes){
  let area
  if(row.formType==='spray'){
   area=num(changes.area);if(area<=0)throw Error('QC_HISTORICAL_INVALID_DATA')
   p.area=String(area)
   if('resultArea'in row)p.resultArea=area
   for(let i=1;i<=4;i++)if(row['pesticide'+i])p['estUsagePesticide'+i]=(num(row['dosage'+i])*area).toFixed(2)
   p.estUsageAdjuvant=(optional(row.adjuvantDosage)*optional(row.waterRate)*area/1000).toFixed(2)
  }else{
   if(!Array.isArray(row.pengisianList)||!row.pengisianList.length||!Array.isArray(changes.fillings)||changes.fillings.length!==row.pengisianList.length||changes.fillings.length>100)throw Error('QC_HISTORICAL_INVALID_DATA')
   p.pengisianList=row.pengisianList.map((old,i)=>{
    const f=changes.fillings[i]
    if(!f||typeof f!=='object'||Object.keys(f).sort().join(',')!=='hasilKerja,jumlah')throw Error('INVALID_COMMAND')
    const jumlah=num(f.jumlah),hasilKerja=num(f.hasilKerja)
    return {...old,jumlah,hasilKerja,dosisAktual:hasilKerja>0?round(jumlah/hasilKerja):0}
   })
   area=p.pengisianList.reduce((a,f)=>a+f.hasilKerja,0)
   if(area<=0)throw Error('QC_HISTORICAL_INVALID_DATA')
   const doses=p.pengisianList.map(f=>f.dosisAktual).filter(v=>v>0)
   p.averageActualDosage=doses.length?round(doses.reduce((a,b)=>a+b,0)/doses.length):0
   p.weightedActualDosage=round(p.pengisianList.reduce((a,f)=>a+f.jumlah,0)/area)
   if('area'in row)p.area=area
   if('resultArea'in row)p.resultArea=area
  }
  p.actualAreaHa=area
  const minutes=optional(row.effectiveWorkingMinutes)
  p.productivityHaPerHour=minutes>0?round(area/(minutes/60)):0
  if(row.actualPlanMaterials!==undefined){
   if(!Array.isArray(row.actualPlanMaterials))throw Error('QC_HISTORICAL_INVALID_DATA')
   p.actualPlanMaterials=row.actualPlanMaterials.map(m=>({...m,totalMaterial:round(num(m.dosePerHa)*area,4)}))
  }
 }
 return p
}
export function formValues(r,recordId){
 return {id:recordId,formType:r.formType,paddock:r.paddock||'',date:r.date||'',
  note:String(r.noted||r.catatan||'').replace(/\s*\|\s*\[UNIT BERHENTI\].*$/is,'').replace(/^\[UNIT BERHENTI\].*$/is,''),
  area:areaOf(r),fillings:Array.isArray(r.pengisianList)?r.pengisianList.map(f=>({jumlah:f.jumlah,hasilKerja:f.hasilKerja,jenisPupuk:f.jenisPupuk||''})):[]}
}

function fertilizerPatch(row,changes){
 if(!row.multiPaddockMode)return historicalPatch(row,changes)
 if(!changes||typeof changes!=='object'||Array.isArray(changes)||!Object.keys(changes).length||
    Object.keys(changes).some(key=>!['note','paddocks'].includes(key)))throw Error('INVALID_COMMAND')
 const paddockPatch='paddocks' in changes?multiFertilizerPatch(row,changes.paddocks):{}
 const sprayTotals=row.formType==='spray'&&paddockPatch.actualAreaHa>0?historicalPatch(row,{area:paddockPatch.actualAreaHa}):{}
 return {
  ...('note' in changes?historicalPatch(row,{note:changes.note}):{}),
  ...paddockPatch,...sprayTotals,
 }
}


function canonical(value){
 if(Array.isArray(value))return value.map(canonical)
 if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])]))
 return value
}
export const equalCorrectionValues=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b))
const actualMaterialsMatch=(a,b)=>{
 const ordered=rows=>[...rows].sort((x,y)=>String(x.sourceFillingId).localeCompare(String(y.sourceFillingId)))
 return Array.isArray(a)&&equalCorrectionValues(ordered(a),ordered(b))
}
export const beforeFields=(row,patch)=>Object.fromEntries(Object.keys(patch).map(key=>[key,row[key]??null]))


export function fertilizerCorrectionForm(row){
 return {...formValues(row,row.id),editableFillings:!row.multiPaddockMode,
  ...(row.multiPaddockMode?{paddocks:multiFertilizerInputs(row)}:{})}
}

export function planFertilizerCorrection(r,rows,changes){
 const patch=fertilizerPatch(r,changes)
 const bkmOnly=r.actualSyncMode==='BKM_ONLY'
 if(bkmOnly){
  if(rows.length)throw Error('QC_ACTUAL_LINK_CONFLICT')
 }else if(r.multiPaddockMode){
  checkMultiActuals(r,rows)
 }else{
  const a=rows[0]?.data
  const actualExpected=r.saveType!=='draft'&&Boolean(r.dailyPlanId)&&areaOf(r)>0
  if(rows.length!==Number(actualExpected)||a&&(rows[0].id!=='qcactual_'+r.id||a.sourceOrigin!=='QC'||a.qcRecordId!==r.id||
     a.dailyPlanId!==r.dailyPlanId||num(a.actualAreaHa)!==areaOf(r)))throw Error('QC_ACTUAL_LINK_CONFLICT')
  if(!a&&r.saveType!=='draft'&&patch.actualAreaHa>0&&r.dailyPlanId)throw Error('QC_ACTUAL_LINK_CONFLICT')
 }
  const actualPatches=bkmOnly?[]:rows.map(s=>{
   const a=s.data,update={}
   const workIndex=r.multiPaddockMode?r.paddockWorks.findIndex(w=>w.workId===a.qcWorkId):-1
   const oldWork=r.paddockWorks?.[workIndex],nextWork=patch.paddockWorks?.[workIndex]
   if(nextWork&&nextWork!==oldWork){
    const oldSources=r.multiMaterialSources??[]
    const oldMaterials=qcMultiMaterialRows(oldWork,oldSources)
    const nextMaterials=qcMultiMaterialRows(nextWork,patch.multiMaterialSources??oldSources)
    if(!actualMaterialsMatch(a.materials??[],oldMaterials))throw Error('QC_ACTUAL_LINK_CONFLICT')
    if(Number(nextWork.areaHa)!==Number(oldWork.areaHa)){
     update.actualAreaHa=nextWork.areaHa
     update.dailyVarianceHa=optional(a.plannedDailyAreaHa??oldWork.plannedDailyAreaHa)-nextWork.areaHa
    }
    if(!actualMaterialsMatch(nextMaterials,oldMaterials))update.materials=nextMaterials
   }else if(!r.multiPaddockMode&&'actualAreaHa' in patch){
    if(!equalCorrectionValues(a.materials??[],r.actualPlanMaterials??[]))throw Error('QC_ACTUAL_LINK_CONFLICT')
    update.actualAreaHa=patch.actualAreaHa
    update.dailyVarianceHa=optional(a.plannedDailyAreaHa??r.plannedDailyAreaHa)-patch.actualAreaHa
    update.materials=patch.actualPlanMaterials??[]
   }
   if('note' in changes){
    const prefix=r.multiPaddockMode?'AUTO QC · MULTI-PADDOCK · '+(workIndex+1)+'/'+r.paddockWorks.length:'AUTO QC · '+r.formType.toUpperCase()
    const before=r.multiPaddockMode?r.noted:r.noted||r.catatan
    if(a.notes&&a.notes!==[prefix,before].filter(Boolean).join(' · '))throw Error('QC_ACTUAL_LINK_CONFLICT')
    update.notes=[prefix,patch.noted].filter(Boolean).join(' · ')
   }
   return {id:s.id,before:a,patch:update,work:oldWork,workIndex}
  }).filter(item=>Object.keys(item.patch).length || item.work && patch.paddockWorks && !equalCorrectionValues(item.work,patch.paddockWorks.find(work=>work.workId===item.work.workId)))
  const before=beforeFields(r,patch)
  {
   const after={...patch}
   const beforePreview={...before}
   if(patch.paddockWorks){
    for(const row of [beforePreview,after])for(const key of ['paddockWorks','paddockWorkById','multiMaterialSources','actualPlanMaterials'])delete row[key]
    beforePreview.paddocks=multiFertilizerInputs(r)
    after.paddocks=multiFertilizerInputs({...r,...patch})
   }
   const diffs=actualPatches.map(({before,patch})=>({before:beforeFields(before,patch),after:patch}))
   const preview = {before:beforePreview,after,actualCount:actualPatches.length,
    actual:r.multiPaddockMode?null:diffs[0]??null,
    ...(r.multiPaddockMode?{actualRows:diffs.map((diff,index)=>{
     const work=actualPatches[index].work
     return {...diff,workId:work.workId,pid:work.pid??'',dailyPlanId:work.dailyPlanId}
    })}:{}),
   }
   return {patch,before,actualPatches,preview}
  }
}
