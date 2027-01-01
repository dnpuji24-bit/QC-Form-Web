import {collection,doc,getDocFromServer,getDocsFromServer,query,where,limit,runTransaction,setDoc,serverTimestamp,writeBatch} from 'firebase/firestore'
import {firebaseAuth,firestoreDb} from './firebase'
import {readApprovedFirebaseSession} from './qcFirebaseSession'
import {canViewAccess,canEditAccess} from './accessControl'
import {canSyncVerifiedNativeUid} from './nativeOfflineRuntime'
import {buildBkmCandidates,type BkmCandidate,type BkmSource} from './bkmAggregation.mjs'
import {bkmValidQuantity,type BkmActivity,type BkmPaddock} from './bkmRealization.mjs'
import {bkmOperationRows,bkmOperationIncomplete,operationFieldLimits,type BkmOperationFields} from './bkmOperation'
import {buildBkmActualPlan,ensureBkmRowKeys,extractBkmDateScope,mergeScopedBkmSources,normalizeBkmDateRange,resolveBkmInputterAccount,sortBkmRecapsForList} from './bkmActualSync.mjs'
import {normalizeBkmPdfLayout,type BkmPdfLayoutConfig} from './bkmPdfLayout.mjs'
import {hasMaterial} from './bkmMaterial'
import {getUserProfileDoc,type FirestoreUserProfile} from './userRepository'
import {clearMasterDataCache,getCachedMasterCollection} from './masterDataCache'
export type BkmInputRow={rowKey?:string;filterWo:string;candidate:BkmCandidate|null;bkm:string;shift?:string;note:string;extra?:string[];activityFilter?:string;hiOverride?:number|null;hiManual?:boolean;hkOverride?:number|null;operationFields?:Partial<BkmOperationFields>}
export type BkmMaterialEntry={pid:string;code:string;name:string;unit:string;hi:number|null;shi:number|null;wo:string;bkm:string;note:string;extra:string[]}
export type BkmTotalInput={uom:string;hiOverride:number|null}
export type BkmActualSyncSummary={syncedAt:string;syncedBy:string;syncedCount:number;syncedActualIds:string[];revision:number}
export type BkmDocument={id:string;revision:number;date:string;company:string;division:string;number:string;sheetTitle?:string;rows:BkmInputRow[];operationColumns?:string[];materialEntries?:BkmMaterialEntry[];materialColumns?:string[];operationTotal?:BkmTotalInput;actualSync?:BkmActualSyncSummary;ownerUid?:string;inputtedByLabel?:string;inputtedByUsername?:string;inputtedByRole?:string}
export type BkmFormatConfig={schemaVersion:1;sheetTitle:string;operationColumns:string[];materialColumns:string[];pdfLayout:BkmPdfLayoutConfig;updatedBy?:string}
const COLLECTION='foreman_work_recaps'
const FORMAT_COLLECTION='foreman_work_recap_formats'
const FORMAT_DOC_ID='default'
const MASTER_CACHE_TTL_MS=30*60*1000
type BkmMasterCacheEntry={
 loadedAtMs:number
 paddocks:BkmSource[]
 materials:BkmSource[]
 masterActivities:BkmActivity[]
 masterPaddocks:BkmPaddock[]
 masterMaterials:Array<{code:string;name:string;unit:string}>
}
const bkmMasterCache=new Map<string,BkmMasterCacheEntry>()
const bkmMasterInFlight=new Map<string,Promise<BkmMasterCacheEntry>>()
export function clearBkmMasterCache(){
 bkmMasterCache.clear()
 bkmMasterInFlight.clear()
 clearMasterDataCache(['master_paddocks','master_materials','master_activity_catalog'])
}
async function loadBkmMasterData(
 db:NonNullable<typeof firestoreDb>,
 assertUid:()=>void,
 forceRefresh=false,
):Promise<BkmMasterCacheEntry>{
 const key=db.app?.options?.projectId||'default'
 const cached=bkmMasterCache.get(key)
 if(!forceRefresh&&cached&&(Date.now()-cached.loadedAtMs)<MASTER_CACHE_TTL_MS)return cached
 const existing=bkmMasterInFlight.get(key)
 if(!forceRefresh&&existing)return existing
 const promise=(async():Promise<BkmMasterCacheEntry>=>{
  const [paddockDocs,materialDocs,activityDocs]=await Promise.all([
   getCachedMasterCollection('master_paddocks',{db,forceRefresh}),
   getCachedMasterCollection('master_materials',{db,forceRefresh}),
   getCachedMasterCollection('master_activity_catalog',{db,forceRefresh}),
  ])
  assertUid()
  const materials=materialDocs.map(d=>({...d.data,id:d.id}) as BkmSource)
  const paddocks=paddockDocs.map(d=>({...d.data,id:d.id}) as BkmSource)
  const masterActivities:BkmActivity[]=activityDocs
   .map(d=>({...d.data,id:d.id}) as BkmSource)
   .filter(d=>d.active!==false&&text(d.operationCode)&&text(d.name||d.description))
   .map(d=>({id:d.id,operationCode:text(d.operationCode),description:text(d.name||d.description),uom:'Ha'}))
  const masterPaddocks:BkmPaddock[]=paddocks
   .filter(d=>d.active!==false&&text(d.pid)&&text(d.companyCode))
   .map(d=>({pid:text(d.pid).toUpperCase(),company:text(d.companyCode).toUpperCase(),farm:text(d.farm),area:d.areaPlantedHa!=null&&Number.isFinite(Number(d.areaPlantedHa))?Number(d.areaPlantedHa):null}))
  const masterMaterials=materials
   .filter(m=>m.active!==false)
   .map(m=>({code:text(m.materialCode||m.materialNumber||m.noMaterial),name:text(m.materialName),unit:text(m.unit)}))
   .filter(m=>m.name)
  const entry:BkmMasterCacheEntry={loadedAtMs:Date.now(),paddocks,materials,masterActivities,masterPaddocks,masterMaterials}
  bkmMasterCache.set(key,entry)
  return entry
 })().finally(()=>{bkmMasterInFlight.delete(key)})
 bkmMasterInFlight.set(key,promise)
 return promise
}
const text=(v:unknown)=>String(v??'').trim()
const unique=(v:string[])=>[...new Set(v.filter(Boolean))]
const chunks=<T>(v:T[],size=25)=>Array.from({length:Math.ceil(v.length/size)},(_,i)=>v.slice(i*size,(i+1)*size))
function assertDate(date:string){if(!/^\d{4}-\d{2}-\d{2}$/.test(date))throw Error('Tanggal tidak valid.')}
function stripUndefinedDeep<T>(value:T):T{
 if(Array.isArray(value))return value.map(item=>stripUndefinedDeep(item)) as unknown as T
 if(value&&typeof value==='object'){
  const out:Record<string,unknown>={}
  for(const [k,v] of Object.entries(value as Record<string,unknown>)){
   if(v!==undefined)out[k]=stripUndefinedDeep(v)
  }
  return out as T
 }
 return value
}
async function context(edit=false){
 const auth=firebaseAuth,db=firestoreDb
 if(!auth?.currentUser||!db||!navigator.onLine||!canSyncVerifiedNativeUid(auth.currentUser.uid))throw Error('Sambungkan internet dan verifikasi sesi sebelum membaca atau menyimpan data BKM.')
 const uid=auth.currentUser.uid,user=await readApprovedFirebaseSession()
 if(auth.currentUser?.uid!==uid||user.firebaseUid!==uid)throw Error('Akun berubah.')
 if(!canViewAccess(user,'data_plan_actual')||(edit&&!canEditAccess(user,'data_plan_actual')))throw Error('Hak akses Actual Plan diperlukan.')
 return {db,uid,user,assertUid:()=>{if(auth.currentUser?.uid!==uid||!canSyncVerifiedNativeUid(uid))throw Error('Sesi berubah; ulangi setelah verifikasi online.')}}
}
function validateColumns(columns:string[],label:string){
 if(columns.length>8||columns.some(c=>typeof c!=='string'||!c.trim()||c.length>60)||new Set(columns.map(c=>c.trim().toLowerCase())).size!==columns.length){
  throw Error(`Nama kolom tambahan ${label} tidak valid (maks. 8 kolom, unik, maks. 60 karakter).`)
 }
}
export async function loadBkmCandidates(date:string,excludeBkmDocId='',options?:{forceRefreshMaster?:boolean}){
 assertDate(date)
 const {db,assertUid}=await context()
 const source=async(name:string,field:string,value:string)=>{
  const snap=await getDocsFromServer(query(collection(db,name),where(field,'==',value)))
  assertUid()
  return snap.docs.map(d=>({...d.data(),id:d.id}) as BkmSource)
 }
 const byValues=async(name:string,field:string,values:string[])=>{
  const cleanValues=unique(values)
  if(!cleanValues.length)return [] as BkmSource[]
  const groups=await Promise.all(chunks(cleanValues).map(async group=>{
   const snap=await getDocsFromServer(query(collection(db,name),where(field,'in',group)))
   assertUid()
   return snap.docs.map(d=>({...d.data(),id:d.id}) as BkmSource)
  }))
  const out=groups.flat()
  return [...new Map(out.map(r=>[r.id,r])).values()]
 }
 // Stage 1: Load target date Daily/Actual records and session-cached Master Data in parallel.
 const [daily,actual,masterCache]=await Promise.all([
  source('daily_plans','date',date),
  source('daily_reports','date',date),
  loadBkmMasterData(db,assertUid,Boolean(options?.forceRefreshMaster)),
 ])
 const {lines,activeWos,activePids}=extractBkmDateScope({daily,actual})
 // Stage 2: Load only records scoped to the chosen date and its active Monthly Plan lines, WOs, and Paddocks.
 const [history,monthly,withdrawalsToday,withdrawalsByWo,withdrawalsByPid,bkmActualsByWo]=await Promise.all([
  byValues('daily_reports','monthlyPlanLineId',lines),
  byValues('monthly_plans','planLineId',lines),
  source('material_withdrawals','tanggal',date),
  byValues('material_withdrawals','nomorWo',activeWos),
  byValues('material_withdrawals','kodePaddock',activePids),
  byValues('daily_reports','woNumber',activeWos),
 ])
 // Stage 3: Parallel fallback for legacy monthly_plans doc IDs and any extra WOs introduced only on monthly_plans.
 const missingMonthlyIds=lines.filter(id=>!id.includes('/')&&!monthly.some(m=>text(m.planLineId||m.planCode||m.id)===id))
 if(missingMonthlyIds.length){
  const legacySnaps=await Promise.all(missingMonthlyIds.map(id=>getDocFromServer(doc(db,'monthly_plans',id))))
  assertUid()
  for(const snap of legacySnaps){
   if(snap.exists())monthly.push({...snap.data(),id:snap.id} as BkmSource)
  }
 }
 const coveredWos=new Set(activeWos)
 const extraWos=unique(monthly.flatMap(m=>{
  const wo=text(m.woNumber)
  return wo?[wo,wo.toUpperCase()]:[]
 })).filter(wo=>!coveredWos.has(wo))
 let extraWithdrawalsByWo:BkmSource[]=[]
 let extraBkmActualsByWo:BkmSource[]=[]
 if(extraWos.length){
  [extraWithdrawalsByWo,extraBkmActualsByWo]=await Promise.all([
   byValues('material_withdrawals','nomorWo',extraWos),
   byValues('daily_reports','woNumber',extraWos),
  ])
 }
 assertUid()
 const {withdrawals,bkmActuals}=mergeScopedBkmSources({
  date,
  actual,
  history,
  bkmActualsByWo:[...bkmActualsByWo,...extraBkmActualsByWo],
  withdrawalsToday,
  withdrawalsByWo:[...withdrawalsByWo,...extraWithdrawalsByWo],
  withdrawalsByPid,
 })
 const {paddocks,materials,masterActivities,masterPaddocks,masterMaterials}=masterCache
 return {
  masterActivities,
  masterPaddocks,
  masterMaterials,
  withdrawals,
  bkmActuals,
  candidates:buildBkmCandidates({date,daily,actual,history,monthly,paddocks,materials,withdrawals,bkmActuals,excludeBkmDocId}),
  sourceCount:daily.length+actual.length,
  loadedAt:new Date().toISOString(),
 }
}
export async function listBkm(dateFrom:string,dateTo?:string):Promise<BkmDocument[]>{
 const range=normalizeBkmDateRange(dateFrom,dateTo??dateFrom)
 if(!range.valid)throw Error(range.error)
 const {from,to}=range
 const {db,uid,user,assertUid}=await context()
 const base=collection(db,COLLECTION)
 const sameDay=from===to
 const q=sameDay
  ?query(base,where('date','==',from),limit(300))
  :query(base,where('date','>=',from),where('date','<=',to),limit(500))
 const snap=await getDocsFromServer(q)
 assertUid()
 const docs=snap.docs
 const profileMap=new Map<string,FirestoreUserProfile|null>()
 profileMap.set(uid,{fullName:user.fullName,username:user.username,email:user.email,role:user.role})
 if(user.role==='owner'){
  const missingUids=unique(docs.map(d=>text(d.data().ownerUid))).filter(id=>!profileMap.has(id))
  await Promise.all(missingUids.map(async ownerId=>{
   try{
    const pSnap=await getUserProfileDoc(ownerId,{db})
    profileMap.set(ownerId,pSnap.exists()?pSnap.data() as FirestoreUserProfile:null)
   }catch{
    profileMap.set(ownerId,null)
   }
  }))
  assertUid()
 }
 const mapped:BkmDocument[]=docs.map(d=>{
  const v=d.data()
  const ownerUid=text(v.ownerUid)
  const actualSync=v.actualSync&&typeof v.actualSync==='object'?v.actualSync as BkmActualSyncSummary:undefined
  const storedProfile:FirestoreUserProfile|null=(text(v.inputtedBy)||text(v.inputtedByUsername)||text(v.inputtedByRole))
   ?{
     fullName:text(v.inputtedBy)||undefined,
     username:text(v.inputtedByUsername)||undefined,
     role:text(v.inputtedByRole)||undefined,
    }
   :null
  const account=resolveBkmInputterAccount({
   ownerUid,
   profile:profileMap.get(ownerUid)||storedProfile,
   fallbackUsername:actualSync?.syncedBy,
  })
  return {
   id:d.id,
   revision:Number(v.revision),
   date:text(v.date),
   company:text(v.company),
   division:text(v.division),
   number:text(v.number),
   sheetTitle:text(v.sheetTitle)||undefined,
   rows:v.rows as BkmInputRow[],
   operationColumns:Array.isArray(v.operationColumns)?v.operationColumns as string[]:undefined,
   materialEntries:Array.isArray(v.materialEntries)?v.materialEntries as BkmMaterialEntry[]:undefined,
   materialColumns:Array.isArray(v.materialColumns)?v.materialColumns as string[]:undefined,
   operationTotal:v.operationTotal as BkmTotalInput|undefined,
   actualSync,
   ownerUid:ownerUid||undefined,
   inputtedByLabel:account.label,
   inputtedByUsername:account.username||undefined,
   inputtedByRole:account.role||undefined,
  }
 })
 return sortBkmRecapsForList(mapped)
}
export async function saveBkm(input:BkmDocument){
 assertDate(input.date)
 const {db,uid,user,assertUid}=await context(true)
 const operationColumns=(input.operationColumns||[]).map(c=>c.trim())
 validateColumns(operationColumns,'Operation')
 if(input.rows.some(row=>row.operationFields&&Object.entries(row.operationFields).some(([field,value])=>
  !Object.hasOwn(operationFieldLimits,field)||typeof value!=='string'||value.length>operationFieldLimits[field as keyof BkmOperationFields])))throw Error('Isian kolom Operation tidak valid.')
 if(input.rows.some(row=>bkmOperationIncomplete(row,input.company)))throw Error('Lengkapi Desc dan Paddock pada setiap baris Operation yang diisi.')
 const rawRows=ensureBkmRowKeys(input.rows).map(row=>({
  ...row,
  shift:typeof row.shift==='string'?row.shift.slice(0,16):'',
  ...(operationColumns.length?{extra:operationColumns.map((_,j)=>String(row.extra?.[j]??'').slice(0,800))}:{}),
 }))
 if(rawRows.some(row=>Array.isArray(row.extra)&&row.extra.some(v=>typeof v!=='string'||v.length>800)))throw Error('Isian kolom tambahan Operation terlalu panjang.')
 const rows=stripUndefinedDeep(rawRows)
 const operations=bkmOperationRows(rows,input.company).flatMap(row=>row.candidate?[row.candidate]:[])
 if(!input.company.trim()||!input.division.trim()||!operations.length||rows.length>100)throw Error('PT, Divisi dan 1–100 pekerjaan diperlukan.')
 if(operations.some(candidate=>candidate.conflict||candidate.company!==input.company.toUpperCase()))throw Error('Periksa konflik Actual dan PT sebelum menyimpan.')
 const actualIds=operations.flatMap(candidate=>candidate.actualIds)
 if(new Set(actualIds).size!==actualIds.length)throw Error('Record Actual yang sama tidak boleh masuk lebih dari sekali.')
 if(rows.some(r=>!bkmValidQuantity(r.hiOverride)||!bkmValidQuantity(r.hkOverride)||(r.hiManual!==undefined&&typeof r.hiManual!=='boolean')))throw Error('HI dan HK harus berupa angka tidak negatif.')
 const materialColumns=(input.materialColumns||[]).map(c=>c.trim()),materialEntries=input.materialEntries
 validateColumns(materialColumns,'Material')
 if(materialEntries&&(materialEntries.length>100||materialEntries.some(m=>
  !bkmValidQuantity(m.hi)||!bkmValidQuantity(m.shi)||!Array.isArray(m.extra)||m.extra.length!==materialColumns.length||
  m.extra.some(v=>typeof v!=='string'||v.length>800)||(hasMaterial(m)&&(!m.pid.trim()||!m.name.trim()||!m.unit.trim()))
 )))throw Error('Periksa paddock, nama, satuan dan kuantitas Material.')
 const operationTotal=input.operationTotal
 if(operationTotal&&(!operationTotal.uom.trim()||operationTotal.uom.length>operationFieldLimits.uom||
  !bkmValidQuantity(operationTotal.hiOverride)))throw Error('Periksa satuan dan angka Total HI.')
 const actorInputtedBy=text(user.fullName||user.username||user.email).slice(0,120)
 const actorInputtedByUsername=text(user.username).slice(0,120)
 const actorInputtedByRole=text(user.role).slice(0,60)
 const actorInputterFields={
  ...(actorInputtedBy?{inputtedBy:actorInputtedBy}:{}),
  ...(actorInputtedByUsername?{inputtedByUsername:actorInputtedByUsername}:{}),
  ...(actorInputtedByRole?{inputtedByRole:actorInputtedByRole}:{}),
 }
 const sheetTitle=text(input.sheetTitle).slice(0,120)
 const reportFields={
  ...(operationColumns.length?{operationColumns}:{}),
  ...(materialEntries!==undefined||materialColumns.length?{materialEntries:stripUndefinedDeep(materialEntries||[]),materialColumns}:{}),
  ...(operationTotal?{operationTotal}:{}),
  ...(sheetTitle?{sheetTitle}:{}),
  ...(input.actualSync?{actualSync:input.actualSync}:{}),
 }
 const id=input.id||crypto.randomUUID(),ref=doc(db,COLLECTION,id)
 // For a new UUID, do not read a non-existent owner-scoped document.
 // Rules reject any collision because revision 1 cannot update existing data.
 if(!input.id){
  assertUid()
  await setDoc(ref,{schemaVersion:1,ownerUid:uid,revision:1,date:input.date,company:input.company.toUpperCase(),division:input.division,number:input.number,rows,...reportFields,...actorInputterFields,updatedAt:serverTimestamp(),createdAt:serverTimestamp()})
  assertUid()
  const account=resolveBkmInputterAccount({ownerUid:uid,profile:{fullName:user.fullName,username:user.username,email:user.email,role:user.role}})
  return {id,revision:1,rows,ownerUid:uid,inputtedByLabel:account.label,inputtedByUsername:account.username||undefined,inputtedByRole:account.role||undefined}
 }
 const savedMeta=await runTransaction(db,async tx=>{
  assertUid()
  const prev=await tx.get(ref)
  if(prev.exists()&&(prev.data().ownerUid!==uid&&user.role!=='owner'||prev.data().revision!==input.revision))throw Error('Dokumen telah berubah atau bukan milik akun ini. Muat ulang Data Rekap.')
  if(!prev.exists()&&input.id)throw Error('Dokumen tidak ditemukan.')
  const prevData=prev.exists()?prev.data():null
  const ownerUid=prevData?text(prevData.ownerUid):uid
  const revision=(prevData?Number(prevData.revision):0)+1
  const prevInputtedBy=prevData?text(prevData.inputtedBy).slice(0,120):''
  const prevInputtedByUsername=prevData?text(prevData.inputtedByUsername).slice(0,120):''
  const prevInputtedByRole=prevData?text(prevData.inputtedByRole).slice(0,60):''
  const hasPrevInputter=Boolean(prevInputtedBy||prevInputtedByUsername||prevInputtedByRole)
  const inputterFields=hasPrevInputter
   ?{
     ...(prevInputtedBy?{inputtedBy:prevInputtedBy}:{}),
     ...(prevInputtedByUsername?{inputtedByUsername:prevInputtedByUsername}:{}),
     ...(prevInputtedByRole?{inputtedByRole:prevInputtedByRole}:{}),
    }
   :(ownerUid===uid?actorInputterFields:{})
  const value={schemaVersion:1,ownerUid,revision,date:input.date,company:input.company.toUpperCase(),division:input.division,number:input.number,rows,...reportFields,...inputterFields,updatedAt:serverTimestamp(),createdAt:prevData?prevData.createdAt:serverTimestamp()}
  tx.set(ref,value)
  return {revision,ownerUid,inputterFields}
 })
 assertUid()
 return {
  id,
  revision:savedMeta.revision,
  rows,
  ownerUid:savedMeta.ownerUid||undefined,
  ...(savedMeta.ownerUid===uid&&!input.inputtedByLabel
   ?(() => {
     const account=resolveBkmInputterAccount({ownerUid:uid,profile:{fullName:user.fullName,username:user.username,email:user.email,role:user.role}})
     return {inputtedByLabel:account.label,inputtedByUsername:account.username||undefined,inputtedByRole:account.role||undefined}
    })()
   :{}),
 }
}

export async function loadBkmFormat():Promise<BkmFormatConfig|null>{
 const {db,assertUid}=await context()
 const snap=await getDocFromServer(doc(db,FORMAT_COLLECTION,FORMAT_DOC_ID))
 assertUid()
 if(!snap.exists())return null
 const data=snap.data()
 return {
  schemaVersion:1,
  sheetTitle:text(data.sheetTitle)||'REKAP BUKU KERJA MANDOR',
  operationColumns:Array.isArray(data.operationColumns)?data.operationColumns.map(text).filter(Boolean).slice(0,8):[],
  materialColumns:Array.isArray(data.materialColumns)?data.materialColumns.map(text).filter(Boolean).slice(0,8):[],
  pdfLayout:normalizeBkmPdfLayout(data.pdfLayout),
  updatedBy:text(data.updatedBy),
 }
}

export async function saveBkmFormat(config:{sheetTitle:string;operationColumns:string[];materialColumns:string[];pdfLayout:BkmPdfLayoutConfig}){
 const {db,user,assertUid}=await context(true)
 const operationColumns=config.operationColumns.map(c=>c.trim()).filter(Boolean)
 const materialColumns=config.materialColumns.map(c=>c.trim()).filter(Boolean)
 validateColumns(operationColumns,'Operation')
 validateColumns(materialColumns,'Material')
 const payload={
  schemaVersion:1,
  sheetTitle:(text(config.sheetTitle)||'REKAP BUKU KERJA MANDOR').slice(0,120),
  operationColumns,
  materialColumns,
  pdfLayout:normalizeBkmPdfLayout(config.pdfLayout),
  updatedBy:text(user.username||user.fullName||user.email).slice(0,120),
  updatedAt:serverTimestamp(),
 }
 assertUid()
 await setDoc(doc(db,FORMAT_COLLECTION,FORMAT_DOC_ID),payload)
 assertUid()
 return payload
}

export async function syncBkmToActualPlan(input:BkmDocument){
 assertDate(input.date)
 const {db,uid,user,assertUid}=await context(true)
 const username=text(user.username||user.fullName||user.email||uid)
 const saved=await saveBkm(input)
 const existingSnap=await getDocsFromServer(query(collection(db,'daily_reports'),where('bkmDocId','==',saved.id)))
 assertUid()
 const existingAllIds=new Set(existingSnap.docs.map(d=>d.id))
 const existingActiveIds=existingSnap.docs.filter(d=>d.data().deleted!==true).map(d=>d.id)
 const resolved=bkmOperationRows(saved.rows,input.company)
 const plan=buildBkmActualPlan({
  bkmDocId:saved.id,
  revision:saved.revision+1,
  date:input.date,
  company:input.company,
  number:input.number,
  resolvedRows:resolved,
  materialEntries:input.materialEntries||[],
  username,
  existingSyncedIds:existingActiveIds,
 })
 if(!plan.entries.length&&!plan.toSoftDelete.length){
  return {
   id:saved.id,
   revision:saved.revision,
   rows:saved.rows,
   actualSync:input.actualSync,
   created:0,
   updated:0,
   removed:0,
   skipped:plan.skipped,
  }
 }
 type WriteOp=(batch:ReturnType<typeof writeBatch>)=>void
 const ops:WriteOp[]=[]
 for(const entry of plan.entries){
  const target=doc(db,'daily_reports',entry.docId)
  const existedBefore=existingAllIds.has(entry.docId)
  ops.push(batch=>batch.set(target,{
   ...entry.payload,
   ...(existedBefore?{}:{createdAt:serverTimestamp(),createdBy:username}),
   updatedAt:serverTimestamp(),
   updatedBy:username,
  },{merge:true}))
 }
 for(const delId of plan.toSoftDelete){
  const target=doc(db,'daily_reports',delId)
  ops.push(batch=>batch.set(target,{
   deleted:true,
   deletedBy:username,
   deletedAt:serverTimestamp(),
   deleteReason:'Dihapus atau HI dikosongkan pada Rekap BKM',
   sourceOrigin:'BKM',
   lastModifiedSource:'BKM',
   bkmDocId:saved.id,
   updatedAt:serverTimestamp(),
   updatedBy:username,
  },{merge:true}))
 }
 for(const part of chunks(ops,400)){
  assertUid()
  const batch=writeBatch(db)
  part.forEach(fn=>fn(batch))
  await batch.commit()
  assertUid()
 }
 const actualSync:BkmActualSyncSummary={
  syncedAt:new Date().toISOString(),
  syncedBy:username,
  syncedCount:plan.activeIds.length,
  syncedActualIds:plan.activeIds,
  revision:saved.revision+1,
 }
 const finalSaved=await saveBkm({
  ...input,
  id:saved.id,
  revision:saved.revision,
  rows:saved.rows,
  actualSync,
 })
 return {
  id:finalSaved.id,
  revision:finalSaved.revision,
  rows:finalSaved.rows,
  actualSync,
  created:plan.toCreate.length,
  updated:plan.toUpdate.length,
  removed:plan.toSoftDelete.length,
  skipped:plan.skipped,
 }
}
