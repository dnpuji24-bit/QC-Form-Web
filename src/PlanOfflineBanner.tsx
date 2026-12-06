import { useEffect,useState } from 'react'

/** Explicitly distinguish an offline draft from a confirmed Firestore write. */
export default function PlanOfflineBanner(){
 const [offline,setOffline]=useState(()=>typeof navigator!=='undefined'&&!navigator.onLine)
 useEffect(()=>{
  const online=()=>setOffline(false)
  const disconnected=()=>setOffline(true)
  window.addEventListener('online',online)
  window.addEventListener('offline',disconnected)
  return()=>{window.removeEventListener('online',online);window.removeEventListener('offline',disconnected)}
 },[])
 if(!offline)return null
 return <div className="plan-offline-warning" role="status">
   <strong>Mode offline — sesi login tetap aktif tanpa batas jam.</strong>
   <span>Menampilkan data yang sudah tersimpan di cache perangkat. Data yang belum pernah dimuat saat online belum tersegarkan dan akan tampil otomatis saat sinyal kembali; draft/antrean lokal tetap aman di perangkat.</span>
 </div>
}
