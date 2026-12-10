/** Parses the original Upkeep & Manuring ODS structure without inventing HR IDs
 * or equating implement capacity/QTY with a count of physical units.
 * No source rows are committed into the app bundle.
 */
import { normalizeEmployeeNik, validateAndNormalizeEmployeeRecord } from './excelExchangeCore.mjs'

export type ImportKind='employee'|'unit'
export type EmployeeImportMode='add_only'|'update_existing'
export type ExistingEmployeeRecord={
  id:string;employeeId:string;fullName:string;jobTitle:string;
  supervisorEmployeeId:string;supervisorName:string;
  unitCode?:string;front?:string;shift?:string;reserveStatus?:string
}
export type EmployeeImportCandidateInput={
  rowNumber?:number
  employeeId?:unknown;fullName?:unknown;jobTitle?:unknown;
  supervisorEmployeeId?:unknown;supervisorName?:unknown;
  unitCode?:unknown;front?:unknown;frontRaw?:unknown;
  shift?:unknown;shiftRaw?:unknown;reserveStatus?:unknown;
  joinDate?:string;implement?:string;remarks?:string;
  workGroup?:string;equipmentType?:string
}
export type EmployeeImportRejectedItem={
  rowNumber:number;nik:string;fullName:string;reason:string
}
export type PlannedEmployeeWrite={
  docId:string;rowNumber:number;isNew:boolean;
  employeeId:string;fullName:string;jobTitle:string;
  supervisorEmployeeId:string;supervisorName:string;
  unitCode:string;front:string;frontRaw:string;shift:string;shiftRaw:string;
  reserveStatus:string;joinDate:string;implement:string;remarks:string;
  workGroup:string;equipmentType:string;incomplete:boolean;needsReview:boolean;warnings:string[]
}
export type EmployeeImportPlan={
  mode:EmployeeImportMode;totalRead:number;
  toWrite:PlannedEmployeeWrite[];
  rejected:EmployeeImportRejectedItem[];
  incompleteCount:number
}
export type EmployeeImportRow={
  rowNumber:number;employeeId:string;fullName:string;joinDate:string;jobTitle:string;
  unitCode:string;reserveStatus:string;implement:string;remarks:string;front:string;
  frontRaw:string;shift:string;shiftRaw:string;workGroup:string;equipmentType:string;
  supervisorEmployeeId:string;supervisorName:string;incomplete:boolean;warnings:string[];invalid:boolean
}
export type UnitImportRow={
  rowNumber:number;code:string;implement:string;equipmentType:string;brand:string;
  model:string;year:string;serialNo:string;planCompany:string;planUser:string;
  capacitySpec:string;category:string;operatorRequirement:number|null;
  warnings:string[];invalid:boolean
}
export type ParsedImport={kind:ImportKind;sheetName:string;headerRow:number;employees:EmployeeImportRow[];units:UnitImportRow[]}
type EmployeeSheetFormat='legacy_ods'|'standard_template'
const INVISIBLE_RE=/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF\u00AD]/g
const val=(x:unknown)=>String(x??'').replace(INVISIBLE_RE,'').trim()
const normalized=(x:unknown)=>val(x).normalize('NFKC').toUpperCase().replace(/\s+/g,' ')
const rawKey=(x:unknown)=>normalized(x).replace(/[^A-Z0-9]+/g,'-').replace(/^-|-$/g,'')
export const identityKey=(x:unknown)=>{
  const nikRes=normalizeEmployeeNik(x)
  if(nikRes.valid)return nikRes.nik
  return rawKey(x)
}
export { normalizeEmployeeNik }
function dateIso(raw:string){
  if(!raw)return''
  const parts=/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(raw)
  if(!parts)return /^\d{4}-\d{2}-\d{2}$/.test(raw)?raw:''
  const day=Number(parts[1]),month=Number(parts[2]),year=Number(parts[3])
  const check=new Date(Date.UTC(year,month-1,day))
  if(check.getUTCFullYear()!==year||check.getUTCMonth()+1!==month||check.getUTCDate()!==day)return''
  return String(year).padStart(4,'0')+'-'+String(month).padStart(2,'0')+'-'+String(day).padStart(2,'0')
}
function headerMatch(rows:unknown[][],kind:ImportKind):{index:number;format?:EmployeeSheetFormat}{
  for(let index=0;index<Math.min(rows.length,25);index++){
    const first=normalized(rows[index]?.[0]),second=normalized(rows[index]?.[1]),third=normalized(rows[index]?.[2])
    if(kind==='employee'&&first==='EMPLOYEE ID'&&second==='NAMA KARYAWAN')return{index,format:'legacy_ods'}
    if(kind==='employee'&&first==='NIK'&&second==='NAMA')return{index,format:'standard_template'}
    if(kind==='unit'&&first==='UNIT CODE'&&second==='IMPLEMENT'&&third==='EQUIPMENT TYPE')return{index}
  }
  return{index:-1}
}
export function locateImportSheet(sheets:Array<{name:string;rows:unknown[][]}>,kind:ImportKind){
  const found=sheets.map(s=>{const m=headerMatch(s.rows,kind);return{...s,header:m.index,format:m.format}}).find(s=>s.header>=0)
  if(!found)throw Error(kind==='employee'?
    'Header karyawan tidak ditemukan. Gunakan Templat_Master_Karyawan_v1.xlsx (kolom nik / nama) atau Sheet1 file rekap karyawan (.ods) dengan kolom Employee ID / Nama Karyawan.':
    'Header UNIT CODE / IMPLEMENT / EQUIPMENT TYPE tidak ditemukan. Pilih Sheet2 dari file rekap karyawan dan unit.ods.')
  return found
}
export function parseResourceRows(sheets:Array<{name:string;rows:unknown[][]}>,kind:ImportKind):ParsedImport{
  const selected=locateImportSheet(sheets,kind),index=selected.header
  const employees:EmployeeImportRow[]=[],units:UnitImportRow[]=[]
  const seenId=new Set<string>(),seenName=new Set<string>(),seenUnit=new Set<string>()
  const colIndexByHeader=new Map<string,number>()
  if(kind==='employee'&&selected.format==='standard_template'){
    const headerRow=selected.rows[index]||[]
    headerRow.forEach((h,idx)=>{const name=normalized(h);if(name&&!colIndexByHeader.has(name))colIndexByHeader.set(name,idx)})
  }
  selected.rows.slice(index+1).forEach((cells,i)=>{
    const rowNumber=index+i+2, rawCell=(n:number)=>n>=0?cells[n]:''
    const cell=(n:number)=>val(rawCell(n))
    const rawByHeader=(name:string)=>rawCell(colIndexByHeader.get(name)??-1)
    if(kind==='employee'){
      const isStandard=selected.format==='standard_template'
      const employeeIdRaw=isStandard?rawByHeader('NIK'):rawCell(0)
      const fullNameRaw=isStandard?rawByHeader('NAMA'):rawCell(1)
      if(!val(fullNameRaw)&&!val(employeeIdRaw))return
      const joinDateRaw=isStandard?'':cell(2)
      const implement=isStandard?'':cell(6)
      const remarks=isStandard?'':cell(7)
      const workGroup=isStandard?'':cell(10)
      const equipmentType=isStandard?'':cell(11)
      const checked=validateAndNormalizeEmployeeRecord({
        employeeIdRaw,
        fullNameRaw,
        jobTitleRaw:isStandard?rawByHeader('JABATAN'):rawCell(3),
        unitCodeRaw:isStandard?rawByHeader('KODE_UNIT'):rawCell(4),
        reserveStatusRaw:isStandard?rawByHeader('STATUS'):rawCell(5),
        frontRaw:isStandard?rawByHeader('FRONT'):rawCell(8),
        shiftRaw:isStandard?rawByHeader('SHIFT'):rawCell(9),
        supervisorEmployeeIdRaw:isStandard?rawByHeader('ATASAN_NIK'):'',
        supervisorNameRaw:isStandard?rawByHeader('NAMA_ATASAN'):rawCell(13),
      })
      const warnings=[...checked.warnings]
      let invalid=checked.invalid
      const {employeeId,fullName,jobTitle,unitCode,reserveStatus,front,frontRaw,shift,shiftRaw,supervisorEmployeeId,supervisorName}=checked.record
      const nameId=rawKey(fullName),eId=employeeId
      if(nameId&&seenName.has(nameId)){invalid=true;warnings.push('Nama Karyawan duplikat dalam file')}
      if(eId&&seenId.has(eId)){invalid=true;warnings.push('NIK duplikat dalam file')}
      if(nameId)seenName.add(nameId)
      if(eId)seenId.add(eId)
      const joinDate=dateIso(joinDateRaw)
      if(joinDateRaw&&!joinDate)warnings.push('Join Date tidak dikenali — perlu verifikasi')
      employees.push({rowNumber,employeeId,fullName,joinDate,jobTitle,
        unitCode,reserveStatus,implement,remarks,front,frontRaw,shift,shiftRaw,
        workGroup,equipmentType,supervisorEmployeeId,supervisorName,
        incomplete:checked.incomplete,warnings,invalid})
    }else{
      const code=cell(0),implement=cell(1),equipmentType=cell(2)
      if(!code&&!implement&&!equipmentType)return
      const warnings:string[]=[]
      let invalid=!code||(!implement&&!equipmentType)
      if(!code)warnings.push('UNIT CODE kosong')
      if(!implement&&!equipmentType)warnings.push('IMPLEMENT dan EQUIPMENT TYPE kosong')
      const codeKey=rawKey(code)
      if(codeKey&&seenUnit.has(codeKey)){invalid=true;warnings.push('Kode unit duplikat dalam file')}
      seenUnit.add(codeKey)
      const operatorRaw=cell(11)
      const operatorRequirement=/^\d+$/.test(operatorRaw)?Number(operatorRaw):null
      if(operatorRaw&&operatorRequirement===null)warnings.push('JUMLAH OP bukan angka')
      units.push({rowNumber,code,implement,equipmentType,brand:cell(3),model:cell(4),
        year:cell(5),serialNo:cell(6),planCompany:cell(7),planUser:cell(8),
        capacitySpec:cell(9),category:cell(10),operatorRequirement,warnings,invalid})
    }
  })
  return{kind,sheetName:selected.name,headerRow:index+1,employees,units}
}
function hash(text:string){let h=2166136261;for(let i=0;i<text.length;i++){h^=text.charCodeAt(i);h=Math.imul(h,16777619)}return(h>>>0).toString(16).padStart(8,'0')}
export function employeeDocId(row:Pick<EmployeeImportRow,'employeeId'|'fullName'>){
  const norm=normalizeEmployeeNik(row.employeeId)
  if(norm.valid)return 'emp-'+norm.nik
  return 'unverified-'+hash(normalized(row.fullName))
}
export function unitDocId(kindName:string,code:string){
  return (kindName+'-'+code).toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,180)
}
export function unitKindName(row:UnitImportRow){return row.implement||row.equipmentType}

/**
 * Two-pass employee import planner shared by both:
 * - `add_only` (Import Karyawan): adds only new employees and rejects duplicates.
 * - `update_existing` (Impor Balik Excel): updates only existing employees and rejects unregistered NIKs.
 *
 * Pass 1 registers all valid candidates into the combined roster so supervisors appearing
 * lower in the spreadsheet resolve identically regardless of row order.
 * Pass 2 validates and links supervisor relationships (blocking self-reference & cycles)
 * and accounts for every read row (`totalRead === toWrite.length + rejected.length`).
 */
export function planEmployeeImport(
  rows:Array<EmployeeImportCandidateInput & { invalid?:boolean; warnings?:string[] }>,
  existingEmployees:ExistingEmployeeRecord[],
  mode:EmployeeImportMode,
):EmployeeImportPlan{
  const existingByNik=new Map<string,ExistingEmployeeRecord>()
  const existingByName=new Map<string,ExistingEmployeeRecord>()
  type WorkingNode={id:string;employeeId:string;fullName:string;supervisorEmployeeId:string;supervisorName:string}
  const workingByDoc=new Map<string,WorkingNode>()
  const workingByNik=new Map<string,WorkingNode>()
  const workingByName=new Map<string,WorkingNode>()

  for(const emp of existingEmployees){
    const normNik=normalizeEmployeeNik(emp.employeeId)
    const cleanNik=normNik.valid?normNik.nik:''
    const cleanSup=normalizeEmployeeNik(emp.supervisorEmployeeId)
    const node:WorkingNode={
      id:emp.id,
      employeeId:cleanNik,
      fullName:val(emp.fullName),
      supervisorEmployeeId:cleanSup.valid?cleanSup.nik:'',
      supervisorName:val(emp.supervisorName),
    }
    workingByDoc.set(emp.id,node)
    if(cleanNik){
      existingByNik.set(cleanNik,emp)
      workingByNik.set(cleanNik,node)
    }
    const nameKey=rawKey(emp.fullName)
    if(nameKey&&!existingByName.has(nameKey)){
      existingByName.set(nameKey,emp)
      workingByName.set(nameKey,node)
    }
  }

  const rejected:EmployeeImportRejectedItem[]=[]
  const staged:PlannedEmployeeWrite[]=[]
  const seenFileNik=new Set<string>()
  const seenFileName=new Set<string>()

  // Pass 1: validate each row, enforce add_only vs update_existing, and merge all valid rows into the working roster.
  rows.forEach((item,idx)=>{
    const rowNumber=typeof item.rowNumber==='number'&&item.rowNumber>0?item.rowNumber:idx+2
    if(item.invalid===true){
      const reason=(item.warnings&&item.warnings.length?item.warnings.join('; '):'Baris tidak valid.')
      rejected.push({rowNumber,nik:val(item.employeeId),fullName:val(item.fullName),reason})
      return
    }
    const checked=validateAndNormalizeEmployeeRecord({
      employeeIdRaw:item.employeeId,
      fullNameRaw:item.fullName,
      jobTitleRaw:item.jobTitle,
      supervisorEmployeeIdRaw:item.supervisorEmployeeId,
      supervisorNameRaw:item.supervisorName,
      unitCodeRaw:item.unitCode,
      frontRaw:item.frontRaw!==undefined?item.frontRaw:item.front,
      shiftRaw:item.shiftRaw!==undefined?item.shiftRaw:item.shift,
      reserveStatusRaw:item.reserveStatus,
    })
    if(checked.invalid){
      rejected.push({
        rowNumber,
        nik:val(item.employeeId),
        fullName:val(item.fullName),
        reason:checked.issues.map(i=>i.message).join('; ')||'Data karyawan tidak valid.',
      })
      return
    }
    const rec=checked.record
    const nik=rec.employeeId
    const nameKey=rawKey(rec.fullName)

    if(seenFileNik.has(nik)){
      rejected.push({rowNumber,nik,fullName:rec.fullName,reason:`Duplikat dalam berkas: NIK ${nik} muncul lebih dari sekali.`})
      return
    }
    if(mode==='add_only'&&nameKey&&seenFileName.has(nameKey)){
      rejected.push({rowNumber,nik,fullName:rec.fullName,reason:`Duplikat dalam berkas: Nama "${rec.fullName}" muncul lebih dari sekali.`})
      return
    }
    seenFileNik.add(nik)
    if(nameKey)seenFileName.add(nameKey)

    const existing=existingByNik.get(nik)
    if(mode==='add_only'){
      if(existing){
        rejected.push({
          rowNumber,nik,fullName:rec.fullName,
          reason:`Duplikat: NIK ${nik} sudah terdaftar (${existing.fullName}). Gunakan "Impor Balik Excel" untuk memperbarui.`,
        })
        return
      }
      const existingSameName=nameKey?existingByName.get(nameKey):undefined
      if(existingSameName){
        rejected.push({
          rowNumber,nik,fullName:rec.fullName,
          reason:`Duplikat: Nama "${rec.fullName}" sudah terdaftar (NIK ${existingSameName.employeeId||'-'}). Gunakan "Impor Balik Excel" untuk memperbarui.`,
        })
        return
      }
      const docId='emp-'+nik
      const planned:PlannedEmployeeWrite={
        docId,rowNumber,isNew:true,
        employeeId:nik,fullName:rec.fullName,jobTitle:rec.jobTitle,
        supervisorEmployeeId:rec.supervisorEmployeeId,supervisorName:rec.supervisorName,
        unitCode:rec.unitCode,front:rec.front,frontRaw:rec.frontRaw,
        shift:rec.shift,shiftRaw:rec.shiftRaw,reserveStatus:rec.reserveStatus,
        joinDate:item.joinDate||'',implement:item.implement||'',remarks:item.remarks||'',
        workGroup:item.workGroup||'',equipmentType:item.equipmentType||'',
        incomplete:checked.incomplete,needsReview:checked.needsReview,warnings:checked.warnings,
      }
      staged.push(planned)
      const node:WorkingNode={id:docId,employeeId:nik,fullName:rec.fullName,supervisorEmployeeId:rec.supervisorEmployeeId,supervisorName:rec.supervisorName}
      workingByDoc.set(docId,node)
      workingByNik.set(nik,node)
      if(nameKey&&!workingByName.has(nameKey))workingByName.set(nameKey,node)
    }else{
      if(!existing){
        rejected.push({
          rowNumber,nik,fullName:rec.fullName,
          reason:`NIK ${nik} belum terdaftar di Master Karyawan. Gunakan "Import Karyawan" untuk menambah karyawan baru.`,
        })
        return
      }
      const docId=existing.id
      const planned:PlannedEmployeeWrite={
        docId,rowNumber,isNew:false,
        employeeId:nik,fullName:rec.fullName,jobTitle:rec.jobTitle,
        supervisorEmployeeId:rec.supervisorEmployeeId,supervisorName:rec.supervisorName,
        unitCode:rec.unitCode,front:rec.front,frontRaw:rec.frontRaw,
        shift:rec.shift,shiftRaw:rec.shiftRaw,reserveStatus:rec.reserveStatus||existing.reserveStatus||'',
        joinDate:item.joinDate||'',implement:item.implement||'',remarks:item.remarks||'',
        workGroup:item.workGroup||'',equipmentType:item.equipmentType||'',
        incomplete:checked.incomplete,needsReview:checked.needsReview,warnings:checked.warnings,
      }
      staged.push(planned)
      const node:WorkingNode={id:docId,employeeId:nik,fullName:rec.fullName,supervisorEmployeeId:rec.supervisorEmployeeId,supervisorName:rec.supervisorName}
      workingByDoc.set(docId,node)
      workingByNik.set(nik,node)
      if(nameKey)workingByName.set(nameKey,node)
    }
  })

  // Helper: resolve parent doc ID across the complete Pass 1 merged roster.
  const resolveParentDoc=(node:WorkingNode):string|null=>{
    if(node.supervisorEmployeeId){
      const match=workingByNik.get(node.supervisorEmployeeId)
      if(match&&match.id!==node.id)return match.id
    }
    const supNameKey=rawKey(node.supervisorName)
    if(supNameKey){
      const match=workingByName.get(supNameKey)
      if(match&&match.id!==node.id)return match.id
    }
    return null
  }

  // Pass 2: validate supervisor links (self-reference & multi-hop cycles) and resolve canonical supervisor names.
  const toWrite:PlannedEmployeeWrite[]=[]
  for(const candidate of staged){
    const supNik=candidate.supervisorEmployeeId
    if(supNik){
      if(supNik===candidate.employeeId){
        rejected.push({
          rowNumber:candidate.rowNumber,nik:candidate.employeeId,fullName:candidate.fullName,
          reason:`Atasan langsung (NIK ${supNik}) tidak boleh menunjuk dirinya sendiri.`,
        })
        continue
      }
      const supNode=workingByNik.get(supNik)
      if(supNode){
        if(supNode.id===candidate.docId){
          rejected.push({
            rowNumber:candidate.rowNumber,nik:candidate.employeeId,fullName:candidate.fullName,
            reason:`Atasan langsung (NIK ${supNik}) tidak boleh menunjuk dirinya sendiri.`,
          })
          continue
        }
        const visited=new Set<string>([candidate.docId])
        let cursor:WorkingNode|undefined=supNode
        let cycleWith=''
        while(cursor){
          if(visited.has(cursor.id)){cycleWith=cursor.fullName||cursor.employeeId;break}
          visited.add(cursor.id)
          const parentId=resolveParentDoc(cursor)
          cursor=parentId?workingByDoc.get(parentId):undefined
        }
        if(cycleWith){
          rejected.push({
            rowNumber:candidate.rowNumber,nik:candidate.employeeId,fullName:candidate.fullName,
            reason:`Penetapan atasan NIK ${supNik} membentuk rantai pelaporan melingkar dengan ${cycleWith}.`,
          })
          continue
        }
        candidate.supervisorName=supNode.fullName||candidate.supervisorName
      }
    }
    toWrite.push(candidate)
  }

  const incompleteCount=toWrite.filter(r=>r.incomplete).length
  return{mode,totalRead:rows.length,toWrite,rejected,incompleteCount}
}
