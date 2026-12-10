import { useEffect, useMemo, useState } from 'react'
import { getUserProfileDoc } from './userRepository'
import { collection, doc, getDocFromServer, getDocsFromServer, runTransaction, serverTimestamp, setDoc } from 'firebase/firestore'
import { firebaseAuth, firebaseAuthPersistenceReady, firestoreDb } from './firebase'
import { canEditAccess, canEditEmployeesAccess } from './accessControl'
import type { User } from './types'
import { logExcelExchangeAudit } from './excelExchange'
import {
  identityKey,
  parseResourceRows,
  planEmployeeImport,
  unitDocId,
  unitKindName,
  type EmployeeImportRejectedItem,
  type EmployeeImportRow,
  type ExistingEmployeeRecord,
  type ImportKind,
  type ParsedImport,
  type UnitImportRow,
} from './resourceMasterImport'

type Row=EmployeeImportRow|UnitImportRow
type PreviewStatus='NEW'|'REVIEW'|'SKIP'|'INVALID'
type Props={user:User;kind:ImportKind;onImported?:()=>void}
type ImportResultSummary={
  totalRead:number
  saved:number
  rejectedCount:number
  incompleteCount:number
  rejectedItems:EmployeeImportRejectedItem[]
}
const collectionFor=(kind:ImportKind)=>kind==='employee'?'master_employees':'master_unit_numbers'
const permissionFor=(kind:ImportKind)=>kind==='employee'?'data_master_employees':'data_unit_dispatch'
function canImport(user:User,kind:ImportKind){
  if(kind==='employee')return canEditEmployeesAccess(user)
  return canEditAccess(user,permissionFor(kind))&&(user.role==='owner'||user.role==='asisten')
}
function label(row:Row,kind:ImportKind){return kind==='employee'?(row as EmployeeImportRow).fullName:(row as UnitImportRow).code}
function excelDateFileSize(file:File){return file.size<=6*1024*1024}
function unitPreviewStatus(row:UnitImportRow,existingById:Set<string>):PreviewStatus{
  if(row.invalid)return'INVALID'
  if(existingById.has(identityKey(row.code)))return'SKIP'
  return row.warnings.length?'REVIEW':'NEW'
}
export default function MasterResourceImportPanel({user,kind,onImported}:Props){
  const [parsed,setParsed]=useState<ParsedImport|null>(null),[fileName,setFileName]=useState('')
  const [existingById,setExistingById]=useState<Set<string>>(new Set())
  const [existingEmployees,setExistingEmployees]=useState<ExistingEmployeeRecord[]>([])
  const [busy,setBusy]=useState(false),[message,setMessage]=useState('')
  const [resultSummary,setResultSummary]=useState<ImportResultSummary|null>(null)
  const writable=canImport(user,kind),rows=(parsed?(kind==='employee'?parsed.employees:parsed.units):[]) as Row[]
  useEffect(()=>{setParsed(null);setFileName('');setMessage('');setResultSummary(null)},[kind])

  const employeePlan=useMemo(()=>{
    if(kind!=='employee'||!parsed)return null
    return planEmployeeImport(parsed.employees,existingEmployees,'add_only')
  },[kind,parsed,existingEmployees])

  const employeeStatusByRow=useMemo(()=>{
    const map=new Map<number,{status:'NEW'|'INCOMPLETE'|'REJECTED';reason:string}>()
    if(!employeePlan)return map
    for(const item of employeePlan.toWrite){
      map.set(item.rowNumber,{
        status:item.incomplete?'INCOMPLETE':'NEW',
        reason:item.warnings.join(' • ')||(item.supervisorEmployeeId?`Tertaut atasan NIK ${item.supervisorEmployeeId}${item.supervisorName?` (${item.supervisorName})`:''}`:'Siap disimpan'),
      })
    }
    for(const rej of employeePlan.rejected){
      map.set(rej.rowNumber,{status:'REJECTED',reason:rej.reason})
    }
    return map
  },[employeePlan])

  const unitStatuses=useMemo(()=>kind==='unit'?(rows as UnitImportRow[]).map(row=>unitPreviewStatus(row,existingById)):[],[kind,rows,existingById])
  const counts=useMemo(()=>{
    if(kind==='employee'&&employeePlan){
      return{
        read:employeePlan.totalRead,
        create:employeePlan.toWrite.length,
        incomplete:employeePlan.incompleteCount,
        rejected:employeePlan.rejected.length,
        skip:0,
        invalid:employeePlan.rejected.length,
        review:employeePlan.incompleteCount,
      }
    }
    return{
      read:rows.length,
      create:unitStatuses.filter(s=>s==='NEW'||s==='REVIEW').length,
      incomplete:0,
      rejected:unitStatuses.filter(s=>s==='INVALID'||s==='SKIP').length,
      skip:unitStatuses.filter(s=>s==='SKIP').length,
      invalid:unitStatuses.filter(s=>s==='INVALID').length,
      review:unitStatuses.filter(s=>s==='REVIEW').length,
    }
  },[kind,employeePlan,rows.length,unitStatuses])

  async function existingState(){
    if(!firestoreDb)throw Error('Firestore tidak tersedia.')
    const snap=await getDocsFromServer(collection(firestoreDb,collectionFor(kind)))
    const ids=new Set<string>()
    const empList:ExistingEmployeeRecord[]=[]
    snap.docs.forEach(d=>{
      const data=d.data()
      if(kind==='employee'){
        const employeeId=String(data.employeeId||'').trim()
        if(employeeId)ids.add(identityKey(employeeId))
        empList.push({
          id:d.id,
          employeeId,
          fullName:String(data.fullName||'').trim(),
          jobTitle:String(data.jobTitle||'').trim(),
          supervisorEmployeeId:String(data.supervisorEmployeeId||'').trim(),
          supervisorName:String(data.supervisorName||'').trim(),
          unitCode:String(data.unitCode||'').trim(),
          front:String(data.front||'').trim(),
          shift:String(data.shift||'').trim(),
          reserveStatus:String(data.sourceReserveStatus||'').trim(),
        })
      }else if(data.name||data.code)ids.add(identityKey(data.name||data.code))
    })
    setExistingById(ids)
    setExistingEmployees(empList)
    return{ids,employees:empList}
  }
  async function choose(file:File|undefined){
    setParsed(null);setMessage('');setResultSummary(null);setFileName(file?.name||'')
    if(!file)return
    if(!/\.(ods|xlsx|xls|csv)$/i.test(file.name)){setMessage('Pilih berkas .ods, .xlsx, .xls, atau .csv.');return}
    if(!excelDateFileSize(file)){setMessage('Ukuran file melebihi batas 6 MB.');return}
    setBusy(true)
    try{
      const XLSX=await import('xlsx')
      const workbook=XLSX.read(await file.arrayBuffer(),{type:'array',cellDates:false})
      const sheets=workbook.SheetNames.map(name=>({
        name,rows:XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[name],{header:1,defval:'',raw:false,blankrows:false})
      }))
      const result=parseResourceRows(sheets,kind)
      if(!(kind==='employee'?result.employees:result.units).length)throw Error('Sheet tidak memiliki baris data.')
      await existingState()
      setParsed(result)
      setMessage('Pratinjau siap. Belum ada data yang ditulis ke Firestore.')
    }catch(e){setMessage(e instanceof Error?e.message:'File tidak dapat dibaca.')}
    finally{setBusy(false)}
  }
  async function actor(){
    if(!firestoreDb||!firebaseAuth)throw Error('Firebase belum tersedia.')
    await firebaseAuthPersistenceReady
    if(typeof firebaseAuth.authStateReady==='function')await firebaseAuth.authStateReady()
    const current=firebaseAuth.currentUser
    if(!current)throw Error('Sesi Firebase tidak aktif, silakan login ulang.')
    const profile=await getUserProfileDoc(current.uid,{db:firestoreDb,source:'server'})
    const pData=profile.exists()?profile.data():null
    const status=String(pData?.status||'')
    const serverRole=String(pData?.role||'')
    if(!pData||pData.active!==true||!['approved','APPROVED'].includes(status)){
      throw Error('Profil akun tidak aktif atau belum disetujui di server.')
    }
    if(serverRole!=='owner'){
      const allowedRoles=kind==='employee'?['asisten','admin','manager']:['asisten']
      if(!allowedRoles.includes(serverRole)){
        throw Error('Peran Anda tidak diizinkan menjalankan impor ini di server.')
      }
      const roleSnap=await getDocFromServer(doc(firestoreDb,'role_access',serverRole))
      const perms=(roleSnap.exists()&&roleSnap.data()?.permissions&&typeof roleSnap.data().permissions==='object')
        ?roleSnap.data().permissions as Record<string,string>:{}
      if(perms[permissionFor(kind)]!=='edit'){
        throw Error('Izin Edit untuk peran Anda belum aktif di server.')
      }
    }
    return{db:firestoreDb,uid:current.uid,name:String(pData.username||user.username||'')}
  }
  async function commit(){
    if(!writable||!parsed||busy||!counts.create)return
    const confirmText=kind==='employee'
      ?`Tambah ${counts.create} karyawan baru dari ${fileName}? Jalur "Import Karyawan" hanya menambah karyawan baru; ${counts.rejected} baris duplikat/tidak valid akan ditolak beserta alasannya.`
      :`Import ${counts.create} record unit baru dari ${fileName}? Data yang sudah ada akan dilewati; tidak ada assignment atau absensi yang dibuat.`
    if(!window.confirm(confirmText))return
    setBusy(true);setResultSummary(null);setMessage('Memverifikasi izin server dan data terbaru sebelum import…')
    let created=0
    try{
      const {db,uid,name}=await actor()
      const latest=await existingState()
      if(kind==='employee'){
        const freshPlan=planEmployeeImport(parsed.employees,latest.employees,'add_only')
        const finalRejected:EmployeeImportRejectedItem[]=[...freshPlan.rejected]
        let incompleteSaved=0
        for(let i=0;i<freshPlan.toWrite.length;i+=70){
          const chunk=freshPlan.toWrite.slice(i,i+70)
          const refs=chunk.map(row=>doc(db,'master_employees',row.docId))
          const {newDocs,conflicts,chunkIncomplete}=await runTransaction(db,async tr=>{
            const snaps=await Promise.all(refs.map(ref=>tr.get(ref)))
            let added=0,inc=0
            const dupes:EmployeeImportRejectedItem[]=[]
            chunk.forEach((row,index)=>{
              if(snaps[index].exists()){
                dupes.push({
                  rowNumber:row.rowNumber,nik:row.employeeId,fullName:row.fullName,
                  reason:`Duplikat saat simpan: NIK ${row.employeeId} sudah terdaftar. Gunakan "Impor Balik Excel" untuk memperbarui.`,
                })
                return
              }
              tr.set(refs[index],{
                employeeId:row.employeeId,fullName:row.fullName,joinDate:row.joinDate,
                jobTitle:row.jobTitle,unitCode:row.unitCode,sourceReserveStatus:row.reserveStatus,
                implement:row.implement,remarks:row.remarks,front:row.front,frontRaw:row.frontRaw,
                shift:row.shift,shiftRaw:row.shiftRaw,workGroup:row.workGroup,
                equipmentType:row.equipmentType,supervisorEmployeeId:row.supervisorEmployeeId||'',supervisorName:row.supervisorName,
                identityStatus:'HAS_ID',incomplete:row.incomplete,needsReview:row.needsReview,
                reviewWarnings:row.warnings,active:true,sourceRow:row.rowNumber,
                importSource:'Import Karyawan',createdByUid:uid,createdBy:name,
                createdAt:serverTimestamp(),updatedAt:serverTimestamp()
              })
              added++
              if(row.incomplete)inc++
            })
            return{newDocs:added,conflicts:dupes,chunkIncomplete:inc}
          })
          created+=newDocs
          incompleteSaved+=chunkIncomplete
          finalRejected.push(...conflicts)
          setMessage('Import karyawan: '+created+'/'+freshPlan.toWrite.length+' karyawan baru tersimpan.')
        }
        await setDoc(doc(db,'master_resource_import_logs','imp-'+Date.now()+'-'+uid.slice(0,6)),{
          kind,fileName,sheetName:parsed.sheetName,sourceRows:freshPlan.totalRead,
          createdCount:created,existingSkipped:finalRejected.length,invalidCount:finalRejected.length,
          reviewCount:incompleteSaved,createdByUid:uid,createdBy:name,createdAt:serverTimestamp()
        })
        await logExcelExchangeAudit({
          user,modul:'master_karyawan',jenis:'impor',berkas:fileName,versiFormat:'v1',
          jumlahBaris:freshPlan.totalRead,jumlahGagal:finalRejected.length,
          status:finalRejected.length===0?'BERHASIL':created>0?'SEBAGIAN':'GAGAL',
        })
        setResultSummary({
          totalRead:freshPlan.totalRead,
          saved:created,
          rejectedCount:finalRejected.length,
          incompleteCount:incompleteSaved,
          rejectedItems:finalRejected,
        })
        setMessage(`Import Karyawan selesai — Terbaca: ${freshPlan.totalRead}, Tersimpan: ${created}, Ditolak: ${finalRejected.length}${incompleteSaved?` (${incompleteSaved} belum lengkap tetap tersimpan)`:''}.`)
        await existingState();onImported?.()
      }else{
        const unitRows=(rows as UnitImportRow[]).filter(row=>{
          const st=unitPreviewStatus(row,latest.ids)
          return st==='NEW'||st==='REVIEW'
        })
        const categorySnap=await getDocsFromServer(collection(db,'master_units'))
        const categories=new Map<string,{id:string;name:string}>()
        categorySnap.docs.forEach(x=>{const kindName=String(x.data().name||'').trim();if(kindName)categories.set(identityKey(kindName),{id:x.id,name:kindName})})
        const createdKinds=new Set<string>()
        const candidates=unitRows.map(row=>{
          const name=unitKindName(row),key=identityKey(name)
          let category=categories.get(key)
          if(!category){category={id:'import-unit-'+unitDocId('',name),name};categories.set(key,category);createdKinds.add(key)}
          return{row,category}
        })
        for(let i=0;i<candidates.length;i+=50){
          const chunk=candidates.slice(i,i+50)
          const unitRefs=chunk.map(x=>doc(db,'master_unit_numbers',unitDocId(x.category.name,x.row.code)))
          const missingKinds=[...new Map(chunk.filter(x=>createdKinds.has(identityKey(x.category.name))).map(x=>[x.category.id,x.category])).values()]
          const kindRefs=missingKinds.map(x=>doc(db,'master_units',x.id))
          const amount=await runTransaction(db,async tr=>{
            const [snapUnits,snapKinds]=await Promise.all([
              Promise.all(unitRefs.map(ref=>tr.get(ref))),Promise.all(kindRefs.map(ref=>tr.get(ref)))
            ])
            snapKinds.forEach((snapshot,index)=>{
              if(snapshot.exists())return
              const category=missingKinds[index]
              tr.set(kindRefs[index],{name:category.name,active:true,sourceOrigin:'RESOURCE_IMPORT',createdBy:name,createdByUid:uid,createdAt:serverTimestamp()})
            })
            let newDocs=0
            chunk.forEach(({row,category},index)=>{
              if(snapUnits[index].exists())return
              tr.set(unitRefs[index],{
                name:row.code.trim().toUpperCase(),active:true,
                parentUnitId:category.id,parentUnitName:category.name,
                equipmentType:row.equipmentType,implement:row.implement,
                brand:row.brand,model:row.model,year:row.year,serialNo:row.serialNo,
                planCompany:row.planCompany,planUser:row.planUser,
                capacitySpec:row.capacitySpec,operatorRequirement:row.operatorRequirement,
                category:row.category,importNeedsInspection:false,
                sourceRow:row.rowNumber,importSource:'Upkeep & Manuring',
                createdBy:name,createdByUid:uid,createdAt:serverTimestamp(),updatedAt:serverTimestamp()
              })
              newDocs++
            })
            return newDocs
          })
          created+=amount
          setMessage('Import unit: '+created+'/'+unitRows.length+' record tersimpan.')
        }
        await setDoc(doc(db,'master_resource_import_logs','imp-'+Date.now()+'-'+uid.slice(0,6)),{
          kind,fileName,sheetName:parsed.sheetName,sourceRows:rows.length,
          createdCount:created,existingSkipped:counts.skip,invalidCount:counts.invalid,
          reviewCount:counts.review,createdByUid:uid,createdBy:name,createdAt:serverTimestamp()
        })
        await logExcelExchangeAudit({user,modul:'master_unit',jenis:'impor',berkas:fileName,versiFormat:'v1',jumlahBaris:rows.length,jumlahGagal:counts.invalid,status:counts.invalid?'SEBAGIAN':'BERHASIL'})
        setMessage('Import selesai: '+created+' record baru disimpan; '+counts.skip+' sudah ada; '+counts.invalid+' baris bermasalah dilewati. Refresh halaman untuk melihat daftar terbaru.')
        await existingState();onImported?.()
      }
    }catch(e){
      setMessage('Import tidak selesai sepenuhnya ('+created+' record sudah tersimpan). '+(e instanceof Error?e.message:'Terjadi kegagalan.'))
      await existingState().catch(()=>{})
      onImported?.()
    }finally{setBusy(false)}
  }
  return <section className="panel" style={{marginTop:12,display:'grid',gap:12}}>
    <div><h3>{kind==='employee'?'Import Karyawan Baru (Tambah Saja)':'Import Master Unit'}</h3>
      <p className="muted">{kind==='employee'
        ?'Khusus menambah karyawan baru yang belum terdaftar. NIK atau nama duplikat akan ditolak (gunakan "Impor Balik Excel" untuk memperbarui data karyawan yang sudah ada). Mendukung Templat_Master_Karyawan_v1.xlsx (nik/nama) maupun .ods asli.'
        :'Unggah file .ods asli atau Excel (Sheet2: DATA MASTER UNIT & ALAT BERAT). File diproses di browser, hanya record yang Anda konfirmasi ditulis ke Firestore.'}</p></div>
    <label style={{display:'grid',gap:6}}>Pilih file (.ods / .xlsx / .xls / .csv)
      <input type="file" accept=".ods,.xlsx,.xls,.csv" disabled={busy||!writable} onChange={e=>void choose(e.target.files?.[0])}/>
    </label>
    {!writable&&<p className="muted">{kind==='employee'?'Impor karyawan hanya tersedia bagi Owner atau peran yang diberi izin Edit Master Karyawan di server.':'Impor hanya tersedia bagi Owner atau Asisten dengan izin Edit yang sesuai.'}</p>}
    {message&&<p role="status" className="alert">{message}</p>}
    {resultSummary&&<div style={{display:'grid',gap:10,border:'1px solid #cbd5e1',borderRadius:10,padding:12,background:'#f8fafc'}} data-import-summary="true">
      <strong>Ringkasan Hasil Import Karyawan</strong>
      <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(110px,1fr))',gap:8}}>
        {[
          {name:'Terbaca',value:resultSummary.totalRead,bg:'#eff6ff',color:'#1d4ed8'},
          {name:'Tersimpan',value:resultSummary.saved,bg:'#f0fdf4',color:'#15803d'},
          {name:'Ditolak',value:resultSummary.rejectedCount,bg:resultSummary.rejectedCount?'#fef2f2':'#f1f5f9',color:resultSummary.rejectedCount?'#b91c1c':'#475569'},
          {name:'Belum lengkap (tersimpan)',value:resultSummary.incompleteCount,bg:'#fefce8',color:'#a16207'},
        ].map(x=><div key={x.name} style={{padding:10,borderRadius:9,background:x.bg}}><small style={{color:x.color}}>{x.name}</small><strong style={{display:'block',fontSize:21,color:x.color}}>{x.value}</strong></div>)}
      </div>
      {resultSummary.rejectedItems.length>0&&<div style={{maxHeight:220,overflow:'auto',border:'1px solid #fecaca',borderRadius:8,padding:8,background:'#fef2f2'}}>
        <strong style={{display:'block',marginBottom:6,color:'#991b1b'}}>Rincian Baris Ditolak ({resultSummary.rejectedItems.length})</strong>
        <table style={{width:'100%',fontSize:12}}><thead><tr><th>Baris</th><th>NIK</th><th>Nama</th><th>Alasan Penolakan</th></tr></thead><tbody>
          {resultSummary.rejectedItems.slice(0,100).map((item,idx)=><tr key={idx}>
            <td>#{item.rowNumber}</td><td><code>{item.nik||'—'}</code></td><td>{item.fullName||'—'}</td><td>{item.reason}</td>
          </tr>)}
        </tbody></table>
        {resultSummary.rejectedItems.length>100&&<small style={{color:'#991b1b'}}>Menampilkan 100 baris ditolak pertama dari {resultSummary.rejectedItems.length}.</small>}
      </div>}
    </div>}
    {parsed&&<div style={{display:'grid',gap:10}}>
      <p className="muted">File: <b>{fileName}</b> · Sheet: <b>{parsed.sheetName}</b> · Header baris {parsed.headerRow}</p>
      <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(100px,1fr))',gap:8}}>
        {(kind==='employee'
          ?[
            {name:'Terbaca',value:counts.read},
            {name:'Akan disimpan',value:counts.create},
            {name:'Belum lengkap',value:counts.incomplete},
            {name:'Ditolak',value:counts.rejected},
          ]
          :[
            {name:'Dibaca',value:rows.length},
            {name:'Baru',value:counts.create},
            {name:'Perlu review',value:counts.review},
            {name:'Sudah ada',value:counts.skip},
            {name:'Tidak valid',value:counts.invalid},
          ]
        ).map(x=><div key={x.name} style={{padding:10,borderRadius:9,background:'#f2f6fa'}}><small style={{color:'#64748b'}}>{x.name}</small><strong style={{display:'block',fontSize:21}}>{x.value}</strong></div>)}
      </div>
      <p className="muted" style={{fontSize:12}}>{kind==='employee'
        ?'Validasi atasan berjalan dua tahap (urutan baris tidak memengaruhi tautan atasan). Hanya NIK angka dan Nama yang wajib; duplikat ditolak agar tidak menimpa data eksisting.'
        :'Data duplikat tidak ditimpa. Unit baru langsung Ready untuk Shift 1 dan 2, kecuali diubah menjadi Breakdown atau Maintenance.'}</p>
      <div style={{maxHeight:330,overflow:'auto'}}>
        <table style={{width:'100%'}}><thead><tr><th>Baris</th><th>{kind==='employee'?'NIK & Karyawan':'Kode Unit'}</th><th>{kind==='employee'?'Jabatan / Atasan':'Implement / Type'}</th><th>Status</th><th>Keterangan / Alasan</th></tr></thead><tbody>
          {rows.slice(0,100).map((row,i)=>{
            if(kind==='employee'){
              const emp=row as EmployeeImportRow
              const info=employeeStatusByRow.get(emp.rowNumber)
              const stLabel=info?.status==='NEW'?'Baru':info?.status==='INCOMPLETE'?'Belum lengkap (tersimpan)':'Ditolak'
              return <tr key={emp.rowNumber}>
                <td>{emp.rowNumber}</td>
                <td><code>{emp.employeeId||'—'}</code> · {emp.fullName||'—'}</td>
                <td>{(emp.jobTitle||'–')+' · '+(emp.supervisorEmployeeId||emp.supervisorName||'–')}</td>
                <td>{stLabel}</td>
                <td><small>{info?.reason||emp.warnings.join(' • ')||'–'}</small></td>
              </tr>
            }
            const u=row as UnitImportRow
            return <tr key={u.rowNumber}>
              <td>{u.rowNumber}</td><td>{label(u,kind)}</td>
              <td>{u.implement+' · '+u.equipmentType}</td>
              <td>{unitStatuses[i]==='NEW'?'Baru':unitStatuses[i]==='REVIEW'?'Perlu review':unitStatuses[i]==='SKIP'?'Sudah ada':'Tidak valid'}</td>
              <td><small>{u.warnings.join(' • ')||'–'}</small></td>
            </tr>
          })}
        </tbody></table>
        {rows.length>100&&<small className="muted">Menampilkan 100 baris pertama dari {rows.length}. Seluruh baris tetap diperiksa saat impor.</small>}
      </div>
      {writable&&<button type="button" className="primary" disabled={busy||counts.create===0} onClick={()=>void commit()}>{busy?'Memproses…':(kind==='employee'?'Tambah '+counts.create+' Karyawan Baru':'Import '+counts.create+' Record Baru')}</button>}
    </div>}
  </section>
}
