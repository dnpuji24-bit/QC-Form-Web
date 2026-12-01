/** Support equipment required for one Daily Plan work group.
 * Stored once on each PID row for backwards-compatible reads; counts are
 * evaluated by workGroupId, not multiplied by the number of paddocks.
 */
export type SupportUnitRequirement={
  id:string
  unitName:string
  unitRequired:number
  unitPreferredCodes:string[]
  notes:string
}

export function unitCodes(raw:unknown):string[]{
  if(!Array.isArray(raw))return[]
  const found=new Set<string>()
  return raw.flatMap(value=>{
    const code=String(value??'').trim(),id=code.toUpperCase()
    if(!code||found.has(id))return[]
    found.add(id)
    return[code]
  })
}
export function supportUnitRows(raw:unknown):SupportUnitRequirement[]{
  if(!Array.isArray(raw))return[]
  return raw.map((item,index)=>{
    const x=(item&&typeof item==='object'?item:{}) as Record<string,unknown>
    const unitName=String(x.unitName??'').trim()
    const n=Number(x.unitRequired)
    return{
      id:String(x.id||'support-'+index),
      unitName,
      unitRequired:Number.isFinite(n)&&n>=0?Math.floor(n):0,
      unitPreferredCodes:unitCodes(x.unitPreferredCodes),
      notes:String(x.notes??'').trim()
    }
  }).filter(x=>x.unitName||x.unitRequired>0||x.unitPreferredCodes.length>0)
}
export function allUnitCodes(primary:string[],support:SupportUnitRequirement[]){
  return [...primary,...support.flatMap(s=>s.unitPreferredCodes)].map(x=>x.trim()).filter(Boolean)
}
export function duplicateUnitCode(primary:string[],support:SupportUnitRequirement[]){
  const seen=new Set<string>()
  for(const c of allUnitCodes(primary,support)){
    const id=c.toUpperCase()
    if(seen.has(id))return c
    seen.add(id)
  }
  return''
}

export function updateSupportUnit(
  rows:SupportUnitRequirement[],
  code:string,
  unitName:string,
  selected:boolean,
  newId:string,
):SupportUnitRequirement[]{
  const codeKey=code.toUpperCase()
  const existing=rows.find(row=>row.unitPreferredCodes.some(item=>item.toUpperCase()===codeKey))
  if(selected&&existing)return rows
  const group=existing||rows.find(row=>row.unitName.toLowerCase()===unitName.toLowerCase())
  if(!group)return selected?[...rows,{id:newId,unitName,unitRequired:1,unitPreferredCodes:[code],notes:''}]:rows
  if(!selected&&!existing)return rows
  const codes=selected?[...group.unitPreferredCodes,code]:group.unitPreferredCodes.filter(item=>item.toUpperCase()!==codeKey)
  if(!codes.length)return rows.filter(row=>row!==group)
  return rows.map(row=>row===group?{...row,unitRequired:codes.length,unitPreferredCodes:codes}:row)
}
