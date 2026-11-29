import {MAX_QC_PADDOCKS,qcWorkMap,validateQcMultiPaddock} from './qcMultiPaddock.mjs'

const validId=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(id)
const isObject=value=>value!==null&&typeof value==='object'&&!Array.isArray(value)
const invalid=()=>Error('QC_FERTILIZER_PADDOCK_INVALID')
const round=(value,digits=2)=>{if(!Number.isFinite(value))throw invalid();return Number(value.toFixed(digits))}
const sum=(values)=>values.reduce((total,value)=>total+Number(value??0),0)
const worksOf=row=>row.paddockWorks??[]
const fillingsOf=row=>row.pengisianList??[]
const sourcesOf=row=>row.multiMaterialSources??[]
const allocationOf=(work,id)=>Object.hasOwn(work.materialAllocations??{},id)?Number(work.materialAllocations[id]):0

function editableSources(row){
 if(row.formType==='spray')return sourcesOf(row).map((source,index)=>({
  sourceId:source.id,index:index+1,name:source.material,unit:source.unit,
 }))
 return fillingsOf(row).flatMap((f,index)=>{
  const name=String(f.jenisPupuk??'').trim()
  return validId(f.sourceFillingId)&&name?[{sourceId:f.sourceFillingId,index:index+1,name,unit:'kg'}]:[]
 })
}

export function multiFertilizerInputs(row){
 const sources=editableSources(row)
 return worksOf(row).map(work=>({
  workId:work.workId,pid:work.pid??'',dailyPlanId:work.dailyPlanId??'',areaHa:work.areaHa??0,
  materials:sources.map(source=>({...source,quantity:allocationOf(work,source.sourceId)})),
 }))
}

export function multiFertilizerPatch(row,updates){
 const works=worksOf(row)
 const workIds=new Set(works.map(work=>work.workId))
 if(!Array.isArray(updates)||!updates.length||works.length>MAX_QC_PADDOCKS||
    workIds.size!==works.length||[...workIds].some(id=>!validId(id)))throw invalid()
 const sources=editableSources(row)
 const sourceIds=new Set(sources.map(source=>source.sourceId))
 if(sourceIds.size!==sources.length)throw invalid()
 const edits=new Map(),editedSources=new Set()
 for(const update of updates){
  if(!isObject(update)||!workIds.has(update.workId)||edits.has(update.workId)||
     Object.keys(update).some(key=>!['workId','areaHa','allocations'].includes(key))||Object.keys(update).length<2)throw invalid()
  if('areaHa' in update&&(!Number.isFinite(update.areaHa)||update.areaHa<=0))throw invalid()
  if('allocations' in update){
   if(!isObject(update.allocations)||!Object.keys(update.allocations).length)throw invalid()
   for(const [id,quantity] of Object.entries(update.allocations)){
    if(!sourceIds.has(id)||!Number.isFinite(quantity)||quantity<0)throw invalid()
    editedSources.add(id)
   }
  }
  edits.set(update.workId,update)
 }

 const nextWorks=works.map(work=>{
  const edit=edits.get(work.workId)
  if(!edit)return work
  return {...work,
   ...('areaHa' in edit?{areaHa:edit.areaHa}:{}),
   ...('allocations' in edit?{materialAllocations:{...work.materialAllocations,...edit.allocations}}:{}),
  }
 })
 const ready=row.saveType!=='draft'
 const totalArea=sum(nextWorks.map(work=>work.areaHa))
 if(!Number.isFinite(totalArea))throw invalid()
 const patch={paddockWorks:nextWorks,paddockWorkById:qcWorkMap(nextWorks)}
 if(editedSources.size&&row.formType==='spray'){
  patch.multiMaterialSources=sourcesOf(row).map(source=>{
   if(!editedSources.has(source.id))return source
   const unallocated=ready?0:Math.max(0,source.quantity-sum(works.map(work=>allocationOf(work,source.id))))
   const quantity=sum(nextWorks.map(work=>allocationOf(work,source.id)))+unallocated
   if(!Number.isFinite(quantity)||quantity<0)throw invalid()
   if(/^p[1-4]$/.test(source.id))patch['actUsagePesticide'+source.id.slice(1)]=String(quantity)
   if(source.id==='adjuvant')patch.actUsageAdjuvant=String(quantity)
   return {...source,quantity}
  })
 }else if(editedSources.size){
  const nextFillings=fillingsOf(row).map(filling=>{
   const id=filling.sourceFillingId
   if(!editedSources.has(id))return filling
   // A draft can have fertilizer that is still awaiting allocation.
   const unallocated=ready?0:Math.max(0,Number(filling.jumlah??0)-sum(works.map(work=>allocationOf(work,id))))
   const jumlah=sum(nextWorks.map(work=>allocationOf(work,id)))+unallocated
   const area=Number(filling.hasilKerja??0)
   if(!Number.isFinite(jumlah)||jumlah<0||(ready&&jumlah===0)||!Number.isFinite(area)||area<0)throw invalid()
   return {...filling,jumlah,dosisAktual:area>0?round(jumlah/area):0}
  })
  const oldSources=new Map(sourcesOf(row).map(source=>[source.id,source]))
  patch.multiMaterialSources=nextFillings.filter(f=>Number(f.jumlah)>0).map(f=>({
   ...oldSources.get(f.sourceFillingId),id:f.sourceFillingId,material:f.jenisPupuk,unit:'kg',quantity:Number(f.jumlah),
  }))
  patch.pengisianList=nextFillings
  const doses=nextFillings.map(f=>Number(f.dosisAktual??0)).filter(dose=>dose>0)
  const fillingArea=sum(nextFillings.map(f=>f.hasilKerja))
  patch.averageActualDosage=doses.length?round(sum(doses)/doses.length):0
  patch.weightedActualDosage=fillingArea>0?round(sum(nextFillings.map(f=>f.jumlah))/fillingArea):0
 }
 if(ready&&validateQcMultiPaddock(nextWorks,patch.multiMaterialSources??sourcesOf(row),{ready,totalArea}))throw invalid()
 if(updates.some(update=>Object.hasOwn(update,'areaHa'))){
  patch.actualAreaHa=totalArea
  if('area' in row)patch.area=row.formType==='spray'?String(totalArea):totalArea
  if('resultArea' in row)patch.resultArea=totalArea
  const minutes=Number(row.effectiveWorkingMinutes??0)
  patch.productivityHaPerHour=minutes>0?round(totalArea/(minutes/60)):0
  if(Array.isArray(row.actualPlanMaterials))patch.actualPlanMaterials=row.actualPlanMaterials.map(material=>({
   ...material,totalMaterial:round(Number(material.dosePerHa)*totalArea,4),
  }))
 }
 return patch
}

export function checkMultiActuals(row,items){
 const works=Array.isArray(row.paddockWorks)?row.paddockWorks:[]
 if(works.length>MAX_QC_PADDOCKS)throw Error('QC_ACTUAL_LINK_CONFLICT')
 const expected=new Map()
 if(row.saveType!=='draft'){
  for(const work of works){
   if(typeof work?.workId!=='string'||!/^[A-Za-z0-9_-]{1,64}$/.test(work.workId)||!work.dailyPlanId||!Number.isFinite(Number(work.areaHa))||Number(work.areaHa)<=0)throw Error('QC_ACTUAL_LINK_CONFLICT')
   expected.set('qcactual_'+row.id+'__'+work.workId,work)
  }
  if(expected.size<2||expected.size!==works.length)throw Error('QC_ACTUAL_LINK_CONFLICT')
 }
 if(items.length!==expected.size)throw Error('QC_ACTUAL_LINK_CONFLICT')
 for(const item of items){
  const {id,data}=item??{}
  const work=expected.get(id)
  if(!work||data?.sourceOrigin!=='QC'||data.qcRecordId!==row.id||data.qcWorkId!==work.workId||
     data.dailyPlanId!==work.dailyPlanId||Number(data.actualAreaHa)!==Number(work.areaHa))throw Error('QC_ACTUAL_LINK_CONFLICT')
  expected.delete(id)
 }
}
