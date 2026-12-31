import { useEffect, useState } from 'react'
import { collection, query, where } from 'firebase/firestore'
import { firestoreDb } from './firebase'
import { canViewAccess } from './accessControl'
import { loadDraft } from './draftStore'
import { getPlanDocsWithCache } from './planOfflineReads'
import { monthDays, resolveWeekFromDate, weekFromDate } from './planWeek'
import { useMonthWeekConfig } from './planWeekStore'
import { planText as text, planNum as number } from './planInputUtils'
import { operationalQueuedRecords } from './qcOperationalAdapters'
import { flushAllExtraOfflineQueues } from './planAndBkmOfflineSync'
import { countPendingOfflineMutations } from './offlineCacheAndQueue.mjs'
import DailyActionIcon from './DailyPlanActionIcon'
import type { User } from './types'
import {
  detectUnclearWork,
  loadLocalResolvedIds,
  UNCLEAR_WORK_EVENT,
  type UnclearWorkKind,
} from './unclearWorkModel'
import { formatWitTimestamp, witGreeting, witToday } from './witTime'
import './portal-home.css'

type Row = Record<string, unknown> & { id: string }
type Period = { daily: Row[]; actual: Row[] }
type MenuGroup = { label: string; items: { id: string; label: string }[] }
type PendingUrgentItem = { kind: UnclearWorkKind; shortLabel: string; count: number }
type PendingCache = {
  draftQcCount: number
  draftUpdatedAtMs: number
  unclearTotal: number
  unclearUrgent: PendingUrgentItem[]
  planUpdatedAtMs: number
}

const monthTitle = (date: string) => new Intl.DateTimeFormat('id-ID', { month:'long', year:'numeric' }).format(new Date(date+'-01T12:00:00'))
const dateLabel = (date: string) => new Intl.DateTimeFormat('id-ID', { day:'numeric', month:'short' }).format(new Date(date+'T12:00:00'))
const format = new Intl.NumberFormat('id-ID',{maximumFractionDigits:2})
const ha = (area:number) => format.format(area)+' Ha'
const pct = (ratio:number) => format.format(ratio*100)+'%'

function pendingCacheKey(user: User): string {
  return 'qc_home_pending_cache_v2:' + (user.firebaseUid || user.username || 'anon')
}

function readPendingCache(user: User): PendingCache | null {
  try {
    const raw = localStorage.getItem(pendingCacheKey(user))
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<PendingCache>
    return {
      draftQcCount: Number(parsed.draftQcCount) || 0,
      draftUpdatedAtMs: Number(parsed.draftUpdatedAtMs) || 0,
      unclearTotal: Number(parsed.unclearTotal) || 0,
      unclearUrgent: Array.isArray(parsed.unclearUrgent) ? parsed.unclearUrgent : [],
      planUpdatedAtMs: Number(parsed.planUpdatedAtMs) || 0,
    }
  } catch {
    return null
  }
}

function writePendingCache(user: User, next: PendingCache): void {
  try {
    localStorage.setItem(pendingCacheKey(user), JSON.stringify(next))
  } catch {
    // Ignore storage quota errors.
  }
}

async function loadPeriod(path: string, first: string, last: string, username?:string) {
  const db = firestoreDb
  if (!db) throw new Error('Data belum tersedia.')
  const scoped = username ? [where('inputtedBy','==',username)] : []
  const snapshot = await getPlanDocsWithCache(query(collection(db,path),where('date','>=',first),where('date','<=',last),...scoped))
  return snapshot.docs.map(item => ({...item.data(),id:item.id}))
}

function daysWithTotals(month:string, period:Period){
  const totals = new Map(monthDays(month).map(date=>[date,{date,plan:0,actual:0}]))
  for (const row of period.daily) {
    const day = totals.get(text(row.date))
    if (day) day.plan += number(row.areaHa)
  }
  for (const row of period.actual) {
    const day = totals.get(text(row.date))
    if (day) day.actual += number(row.actualAreaHa)
  }
  return [...totals.values()]
}

function Attainment({days}:{days:ReturnType<typeof daysWithTotals>}){
  const ratios=days.map(day=>day.plan>0 ? day.actual/day.plan : null)
  if (ratios.every(ratio=>ratio===null)) return <p>Belum ada target Daily Plan pada week ini.</p>
  const cap=Math.max(1.25,...ratios.map(ratio=>ratio||0))
  const total=days.reduce((sum,day)=>({plan:sum.plan+day.plan,actual:sum.actual+day.actual}),{plan:0,actual:0})
  const x=(index:number)=>100*(index+.5)/days.length
  const y=(ratio:number)=>90-80*ratio/cap
  let path='',previous=false
  ratios.forEach((ratio,index)=>{
    if(ratio!==null) path+=(previous?' L ':' M ')+x(index)+' '+y(ratio)
    previous=ratio!==null
  })
  return <>
    <p className="home-score"><strong>{pct(total.actual/total.plan)}</strong> {ha(total.actual)} dari target {ha(total.plan)}</p>
    <div className="home-line" role="img" aria-label="Grafik pencapaian harian. Garis putus-putus menunjukkan target 100 persen.">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <line x1="0" y1={y(1)} x2="100" y2={y(1)} className="home-target" vectorEffect="non-scaling-stroke"/>
        <path d={path} fill="none" stroke="currentColor" strokeWidth="2.5" vectorEffect="non-scaling-stroke"/>
      </svg>
      {ratios.map((ratio,index)=>ratio===null?null:<span className="home-point" key={days[index].date}
        title={dateLabel(days[index].date)+' · '+pct(ratio)} style={{left:x(index)+'%',top:y(ratio)+'%'}}/>)}
    </div>
    <div className="home-chart-dates" style={{gridTemplateColumns:`repeat(${days.length},minmax(0,1fr))`}}>{days.map(day=><span key={day.date}>{day.date.slice(-2)}</span>)}</div>
    <details><summary>Angka per tanggal · Target 100%</summary><table className="home-numbers">
      <thead><tr><th>Tanggal</th><th>Plan</th><th>Aktual</th><th>Capaian</th></tr></thead>
      <tbody>{days.map((day,index)=><tr key={day.date}><th scope="row">{dateLabel(day.date)}</th><td>{ha(day.plan)}</td><td>{ha(day.actual)}</td><td>{ratios[index]===null?'—':pct(ratios[index])}</td></tr>)}</tbody>
    </table></details>
  </>
}

function ActivityHabit({year}:{year:string}){
  const [data,setData]=useState<Row[]|null>(null)
  const [error,setError]=useState(false)
  const [selected,setSelected]=useState('')
  useEffect(()=>{
    let active=true
    loadPeriod('daily_reports',year+'-01-01',year+'-12-31')
      .then(rows=>{if(active)setData(rows)}).catch(()=>{if(active)setError(true)})
    return()=>{active=false}
  },[year])
  if(error)return <p role="status">Habit Plan gagal dimuat.</p>
  if(!data)return <p role="status">Memuat Habit Plan…</p>
  const activities=new Map<string,{label:string;jobs:Set<string>;months:Map<string,Map<string,number>>}>()
  for(const row of data){
    const label=text(row.activity||row.description)
    if(!label || number(row.actualAreaHa)<=0)continue
    const key=label.toLocaleLowerCase('id-ID')
    const entry=activities.get(key)??{label,jobs:new Set<string>(),months:new Map<string,Map<string,number>>()}
    activities.set(key,entry)
    entry.jobs.add(text(row.workGroupId||row.qcRecordId)||row.id)
    const month=text(row.date).slice(0,7)
    const paddocks=entry.months.get(month)??new Map<string,number>()
    entry.months.set(month,paddocks)
    const pid=text(row.pid)||'Tanpa paddock'
    paddocks.set(pid,(paddocks.get(pid)||0)+number(row.actualAreaHa))
  }
  const ranking=[...activities].sort(([,a],[,b])=>b.jobs.size-a.jobs.size||a.label.localeCompare(b.label,'id-ID')).slice(0,4)
  const detail = selected ? activities.get(selected) : undefined
  return <>
    <p>Total pekerjaan pada {year}</p>
    {ranking.length===0&&<p>Belum ada pekerjaan tercatat.</p>}
    <div className="home-list">{ranking.map(([id,entry],index)=><button key={id} type="button" aria-pressed={selected===id} onClick={()=>setSelected(id)}>
      <span>{index+1}. {entry.label}</span><strong>{entry.jobs.size} pekerjaan</strong>
    </button>)}</div>
    {detail&&<div className="home-habit-detail ui-view-transition" key={selected}><h3>{detail.label}</h3>{Array.from({length:12},(_,index)=>{
      const month=year+'-'+String(index+1).padStart(2,'0')
      const paddocks=detail.months.get(month)
      return <div key={month}><strong>{monthTitle(month)}</strong><span>{paddocks?[...paddocks].map(([pid,area])=>pid+' · '+ha(area)).join(', '):'—'}</span></div>
    })}</div>}
  </>
}

export default function PortalHome({user,offline=false,groups,showPlan,showHabits,showHold,open,openCalendar,openQcDrafts}:{
  user:User;offline?:boolean;groups:MenuGroup[];showPlan:boolean;showHabits:boolean;showHold:boolean;
  open:(id:string)=>void;openCalendar:(date:string,monthView?:boolean)=>void;openQcDrafts?:()=>void
}){
  const todayWit=witToday()
  const [month,setMonth]=useState(()=>todayWit.slice(0,7))
  const [week,setWeek]=useState(()=>weekFromDate(todayWit))
  const [dark,setDark]=useState(()=>localStorage.getItem('qc-home-theme')==='dark')
  const [period,setPeriod]=useState<Period|null>(null)
  const [hold,setHold]=useState<Row[]|null>(null)
  const [planError,setPlanError]=useState(false)
  const [holdError,setHoldError]=useState(false)
  const [habitOpened,setHabitOpened]=useState(false)
  const [queueCount,setQueueCount]=useState(0)
  const [hasCultivatorDraft,setHasCultivatorDraft]=useState(false)
  const [pendingCache,setPendingCache]=useState<PendingCache|null>(()=>readPendingCache(user))
  const [unclearRevision,setUnclearRevision]=useState(0)
  const { weeks: monthWeeks } = useMonthWeekConfig(month)

  useEffect(()=>{
    if(!monthWeeks.length)return
    if(!monthWeeks.some(w=>w.code===week)){
      setWeek(month===todayWit.slice(0,7)?resolveWeekFromDate(todayWit,monthWeeks):monthWeeks[0].code)
    }
  },[month,monthWeeks,week,todayWit])

  useEffect(()=>{
    const onUnclearChange=()=>setUnclearRevision(v=>v+1)
    window.addEventListener(UNCLEAR_WORK_EVENT,onUnclearChange)
    return()=>window.removeEventListener(UNCLEAR_WORK_EVENT,onUnclearChange)
  },[])

  useEffect(()=>{
    let active=true
    const refreshQueues=()=>{
      void operationalQueuedRecords().then(jobs=>{
        if(!active)return
        const own=jobs.filter(j=>!user.firebaseUid||j.uploaderUid===user.firebaseUid)
        const outboxCount=user.firebaseUid?countPendingOfflineMutations(user.firebaseUid):0
        setQueueCount(own.length+outboxCount)
      }).catch(()=>{
        if(!active)return
        setQueueCount(user.firebaseUid?countPendingOfflineMutations(user.firebaseUid):0)
      })
    }
    refreshQueues()
    const syncOutbox=()=>{
      if(typeof navigator!=='undefined'&&navigator.onLine){
        void flushAllExtraOfflineQueues(user).finally(refreshQueues)
      }
    }
    syncOutbox()
    window.addEventListener('online',syncOutbox)
    const cultKey='cultivator:'+(user.firebaseUid||user.username||'local')
    void loadDraft<{rows?:unknown[]}>(cultKey).then(saved=>{
      if(!active)return
      setHasCultivatorDraft(Boolean(saved&&Array.isArray(saved.rows)&&saved.rows.length>0))
    }).catch(()=>{})
    return()=>{active=false;window.removeEventListener('online',syncOutbox)}
  },[user.firebaseUid,user.username])

  useEffect(()=>{
    if(!showPlan&&!showHold)return
    let active=true
    const days=monthDays(month),start=days[0],end=days.at(-1)!
    if(showPlan)void Promise.all([loadPeriod('daily_plans',start,end),loadPeriod('daily_reports',start,end)])
      .then(([daily,actual])=>{if(active)setPeriod({daily,actual})}).catch(()=>{if(active)setPlanError(true)})
    if(showHold)void loadPeriod('qc_records',start,end,user.role.startsWith('mandor_')?user.username:undefined)
      .then(rows=>{if(active)setHold(rows)}).catch(()=>{if(active)setHoldError(true)})
    return()=>{active=false}
  },[showPlan,showHold,month,user.role,user.username,unclearRevision])

  const days = period?daysWithTotals(month,period):[]
  const scheduled = days.filter(day=>day.plan||day.actual)
  const holds=(hold||[]).flatMap(row=>Array.isArray(row.holdIntervals)?row.holdIntervals.map((item,index)=>({
    id:row.id+'-'+index,date:text(row.date),reason:text(item.reason)||'Hold',closed:Boolean(text(item.end)),pid:text(row.paddock),
  })):[]).sort((a,b)=>b.date.localeCompare(a.date))

  // Shared Pekerjaan Belum Jelas detection (exact same model & 1-day WIT overdue rule).
  const userScope=user.firebaseUid||user.username||'default'
  const liveUnclear=period
    ? detectUnclearWork({
        dailyPlans:period.daily,
        dailyReports:period.actual,
        qcRecords:hold||[],
        todayWit,
        localResolvedIds:loadLocalResolvedIds(userScope),
      }).summary
    : null
  const liveDraftQcCount=hold?(hold.filter(r=>text(r.saveType).toLowerCase()==='draft').length+(hasCultivatorDraft?1:0)):(hasCultivatorDraft?1:null)

  useEffect(()=>{
    if(liveUnclear===null&&liveDraftQcCount===null)return
    const now=Date.now()
    const current=readPendingCache(user)||{draftQcCount:0,draftUpdatedAtMs:0,unclearTotal:0,unclearUrgent:[],planUpdatedAtMs:0}
    const next:PendingCache={
      draftQcCount:liveDraftQcCount!==null?liveDraftQcCount:current.draftQcCount,
      draftUpdatedAtMs:liveDraftQcCount!==null?now:current.draftUpdatedAtMs,
      unclearTotal:liveUnclear!==null?liveUnclear.total:current.unclearTotal,
      unclearUrgent:liveUnclear!==null
        ? liveUnclear.urgentTop.slice(0,3).map(u=>({kind:u.kind,shortLabel:u.shortLabel,count:u.count}))
        : current.unclearUrgent,
      planUpdatedAtMs:liveUnclear!==null?now:current.planUpdatedAtMs,
    }
    writePendingCache(user,next)
    setPendingCache(next)
  },[liveUnclear?.total,liveDraftQcCount,user.firebaseUid,user.username,unclearRevision])

  const draftCount=liveDraftQcCount??pendingCache?.draftQcCount??0
  const unclearTotal=liveUnclear?.total??pendingCache?.unclearTotal??0
  const unclearUrgent:PendingUrgentItem[]=liveUnclear
    ? liveUnclear.urgentTop.slice(0,3).map(u=>({kind:u.kind,shortLabel:u.shortLabel,count:u.count}))
    : (pendingCache?.unclearUrgent||[])
  const totalPendingWork=draftCount+unclearTotal
  const canOpenUnclear=canViewAccess(user,'data_plan_reconciliation')||canViewAccess(user,'data_plan_daily')||canViewAccess(user,'data_plan_actual')

  // Today's WIT QC summary counts
  const todayRecords=(hold||[]).filter(r=>text(r.date)===todayWit)
  const todaySpray=todayRecords.filter(r=>text(r.formType)==='spray').length
  const todayFert=todayRecords.filter(r=>text(r.formType)==='fertilizer').length
  const todayDrafts=todayRecords.filter(r=>text(r.saveType).toLowerCase()==='draft').length

  const canSpray=canViewAccess(user,'qc_spraying')
  const canFert=canViewAccess(user,'qc_fertilizer')
  const canCult=canViewAccess(user,'qc_cultivator')
  const hasQuickQc=canSpray||canFert||canCult

  function changeMonth(value:string){
    if(value===month||!monthDays(value).length)return
    setMonth(value);setWeek('W1');setPeriod(null);setHold(null);setPlanError(false);setHoldError(false)
  }
  function toggleTheme(){
    const next=!dark
    setDark(next)
    try{localStorage.setItem('qc-home-theme',next?'dark':'light')}catch{}
  }

  return <section className="qc-home" data-theme={dark?'dark':'light'}>
    {/* 1. Identity Bar */}
    <div className="prd-home-identity">
      <div>
        <h2 className="prd-home-greeting">{witGreeting()}, {user.fullName}</h2>
        <div style={{display:'flex',gap:8,alignItems:'center',flexWrap:'wrap',marginTop:6}}>
          <span className="prd-home-role-chip">{user.role.replaceAll('_',' ')}</span>
          <span style={{fontSize:13,color:'var(--teks-lembut)'}}>{dateLabel(todayWit)} · WIT</span>
        </div>
      </div>
      <div className="home-controls">
        <span className={'prd-conn-pill '+(offline?'is-offline':'is-online')}>
          <span className="prd-conn-shape" aria-hidden="true"/>
          <span>{offline?'Offline':'Online'}</span>
        </span>
        {(showPlan||showHold||showHabits)&&<input type="month" aria-label="Bulan ringkasan" value={month} onChange={event=>changeMonth(event.target.value)}/>}
        <button className="home-theme" type="button" aria-pressed={dark} aria-label="Mode gelap Beranda" onClick={toggleTheme}><span aria-hidden="true">{dark?'☀':'☾'}</span></button>
      </div>
    </div>

    {/* 2. Penanda Pekerjaan Belum Selesai (PRD Fase 2 — sinkron dengan Pekerjaan Belum Jelas) */}
    <section className={'prd-pending-banner '+(totalPendingWork>0?'has-items':'is-calm')} aria-label="Penanda pekerjaan belum selesai">
      <div className="prd-pending-head">
        <div>
          <span style={{fontSize:13,fontWeight:600,display:'block'}}>{totalPendingWork>0?'Perlu diselesaikan':'Status pekerjaan'}</span>
          {totalPendingWork>0
            ? <strong className="prd-pending-total">{totalPendingWork} pekerjaan menggantung</strong>
            : <strong style={{fontSize:18}}>Semua pekerjaan beres untuk periode ini</strong>}
        </div>
        {totalPendingWork>0&&<div className="prd-pending-chips">
          {draftCount>0&&canViewAccess(user,'qc_records')&&<button type="button" className="prd-pending-chip" onClick={()=>openQcDrafts?openQcDrafts():open('qc/records')}>{draftCount} draft QC →</button>}
          {unclearUrgent.map(entry=>canOpenUnclear&&(
            <button key={entry.kind} type="button" className="prd-pending-chip" onClick={()=>open('plan/unclear')}>
              {entry.count} {entry.shortLabel} →
            </button>
          ))}
          {unclearTotal>0&&unclearUrgent.length===0&&canOpenUnclear&&(
            <button type="button" className="prd-pending-chip" onClick={()=>open('plan/unclear')}>
              {unclearTotal} pekerjaan belum jelas →
            </button>
          )}
        </div>}
      </div>
      {(offline||pendingCache)&&(
        <div className="prd-pending-timestamps">
          {pendingCache?.draftUpdatedAtMs?<span>Draft QC: {formatWitTimestamp(pendingCache.draftUpdatedAtMs)}</span>:null}
          {pendingCache?.planUpdatedAtMs?<span>Pekerjaan belum jelas: {formatWitTimestamp(pendingCache.planUpdatedAtMs)}</span>:null}
          {offline&&<span>(Data terakhir tersimpan di perangkat)</span>}
        </div>
      )}
    </section>

    {/* 3. Kartu Antrean Belum Terkirim */}
    {queueCount>0&&<div className="prd-queue-card" role="status">
      <div><strong>{queueCount} rekaman menunggu dikirim ke server</strong><div style={{fontSize:13}}>Antrean lokal tetap aman di perangkat. Buka Data QC untuk memantau atau kirim ulang.</div></div>
      {canViewAccess(user,'qc_records')&&<button type="button" className="primary" onClick={()=>open('qc/records')}>Lihat Antrean →</button>}
    </div>}

    {/* 4. Tiga Aksi Utama QC */}
    {hasQuickQc&&<div className="prd-qc-actions-grid" aria-label="Aksi utama Form QC">
      {canSpray&&<button type="button" className="prd-qc-action-btn" onClick={()=>open('qc/spray')}>
        <strong>Input Spraying</strong>
        <small>Formulir penyemprotan lapangan</small>
      </button>}
      {canFert&&<button type="button" className="prd-qc-action-btn" onClick={()=>open('qc/fertilizer')}>
        <strong>Input Fertilizer</strong>
        <small>Formulir pemupukan lapangan</small>
      </button>}
      {canCult&&<button type="button" className="prd-qc-action-btn" onClick={()=>open('qc/cultivator')}>
        <strong>QC Cultivator</strong>
        <small>{hasCultivatorDraft?'Lanjutkan draft lokal':'Formulir pengolahan tanah'}</small>
      </button>}
    </div>}

    {/* 5. Ringkasan Hari Ini (WIT) */}
    {showHold&&<div className="prd-today-strip" aria-label="Ringkasan QC hari ini">
      <div className="prd-kpi-tile"><span>Spraying Hari Ini</span><strong>{todaySpray}</strong></div>
      <div className="prd-kpi-tile"><span>Fertilizer Hari Ini</span><strong>{todayFert}</strong></div>
      <div className="prd-kpi-tile"><span>Draft Hari Ini</span><strong>{todayDrafts}</strong></div>
      <div className="prd-kpi-tile"><span>Total Hari Ini (WIT)</span><strong>{todayRecords.length}</strong></div>
    </div>}

    {/* 6. Ringkasan Operasional */}
    <div className="home-grid">
      {showPlan&&<section className="home-card home-week">
        <div className="home-card-heading"><h3>Pencapaian target harian</h3><select aria-label="Week pencapaian" value={week} onChange={event=>setWeek(event.target.value)}>
          {monthWeeks.map(w=><option key={w.code} value={w.code}>{w.code} · {w.startDay}–{w.endDay}</option>)}
        </select></div>
        {planError?<p role="status">Ringkasan Plan gagal dimuat.</p>:period?<Attainment days={days.filter(day=>weekFromDate(day.date,monthWeeks)===week)}/>:<p role="status">Memuat Plan dan Aktual…</p>}
      </section>}
      {showPlan&&<section className="home-card"><div className="home-card-heading"><h3>Kalender Rekap</h3><button type="button" onClick={()=>openCalendar(month+'-01',true)}>Buka kalender <DailyActionIcon name="calendar"/></button></div>
        {period&&<><div className="home-totals"><span>Plan <strong>{ha(days.reduce((sum,day)=>sum+day.plan,0))}</strong></span><span>Aktual <strong>{ha(days.reduce((sum,day)=>sum+day.actual,0))}</strong></span></div>
          <div className="home-list">{scheduled.slice(-4).reverse().map(day=><button key={day.date} type="button" onClick={()=>openCalendar(day.date)}><strong>{dateLabel(day.date)}</strong><span>Plan {ha(day.plan)} · Aktual {ha(day.actual)}</span></button>)}</div>
        </>}
      </section>}
      {showHabits&&<section className="home-card"><h3>Habit Plan</h3><details onToggle={event=>{if(event.currentTarget.open)setHabitOpened(true)}}><summary>Ranking aktivitas {month.slice(0,4)}</summary>
        {habitOpened&&<ActivityHabit key={month.slice(0,4)} year={month.slice(0,4)}/>}
      </details></section>}
      {showHold&&<section className="home-card"><div className="home-card-heading"><h3>Kejadian Hold</h3><button type="button" onClick={()=>open('qc/records')}>Data QC <span aria-hidden="true">→</span></button></div>
        {holdError?<p role="status">Data Hold gagal dimuat.</p>:hold?<><strong>{holds.filter(item=>!item.closed).length} Hold masih terbuka</strong>
          <ul className="home-holds">{holds.slice(0,4).map(item=><li key={item.id}><span>{item.reason}</span><small>{dateLabel(item.date)} · {item.pid||'—'} · {item.closed?'Selesai':'Terbuka'}</small></li>)}</ul></>:<p role="status">Memuat Hold…</p>}
      </section>}
    </div>

    {/* 7. Akses Berkelompok ke Seluruh Menu */}
    <section className="home-card home-menu"><h3>Menu</h3><div className="home-grid">{groups.map(group=>group.items.length>0&&<div key={group.label}>
      <h4>{group.label}</h4><div className="home-list">{group.items.map(item=><button type="button" key={item.id} onClick={()=>open(item.id)}><span>{item.label}</span><span aria-hidden="true">→</span></button>)}</div>
    </div>)}</div></section>
  </section>
}
