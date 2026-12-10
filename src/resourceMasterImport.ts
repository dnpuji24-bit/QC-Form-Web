/** Parses the original Upkeep & Manuring ODS structure without inventing HR IDs
 * or equating implement capacity/QTY with a count of physical units.
 * No source rows are committed into the app bundle.
 */
import { normalizeEmployeeNik, validateAndNormalizeEmployeeRecord } from './excelExchangeCore.mjs'

export type ImportKind='employee'|'unit'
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
