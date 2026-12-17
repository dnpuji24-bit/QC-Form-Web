import type {BkmCandidate} from './bkmAggregation.mjs'
import type {BkmInputRow} from './bkmFirestore'
import {bkmRealization} from './bkmRealization.mjs'

export const operationFieldLimits={description:240,pid:120,uom:24,wo:120}
export type BkmOperationFields=Record<keyof typeof operationFieldLimits,string>

export function bkmOperationFields(row:BkmInputRow):BkmOperationFields{
 const source=row.candidate
 return {
  description:row.operationFields?.description??source?.description??'',
  pid:row.operationFields?.pid??source?.pid??'',
  uom:row.operationFields?.uom??source?.uom??'',
  wo:row.operationFields?.wo??source?.wo??row.filterWo??'',
 }
}

const key=(value:string)=>value.trim().toLowerCase()

export function bkmOperationCandidate(row:BkmInputRow,company:string):BkmCandidate|null{
 const fields=bkmOperationFields(row)
 const source=row.candidate
 const matchesSource=source&&key(fields.description)===key(source.description)&&
  key(fields.pid)===key(source.pid)&&key(fields.wo)===key(source.wo)
 if(matchesSource){
  const sameUnit=key(fields.uom)===key(source.uom)
  return {...source,...fields,...(sameUnit?{}:{target:null,hi:null,shi:null,progress:null})}
 }
 const description=fields.description.trim(),pid=fields.pid.trim(),wo=fields.wo.trim(),uom=fields.uom.trim()
 if(!description||!pid)return null
 return {
  id:JSON.stringify(['manual-entry',company.toUpperCase(),key(pid),row.activityFilter||key(description),key(wo)]),
  company:company.toUpperCase(),description,pid,wo,uom,operationCode:row.activityFilter||'',
  area:null,hk:null,target:null,hi:null,shi:null,progress:null,notes:'',warnings:[],
  conflict:false,actualIds:[],material:[],
  monthlyPlanLineId:'',dailyPlanId:'',plannedDailyAreaHa:null,farm:'',coaCode:'',department:'',shift:row.shift||'',plannedShift:'',foreman:'',activity:description,sourceType:'ADHOC',
 }
}

export function bkmOperationIncomplete(row:BkmInputRow,company:string){
 return !!row.operationFields&&
  (Object.values(row.operationFields).some(value=>value.trim())||!!row.candidate)&&
  !bkmOperationCandidate(row,company)
}

export type BkmResolvedRow=BkmInputRow&{realization:ReturnType<typeof bkmRealization>;repeatedWork:boolean}

export function bkmOperationRows(rows:BkmInputRow[], company:string):BkmResolvedRow[]{
 const groups=new Map<string,number[]>()
 const resolved=rows.map((row,index)=>{
  const candidate=bkmOperationCandidate(row,company)
  if(candidate){
   const group=groups.get(candidate.id)
   if(group)group.push(index)
   else groups.set(candidate.id,[index])
  }
  return {...row,candidate,repeatedWork:false,realization:bkmRealization(candidate,row.hiOverride,row.hiManual)}
 })

 for(const indexes of groups.values()){
  if(indexes.length<2)continue
  // Keep source quantities on the first row that uses the source unit, even if
  // an entry for the same work in another unit appears before it.
  const primary=indexes.find(index=>key(resolved[index].candidate!.uom)===key(rows[index].candidate?.uom||''))??indexes[0]
  const work=resolved[primary]
  const candidate=work.candidate!
  const quantities:number[]=[]
  for(const index of indexes){
   const row=resolved[index]
   if(index!==primary){
    row.repeatedWork=true
    row.candidate={...row.candidate!,hk:null,target:null,hi:null,shi:null,progress:null,actualIds:[],material:[]}
    row.realization=bkmRealization(row.candidate,row.hiOverride,row.hiManual)
   }
   if(key(row.candidate!.uom)===key(candidate.uom)&&row.realization.hi!==null)quantities.push(row.realization.hi)
  }
  if(quantities.length){
   const workHi=quantities.reduce((sum,hi)=>sum+hi,0)
   work.realization={...bkmRealization(candidate,workHi,true),hi:work.realization.hi}
  }
 }
 return resolved
}
