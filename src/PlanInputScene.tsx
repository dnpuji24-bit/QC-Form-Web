import { useRef, useState, type ReactNode } from 'react'
import DailyActionIcon from './DailyPlanActionIcon'
import { monthDays } from './planWeek'
import './plan-input-scene.css'

export type PlanShiftFilter = 'all' | '1' | '2'
export type PlanStatusFilter = 'all' | 'empty' | 'manual' | 'bkm' | 'qc' | 'cancelled'

const dateFormat = new Intl.DateTimeFormat('id-ID',{day:'2-digit',month:'short',year:'numeric'})
const monthFormat = new Intl.DateTimeFormat('id-ID',{month:'long',year:'numeric'})
const atNoon = (date:string) => new Date(date+'T12:00:00')
const pad = (value:number) => String(value).padStart(2,'0')

function PlanDatePicker({date,onChange}:{date:string;onChange:(date:string)=>void}){
  const dialog = useRef<HTMLDialogElement>(null)
  const [month,setMonth]=useState(date.slice(0,7))
  const days=monthDays(month)
  const first=(atNoon(days[0]).getDay()+6)%7
  function move(direction:number){
    const next=atNoon(month+'-01')
    next.setMonth(next.getMonth()+direction)
    setMonth(next.getFullYear()+'-'+pad(next.getMonth()+1))
  }
  return <div className="plan-scene-field">
    <span>Tanggal</span>
    <button className="plan-scene-date" type="button" aria-haspopup="dialog" aria-label={'Pilih tanggal, '+dateFormat.format(atNoon(date))}
      onClick={()=>{setMonth(date.slice(0,7));dialog.current?.showModal()}}>
      <time dateTime={date}>{dateFormat.format(atNoon(date))}</time><DailyActionIcon name="calendar"/>
    </button>
    <dialog ref={dialog} className="plan-date-dialog" aria-label="Pilih tanggal kerja" onClick={event=>{
      if(event.target===event.currentTarget)dialog.current?.close()
    }}>
      <div className="plan-date-inner">
        <div className="plan-date-header">
          <button className="plan-glyph" type="button" title="Bulan sebelumnya" aria-label="Bulan sebelumnya" onClick={()=>move(-1)}><DailyActionIcon name="left"/></button>
          <label className="plan-month-label"><span className="plan-sr">Bulan kalender</span>
            <input type="month" value={month} aria-label="Bulan kalender" onChange={event=>{if(monthDays(event.target.value).length)setMonth(event.target.value)}}/>
            <strong aria-hidden="true">{monthFormat.format(atNoon(month+'-01'))}</strong>
          </label>
          <button className="plan-glyph" type="button" title="Bulan berikutnya" aria-label="Bulan berikutnya" onClick={()=>move(1)}><DailyActionIcon name="right"/></button>
          <button className="plan-glyph" type="button" title="Tutup kalender" aria-label="Tutup kalender" onClick={()=>dialog.current?.close()}><DailyActionIcon name="close"/></button>
        </div>
        <div className="plan-date-grid">
          {['Sen','Sel','Rab','Kam','Jum','Sab','Min'].map(day=><span key={day}>{day}</span>)}
          {days.map((day,index)=><button type="button" key={day} aria-pressed={date===day} aria-label={dateFormat.format(atNoon(day))}
            style={index===0?{gridColumnStart:first+1}:undefined}
            onClick={()=>{onChange(day);dialog.current?.close()}}>{Number(day.slice(-2))}</button>)}
        </div>
      </div>
    </dialog>
  </div>
}

export default function PlanInputScene({kind,date,shift,status,onDate,onShift,onStatus,action,children,showRealization=true}:{
  kind:'daily'|'actual';date:string;shift:PlanShiftFilter;status:PlanStatusFilter;
  onDate:(date:string)=>void;onShift:(shift:PlanShiftFilter)=>void;onStatus:(status:PlanStatusFilter)=>void;
  action?:ReactNode;children:ReactNode;showRealization?:boolean
}){
  return <div className="plan-scene" data-plan-scene={shift}>
    <div className="plan-scene-heading">
      <div className="plan-scene-title">
        {shift==='1'&&<span key="sun" className="plan-sun" aria-hidden="true"><span/>{Array.from({length:12},(_,index)=><i key={index} style={{transform:'rotate('+index*30+'deg) translateY(-1.42rem)'}}/>)}</span>}
        {shift==='2'&&<span key="moon" className="plan-moon" aria-hidden="true"><DailyActionIcon name="moon"/></span>}
        <h2>{kind==='daily'?'Daily Plan':'Riwayat Actual Plan'}</h2>
      </div>
      {action}
    </div>
    <div className="plan-scene-controls">
      <PlanDatePicker date={date} onChange={onDate}/>
      <div className="plan-scene-field">
        <span>Shift</span>
        <div className="plan-scene-shifts" role="group" aria-label="Filter shift">
          {([{id:'all',icon:'layers',label:'Semua shift'},{id:'1',icon:'sun',label:'Shift 1'},{id:'2',icon:'moon',label:'Shift 2'}] as const)
            .map(item=><button key={item.id} className="plan-glyph" type="button" aria-label={item.label} title={item.label}
              aria-pressed={shift===item.id} onClick={()=>onShift(item.id)}><DailyActionIcon name={item.icon}/></button>)}
        </div>
      </div>
      <label className="plan-scene-field"><span>Status aktual</span>
        <select value={status} onChange={event=>onStatus(event.target.value as PlanStatusFilter)}>
          <option value="all">Semua status</option>
          {showRealization&&kind==='daily'&&<option value="empty">Belum diisi</option>}
          {showRealization&&<option value="manual">Tercatat manual</option>}
          {showRealization&&<option value="bkm">Dari Rekap BKM</option>}
          {showRealization&&<option value="qc">Dari QC (historis)</option>}
          <option value="cancelled">Dibatalkan</option>
        </select>
      </label>
    </div>
    {children}
  </div>
}
