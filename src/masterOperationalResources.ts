import { collection, getDocs, getDocsFromCache, getDocsFromServer } from 'firebase/firestore'
import { firestoreDb } from './firebase'
import { key, normalizeUnitNumber } from './unitDispatchModel'

export type OperationalResourceKind=
  |'unit'
  |'unit_number'
  |'nozzle'
  |'dropper'
  |'shift'
  |'foreman'
  |'assistant'
  |'water_quality'
  |'weather_condition'
  |'activity_type'
  |'activity_category'

export type OperationalResource={
  id:string
  name:string
  active:boolean
  parentUnitId?:string
  parentUnitName?:string
  implement?:string
}

export const OPERATIONAL_RESOURCE_COLLECTIONS:Record<OperationalResourceKind,string>={
  unit:'master_units',
  unit_number:'master_unit_numbers',
  nozzle:'master_nozzles',
  dropper:'master_droppers',
  shift:'master_shifts',
  foreman:'master_foremen',
  assistant:'master_assistants',
  water_quality:'master_water_qualities',
  weather_condition:'master_weather_conditions',
  activity_type:'master_activity_types',
  activity_category:'master_activity_categories',
}

function text(value:unknown){return value===null||value===undefined?'':String(value).trim()}

export async function loadOperationalResources(kind:OperationalResourceKind,serverOnly=false):Promise<OperationalResource[]>{
  if(!firestoreDb){if(serverOnly)throw Error('Firestore belum tersedia.');return[]}
  const offline=typeof navigator!=='undefined'&&!navigator.onLine
  const reader=serverOnly?getDocsFromServer:offline?getDocsFromCache:getDocs
  const snap=await reader(collection(firestoreDb,OPERATIONAL_RESOURCE_COLLECTIONS[kind]))
  return snap.docs.map(item=>{
    const row=item.data() as Record<string,unknown>
    return{
      id:item.id,
      name:text(row.name||row.label||row.value||item.id),
      active:row.active!==false,
      parentUnitId:text(row.parentUnitId)||undefined,
      parentUnitName:text(row.parentUnitName)||undefined,
      implement:text(row.implement)||undefined,
    }
  }).filter(row=>row.name&&row.active).sort((a,b)=>
    (a.parentUnitName||'').localeCompare(b.parentUnitName||'',undefined,{numeric:true})||
    a.name.localeCompare(b.name,undefined,{numeric:true})
  )
}

export async function loadAllOperationalResources(serverOnly=false){
  const[
    units,unitNumbers,nozzles,droppers,shifts,foremen,assistants,waterQualities,weatherConditions,
  ]=await Promise.all([
    loadOperationalResources('unit',serverOnly),
    loadOperationalResources('unit_number',serverOnly),
    loadOperationalResources('nozzle',serverOnly),
    loadOperationalResources('dropper',serverOnly),
    loadOperationalResources('shift',serverOnly),
    loadOperationalResources('foreman',serverOnly),
    loadOperationalResources('assistant',serverOnly),
    loadOperationalResources('water_quality',serverOnly),
    loadOperationalResources('weather_condition',serverOnly),
  ])
  return{units,unitNumbers,nozzles,droppers,shifts,foremen,assistants,waterQualities,weatherConditions}
}

export function mergeResourceNames(...groups:Array<Array<{name:string}|string>>){
  const values=new Set<string>()
  groups.flat().forEach(item=>{const value=typeof item==='string'?item:item?.name;if(value?.trim())values.add(value.trim())})
  return[...values].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}))
}

export function unitNumbersForImplement(resources:OperationalResource[],implementName:string){
  const wanted=key(implementName)
  if(!wanted)return resources
  return resources.filter(row=>row.implement&&key(row.implement)===wanted)
}

export function unitNumbersForUnit(resources:OperationalResource[],unitName:string,units:OperationalResource[]=[]){
  const wanted=unitName.trim().toLowerCase()
  if(!wanted)return[]
  const unit=units.find(row=>row.name.trim().toLowerCase()===wanted)
  const wantedKey=key(unitName)
  return resources.filter(row=>
    (unit&&row.parentUnitId===unit.id)||
    (!row.parentUnitId&&String(row.parentUnitName||'').trim().toLowerCase()===wanted)||
    (!unit&&String(row.parentUnitName||'').trim().toLowerCase()===wanted)||
    Boolean(row.implement&&key(row.implement)===wantedKey)
  )
}

export async function loadUnitNumbersForEquipment(equipmentName: string): Promise<string[]> {
  if (!firestoreDb) throw Error('Firestore belum tersedia.')
  const offline = typeof navigator !== 'undefined' && !navigator.onLine
  const reader = offline ? getDocsFromCache : getDocs
  const [equipment, unitNumbers] = await Promise.all([
    reader(collection(firestoreDb, OPERATIONAL_RESOURCE_COLLECTIONS.unit)),
    reader(collection(firestoreDb, OPERATIONAL_RESOURCE_COLLECTIONS.unit_number)),
  ])
  const equipmentById = new Map(equipment.docs.map(item => [item.id, text(item.data().name)]))
  const wanted = key(equipmentName)
  const matching = unitNumbers.docs.flatMap(item => {
    const raw = item.data()
    const unit = normalizeUnitNumber(item.id, raw)
    const kind = equipmentById.get(unit.parentUnitId) || unit.kind || text(raw.equipmentType)
    const matchesImplement = Boolean(unit.implement && key(unit.implement) === wanted)
    return unit.active && (key(kind) === wanted || matchesImplement) ? [unit.code] : []
  })
  return mergeResourceNames(matching)
}

export function preferFirestoreNames(resources:OperationalResource[],fallback:string[]=[]){
  return mergeResourceNames(resources.length?resources:fallback)
}
