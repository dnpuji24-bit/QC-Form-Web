/** Parses the original Upkeep & Manuring ODS structure without inventing HR IDs
 * or equating implement capacity/QTY with a count of physical units.
 * No source rows are committed into the app bundle.
 */
export type ImportKind='employee'|'unit'
export type EmployeeImportRow={
  rowNumber:number;employeeId:string;fullName:string;joinDate:string;jobTitle:string;
  unitCode:string;reserveStatus:string;implement:string;remarks:string;front:string;
  frontRaw:string;shift:string;shiftRaw:string;workGroup:string;equipmentType:string;
  supervisorEmployeeId:string;supervisorName:string;warnings:string[];invalid:boolean
}
export type UnitImportRow={
  rowNumber:number;code:string;implement:string;equipmentType:string;brand:string;
  model:string;year:string;serialNo:string;planCompany:string;planUser:string;
  capacitySpec:string;category:string;operatorRequirement:number|null;
  warnings:string[];invalid:boolean
}
export type ParsedImport={kind:ImportKind;sheetName:string;headerRow:number;employees:EmployeeImportRow[];units:UnitImportRow[]}
type EmployeeSheetFormat='legacy_ods'|'standard_template'
const val=(x:unknown)=>String(x??'').trim()
const normalized=(x:unknown)=>val(x).normalize('NFKC').toUpperCase().replace(/\s+/g,' ')
const key=(x:unknown)=>normalized(x).replace(/[^A-Z0-9]+/g,'-').replace(/^-|-$/g,'')
export const identityKey=key
function dateIso(raw:string){
  if(!raw)return''
  const parts=/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(raw)
  if(!parts)return /^\d{4}-\d{2}-\d{2}$/.test(raw)?raw:''
  const day=Number(parts[1]),month=Number(parts[2]),year=Number(parts[3])
  const check=new Date(Date.UTC(year,month-1,day))
  if(check.getUTCFullYear()!==year||check.getUTCMonth()+1!==month||check.getUTCDate()!==day)return''
  return String(year).padStart(4,'0')+'-'+String(month).padStart(2,'0')+'-'+String(day).padStart(2,'0')
}
const problematic=(v:string)=>/^(#N\/A|N\/A|#REF!|#VALUE!)$/i.test(v)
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
    const rowNumber=index+i+2, cell=(n:number)=>n>=0?val(cells[n]):''
    const byHeader=(name:string)=>cell(colIndexByHeader.get(name)??-1)
    if(kind==='employee'){
      const isStandard=selected.format==='standard_template'
      const employeeId=isStandard?byHeader('NIK'):cell(0)
      const fullName=isStandard?byHeader('NAMA'):cell(1)
      const joinDateRaw=isStandard?'':cell(2)
      const jobTitle=isStandard?byHeader('JABATAN'):cell(3)
      const unitCode=isStandard?byHeader('KODE_UNIT'):cell(4)
      const reserveStatus=isStandard?byHeader('STATUS'):cell(5)
      const implement=isStandard?'':cell(6)
      const remarks=isStandard?'':cell(7)
      const frontRaw=isStandard?byHeader('FRONT'):cell(8)
      const shiftRaw=isStandard?byHeader('SHIFT'):cell(9)
      const workGroup=isStandard?'':cell(10)
      const equipmentType=isStandard?'':cell(11)
      const supervisorEmployeeId=isStandard?byHeader('ATASAN_NIK'):''
      const supervisorName=isStandard?byHeader('NAMA_ATASAN'):cell(13)
      if(!fullName&&!employeeId)return
      const warnings:string[]=[]
      const nameId=key(fullName),eId=key(employeeId)
      let invalid=!fullName||(isStandard&&!employeeId)
      if(!fullName)warnings.push('Nama Karyawan wajib diisi')
      if(!employeeId)warnings.push(isStandard?'NIK wajib diisi':'Employee ID belum tersedia — disimpan kosong, perlu verifikasi')
      if(!isStandard&&employeeId&&!/^[A-Za-z0-9_-]{3,30}$/.test(employeeId))warnings.push('Format Employee ID tidak standar — perlu verifikasi')
      if(nameId&&seenName.has(nameId)){invalid=true;warnings.push('Nama Karyawan duplikat dalam file')}
      if(eId&&seenId.has(eId)){invalid=true;warnings.push('Employee ID duplikat dalam file')}
      seenName.add(nameId);if(eId)seenId.add(eId)
      if(problematic(frontRaw))warnings.push('Front sumber '+frontRaw+' — perlu verifikasi')
      if(problematic(shiftRaw))warnings.push('Shift sumber '+shiftRaw+' — perlu verifikasi')
      const joinDate=dateIso(joinDateRaw)
      if(joinDateRaw&&!joinDate)warnings.push('Join Date tidak dikenali — perlu verifikasi')
      employees.push({rowNumber,employeeId,fullName,joinDate,jobTitle,
        unitCode,reserveStatus,implement,
        remarks,front:problematic(frontRaw)?'':frontRaw,frontRaw,
        shift:problematic(shiftRaw)?'':shiftRaw,shiftRaw,
        workGroup,equipmentType,supervisorEmployeeId,supervisorName,warnings,invalid})
    }else{
      const code=cell(0),implement=cell(1),equipmentType=cell(2)
      if(!code&&!implement&&!equipmentType)return
      const warnings:string[]=[]
      let invalid=!code||(!implement&&!equipmentType)
      if(!code)warnings.push('UNIT CODE kosong')
      if(!implement&&!equipmentType)warnings.push('IMPLEMENT dan EQUIPMENT TYPE kosong')
      const codeKey=key(code)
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
export function employeeDocId(row:EmployeeImportRow){
  return row.employeeId?'emp-'+key(row.employeeId).toLowerCase():
    'unverified-'+hash(normalized(row.fullName))
}
export function unitDocId(kindName:string,code:string){
  return (kindName+'-'+code).toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,180)
}
export function unitKindName(row:UnitImportRow){return row.implement||row.equipmentType}
