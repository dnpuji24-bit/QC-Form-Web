import { useEffect, useMemo, useRef, useState } from 'react'
import { getUserProfileDoc } from './userRepository'
import { collection, doc, getDocs, serverTimestamp, writeBatch } from 'firebase/firestore'
import { firebaseAuth, firestoreDb } from './firebase'
import type { User } from './types'
import { canEditAccess } from './accessControl'
import { bumpMasterCollectionVersion, getCachedMasterCollection } from './masterDataCache'
import YinYangRefreshButton from './YinYangRefreshButton'
import MasterMaterialImportExportPanel from './MasterMaterialImportExportPanel'
import { loadActivityClassifications,activityRequiresRecipe } from './activityClassifications'
import {ACTIVITY_COA_COLLECTION,parseCoaActivity,type CoaActivity} from './MasterActivityCatalogPanel'
import {findCatalogForValidation} from './activityCatalogModel'
import ActivityCatalogSmartSearch from './ActivityCatalogSmartSearch'
import { TableSkeletonRows } from './components/TableSkeletonRows'
import { TablePaginationFooter } from './components/TablePaginationFooter'
import { useDebouncedValue } from './hooks/useDebouncedValue'
import { useProgressiveRows } from './hooks/useProgressiveRows'

type Props={user:User}
type View='VALIDATION'|'COMPOSITION'|'MATERIAL'
type ActivityComponent={sequence:number;label:string;activeIngredient:string;dosePerHa:number;unit:string}
type ActivityRow={id:string;activityCode:string;description:string;activity:string;coaCode:string;catalogActivityId:string;operationCode:string;department:string;type:string;activityCategory:string;companyScope:string;active:boolean;components:ActivityComponent[]}
type MaterialRow={id:string;materialName:string;activeIngredient:string;unit:string;category:string;active:boolean}
type FirestoreProfile={active?:boolean;role?:string;username?:string}
type ValidationForm={id:string;activityCode:string;description:string;activity:string;catalogActivityId:string;type:string;activityCategory:string;companyScope:string}
type MaterialForm={id:string;materialName:string;activeIngredient:string;unit:string;category:string;active:boolean}
type ReviewRow={key:string;kind:'ACTIVITY'|'MATERIAL';rowId:string;issue:string}

const emptyValidation:ValidationForm={id:'',activityCode:'',description:'',activity:'',catalogActivityId:'',type:'SPRAY',activityCategory:'HERBICIDE',companyScope:'GLOBAL'}
const emptyMaterial:MaterialForm={id:'',materialName:'',activeIngredient:'',unit:'Liter',category:'HERBICIDE',active:true}

function text(value:unknown){return value===null||value===undefined?'':String(value).trim()}
function numberValue(value:unknown){const parsed=Number(value||0);return Number.isFinite(parsed)?parsed:0}
function normalize(value:string){return value.trim().toLowerCase().replace(/\s+/g,' ')}
function slug(value:string){const result=value.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'');return result.slice(0,80)||'item'}
function activityDocId(scope:string,description:string){return`${slug(scope)}__${slug(description)}`}
function materialDocId(name:string){return slug(name)}
function doseKey(value:number){return String(Number(Number(value).toFixed(8)))}
function componentKey(component:ActivityComponent){return`${normalize(component.activeIngredient)}|${doseKey(component.dosePerHa)}|${normalize(component.unit)}`}
function componentFromData(value:unknown):ActivityComponent[]{if(!Array.isArray(value))return[];return value.map((item,index)=>{const row=(item&&typeof item==='object'?item:{}) as Record<string,unknown>;return{sequence:numberValue(row.sequence)||index+1,label:text(row.label)||`Bahan ${index+1}`,activeIngredient:text(row.activeIngredient),dosePerHa:numberValue(row.dosePerHa),unit:text(row.unit)}}).filter(item=>item.activeIngredient&&item.dosePerHa>0&&item.unit).sort((a,b)=>a.sequence-b.sequence)}
function activityFromData(id:string,data:Record<string,unknown>):ActivityRow{return{id,activityCode:text(data.activityCode),description:text(data.description),activity:text(data.activity),coaCode:text(data.coaCode),catalogActivityId:text(data.catalogActivityId),operationCode:text(data.operationCode),department:text(data.department),type:text(data.type).toUpperCase(),activityCategory:text(data.activityCategory).toUpperCase(),companyScope:text(data.companyScope)||'GLOBAL',active:data.active===true,components:componentFromData(data.components)}}
function materialFromData(id:string,data:Record<string,unknown>):MaterialRow{return{id,materialName:text(data.materialName),activeIngredient:text(data.activeIngredient),unit:text(data.unit),category:text(data.category).toUpperCase(),active:data.active!==false}}
function formatDose(value:number){return new Intl.NumberFormat('id-ID',{maximumFractionDigits:4}).format(value)}

async function writerContext(appUser:User){
  const db=firestoreDb,auth=firebaseAuth;if(!db||!auth)throw new Error('Firebase belum terkonfigurasi.')
  const current=auth.currentUser;if(!current)throw new Error('Firebase Auth belum terhubung. Login ulang lalu coba lagi.')
  const snapshot=await getUserProfileDoc(current.uid,{db:db});if(!snapshot.exists())throw new Error('Profil Firebase user tidak ditemukan.')
  const profile=snapshot.data() as FirestoreProfile;if(profile.active!==true)throw new Error('Profil Firebase tidak aktif.')
  if(!canEditAccess(appUser,'data_master_activity_manage'))throw new Error('Hak akses Edit Kelola Master Activity belum diberikan.')
  return{db,username:profile.username||appUser.username,role:profile.role||appUser.role}
}

function nextActivityCode(rows:ActivityRow[]){const numbers=rows.map(row=>row.activityCode.match(/^ACT-(\d+)$/i)).filter(Boolean).map(match=>Number(match?.[1]||0));return`ACT-${String((numbers.length?Math.max(...numbers):0)+1).padStart(3,'0')}`}

export default function MasterActivityManagePanel({user}:Props){
  const[view,setView]=useState<View>('VALIDATION'),[activities,setActivities]=useState<ActivityRow[]>([]),[materials,setMaterials]=useState<MaterialRow[]>([])
  const[catalog,setCatalog]=useState<CoaActivity[]>([])
  const[busy,setBusy]=useState(false),[message,setMessage]=useState('')
  const[infoOpen,setInfoOpen]=useState(false),[safetyExpanded,setSafetyExpanded]=useState(false)
  const infoWrapRef=useRef<HTMLDivElement>(null)
  const[validationForm,setValidationForm]=useState<ValidationForm>(emptyValidation),[materialForm,setMaterialForm]=useState<MaterialForm>(emptyMaterial)
  const[typeMaster,setTypeMaster]=useState<string[]>(['SPRAY','FERTILIZER','OTHERS']),[categoryMaster,setCategoryMaster]=useState<string[]>(['HERBICIDE','INSECTICIDE','FUNGICIDE','FERTILIZER','ADJUVANT','OTHER'])
  const[selectedActivityId,setSelectedActivityId]=useState(''),[components,setComponents]=useState<ActivityComponent[]>([])

  useEffect(()=>{
    if(!infoOpen)return
    const onDocClick=(e:MouseEvent)=>{
      if(infoWrapRef.current&&!infoWrapRef.current.contains(e.target as Node))setInfoOpen(false)
    }
    const onKey=(e:KeyboardEvent)=>{
      if(e.key==='Escape')setInfoOpen(false)
    }
    document.addEventListener('click',onDocClick)
    document.addEventListener('keydown',onKey)
    return()=>{
      document.removeEventListener('click',onDocClick)
      document.removeEventListener('keydown',onKey)
    }
  },[infoOpen])

  async function load(nextMessage='Master Activity siap dikelola.',forceRefresh=false){
    if(!firestoreDb){setMessage('Firestore belum tersedia.');return}
    setBusy(true)
    try{const[aDocs,mDocs,types,categories,coaDocs]=await Promise.all([getCachedMasterCollection('master_activities',{db:firestoreDb,forceRefresh}),getCachedMasterCollection('master_materials',{db:firestoreDb,forceRefresh}),loadActivityClassifications('activity_type'),loadActivityClassifications('activity_category'),getCachedMasterCollection(ACTIVITY_COA_COLLECTION,{db:firestoreDb,forceRefresh})]);setCatalog(coaDocs.map(x=>parseCoaActivity(x.id,x.data)));setTypeMaster(types.filter(row=>row.active).map(row=>row.name));setCategoryMaster(categories.filter(row=>row.active).map(row=>row.name));const nextActivities=aDocs.map(item=>activityFromData(item.id,item.data)).sort((x,y)=>x.activity.localeCompare(y.activity)||x.description.localeCompare(y.description,undefined,{numeric:true}));const nextMaterials=mDocs.map(item=>materialFromData(item.id,item.data)).sort((x,y)=>x.materialName.localeCompare(y.materialName));setActivities(nextActivities);setMaterials(nextMaterials);setMessage(nextMessage)}catch(error){setMessage(error instanceof Error?error.message:'Master Activity gagal dimuat.')}finally{setBusy(false)}
  }
  useEffect(()=>{void load()},[])

  const catalogOptions=useMemo(()=>catalog.filter(x=>x.active).sort((a,b)=>a.department.localeCompare(b.department,'id')||a.name.localeCompare(b.name,'id')),[catalog])
  const selectedCatalog=useMemo(()=>findCatalogForValidation(catalog,{catalogActivityId:validationForm.catalogActivityId,activity:validationForm.activity,coaCode:activities.find(x=>x.id===validationForm.id)?.coaCode}),[catalog,validationForm.catalogActivityId,validationForm.activity,validationForm.id,activities])
  const ingredientOptions=useMemo(()=>[...new Set(materials.filter(row=>row.active).map(row=>row.activeIngredient).filter(Boolean))].sort(),[materials])
  const ingredientUnit=useMemo(()=>{const map=new Map<string,string>();materials.filter(row=>row.active).forEach(row=>{const key=normalize(row.activeIngredient);if(!map.has(key))map.set(key,row.unit)});return map},[materials])
  const typeOptions=useMemo(()=>[...new Set([...typeMaster,validationForm.type].filter(Boolean))].sort(),[typeMaster,validationForm.type])
  const categoryOptions=useMemo(()=>[...new Set([...categoryMaster,...catalog.map(x=>x.activityCategory.toUpperCase()),validationForm.activityCategory,materialForm.category].filter(Boolean))].sort(),[categoryMaster,catalog,validationForm.activityCategory,materialForm.category])
  const scopeOptions=useMemo(()=>[...new Set(['GLOBAL',...activities.map(row=>row.companyScope).filter(Boolean)])].sort(),[activities])

  const reviewRows=useMemo(()=>{
    const rows:ReviewRow[]=[],seen=new Set<string>(),push=(row:ReviewRow)=>{const key=`${row.kind}|${row.rowId}|${row.issue}`;if(!seen.has(key)){seen.add(key);rows.push(row)}}
    const activeActivities=activities.filter(row=>row.active),activeMaterials=materials.filter(row=>row.active)
    const descriptionMap=new Map<string,ActivityRow[]>();activeActivities.forEach(row=>{const key=normalize(row.description),list=descriptionMap.get(key)||[];list.push(row);descriptionMap.set(key,list)});descriptionMap.forEach(list=>{if(list.length>1)list.forEach(row=>push({key:`desc-${row.id}`,kind:'ACTIVITY',rowId:row.id,issue:`Deskripsi Activity identik: ${list.map(item=>item.activityCode).join(' / ')}`}))})
    const materialMap=new Map<string,MaterialRow[]>();activeMaterials.forEach(row=>{const key=normalize(row.materialName),list=materialMap.get(key)||[];list.push(row);materialMap.set(key,list)});materialMap.forEach(list=>{if(list.length>1)list.forEach(row=>push({key:`material-${row.id}`,kind:'MATERIAL',rowId:row.id,issue:`Nama Material identik: ${list.map(item=>item.materialName).join(' / ')}`}))})
    activeActivities.filter(row=>row.components.length>0).forEach(row=>{const own=new Set<string>();let duplicateInside=false;row.components.forEach(component=>{const key=componentKey(component);if(own.has(key))duplicateInside=true;own.add(key)});if(duplicateInside)push({key:`inside-${row.id}`,kind:'ACTIVITY',rowId:row.id,issue:'Bahan aktif + dosis + satuan terduplikasi di Activity yang sama.'})})
    return rows
  },[activities,materials])
  const safetyIssues=useMemo(()=>[...new Set(reviewRows.map(row=>row.issue))],[reviewRows])

  function editValidation(row:ActivityRow){setValidationForm({id:row.id,activityCode:row.activityCode,description:row.description,activity:row.activity,catalogActivityId:row.catalogActivityId,type:row.type,activityCategory:row.activityCategory,companyScope:row.companyScope});setView('VALIDATION')}
  function resetValidation(){setValidationForm(emptyValidation)}
  function editMaterial(row:MaterialRow){setMaterialForm({id:row.id,materialName:row.materialName,activeIngredient:row.activeIngredient,unit:row.unit,category:row.category,active:row.active});setView('MATERIAL')}
  function resetMaterial(){setMaterialForm(emptyMaterial)}
  function editComposition(row:ActivityRow){setSelectedActivityId(row.id);setComponents(row.components.map((component,index)=>({...component,sequence:index+1})));setView('COMPOSITION')}
  function selectActivity(id:string){setSelectedActivityId(id);const row=activities.find(item=>item.id===id);setComponents(row?row.components.map((component,index)=>({...component,sequence:index+1})):[])}

  function brokenActivityMappings(projectedMaterials:MaterialRow[]){return activities.filter(activity=>activity.active&&activity.components.some(component=>!projectedMaterials.some(material=>material.active&&normalize(material.activeIngredient)===normalize(component.activeIngredient)&&normalize(material.unit)===normalize(component.unit)))).map(activity=>activity.description)}

  async function saveValidation(){
    const description=validationForm.description.trim(),activity=validationForm.activity.trim(),type=validationForm.type.trim().toUpperCase(),activityCategory=validationForm.activityCategory.trim().toUpperCase(),companyScope=validationForm.companyScope.trim().toUpperCase()||'GLOBAL'
    if(!description||!activity||!type||!activityCategory){setMessage('Deskripsi, Activity, Type, dan Activity Category wajib diisi.');return}
    const currentExisting=activities.find(row=>row.id===validationForm.id)
    const catalogEntry=findCatalogForValidation(catalog,{catalogActivityId:validationForm.catalogActivityId,activity,coaCode:currentExisting?.coaCode})
    if(!catalogEntry&&!(currentExisting&&currentExisting.activity===activity)){setMessage('Pilih Activity dari Master Resource → Klasifikasi Activity → Master Activity & CoA.');return}
    if(!typeOptions.includes(type)||!categoryOptions.includes(activityCategory)){setMessage('Type atau Activity Category tidak tersedia. Refresh Master Resource dan pilih nilai ACTIVE.');return}
    const duplicate=activities.find(row=>row.id!==validationForm.id&&row.active&&normalize(row.description)===normalize(description));if(duplicate){setMessage(`DITOLAK: Deskripsi "${description}" identik dengan Activity ACTIVE ${duplicate.activityCode} — ${duplicate.description}.`);return}
    const existing=activities.find(row=>row.id===validationForm.id),existingComponents=existing?.components||[]
    setBusy(true);setMessage('Menyimpan List Validasi…')
    try{const context=await writerContext(user),targetId=activityDocId(companyScope,description),code=existing?.activityCode||nextActivityCode(activities);if(activities.some(row=>row.id!==validationForm.id&&row.id===targetId))throw new Error('ID Activity tujuan sudah digunakan. Ubah Deskripsi atau Scope.');const batch=writeBatch(context.db);batch.set(doc(context.db,'master_activities',targetId),{activityCode:code,description,activity,coaCode:catalogEntry?.coaCode||existing?.coaCode||'',catalogActivityId:catalogEntry?.id||existing?.catalogActivityId||'',operationCode:catalogEntry?.operationCode||existing?.operationCode||'',department:catalogEntry?.department||existing?.department||'',type,activityCategory,companyScope,active:existingComponents.length>0?(existing?.active!==false):!activityRequiresRecipe(type),components:existingComponents,componentCount:existingComponents.length,updatedAt:serverTimestamp(),updatedBy:context.username,source:'WEB_MANUAL'},{merge:true});if(validationForm.id&&validationForm.id!==targetId)batch.set(doc(context.db,'master_activities',validationForm.id),{active:false,archivedAt:serverTimestamp(),archivedBy:context.username,archiveReason:'REPLACED_BY_'+targetId},{merge:true});await batch.commit();await bumpMasterCollectionVersion('master_activities',context.db);resetValidation();await load(`List Validasi tersimpan: ${code} — ${description}.`,true)}catch(error){setMessage(error instanceof Error?error.message:'List Validasi gagal disimpan.')}finally{setBusy(false)}
  }

  async function deleteValidation(row:ActivityRow){
    if(user.role!=='owner'){setMessage('Hanya Owner dapat mengarsipkan Activity.');return}
    if(!window.confirm('Arsipkan '+row.activityCode+' — '+row.description+'? Record serta komposisi lama tidak dihapus.'))return
    setBusy(true)
    try{const ctx=await writerContext(user),batch=writeBatch(ctx.db);
      batch.set(doc(ctx.db,'master_activities',row.id),{active:false,archivedAt:serverTimestamp(),archivedBy:ctx.username,archiveReason:'USER_ARCHIVE'},{merge:true})
      await batch.commit();await bumpMasterCollectionVersion('master_activities',ctx.db);if(validationForm.id===row.id)resetValidation();await load('Activity diarsipkan dan seluruh riwayat tetap ada.',true)
    }catch(error){setMessage(error instanceof Error?error.message:'Gagal mengarsipkan Activity.')}finally{setBusy(false)}
  }

  async function forceInactiveActivity(row:ActivityRow){
    if(!window.confirm(`Paksa ${row.activityCode} — ${row.description} menjadi INACTIVE? Komposisi tetap disimpan tetapi Activity tidak muncul di pilihan Plan.`))return
    setBusy(true)
    try{const context=await writerContext(user),batch=writeBatch(context.db);batch.set(doc(context.db,'master_activities',row.id),{active:false,updatedAt:serverTimestamp(),updatedBy:context.username,reviewAction:'FORCE_INACTIVE'},{merge:true});await batch.commit();await bumpMasterCollectionVersion('master_activities',context.db);await load(`${row.description} dipaksa INACTIVE. Data komposisi tetap disimpan.`,true)}catch(error){setMessage(error instanceof Error?error.message:'Activity gagal dinonaktifkan.')}finally{setBusy(false)}
  }

  async function deleteReviewActivity(row:ActivityRow){
    await deleteValidation(row)
  }

  async function saveComposition(){
    const row=activities.find(item=>item.id===selectedActivityId);if(!row){setMessage('Pilih Activity terlebih dahulu.');return}
    const cleaned=components.map((component,index)=>({sequence:index+1,label:`Bahan ${index+1}`,activeIngredient:component.activeIngredient.trim(),dosePerHa:Number(component.dosePerHa),unit:component.unit.trim()}))
    for(const component of cleaned)if(!component.activeIngredient||!Number.isFinite(component.dosePerHa)||component.dosePerHa<=0||!component.unit){setMessage('DITOLAK: setiap bahan wajib memiliki Bahan Aktif, Dosis/Ha > 0, dan Satuan.');return}
    const keys=new Set<string>();for(const component of cleaned){const key=componentKey(component);if(keys.has(key)){setMessage(`DITOLAK: ${component.activeIngredient} dosis ${formatDose(component.dosePerHa)} ${component.unit}/Ha sudah ada di Activity ini.`);return}keys.add(key);const validMaterial=materials.some(material=>material.active&&normalize(material.activeIngredient)===normalize(component.activeIngredient)&&normalize(material.unit)===normalize(component.unit));if(!validMaterial){setMessage(`DITOLAK: ${component.activeIngredient} (${component.unit}) belum memiliki Master Bahan ACTIVE dengan satuan yang sama.`);return}}
    setBusy(true);setMessage('Menyimpan komposisi Activity…')
    try{const context=await writerContext(user),batch=writeBatch(context.db);batch.set(doc(context.db,'master_activities',row.id),{components:cleaned,componentCount:cleaned.length,active:cleaned.length>0||!activityRequiresRecipe(row.type),updatedAt:serverTimestamp(),updatedBy:context.username,source:'WEB_MANUAL'},{merge:true});await batch.commit();await bumpMasterCollectionVersion('master_activities',context.db);await load(cleaned.length?`Komposisi ${row.description} tersimpan (${cleaned.length} bahan).`:activityRequiresRecipe(row.type)?`Komposisi ${row.description} dikosongkan; Activity otomatis INACTIVE.`:`Komposisi ${row.description} dikosongkan; Activity non-QC tetap ACTIVE.`,true);if(!cleaned.length)setComponents([]);else setComponents(cleaned)}catch(error){setMessage(error instanceof Error?error.message:'Komposisi gagal disimpan.')}finally{setBusy(false)}
  }

  function addComponent(){setComponents(current=>[...current,{sequence:current.length+1,label:`Bahan ${current.length+1}`,activeIngredient:'',dosePerHa:0,unit:''}])}
  function updateComponent(index:number,patch:Partial<ActivityComponent>){setComponents(current=>current.map((component,i)=>i===index?{...component,...patch}:component))}
  function removeComponent(index:number){setComponents(current=>current.filter((_,i)=>i!==index).map((component,i)=>({...component,sequence:i+1,label:`Bahan ${i+1}`})))}

  async function saveMaterial(){
    const materialName=materialForm.materialName.trim(),activeIngredient=materialForm.activeIngredient.trim(),unit=materialForm.unit.trim(),category=materialForm.category.trim().toUpperCase();if(!materialName||!activeIngredient||!unit){setMessage('Material, Bahan Aktif, dan Satuan wajib diisi.');return}
    const duplicate=materials.find(row=>row.id!==materialForm.id&&row.active&&normalize(row.materialName)===normalize(materialName));if(duplicate){setMessage(`DITOLAK: nama Material "${materialName}" identik dengan Material ACTIVE "${duplicate.materialName}".`);return}
    const targetId=materialDocId(materialName);if(materials.some(row=>row.id!==materialForm.id&&row.id===targetId)){setMessage('DITOLAK: ID Material hasil normalisasi sudah digunakan oleh bahan lain.');return}
    const candidate:MaterialRow={id:targetId,materialName,activeIngredient,unit,category,active:materialForm.active};const projected=materials.filter(row=>row.id!==materialForm.id).concat(candidate),broken=brokenActivityMappings(projected);if(broken.length){setMessage(`DITOLAK: perubahan ini membuat Activity ACTIVE kehilangan Master Bahan yang cocok: ${broken.slice(0,5).join(', ')}${broken.length>5?` +${broken.length-5} lainnya`:''}.`);return}
    setBusy(true);setMessage('Menyimpan Master Bahan…')
    try{const context=await writerContext(user),batch=writeBatch(context.db);batch.set(doc(context.db,'master_materials',targetId),{materialName,activeIngredient,unit,category,active:materialForm.active,updatedAt:serverTimestamp(),updatedBy:context.username,source:'WEB_MANUAL'},{merge:true});if(materialForm.id&&materialForm.id!==targetId)batch.delete(doc(context.db,'master_materials',materialForm.id));await batch.commit();await bumpMasterCollectionVersion('master_materials',context.db);resetMaterial();await load(`Master Bahan tersimpan: ${materialName}.`,true)}catch(error){setMessage(error instanceof Error?error.message:'Master Bahan gagal disimpan.')}finally{setBusy(false)}
  }

  async function forceInactiveMaterial(row:MaterialRow){
    if(!window.confirm(`Paksa Material "${row.materialName}" menjadi INACTIVE? Material tetap tersimpan tetapi tidak dipakai sebagai pilihan aktif.`))return
    setBusy(true)
    try{const context=await writerContext(user),batch=writeBatch(context.db);batch.set(doc(context.db,'master_materials',row.id),{active:false,updatedAt:serverTimestamp(),updatedBy:context.username,reviewAction:'FORCE_INACTIVE'},{merge:true});await batch.commit();await bumpMasterCollectionVersion('master_materials',context.db);await load(`Material ${row.materialName} dipaksa INACTIVE.`,true)}catch(error){setMessage(error instanceof Error?error.message:'Material gagal dinonaktifkan.')}finally{setBusy(false)}
  }

  async function deleteMaterial(row:MaterialRow){
    if(user.role!=='owner'){setMessage('Hanya Owner yang dapat menghapus Master Bahan.');return}
    const projected=materials.filter(item=>item.id!==row.id),broken=brokenActivityMappings(projected);if(broken.length){setMessage(`Safety: ${row.materialName} tidak dapat dihapus karena merupakan Master Bahan terakhir yang cocok untuk Activity ACTIVE: ${broken.slice(0,5).join(', ')}${broken.length>5?` +${broken.length-5} lainnya`:''}.`);return}
    if(window.prompt(`Hapus Material "${row.materialName}"?\nKetik HAPUS untuk konfirmasi.`)!=='HAPUS')return
    setBusy(true)
    try{const context=await writerContext(user),batch=writeBatch(context.db);batch.delete(doc(context.db,'master_materials',row.id));await batch.commit();await bumpMasterCollectionVersion('master_materials',context.db);if(materialForm.id===row.id)resetMaterial();await load(`Material ${row.materialName} telah dihapus.`,true)}catch(error){setMessage(error instanceof Error?error.message:'Material gagal dihapus.')}finally{setBusy(false)}
  }

  const selectedActivity=activities.find(row=>row.id===selectedActivityId)
  const[tableSearch,setTableSearch]=useState('')
  const debouncedTableSearch=useDebouncedValue(tableSearch)
  const filteredActivities=useMemo(()=>{
    const q=debouncedTableSearch.trim().toLowerCase()
    if(!q)return activities
    return activities.filter(row=>[row.activityCode,row.description,row.activity,row.coaCode,row.type,row.activityCategory,row.companyScope].join(' ').toLowerCase().includes(q))
  },[activities,debouncedTableSearch])
  const filteredMaterials=useMemo(()=>{
    const q=debouncedTableSearch.trim().toLowerCase()
    if(!q)return materials
    return materials.filter(row=>[row.materialName,row.activeIngredient,row.unit,row.category].join(' ').toLowerCase().includes(q))
  },[materials,debouncedTableSearch])
  const activityPager=useProgressiveRows(filteredActivities,{getId:r=>r.id,resetKey:`${view}|${debouncedTableSearch}`})
  const materialPager=useProgressiveRows(filteredMaterials,{getId:r=>r.id,resetKey:`${view}|${debouncedTableSearch}`})

  const showActionBanner=Boolean(message&&message!=='Master Activity siap dikelola.')
  const isErrorBanner=showActionBanner&&(message.startsWith('DITOLAK')||/gagal|belum/i.test(message))

  return <section className="master-activity-manage">
    <h2 className="prd-sr-only">Kelola Master Activity</h2>
    <div className="mam-top-bar">
      <div className="mam-sub-tabs" role="tablist" aria-label="Kelola Master Activity">
        <button type="button" role="tab" aria-selected={view==='VALIDATION'} className={'mam-sub-tab'+(view==='VALIDATION'?' is-active':'')} onClick={()=>setView('VALIDATION')}>
          <span>List Validasi</span><span className="mam-tab-count">{activities.length}</span>
        </button>
        <button type="button" role="tab" aria-selected={view==='COMPOSITION'} className={'mam-sub-tab'+(view==='COMPOSITION'?' is-active':'')} onClick={()=>setView('COMPOSITION')}>
          <span>Komposisi Activity</span>
        </button>
        <button type="button" role="tab" aria-selected={view==='MATERIAL'} className={'mam-sub-tab'+(view==='MATERIAL'?' is-active':'')} onClick={()=>setView('MATERIAL')}>
          <span>Master Bahan</span><span className="mam-tab-count">{materials.length}</span>
        </button>
      </div>
      <div className="mam-top-actions">
        <button
          type="button"
          className={'mam-safety-pill'+(safetyIssues.length?' is-warn':' is-ok')}
          aria-expanded={safetyExpanded||safetyIssues.length>0}
          onClick={()=>setSafetyExpanded(open=>!open)}
        >
          <span className="mam-safety-dot" aria-hidden="true"/>
          <span>{safetyIssues.length?`Safety: ${safetyIssues.length} issue`:'Safety: AMAN'}</span>
        </button>
        <div ref={infoWrapRef} className={'ua-info-wrap mam-info-wrap'+(infoOpen?' is-open':'')} onMouseLeave={()=>setInfoOpen(false)}>
          <button
            type="button"
            className="ua-info-btn mam-info-btn ux-bounce-glass"
            aria-label="Petunjuk Kelola Master Activity"
            aria-expanded={infoOpen}
            onClick={e=>{e.stopPropagation();setInfoOpen(v=>!v)}}
          >i</button>
          <div className="ua-info-popover mam-info-popover" role="tooltip">
            <strong>Kelola Master Activity</strong>
            <div style={{marginTop:4}}>Activity yang berbeda boleh memakai kombinasi <b>Bahan Aktif + Dosis + Satuan</b> yang sama.</div>
            <div style={{marginTop:6}}>Safety aktif memeriksa nama Material, Deskripsi Activity, dan duplikat baris bahan di dalam Activity yang sama.</div>
            <div style={{marginTop:6}}>Hasil import Excel dapat ditinjau di bagian <b>Review Pasca Import</b> untuk diedit, dipaksa INACTIVE, atau diarsipkan.</div>
          </div>
        </div>
        <YinYangRefreshButton busy={busy} label="Refresh" compact onClick={()=>void load()}/>
      </div>
    </div>

    {showActionBanner&&<div className={'mam-alert'+(isErrorBanner?' is-error':'')} role={isErrorBanner?'alert':'status'}>
      <span>{message}</span>
      <button type="button" className="mam-alert-close" aria-label="Tutup pesan" onClick={()=>setMessage('')}>×</button>
    </div>}

    {(safetyExpanded||safetyIssues.length>0)&&<div className="panel mam-safety-drawer">
      <div className="mam-safety-drawer-head">
        <strong>Safety Master</strong>
        <button type="button" className="mam-alert-close" aria-label="Tutup detail Safety Master" onClick={()=>setSafetyExpanded(false)}>×</button>
      </div>
      {safetyIssues.length
        ?<ul className="mam-safety-list">{safetyIssues.slice(0,10).map((issue,index)=><li key={index}>{issue}</li>)}</ul>
        :<p className="mam-safety-ok-text">Tidak ditemukan konflik ACTIVE pada nama Material, Deskripsi Activity, maupun duplikat bahan di dalam Activity yang sama.</p>}
    </div>}

    {reviewRows.length>0&&<div className="panel mam-review-panel"><div className="mam-form-head"><div><h3>Review Pasca Import</h3><p className="muted" style={{margin:'2px 0 0',fontSize:12}}>Pilih tindakan per record: Edit, perbaiki Komposisi, Paksa INACTIVE, atau Arsipkan/Hapus.</p></div><span className="mam-comp-count-pill">{reviewRows.length} record perlu review</span></div><div className="table-wrap" style={{marginTop:8}}><table><thead><tr><th>Jenis</th><th>Record</th><th>Issue</th><th>Aksi</th></tr></thead><tbody>{reviewRows.map(review=>{if(review.kind==='ACTIVITY'){const row=activities.find(item=>item.id===review.rowId);if(!row)return null;return <tr key={review.key}><td>ACTIVITY</td><td><strong>{row.activityCode} — {row.description}</strong><div className="muted">{row.active?'ACTIVE':'INACTIVE'}</div></td><td>{review.issue}</td><td><div className="row-actions"><button type="button" onClick={()=>editValidation(row)}>Edit</button><button type="button" onClick={()=>editComposition(row)}>Komposisi</button><button type="button" onClick={()=>void forceInactiveActivity(row)}>Paksa INACTIVE</button><button type="button" disabled={user.role!=='owner'} onClick={()=>void deleteReviewActivity(row)}>Arsipkan</button></div></td></tr>}const row=materials.find(item=>item.id===review.rowId);if(!row)return null;return <tr key={review.key}><td>MATERIAL</td><td><strong>{row.materialName}</strong><div className="muted">{row.active?'ACTIVE':'INACTIVE'}</div></td><td>{review.issue}</td><td><div className="row-actions"><button type="button" onClick={()=>editMaterial(row)}>Edit</button><button type="button" onClick={()=>void forceInactiveMaterial(row)}>Paksa INACTIVE</button><button type="button" disabled={user.role!=='owner'} onClick={()=>void deleteMaterial(row)}>Hapus</button></div></td></tr>})}</tbody></table></div></div>}

    {view==='VALIDATION'&&<>
      <div className="panel mam-form-panel"><div className="mam-form-head"><h3>{validationForm.id?'Edit List Validasi':'Tambah List Validasi'}</h3>{validationForm.id&&<button type="button" className="mam-btn-secondary" onClick={resetValidation}>Batal Edit</button>}</div><div className="mam-form-grid"><label>Activity Code<input value={validationForm.activityCode||'(otomatis)'} readOnly/></label><label>Deskripsi<input value={validationForm.description} onChange={e=>setValidationForm({...validationForm,description:e.target.value})} placeholder="contoh: Post Emergence A"/></label><ActivityCatalogSmartSearch options={catalogOptions} value={validationForm.catalogActivityId}
  fallbackLabel={validationForm.activity?(validationForm.activity+' (referensi historis)'):''}
  disabled={busy}
  onSelect={id=>{
    const choice=catalog.find(x=>x.id===id&&x.active)
    setValidationForm(prev=>({...prev,catalogActivityId:choice?.id||'',activity:choice?.name||'',
      activityCategory:choice?.activityCategory.toUpperCase()||prev.activityCategory}))
  }}/><label>CoA (otomatis)<input readOnly value={selectedCatalog?.coaCode||activities.find(x=>x.id===validationForm.id)?.coaCode||'Belum dipetakan'}/></label><label>Operation Code (otomatis)<input readOnly value={selectedCatalog?.operationCode||activities.find(x=>x.id===validationForm.id)?.catalogActivityId||'Belum dipetakan'}/></label><label>Type<select value={validationForm.type} onChange={e=>setValidationForm({...validationForm,type:e.target.value})}>{typeOptions.map(option=><option key={option} value={option}>{option}</option>)}</select><small>Tambah Type di Master Resource.</small></label><label>Activity Category<select value={validationForm.activityCategory} onChange={e=>setValidationForm({...validationForm,activityCategory:e.target.value})}>{categoryOptions.map(option=><option key={option} value={option}>{option}</option>)}</select><small>Kelola kategori di Master Resource.</small></label><label>Scope<select value={validationForm.companyScope} onChange={e=>setValidationForm({...validationForm,companyScope:e.target.value})}>{scopeOptions.map(option=><option key={option} value={option}>{option}</option>)}</select></label></div><div className="mam-form-actions"><button type="button" className="mam-btn-primary" disabled={busy} onClick={()=>void saveValidation()}>{validationForm.id?'Simpan Perubahan':'Tambah Activity'}</button><span className="mam-comp-footer-note">SPRAY/FERTILIZER tanpa komposisi menjadi INACTIVE.</span></div></div>
      <div className="panel mam-table-panel">
        <div className="mam-table-head"><h3>Daftar Validasi ({filteredActivities.length})</h3><input className="mam-table-search" type="search" aria-label="Cari List Validasi" value={tableSearch} onChange={e=>setTableSearch(e.target.value)} placeholder="Cari kode, deskripsi, activity, CoA…"/></div>
        <div className="table-wrap"><table><thead><tr><th>Code</th><th>Deskripsi</th><th>Activity</th><th>CoA</th><th>Type</th><th>Category</th><th>Scope</th><th>Status</th><th>Aksi</th></tr></thead><tbody>{busy&&!activities.length?<TableSkeletonRows columns={9} rows={5}/>:activityPager.visibleRows.map(row=><tr key={row.id}><td>{row.activityCode}</td><td><strong>{row.description}</strong></td><td>{row.activity}</td><td>{row.coaCode||catalog.find(x=>normalize(x.name)===normalize(row.activity))?.coaCode||'-'}</td><td>{row.type}</td><td>{row.activityCategory}</td><td>{row.companyScope}</td><td><span className={'mam-status-pill '+(row.active?'is-active':'is-inactive')}>{row.active?'ACTIVE':'INACTIVE'}</span></td><td><div className="row-actions"><button type="button" onClick={()=>editValidation(row)}>Edit</button><button type="button" onClick={()=>editComposition(row)}>Komposisi</button><button type="button" disabled={user.role!=='owner'} onClick={()=>void deleteValidation(row)}>Hapus</button></div></td></tr>)}</tbody></table></div>
        <TablePaginationFooter visibleCount={activityPager.visibleCount} totalCount={activityPager.totalCount} hasMore={activityPager.hasMore} loading={busy&&!activities.length} onLoadMore={activityPager.loadMore} itemLabel="activity"/>
      </div>
    </>}

    {view==='COMPOSITION'&&<>
      <div className="panel mam-comp-panel">
        <div className="mam-comp-picker-row">
          <label className="mam-comp-picker-field">Pilih Activity<select value={selectedActivityId} onChange={e=>selectActivity(e.target.value)}><option value="">Pilih Activity…</option>{activities.map(row=><option key={row.id} value={row.id}>{row.activityCode} — {row.description} ({row.active?'ACTIVE':'INACTIVE'})</option>)}</select></label>
          {selectedActivity&&<div className="mam-comp-picker-actions">
            <span className={'mam-status-pill '+(selectedActivity.active?'is-active':'is-inactive')}>{selectedActivity.active?'ACTIVE':'INACTIVE'}</span>
            <span className="mam-comp-count-pill">{components.length} bahan</span>
            <button type="button" className="mam-btn-secondary" disabled={busy} onClick={addComponent}>+ Tambah Bahan</button>
            <button type="button" className="mam-btn-primary" disabled={busy} onClick={()=>void saveComposition()}>Simpan Komposisi</button>
          </div>}
        </div>
        {selectedActivity&&<>
          {components.length>0?<div className="mam-comp-list">
            {components.map((component,index)=><div key={index} className="mam-comp-row">
              <span className="mam-comp-index" title={`Bahan ${index+1}`}>#{index+1}</span>
              <label>Bahan Aktif<select value={component.activeIngredient} onChange={e=>{const ingredient=e.target.value;updateComponent(index,{activeIngredient:ingredient,unit:ingredientUnit.get(normalize(ingredient))||''})}}><option value="">Pilih Bahan Aktif…</option>{ingredientOptions.map(option=><option key={option} value={option}>{option}</option>)}</select></label>
              <label>Dosis / Ha<input type="number" min="0" step="any" value={component.dosePerHa||''} onChange={e=>updateComponent(index,{dosePerHa:Number(e.target.value)})} placeholder="0"/></label>
              <label>Satuan<input value={component.unit} onChange={e=>updateComponent(index,{unit:e.target.value})} placeholder="Liter / Kg"/></label>
              <button type="button" className="mam-comp-remove-btn" aria-label={`Hapus Bahan ${index+1}`} title="Hapus Bahan Ini" onClick={()=>removeComponent(index)}>×</button>
            </div>)}
          </div>:<div className="mam-comp-empty">Belum ada komposisi. Jika disimpan kosong, Activity tipe SPRAY/FERTILIZER menjadi INACTIVE.</div>}
          <div className="mam-comp-footer">
            <span className="mam-comp-footer-note">Activity lain boleh memakai Bahan Aktif &amp; dosis yang sama.</span>
            <div className="mam-form-actions">
              <button type="button" className="mam-btn-secondary" disabled={busy} onClick={addComponent}>+ Tambah Bahan</button>
              <button type="button" className="mam-btn-primary" disabled={busy} onClick={()=>void saveComposition()}>Simpan Komposisi</button>
            </div>
          </div>
        </>}
      </div>
      <div className="panel mam-table-panel">
        <div className="mam-table-head"><h3>Daftar Komposisi Activity ({filteredActivities.length})</h3><input className="mam-table-search" type="search" aria-label="Cari Komposisi Activity" value={tableSearch} onChange={e=>setTableSearch(e.target.value)} placeholder="Cari kode, deskripsi, atau activity…"/></div>
        <div className="table-wrap"><table><thead><tr><th>Activity</th><th>Status</th><th>Komposisi</th><th>Aksi</th></tr></thead><tbody>{busy&&!activities.length?<TableSkeletonRows columns={4} rows={5}/>:activityPager.visibleRows.map(row=><tr key={row.id}><td><strong>{row.description}</strong><div className="muted">{row.activityCode}</div></td><td><span className={'mam-status-pill '+(row.active?'is-active':'is-inactive')}>{row.active?'ACTIVE':'INACTIVE'}</span></td><td>{row.components.length?row.components.map((component,index)=><div key={index}>{index+1}. {component.activeIngredient} — {formatDose(component.dosePerHa)} {component.unit}/Ha</div>):'-'}</td><td><div className="row-actions"><button type="button" onClick={()=>editComposition(row)}>Edit Komposisi</button></div></td></tr>)}</tbody></table></div>
        <TablePaginationFooter visibleCount={activityPager.visibleCount} totalCount={activityPager.totalCount} hasMore={activityPager.hasMore} loading={busy&&!activities.length} onLoadMore={activityPager.loadMore} itemLabel="komposisi activity"/>
      </div>
    </>}

    {view==='MATERIAL'&&<>
      <MasterMaterialImportExportPanel user={user} onImported={()=>load('Master Bahan diperbarui dari file terpisah.')} />
      <div className="panel mam-form-panel"><div className="mam-form-head"><h3>{materialForm.id?'Edit Master Bahan':'Tambah Master Bahan'}</h3>{materialForm.id&&<button type="button" className="mam-btn-secondary" onClick={resetMaterial}>Batal Edit</button>}</div><div className="mam-form-grid"><label>Material<input value={materialForm.materialName} onChange={e=>setMaterialForm({...materialForm,materialName:e.target.value})} placeholder="Nama produk/material"/></label><label>Bahan Aktif / Komposisi Utama<input value={materialForm.activeIngredient} onChange={e=>setMaterialForm({...materialForm,activeIngredient:e.target.value})}/></label><label>Satuan<input value={materialForm.unit} onChange={e=>setMaterialForm({...materialForm,unit:e.target.value})} placeholder="Liter / Kg"/></label><label>Kategori<select value={materialForm.category} onChange={e=>setMaterialForm({...materialForm,category:e.target.value})}>{categoryOptions.map(option=><option key={option} value={option}>{option}</option>)}</select></label><label>Status<select value={materialForm.active?'ACTIVE':'INACTIVE'} onChange={e=>setMaterialForm({...materialForm,active:e.target.value==='ACTIVE'})}><option value="ACTIVE">ACTIVE</option><option value="INACTIVE">INACTIVE</option></select></label></div><div className="mam-form-actions"><button type="button" className="mam-btn-primary" disabled={busy} onClick={()=>void saveMaterial()}>{materialForm.id?'Simpan Perubahan':'Tambah Bahan'}</button><span className="mam-comp-footer-note">Nama Material ACTIVE unik; Bahan Aktif boleh sama untuk beberapa produk.</span></div></div>
      <div className="panel mam-table-panel">
        <div className="mam-table-head"><h3>Daftar Master Bahan ({filteredMaterials.length})</h3><input className="mam-table-search" type="search" aria-label="Cari Master Bahan" value={tableSearch} onChange={e=>setTableSearch(e.target.value)} placeholder="Cari nama material, bahan aktif, kategori…"/></div>
        <div className="table-wrap"><table><thead><tr><th>Material</th><th>Bahan Aktif</th><th>Satuan</th><th>Kategori</th><th>Status</th><th>Aksi</th></tr></thead><tbody>{busy&&!materials.length?<TableSkeletonRows columns={6} rows={5}/>:materialPager.visibleRows.map(row=><tr key={row.id}><td><strong>{row.materialName}</strong></td><td>{row.activeIngredient}</td><td>{row.unit}</td><td>{row.category}</td><td><span className={'mam-status-pill '+(row.active?'is-active':'is-inactive')}>{row.active?'ACTIVE':'INACTIVE'}</span></td><td><div className="row-actions"><button type="button" onClick={()=>editMaterial(row)}>Edit</button><button type="button" disabled={user.role!=='owner'} onClick={()=>void deleteMaterial(row)}>Hapus</button></div></td></tr>)}</tbody></table></div>
        <TablePaginationFooter visibleCount={materialPager.visibleCount} totalCount={materialPager.totalCount} hasMore={materialPager.hasMore} loading={busy&&!materials.length} onLoadMore={materialPager.loadMore} itemLabel="bahan"/>
      </div>
    </>}
  </section>
}
