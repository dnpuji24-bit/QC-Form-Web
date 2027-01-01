import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { collection, getDocs, query as fsQuery, where } from 'firebase/firestore'
import { firestoreDb } from './firebase'
import YinYangRefreshButton from './YinYangRefreshButton'
import MonthlyPlanPdfReport from './MonthlyPlanPdfReport'
import { exportAllPlanSummary } from './planSummaryExcelExport'
import { aggregateActivityShares, calculateMonthlyActivityAchievement, type MonthlyAchievementActualRow, type MonthlyActivityAchievement } from './activityAchievement'
import { mergeWeekCodesForMonth, monthDays, weekFromDate } from './planWeek'
import { useMonthWeekConfig } from './planWeekStore'
import { getCachedMasterCollection } from './masterDataCache'
import { witNowParts } from './witTime'
import { TableSkeletonRows } from './components/TableSkeletonRows'
import { TablePaginationFooter } from './components/TablePaginationFooter'
import { useDebouncedValue } from './hooks/useDebouncedValue'
import { useProgressiveRows } from './hooks/useProgressiveRows'
import { resolveActualQuantity } from './bkmActualSync.mjs'

type JobType='ALL'|'SPRAY'|'FERTILIZER'
type ActivityBasis='ACTUAL'|'PLAN'
type MonthlyRow={planLineId:string;monthKey:string;week:string;companyCode:string;farm:string;pid:string;activity:string;description:string;type:string;activityCategory:string;targetAreaHa:number;manualActualAreaHa:number;variety:string;stage:string;cancelled:boolean;sourceStatus:string}
type DailyRow={dailyPlanId:string;date:string;monthKey:string;shift:string;companyCode:string;farm:string;pid:string;activity:string;type:string;areaHa:number;sourceType:string;monthlyPlanLineId:string;foreman:string}
type ActualRow={actualReportId:string;date:string;monthKey:string;shift:string;companyCode:string;farm:string;pid:string;activity:string;type:string;actualAreaHa:number;dailyPlanId:string;monthlyPlanLineId:string;foreman:string}
type MasterPaddockRow={pid:string;companyCode:string;farm:string;areaPlantedHa:number}
type MasterActivityRow={description:string;activity:string;type:string;active:boolean}
type ActivityPieRow={activity:string;value:number}
type PaddockActivityCell={activity:string;area:number;dates:string[];manual:number}
type PaddockActivityMatrixRow={pid:string;companyCode:string;farm:string;paddockAreaHa:number;cells:PaddockActivityCell[]}
type DayProductivity={date:string;plan:number;actual:number}

const MONTHS=[
  ['01','Januari'],['02','Februari'],['03','Maret'],['04','April'],['05','Mei'],['06','Juni'],
  ['07','Juli'],['08','Agustus'],['09','September'],['10','Oktober'],['11','November'],['12','Desember'],
] as const

function text(value:unknown){return value===null||value===undefined?'':String(value).trim()}
function num(value:unknown){const n=Number(value||0);return Number.isFinite(n)?n:0}
function monthlyFromData(data:Record<string,unknown>):MonthlyRow{return{planLineId:text(data.planLineId||data.planCode),monthKey:text(data.monthKey||data.month),week:text(data.week),companyCode:text(data.companyCode).toUpperCase(),farm:text(data.farm),pid:text(data.pid).toUpperCase(),activity:text(data.activity||data.description),description:text(data.description),type:text(data.type).toUpperCase(),activityCategory:text(data.activityCategory).toUpperCase(),targetAreaHa:num(data.targetAreaHa),manualActualAreaHa:num(data.manualActualAreaHa),variety:text(data.variety||data.masterVariety),stage:text(data.stage),cancelled:data.cancelled===true,sourceStatus:text(data.sourceStatus)}}
function dailyFromData(data:Record<string,unknown>,id:string):DailyRow{return{dailyPlanId:text(data.dailyPlanId||id),date:text(data.date),monthKey:text(data.monthKey),shift:text(data.shift),companyCode:text(data.companyCode).toUpperCase(),farm:text(data.farm),pid:text(data.pid).toUpperCase(),activity:text(data.activity||data.description),type:text(data.type).toUpperCase(),areaHa:num(data.areaHa),sourceType:text(data.sourceType).toUpperCase(),monthlyPlanLineId:text(data.monthlyPlanLineId),foreman:text(data.foreman)}}
function actualFromData(data:Record<string,unknown>,id:string):ActualRow{return{actualReportId:text(data.actualReportId||id),date:text(data.date),monthKey:text(data.monthKey),shift:text(data.shift),companyCode:text(data.companyCode).toUpperCase(),farm:text(data.farm),pid:text(data.pid).toUpperCase(),activity:text(data.activity||data.description),type:text(data.type).toUpperCase(),actualAreaHa:resolveActualQuantity(data).areaHa,dailyPlanId:text(data.dailyPlanId),monthlyPlanLineId:text(data.monthlyPlanLineId),foreman:text(data.foreman)}}
function masterPaddockFromData(id:string,data:Record<string,unknown>):MasterPaddockRow{return{pid:text(data.pid||id).toUpperCase(),companyCode:text(data.companyCode).toUpperCase(),farm:text(data.farm),areaPlantedHa:num(data.areaPlantedHa)}}
function masterActivityFromData(data:Record<string,unknown>):MasterActivityRow{return{description:text(data.description),activity:text(data.activity),type:text(data.type).toUpperCase(),active:data.active!==false}}
function normalizeActivity(value:unknown){return text(value).normalize('NFKC').replace(/[\u200B-\u200D\uFEFF]/g,'').replace(/\u00A0/g,' ').replace(/\s+/g,' ').trim().toLocaleLowerCase('id-ID')}
function resolveJobType(typeValue:string,activity:string,description:string,index:Map<string,string>):Exclude<JobType,'ALL'>|''{const direct=text(typeValue).toUpperCase();if(direct==='SPRAY'||direct==='FERTILIZER')return direct;for(const value of [description,activity]){const mapped=index.get(normalizeActivity(value));if(mapped==='SPRAY'||mapped==='FERTILIZER')return mapped}const fallback=normalizeActivity(description||activity);if(/\b(spray|insecticide|herbicide|fungicide|rodenticide|pre emergence|post emergence|knockdown)\b/.test(fallback))return'SPRAY';if(/\b(fertilizer|fertiliser|top dressing|basalt dressing|bassalt dressing|single dressing|manuring)\b/.test(fallback))return'FERTILIZER';return''}
function fmtHa(value:number,digits=2){return new Intl.NumberFormat('id-ID',{minimumFractionDigits:digits,maximumFractionDigits:digits}).format(value)+' Ha'}
function fmtNumber(value:number,digits=2){return new Intl.NumberFormat('id-ID',{maximumFractionDigits:digits}).format(value)}
function fmtPct(value:number){return new Intl.NumberFormat('id-ID',{minimumFractionDigits:0,maximumFractionDigits:1}).format(value)+'%'}
function cancelled(row:MonthlyRow){return row.cancelled||row.sourceStatus.toUpperCase().includes('CANCEL')}
function shortDate(value:string){if(!value)return'-';const d=new Date(value+'T00:00:00');return Number.isNaN(d.getTime())?value:d.toLocaleDateString('id-ID',{day:'2-digit',month:'short'})}
function dayLabel(value:string){return String(Number(value.slice(-2)))}

type ActivityPidBreakdownRow = {
  pid: string
  companyCode: string
  farm: string
  weeks: string[]
  targetHa: number
  actualHa: number
  manualHa: number
}

function DailyProductivityChart({rows,onSelectDate}:{rows:DayProductivity[];onSelectDate?:(date:string)=>void}){
  const [hovered,setHovered]=useState<DayProductivity|null>(null)
  if(!rows.length)return <div className="summary-chart-empty">Tidak ada tanggal pada filter ini.</div>
  const visibleDays=rows.filter(r=>r.plan>0||r.actual>0)
  const plotRows=visibleDays.length?visibleDays:rows
  const step=74,padX=54,plotH=168,baseY=222
  const width=Math.max(640,plotRows.length*step+padX+28),height=268
  const max=Math.max(10,...plotRows.map(row=>Math.max(row.plan,row.actual)))
  const ticks=[0,0.25,0.5,0.75,1]

  const isoPillar=(cx:number,val:number,gradL:string,gradR:string,topCol:string,strokeCol:string,neonCol:string,label?:string)=>{
    const h=Math.max(6,(val/max)*plotH),yTop=baseY-h,halfW=10,skewY=5
    const leftFace=`M ${cx-halfW} ${yTop+skewY} L ${cx} ${yTop+skewY*2} L ${cx} ${baseY+skewY} L ${cx-halfW} ${baseY} Z`
    const rightFace=`M ${cx} ${yTop+skewY*2} L ${cx+halfW} ${yTop+skewY} L ${cx+halfW} ${baseY} L ${cx} ${baseY+skewY} Z`
    const topCap=`M ${cx} ${yTop} L ${cx+halfW} ${yTop+skewY} L ${cx} ${yTop+skewY*2} L ${cx-halfW} ${yTop+skewY} Z`
    return <g className="iso-pillar" style={{['--iso-neon' as string]:neonCol}}>
      <path d={leftFace} fill={`url(#${gradL})`}/>
      <path d={rightFace} fill={`url(#${gradR})`}/>
      <path d={topCap} fill={topCol} stroke={strokeCol} strokeWidth="1.2"/>
      <path className="iso-cap-wave" d={topCap} fill="none" stroke={strokeCol}/>
      {label&&<>
        <line x1={cx} y1={yTop-2} x2={cx} y2={yTop-15} stroke="rgba(255,255,255,0.45)" strokeWidth="1" strokeDasharray="2 2"/>
        <text x={cx} y={yTop-19} textAnchor="middle" fill="#ffffff" fontSize="9.5" fontWeight="800">{label}</text>
      </>}
    </g>
  }

  return <div className="iso-chart-stage">
    <div className={'iso-tooltip'+(hovered?' show':'')}>
      {hovered?`${hovered.date} · Plan ${fmtHa(hovered.plan,1)} · Aktual ${fmtHa(hovered.actual,1)} (${hovered.plan>0?Math.round((hovered.actual/hovered.plan)*100):0}%)`:''}
    </div>
    <svg className="iso-chart-svg" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Produktivitas harian 3D Isometrik Daily Plan dibanding Aktual Plan">
      <defs>
        <linearGradient id="iso_cy_l" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#0284c7"/><stop offset="100%" stopColor="#0c1929"/></linearGradient>
        <linearGradient id="iso_cy_r" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#38bdf8"/><stop offset="100%" stopColor="#0f2942"/></linearGradient>
        <linearGradient id="iso_em_l" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#059669"/><stop offset="100%" stopColor="#071f17"/></linearGradient>
        <linearGradient id="iso_em_r" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#34d399"/><stop offset="100%" stopColor="#0b3326"/></linearGradient>
        <linearGradient id="iso_or_l" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#ea580c"/><stop offset="100%" stopColor="#271209"/></linearGradient>
        <linearGradient id="iso_or_r" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#fb923c"/><stop offset="100%" stopColor="#3b1a0c"/></linearGradient>
      </defs>
      {ticks.map((ratio,index)=>{
        const yPos=baseY-ratio*plotH
        return <g key={index}>
          <line x1={padX} y1={yPos} x2={width-16} y2={yPos} stroke="rgba(255,255,255,0.08)" strokeDasharray="2 3"/>
          <text x={padX-18} y={yPos+3.5} textAnchor="end" fontSize="10" fontWeight="700" fill="#94a3b8">{fmtNumber(max*ratio,0)}</text>
          <polygon points={`${padX-12},${yPos-3} ${padX-6},${yPos} ${padX-12},${yPos+3}`} fill="#475569"/>
        </g>
      })}
      {plotRows.map((row,index)=>{
        const cx=padX+step*index+step/2
        const met=row.actual>=row.plan&&row.actual>0
        const pctDay=row.plan>0?`${Math.round((row.actual/row.plan)*100)}%`:row.actual>0?'100%':'0%'
        return <g
          key={row.date}
          className="iso-day-group"
          role={onSelectDate?'button':undefined}
          tabIndex={onSelectDate?0:undefined}
          onMouseEnter={()=>setHovered(row)}
          onMouseLeave={()=>setHovered(null)}
          onClick={()=>onSelectDate?.(row.date)}
          onKeyDown={e=>{if(onSelectDate&&(e.key==='Enter'||e.key===' ')){e.preventDefault();onSelectDate(row.date)}}}
        >
          {row.plan>0&&isoPillar(cx-12,row.plan,'iso_cy_l','iso_cy_r','#7dd3fc','#e0f2fe','rgba(56,189,248,0.78)')}
          {row.actual>0
            ?isoPillar(cx+11,row.actual,met?'iso_em_l':'iso_or_l',met?'iso_em_r':'iso_or_r',met?'#6ee7b7':'#fdba74',met?'#d1fae5':'#ffedd5',met?'rgba(52,211,153,0.8)':'rgba(251,146,60,0.8)',`${fmtNumber(row.actual,0)} Ha`)
            :<text x={cx+11} y={baseY-6} textAnchor="middle" fill="#fb7185" fontSize="9.5" fontWeight="800">0</text>}
          <text x={cx} y={baseY+24} textAnchor="middle" fontSize="11" fontWeight="800" fill={met?'#6ee7b7':'#fbbf24'}>Tgl {dayLabel(row.date)}</text>
          <text x={cx} y={baseY+37} textAnchor="middle" fontSize="9.5" fontWeight="600" fill="#94a3b8">{pctDay}</text>
        </g>
      })}
    </svg>
    <div className="iso-legend-dark">
      <span><i className="iso-legend-dot" style={{background:'#38bdf8'}}/>Daily Plan (Ha)</span>
      <span><i className="iso-legend-dot" style={{background:'#34d399'}}/>Aktual ≥ Plan</span>
      <span><i className="iso-legend-dot" style={{background:'#fb923c'}}/>Aktual &lt; Plan</span>
      {onSelectDate&&<span style={{marginLeft:'auto',color:'#94a3b8'}}>Klik pilar tanggal untuk buka Calendar Rekap →</span>}
    </div>
  </div>
}

const MP_HA_PALETTE=[
  {gradId:'mp_ha_0',c1:'#058c5f',c2:'#046645',solid:'#046645',neon:'rgba(4,102,69,0.72)',textCol:'#ffffff'},
  {gradId:'mp_ha_1',c1:'#34d399',c2:'#0d9488',solid:'#0d9488',neon:'rgba(16,185,129,0.75)',textCol:'#ffffff'},
  {gradId:'mp_ha_2',c1:'#f43f5e',c2:'#be123c',solid:'#e11d48',neon:'rgba(244,63,94,0.72)',textCol:'#ffffff'},
  {gradId:'mp_ha_3',c1:'#475569',c2:'#1e293b',solid:'#334155',neon:'rgba(100,116,139,0.65)',textCol:'#ffffff'},
] as const

function MonthlyProgressDonut({target,actual}:{target:number;actual:number}){
  const [hoveredKey,setHoveredKey]=useState<string|null>(null)
  const progress=target>0?(actual/target)*100:0
  const remaining=Math.max(target-actual,0)
  const over=Math.max(actual-target,0)
  const remPct=target>0?(remaining/target)*100:0
  const overPct=target>0?(over/target)*100:0

  const rawMetrics=[
    {key:'target',num:'01',label:'Target',ha:target,pctText:'100%'},
    {key:'aktual',num:'02',label:'Aktual',ha:actual,pctText:fmtPct(progress)},
    {key:'sisa',num:'03',label:'Sisa',ha:remaining,pctText:fmtPct(remPct)},
    {key:'over',num:'04',label:'Over',ha:over,pctText:fmtPct(overPct)},
  ]
  const sortedPos=rawMetrics.filter(m=>m.ha>0).sort((a,b)=>b.ha-a.ha)
  const maxHa=sortedPos[0]?.ha||1
  const totalHaSum=sortedPos.reduce((s,m)=>s+m.ha,0)||1
  const colorMap=new Map<string,(typeof MP_HA_PALETTE)[number]>()
  sortedPos.forEach((m,i)=>colorMap.set(m.key,MP_HA_PALETTE[i%MP_HA_PALETTE.length]))

  const cx=120,cy=114
  const mPolar=(rad:number,deg:number)=>{const a=(deg-90)*Math.PI/180;return[cx+rad*Math.cos(a),cy+rad*Math.sin(a)] as const}
  const solidWedge=(rad:number,a0:number,a1:number)=>{
    const span=Math.max(0.5,a1-a0)
    if(span>=359.9)return `M ${cx} ${cy-rad} A ${rad} ${rad} 0 1 1 ${cx-0.01} ${cy-rad} Z`
    const large=span>180?1:0
    const[x1,y1]=mPolar(rad,a0),[x2,y2]=mPolar(rad,a1)
    return `M ${cx} ${cy} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${rad} ${rad} 0 ${large} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z`
  }
  const arcStroke=(rad:number,a0:number,a1:number)=>{
    const span=Math.max(0.5,a1-a0)
    const large=span>180?1:0
    const[x1,y1]=mPolar(rad,a0),[x2,y2]=mPolar(rad,a1)
    return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${rad} ${rad} 0 ${large} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`
  }

  let curA=0
  const wedges=sortedPos.map(m=>{
    const pal=colorMap.get(m.key)||MP_HA_PALETTE[0]
    const sweep=(m.ha/totalHaSum)*360
    const a0=curA,a1=curA+sweep
    curA=a1
    const r=Math.round(56+(m.ha/maxHa)*40)
    return{...m,a0,a1,sweep,r,pal}
  })

  return <div className="monthly-stepped-wrap">
    <div className="monthly-stepped-stage">
      <svg className="monthly-stepped-svg" viewBox="0 0 240 232" role="img" aria-label="Progress Monthly Plan berdasarkan besaran Ha">
        <defs>
          {MP_HA_PALETTE.map(pal=><linearGradient key={pal.gradId} id={pal.gradId} x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stopColor={pal.c1}/><stop offset="100%" stopColor={pal.c2}/></linearGradient>)}
          <radialGradient id="mp_shadow" cx="50%" cy="50%" r="50%"><stop offset="0%" stopColor="rgba(0,31,31,0.18)"/><stop offset="100%" stopColor="rgba(0,31,31,0)"/></radialGradient>
        </defs>
        <ellipse cx="120" cy="214" rx="76" ry="11" fill="url(#mp_shadow)"/>
        {wedges.length?wedges.map(sl=>{
          const mid=(sl.a0+sl.a1)/2,radM=(mid-90)*Math.PI/180
          const dx=(Math.cos(radM)*8).toFixed(1),dy=(Math.sin(radM)*8).toFixed(1)
          const[lx,ly]=mPolar(sl.r*0.57,mid)
          const fSize=sl.sweep>=110?14.5:sl.sweep>=55?12:10
          return <g
            key={sl.key}
            className={'mp-slice'+(hoveredKey===sl.key?' is-hovered':'')}
            style={{['--dx' as string]:dx+'px',['--dy' as string]:dy+'px',['--neon' as string]:sl.pal.neon}}
            onMouseEnter={()=>setHoveredKey(sl.key)}
            onMouseLeave={()=>setHoveredKey(null)}
          >
            <path d={solidWedge(sl.r,sl.a0,sl.a1)} fill={`url(#${sl.pal.gradId})`}/>
            <path className="mp-wave-arc" d={arcStroke(sl.r+3,sl.a0+1.5,sl.a1-1.5)} fill="none" stroke={sl.pal.solid} strokeLinecap="round"/>
            <text x={lx.toFixed(1)} y={(ly-1).toFixed(1)} textAnchor="middle" fill={sl.pal.textCol} fontSize={fSize} fontWeight="800">{fmtHa(sl.ha,1)}</text>
            <text x={lx.toFixed(1)} y={(ly+12).toFixed(1)} textAnchor="middle" fill="rgba(255,255,255,0.9)" fontSize="9.5" fontWeight="700">{sl.label} ({sl.pctText})</text>
          </g>
        }):<text x="120" y="118" textAnchor="middle" fill="#455252" fontSize="12">Belum ada data Ha</text>}
      </svg>
    </div>
    <div className="mp-metric-strip">
      {rawMetrics.map(m=>{
        const pal=colorMap.get(m.key)
        const solid=pal?.solid||'#94a3b8'
        const dots=m.ha>0?Math.min(5,Math.max(1,Math.round((m.ha/maxHa)*5))):0
        return <button
          key={m.key}
          type="button"
          className={'mp-metric-card ux-bounce-glass'+(hoveredKey===m.key?' is-neon-active':'')}
          style={{['--mp-col' as string]:solid}}
          onMouseEnter={()=>setHoveredKey(m.key)}
          onMouseLeave={()=>setHoveredKey(null)}
        >
          <span className="mp-metric-num">{m.num}</span>
          <span>{m.label}</span>
          <strong>{fmtHa(m.ha,1)}</strong>
          <span className="mp-dots">{[1,2,3,4,5].map(n=><i key={n} className={'mp-dot'+(n<=dots?' on':'')}/>)}</span>
        </button>
      })}
    </div>
  </div>
}

const ROSE_PIE_PALETTE=[
  {id:'g0',start:'#f45c96',end:'#c92f7b',neon:'rgba(244,92,150,0.78)',solid:'#e13b86'},
  {id:'g1',start:'#fb923c',end:'#ea431d',neon:'rgba(251,146,60,0.78)',solid:'#f97316'},
  {id:'g2',start:'#facc15',end:'#f59e0b',neon:'rgba(250,204,21,0.78)',solid:'#eab308'},
  {id:'g3',start:'#2dd4bf',end:'#046645',neon:'rgba(45,212,191,0.8)',solid:'#0d9488'},
  {id:'g4',start:'#818cf8',end:'#6344d4',neon:'rgba(129,140,248,0.78)',solid:'#6d4aff'},
  {id:'g5',start:'#38bdf8',end:'#0284c7',neon:'rgba(56,189,248,0.78)',solid:'#0284c7'},
] as const

function ActivityCompositionPie({
  rows,basisLabel,pidCounts,onSelect,
}:{rows:ActivityPieRow[];basisLabel:string;pidCounts:Map<string,number>;onSelect:(activity:string)=>void}){
  const [hoveredIdx,setHoveredIdx]=useState<number|null>(null)
  const positive=rows.filter(row=>row.value>0),total=positive.reduce((sum,row)=>sum+row.value,0)
  if(!total)return <div className="summary-chart-empty">Belum ada luasan {basisLabel.toLowerCase()} pada filter ini.</div>

  const cx=230,cy=230,rHub=64,rInner=76,rMin=148,rMax=204
  const maxVal=Math.max(1,...positive.map(r=>r.value))
  const polar=(r:number,deg:number)=>{const rad=(deg-90)*Math.PI/180;return[cx+r*Math.cos(rad),cy+r*Math.sin(rad)] as const}
  const annularArc=(rIn:number,rOut:number,a0:number,a1:number)=>{
    const span=Math.max(0.5,a1-a0)
    if(span>=359.9){
      return `M ${cx} ${cy-rOut} A ${rOut} ${rOut} 0 1 1 ${cx-0.01} ${cy-rOut} Z M ${cx} ${cy-rIn} A ${rIn} ${rIn} 0 1 0 ${cx-0.01} ${cy-rIn} Z`
    }
    const large=span>180?1:0
    const[x1,y1]=polar(rOut,a0),[x2,y2]=polar(rOut,a1),[x3,y3]=polar(rIn,a1),[x4,y4]=polar(rIn,a0)
    return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${rOut} ${rOut} 0 ${large} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} L ${x3.toFixed(2)} ${y3.toFixed(2)} A ${rIn} ${rIn} 0 ${large} 0 ${x4.toFixed(2)} ${y4.toFixed(2)} Z`
  }
  const outerArc=(rOut:number,a0:number,a1:number)=>{
    const span=Math.max(0.5,a1-a0),large=span>180?1:0
    const[x1,y1]=polar(rOut,a0),[x2,y2]=polar(rOut,a1)
    return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${rOut} ${rOut} 0 ${large} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`
  }

  let curDeg=-35
  const slices=positive.map((row,idx)=>{
    const pal=ROSE_PIE_PALETTE[idx%ROSE_PIE_PALETTE.length]
    const percent=(row.value/total)*100
    const sweep=(row.value/total)*360
    const a0=curDeg,a1=curDeg+sweep
    curDeg=a1
    const rOut=Math.round(rMin+(row.value/maxVal)*(rMax-rMin))
    const pidCount=pidCounts.get(normalizeActivity(row.activity))||0
    return{...row,idx,pal,percent,sweep,a0,a1,rOut,pidCount}
  })
  const activeNeon=hoveredIdx!==null?slices[hoveredIdx]?.pal.solid||'#33b88c':'#33b88c'

  return <div className="rose-pie-layout">
    <div className={'rose-pie-stage'+(hoveredIdx!==null?' is-waving':'')} style={{['--hub-neon' as string]:activeNeon}}>
      <svg className="rose-pie-svg" viewBox="0 0 460 460" role="img" aria-label={'Pilih activity dari grafik '+basisLabel}>
        <defs>
          {ROSE_PIE_PALETTE.map(pal=><linearGradient key={pal.id} id={'rose_'+pal.id} x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stopColor={pal.start}/><stop offset="100%" stopColor={pal.end}/></linearGradient>)}
          <radialGradient id="rose_hub_grad" cx="35%" cy="30%" r="70%"><stop offset="0%" stopColor="#ffffff"/><stop offset="78%" stopColor="#f5f7f6"/><stop offset="100%" stopColor="#e3e8e6"/></radialGradient>
        </defs>
        <circle className="neon-wave-hub-ring" cx="230" cy="230" r="68"/>
        {slices.map(sl=>{
          const mid=(sl.a0+sl.a1)/2,radMid=(mid-90)*Math.PI/180
          const dx=(Math.cos(radMid)*10).toFixed(1),dy=(Math.sin(radMid)*10).toFixed(1)
          const[lx,ly]=polar(rInner+(sl.rOut-rInner)*0.56,mid)
          const shortName=sl.activity.length>15?sl.activity.slice(0,14)+'…':sl.activity
          return <g
            key={sl.activity}
            className={'neon-rose-slice'+(hoveredIdx===sl.idx?' is-hovered':'')}
            role="button"
            tabIndex={0}
            aria-label={'Lihat pencapaian '+sl.activity+' ('+fmtPct(sl.percent)+')'}
            style={{['--dx' as string]:dx+'px',['--dy' as string]:dy+'px',['--neon' as string]:sl.pal.neon}}
            onMouseEnter={()=>setHoveredIdx(sl.idx)}
            onMouseLeave={()=>setHoveredIdx(null)}
            onClick={()=>onSelect(sl.activity)}
            onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();onSelect(sl.activity)}}}
          >
            <path d={annularArc(rHub,sl.rOut,sl.a0,sl.a1)} fill={`url(#rose_${sl.pal.id})`}/>
            <path d={annularArc(rHub,rInner,sl.a0,sl.a1)} fill="rgba(10,18,28,0.22)"/>
            {sl.sweep<359.9&&<path className="slice-wave-arc" d={outerArc(sl.rOut+4,sl.a0+1.5,sl.a1-1.5)} fill="none" stroke={sl.pal.start} strokeLinecap="round"/>}
            {sl.sweep>=26?<>
              <text x={lx.toFixed(1)} y={(ly-4).toFixed(1)} textAnchor="middle" fill="#ffffff" fontSize="15.5" fontWeight="800">{fmtPct(sl.percent)}</text>
              <text x={lx.toFixed(1)} y={(ly+12).toFixed(1)} textAnchor="middle" fill="rgba(255,255,255,0.95)" fontSize="10" fontWeight="700">{shortName}</text>
              {sl.pidCount>0&&<text x={lx.toFixed(1)} y={(ly+24).toFixed(1)} textAnchor="middle" fill="rgba(255,255,255,0.85)" fontSize="9.5" fontWeight="600">{sl.pidCount} PID</text>}
            </>:sl.sweep>=12?<text x={lx.toFixed(1)} y={(ly+4).toFixed(1)} textAnchor="middle" fill="#ffffff" fontSize="11.5" fontWeight="800">{fmtPct(sl.percent)}</text>:null}
          </g>
        })}
        <circle cx="230" cy="230" r="64" fill="#ffffff" stroke="rgba(0,31,31,0.08)" strokeWidth="2"/>
        <circle cx="230" cy="230" r="56" fill="url(#rose_hub_grad)"/>
        <text x="230" y="218" textAnchor="middle" fill="#455252" fontSize="10" fontWeight="700" letterSpacing="0.06em">TOTAL {basisLabel.toUpperCase()}</text>
        <text x="230" y="241" textAnchor="middle" fill="#001f1f" fontSize="18" fontWeight="800">{fmtHa(total,1)}</text>
        <text x="230" y="257" textAnchor="middle" fill="#046645" fontSize="10.5" fontWeight="700">{slices.length} Activity</text>
      </svg>
    </div>
    <div className="summary-activity-pie-legend">
      {slices.map(sl=><button
        key={sl.activity}
        type="button"
        className={'summary-activity-pie-legend-row ux-bounce-glass'+(hoveredIdx===sl.idx?' is-neon-active':'')}
        style={{['--neon-solid' as string]:sl.pal.solid}}
        onMouseEnter={()=>setHoveredIdx(sl.idx)}
        onMouseLeave={()=>setHoveredIdx(null)}
        onClick={()=>onSelect(sl.activity)}
        title={'Lihat rincian PID & pencapaian Monthly untuk '+sl.activity}
      >
        <span className="summary-activity-pie-swatch" style={{background:`linear-gradient(135deg,${sl.pal.start},${sl.pal.end})`}}/>
        <span className="summary-activity-pie-legend-text">
          <strong>{sl.activity}</strong>
          <small>{fmtHa(sl.value)}{sl.pidCount>0?` · ${sl.pidCount} PID`:''}</small>
        </span>
        <b style={{color:sl.pal.solid}}>{fmtPct(sl.percent)}</b>
      </button>)}
    </div>
  </div>
}

function ActivityAchievementDetail({
  stats,pidRows,onBack,
}:{stats:MonthlyActivityAchievement;pidRows:ActivityPidBreakdownRow[];onBack:()=>void}){
  const [pidQuery,setPidQuery]=useState('')
  const {plan,actual,percentage,remaining,over,planRecords,actualRecords,activity,manual,linked,unmatchedActualRecords}=stats
  const clamped=percentage===null?0:Math.max(0,Math.min(percentage,100))
  const max=Math.max(plan,actual,1)
  const filteredPids=useMemo(()=>{
    const q=pidQuery.trim().toUpperCase()
    if(!q)return pidRows
    return pidRows.filter(r=>r.pid.includes(q)||r.farm.toUpperCase().includes(q)||r.companyCode.toUpperCase().includes(q))
  },[pidRows,pidQuery])
  const totalPidTarget=filteredPids.reduce((s,r)=>s+r.targetHa,0)
  const totalPidActual=filteredPids.reduce((s,r)=>s+r.actualHa,0)

  return <div className="summary-achievement-detail">
    <div className="summary-achievement-heading">
      <div><span className="eyebrow">PLAN VS ACTUAL · ACTIVITY TERPILIH</span><h4>{activity} <span className="pid-count-chip">{pidRows.length} PID</span></h4><p>Target Monthly Plan dibanding Actual terhubung + progress manual beserta rincian per PID/Paddock.</p></div>
      <button type="button" className="summary-achievement-back ux-bounce-glass" onClick={onBack}>← Semua Activity</button>
    </div>
    <div className="summary-achievement-layout">
      <div className="summary-achievement-ring-block">
        <div className="summary-achievement-ring" style={{background:'conic-gradient(#046645 '+clamped+'%, #ebe7e1 '+clamped+'% 100%)'}} role="img" aria-label={percentage===null?'Pencapaian belum dapat dihitung karena target Monthly Plan nol':'Pencapaian '+fmtPct(percentage)}>
          <div className="summary-achievement-ring-inner"><strong>{percentage===null?'—':fmtPct(percentage)}</strong><span>Pencapaian</span></div>
        </div>
        <p>{percentage===null?'Persentase tidak tersedia: tidak ada target Monthly Plan pada filter ini.':percentage>100?'Actual melebihi target Monthly Plan.':'Persentase Actual terhadap target Monthly Plan.'}</p>
      </div>
      <div className="summary-achievement-metrics">
        <div className="summary-achievement-bars">
          <div><div className="summary-achievement-bar-caption"><span>Target Monthly Plan</span><strong>{fmtHa(plan)}</strong></div><div className="summary-achievement-track"><div className="summary-achievement-fill plan" style={{width:(plan/max*100)+'%'}}/></div></div>
          <div><div className="summary-achievement-bar-caption"><span>Actual</span><strong>{fmtHa(actual)}</strong></div><div className="summary-achievement-track"><div className="summary-achievement-fill actual" style={{width:(actual/max*100)+'%'}}/></div></div>
        </div>
        <div className="summary-achievement-cards">
          <div><span>Sisa target Monthly</span><strong>{fmtHa(remaining)}</strong></div>
          <div><span>Kelebihan Actual</span><strong className={over>0?'summary-over-value':''}>{fmtHa(over)}</strong></div>
        </div>
        <small className="summary-achievement-footnote">{planRecords} plan line Monthly · {actualRecords} record Actual terhubung ({fmtHa(linked)}) · progress manual/historis {fmtHa(manual)}.{unmatchedActualRecords>0?' Perhatian: '+unmatchedActualRecords+' record Actual memiliki link Monthly ambigu dan tidak ikut dihitung.':''}</small>
      </div>
    </div>

    <div className="pid-breakdown-head">
      <div>
        <h4>Rincian Paddock (PID) dari Monthly Plan</h4>
        <p className="muted">Menampilkan setiap PID untuk activity <strong>{activity}</strong> beserta target Monthly Plan, aktual terhubung + manual, sisa/over, dan progres.</p>
      </div>
      <input type="search" className="pid-breakdown-search" value={pidQuery} onChange={e=>setPidQuery(e.target.value)} placeholder="Cari PID / Farm…"/>
    </div>
    <div className="summary-wide-table">
      <table className="summary-plan-report-table pid-breakdown-table">
        <thead>
          <tr><th>PID / Paddock</th><th>Company · Farm</th><th>Week</th><th>Target Monthly</th><th>Aktual</th><th>Sisa / Over</th><th>Progress</th><th>Status</th></tr>
        </thead>
        <tbody>
          {filteredPids.length?filteredPids.map(item=>{
            const rem=item.targetHa-item.actualHa
            const pct=item.targetHa>0?(item.actualHa/item.targetHa)*100:0
            const clampedW=Math.min(100,Math.max(0,pct))
            const statusText=item.actualHa<=0?'Belum Mulai':item.actualHa>item.targetHa?'Over Target':item.actualHa>=item.targetHa?'Selesai':'Berjalan'
            const statusCls=item.actualHa<=0?'is-off':item.actualHa>=item.targetHa?'is-ok':'is-warn'
            const fillCls=item.actualHa<=0?' is-zero':item.actualHa>item.targetHa?' is-over':''
            return <tr key={item.pid}>
              <td><strong>{item.pid}</strong></td>
              <td>{[item.companyCode,item.farm].filter(Boolean).join(' · ')||'—'}</td>
              <td><span className="pid-week-chip">{item.weeks.join(', ')||'—'}</span></td>
              <td><strong>{fmtHa(item.targetHa)}</strong></td>
              <td className={item.actualHa>=item.targetHa&&item.targetHa>0?'summary-actual-good':item.actualHa<=0?'summary-actual-low':''}>
                {fmtHa(item.actualHa)}{item.manualHa>0&&<small className="summary-manual-tag">Manual {fmtHa(item.manualHa)}</small>}
              </td>
              <td>{rem>=0?`Sisa ${fmtHa(rem)}`:`+${fmtHa(Math.abs(rem))}`}</td>
              <td>
                <div className="pid-progress-wrap">
                  <div className="pid-progress-track"><div className={'pid-progress-fill'+fillCls} style={{width:clampedW.toFixed(1)+'%'}}/></div>
                  <strong style={{fontSize:12}}>{fmtPct(pct)}</strong>
                </div>
              </td>
              <td><span className={'pid-status-badge '+statusCls}>{statusText}</span></td>
            </tr>
          }):<tr><td colSpan={8} className="muted" style={{textAlign:'center',padding:14}}>Belum ada PID Monthly Plan yang cocok untuk activity ini.</td></tr>}
        </tbody>
        {filteredPids.length>0&&<tfoot>
          <tr className="pid-total-row">
            <td colSpan={3}>Total ({filteredPids.length} PID)</td>
            <td>{fmtHa(totalPidTarget)}</td>
            <td>{fmtHa(totalPidActual)}</td>
            <td>{fmtHa(Math.max(0,totalPidTarget-totalPidActual))}</td>
            <td colSpan={2}>{totalPidTarget>0?fmtPct((totalPidActual/totalPidTarget)*100):'—'}</td>
          </tr>
        </tfoot>}
      </table>
    </div>
  </div>
}

export default function PlanSummaryDashboard({externalMonthKey,onMonthKeyChange,onSelectDate}:{externalMonthKey?:string;onMonthKeyChange?:(monthKey:string)=>void;onSelectDate?:(date:string)=>void}={}){
  const witNow=witNowParts(),currentYear=witNow.year
  const initialYear=externalMonthKey&&/^\d{4}-\d{2}$/.test(externalMonthKey)?externalMonthKey.slice(0,4):String(currentYear)
  const initialMonth=externalMonthKey&&/^\d{4}-\d{2}$/.test(externalMonthKey)?externalMonthKey.slice(5,7):String(witNow.month).padStart(2,'0')
  const[selectedYear,setSelectedYear]=useState(initialYear),[selectedMonth,setSelectedMonth]=useState(initialMonth),[selectedWeek,setSelectedWeek]=useState('ALL')
  const[monthly,setMonthly]=useState<MonthlyRow[]>([]),[monthlyLinked,setMonthlyLinked]=useState<{monthKey:string;rows:MonthlyAchievementActualRow[];ready:boolean;error:string}>({monthKey:'',rows:[],ready:false,error:''}),[daily,setDaily]=useState<DailyRow[]>([]),[actual,setActual]=useState<ActualRow[]>([]),[paddockHistoryMonthly,setPaddockHistoryMonthly]=useState<MonthlyRow[]>([]),[paddockHistoryActual,setPaddockHistoryActual]=useState<ActualRow[]>([]),[masterPaddocks,setMasterPaddocks]=useState<MasterPaddockRow[]>([]),[masterActivities,setMasterActivities]=useState<MasterActivityRow[]>([])
  const[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[paddockHistoryBusy,setPaddockHistoryBusy]=useState(false),[paddockHistoryError,setPaddockHistoryError]=useState('')
  const[excelBusy,setExcelBusy]=useState(false),[excelProgress,setExcelProgress]=useState(''),[excelMessage,setExcelMessage]=useState('')
  const[company,setCompany]=useState('ALL'),[farm,setFarm]=useState('ALL'),[shift,setShift]=useState('ALL'),[foreman,setForeman]=useState('ALL'),[jobType,setJobType]=useState<JobType>('ALL'),[activityBasis,setActivityBasis]=useState<ActivityBasis>('ACTUAL'),[selectedActivity,setSelectedActivity]=useState<string|null>(null),[paddockFilter,setPaddockFilter]=useState(''),[paddockPage,setPaddockPage]=useState(1),[paddockPageSize,setPaddockPageSize]=useState(50),[paddockHistoryRefreshKey,setPaddockHistoryRefreshKey]=useState(0)
  const monthKey=selectedYear+'-'+selectedMonth
  const { weeks: monthWeeks } = useMonthWeekConfig(monthKey)
  const loadVersionRef=useRef(0)
  const yearOptions=useMemo(()=>Array.from({length:7},(_,i)=>String(currentYear-4+i)),[currentYear])
  useEffect(()=>{
    if(!externalMonthKey||!/^\d{4}-\d{2}$/.test(externalMonthKey))return
    const nextY=externalMonthKey.slice(0,4),nextM=externalMonthKey.slice(5,7)
    if(nextY!==selectedYear)setSelectedYear(nextY)
    if(nextM!==selectedMonth)setSelectedMonth(nextM)
  },[externalMonthKey])
  useEffect(()=>{onMonthKeyChange?.(monthKey)},[monthKey])

  async function load(forceRefreshMaster=false){
    const db=firestoreDb
    if(!db){setMessage('Firestore belum tersedia.');return}
    const version=++loadVersionRef.current
    setMonthlyLinked({monthKey,rows:[],ready:false,error:''})
    setBusy(true);setMessage('Memuat Summary '+monthKey+'…')
    try{
      const[m,d,a,pDocs,activityDocs]=await Promise.all([
        getDocs(fsQuery(collection(db,'monthly_plans'),where('monthKey','==',monthKey))),
        getDocs(fsQuery(collection(db,'daily_plans'),where('monthKey','==',monthKey))),
        getDocs(fsQuery(collection(db,'daily_reports'),where('monthKey','==',monthKey))),
        getCachedMasterCollection('master_paddocks',{db,forceRefresh:forceRefreshMaster}),
        getCachedMasterCollection('master_activities',{db,forceRefresh:forceRefreshMaster}),
      ])
      if(version!==loadVersionRef.current)return
      const monthlyRows=m.docs.map(x=>monthlyFromData(x.data() as Record<string,unknown>))
      setMonthly(monthlyRows)
      setDaily(d.docs.map(x=>dailyFromData(x.data() as Record<string,unknown>,x.id)))
      setActual(a.docs.map(x=>actualFromData(x.data() as Record<string,unknown>,x.id)))
      setMasterPaddocks(pDocs.map(x=>masterPaddockFromData(x.id,x.data)).filter(x=>x.pid))
      setMasterActivities(activityDocs.map(x=>masterActivityFromData(x.data)))
      setMessage('Summary '+monthKey+' siap. Pencapaian per activity memakai target Monthly dan Actual yang ditautkan ke Monthly.')
      // Monthly achievement needs ALL Actual rows linked to this month's plan
      // lines, even when the work was completed in a later month.
      const ids=[...new Set(monthlyRows.map(row=>row.planLineId).filter(Boolean))]
      const chunks:string[][]=[]
      for(let i=0;i<ids.length;i+=20)chunks.push(ids.slice(i,i+20))
      try{
        const rows:MonthlyAchievementActualRow[]=[]
        const seenIds=new Set<string>()
        for(let offset=0;offset<chunks.length;offset+=4){
          const snaps=await Promise.all(chunks.slice(offset,offset+4).map(part=>
            getDocs(fsQuery(collection(db,'daily_reports'),where('monthlyPlanLineId','in',part)))))
          if(version!==loadVersionRef.current)return
          for(const snap of snaps)for(const doc of snap.docs){
            if(seenIds.has(doc.id))continue
            seenIds.add(doc.id)
            const raw=doc.data() as Record<string,unknown>
            rows.push({id:doc.id,monthlyPlanLineId:text(raw.monthlyPlanLineId),
              pid:text(raw.pid||raw.paddockRaw),activity:text(raw.activity),
              description:text(raw.description||raw.activity),actualAreaHa:resolveActualQuantity(raw).areaHa})
          }
        }
        if(version===loadVersionRef.current)setMonthlyLinked({monthKey,rows,ready:true,error:''})
      }catch(error){
        if(version!==loadVersionRef.current)return
        setMonthlyLinked({monthKey,rows:[],ready:true,error:error instanceof Error?error.message:'Gagal membaca Actual yang terhubung.'})
      }
    }catch(error){if(version===loadVersionRef.current){setMonthlyLinked({monthKey,rows:[],ready:true,error:'Monthly Plan tidak berhasil dimuat.'});setMessage(error instanceof Error?error.message:'Summary Plan gagal dimuat.')}}
    finally{if(version===loadVersionRef.current)setBusy(false)}
  }
  async function loadPaddockHistoryForPids(pids:string[]){
    const db=firestoreDb
    if(!db||!pids.length){setPaddockHistoryMonthly([]);setPaddockHistoryActual([]);return}
    setPaddockHistoryBusy(true);setPaddockHistoryError('')
    try{
      const chunks:Array<string[]>=[]
      for(let i=0;i<pids.length;i+=10)chunks.push(pids.slice(i,i+10))
      const[monthlySnaps,actualSnaps]=await Promise.all([
        Promise.all(chunks.map(part=>getDocs(fsQuery(collection(db,'monthly_plans'),where('pid','in',part))))),
        Promise.all(chunks.map(part=>getDocs(fsQuery(collection(db,'daily_reports'),where('pid','in',part))))),
      ])
      setPaddockHistoryMonthly(monthlySnaps.flatMap(snap=>snap.docs.map(x=>monthlyFromData(x.data() as Record<string,unknown>))))
      setPaddockHistoryActual(actualSnaps.flatMap(snap=>snap.docs.map(x=>actualFromData(x.data() as Record<string,unknown>,x.id))))
    }catch(error){setPaddockHistoryMonthly([]);setPaddockHistoryActual([]);setPaddockHistoryError(error instanceof Error?error.message:'Riwayat paddock gagal dimuat.')}
    finally{setPaddockHistoryBusy(false)}
  }
  useEffect(()=>{void load()},[monthKey])

  const companies=useMemo(()=>[...new Set([...monthly.map(x=>x.companyCode),...daily.map(x=>x.companyCode),...actual.map(x=>x.companyCode)].filter(Boolean))].sort(),[monthly,daily,actual])
  const farms=useMemo(()=>[...new Set([...monthly,...daily,...actual].filter(row=>company==='ALL'||row.companyCode===company).map(row=>row.farm).filter(Boolean))].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true})),[monthly,daily,actual,company])
  const shiftOptions=useMemo(()=>[...new Set([...daily.map(x=>x.shift),...actual.map(x=>x.shift)].filter(Boolean))].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true})),[daily,actual])
  const foremanOptions=useMemo(()=>[...new Set([...daily.map(x=>x.foreman),...actual.map(x=>x.foreman)].filter(Boolean))].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true})),[daily,actual])

  const availableWeeks=useMemo(()=>mergeWeekCodesForMonth(monthWeeks,monthly.map(r=>r.week).filter(Boolean)),[monthWeeks,monthly])
  useEffect(()=>{
    if(selectedWeek!=='ALL'&&availableWeeks.length&&!availableWeeks.includes(selectedWeek)){
      setSelectedWeek('ALL')
    }
  },[availableWeeks.join('|'),selectedWeek])
  const activityTypeIndex=useMemo(()=>{const map=new Map<string,string>();masterActivities.forEach(row=>{if(row.type!=='SPRAY'&&row.type!=='FERTILIZER')return;for(const value of [row.description,row.activity]){const key=normalizeActivity(value);if(key&&!map.has(key))map.set(key,row.type)}});return map},[masterActivities])
  const monthlyBaseScope=useMemo(()=>monthly.filter(row=>(company==='ALL'||row.companyCode===company)&&(farm==='ALL'||row.farm===farm)&&(selectedWeek==='ALL'||row.week===selectedWeek)),[monthly,company,farm,selectedWeek])
  const dailyBaseScope=useMemo(()=>daily.filter(row=>(company==='ALL'||row.companyCode===company)&&(farm==='ALL'||row.farm===farm)&&(selectedWeek==='ALL'||weekFromDate(row.date,monthWeeks)===selectedWeek)&&(shift==='ALL'||row.shift===shift)&&(foreman==='ALL'||row.foreman===foreman)),[daily,company,farm,selectedWeek,shift,foreman,monthWeeks])
  const actualBaseScope=useMemo(()=>actual.filter(row=>(company==='ALL'||row.companyCode===company)&&(farm==='ALL'||row.farm===farm)&&(selectedWeek==='ALL'||weekFromDate(row.date,monthWeeks)===selectedWeek)&&(shift==='ALL'||row.shift===shift)&&(foreman==='ALL'||row.foreman===foreman)),[actual,company,farm,selectedWeek,shift,foreman,monthWeeks])
  const monthlyScope=useMemo(()=>jobType==='ALL'?monthlyBaseScope:monthlyBaseScope.filter(row=>resolveJobType(row.type,row.activity,row.description,activityTypeIndex)===jobType),[monthlyBaseScope,jobType,activityTypeIndex])
  const dailyScope=useMemo(()=>jobType==='ALL'?dailyBaseScope:dailyBaseScope.filter(row=>resolveJobType(row.type,row.activity,'',activityTypeIndex)===jobType),[dailyBaseScope,jobType,activityTypeIndex])
  const actualScope=useMemo(()=>jobType==='ALL'?actualBaseScope:actualBaseScope.filter(row=>resolveJobType(row.type,row.activity,'',activityTypeIndex)===jobType),[actualBaseScope,jobType,activityTypeIndex])

  const selectedDays=useMemo(()=>monthDays(monthKey).filter(date=>selectedWeek==='ALL'||weekFromDate(date,monthWeeks)===selectedWeek),[monthKey,selectedWeek,monthWeeks])
  const productivityRows=useMemo<DayProductivity[]>(()=>selectedDays.map(date=>({date,plan:dailyScope.filter(row=>row.date===date).reduce((sum,row)=>sum+row.areaHa,0),actual:actualScope.filter(row=>row.date===date).reduce((sum,row)=>sum+row.actualAreaHa,0)})),[selectedDays,dailyScope,actualScope])

  const activeMonthly=useMemo(()=>monthlyScope.filter(row=>!cancelled(row)),[monthlyScope])
  const activePlanIds=useMemo(()=>new Set(activeMonthly.map(row=>row.planLineId).filter(Boolean)),[activeMonthly])
  const monthlyTarget=useMemo(()=>activeMonthly.reduce((sum,row)=>sum+row.targetAreaHa,0),[activeMonthly])
  const manualActual=useMemo(()=>activeMonthly.reduce((sum,row)=>sum+row.manualActualAreaHa,0),[activeMonthly])
  const linkedMonthlyActual=useMemo(()=>actual.filter(row=>activePlanIds.has(row.monthlyPlanLineId)).reduce((sum,row)=>sum+row.actualAreaHa,0),[actual,activePlanIds])
  const monthlyActual=linkedMonthlyActual+manualActual
  const activityPieRows=useMemo<ActivityPieRow[]>(()=>aggregateActivityShares(activityBasis==='ACTUAL'
    ?actualScope.map(row=>({activity:row.activity||'Tanpa Activity',value:row.actualAreaHa}))
    :dailyScope.map(row=>({activity:row.activity||'Tanpa Activity',value:row.areaHa}))),[activityBasis,dailyScope,actualScope])
  const selectedAchievement=useMemo(()=>selectedActivity===null||monthlyLinked.monthKey!==monthKey||!monthlyLinked.ready||Boolean(monthlyLinked.error)
    ?null:calculateMonthlyActivityAchievement(selectedActivity,monthlyScope,monthlyLinked.rows,monthly),
    [selectedActivity,monthlyScope,monthlyLinked,monthKey,monthly])
  const activityPidCounts=useMemo(()=>{
    const map=new Map<string,Set<string>>()
    for(const row of activeMonthly){
      const key=normalizeActivity(row.activity)
      if(!key||!row.pid)continue
      let set=map.get(key)
      if(!set){set=new Set();map.set(key,set)}
      set.add(row.pid)
    }
    const counts=new Map<string,number>()
    map.forEach((set,key)=>counts.set(key,set.size))
    return counts
  },[activeMonthly])

  const selectedActivityPidRows=useMemo<ActivityPidBreakdownRow[]>(()=>{
    if(!selectedActivity)return []
    const needle=normalizeActivity(selectedActivity)
    const matchedPlans=activeMonthly.filter(row=>normalizeActivity(row.activity)===needle)
    const planIdsByPid=new Map<string,Set<string>>()
    const byPid=new Map<string,{pid:string;companyCode:string;farm:string;weeks:Set<string>;targetHa:number;actualHa:number;manualHa:number}>()
    for(const row of matchedPlans){
      if(!row.pid)continue
      let entry=byPid.get(row.pid)
      if(!entry){
        entry={pid:row.pid,companyCode:row.companyCode,farm:row.farm,weeks:new Set(),targetHa:0,actualHa:0,manualHa:0}
        byPid.set(row.pid,entry)
      }
      if(row.week)entry.weeks.add(row.week)
      entry.targetHa+=row.targetAreaHa
      entry.manualHa+=row.manualActualAreaHa
      entry.actualHa+=row.manualActualAreaHa
      if(row.planLineId){
        let idSet=planIdsByPid.get(row.pid)
        if(!idSet){idSet=new Set();planIdsByPid.set(row.pid,idSet)}
        idSet.add(row.planLineId)
      }
    }
    for(const act of monthlyLinked.rows){
      const pid=text(act.pid).toUpperCase()
      const entry=byPid.get(pid)
      if(!entry)continue
      const linkedIds=planIdsByPid.get(pid)
      if(linkedIds&&act.monthlyPlanLineId&&linkedIds.has(act.monthlyPlanLineId)){
        entry.actualHa+=act.actualAreaHa
      }
    }
    return [...byPid.values()]
      .map(x=>({pid:x.pid,companyCode:x.companyCode,farm:x.farm,weeks:[...x.weeks].sort(),targetHa:x.targetHa,actualHa:x.actualHa,manualHa:x.manualHa}))
      .sort((a,b)=>a.pid.localeCompare(b.pid,undefined,{numeric:true}))
  },[selectedActivity,activeMonthly,monthlyLinked.rows])

  const activityNames=useMemo(()=>[...new Set([...monthlyScope.map(x=>x.activity),...dailyScope.map(x=>x.activity),...actualScope.map(x=>x.activity)].filter(Boolean))].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true})),[monthlyScope,dailyScope,actualScope])
  const dayMatrixRows=useMemo(()=>activityNames.map(activityName=>({activity:activityName,days:selectedDays.map(date=>({date,plan:dailyScope.filter(x=>x.activity===activityName&&x.date===date).reduce((sum,x)=>sum+x.areaHa,0),actual:actualScope.filter(x=>x.activity===activityName&&x.date===date).reduce((sum,x)=>sum+x.actualAreaHa,0)}))})),[activityNames,selectedDays,dailyScope,actualScope])
  const dayMatrixPager=useProgressiveRows(dayMatrixRows,{getId:r=>r.activity,resetKey:`${monthKey}|${selectedWeek}|${company}|${farm}|${shift}|${foreman}|${jobType}`})

  const debouncedPaddockFilter=useDebouncedValue(paddockFilter)
  const filteredMasterPaddocks=useMemo(()=>{const needle=debouncedPaddockFilter.trim().toUpperCase();return needle?masterPaddocks.filter(row=>row.pid.includes(needle)):masterPaddocks},[masterPaddocks,debouncedPaddockFilter])
  const paddockPageCount=Math.max(1,Math.ceil(filteredMasterPaddocks.length/paddockPageSize))
  const visibleMasterPaddocks=useMemo(()=>{const safePage=Math.min(paddockPage,paddockPageCount),start=(safePage-1)*paddockPageSize;return filteredMasterPaddocks.slice(start,start+paddockPageSize)},[filteredMasterPaddocks,paddockPage,paddockPageCount,paddockPageSize])
  const visiblePidKey=visibleMasterPaddocks.map(row=>row.pid).join('|')
  useEffect(()=>{if(paddockPage>paddockPageCount)setPaddockPage(paddockPageCount)},[paddockPage,paddockPageCount])
  useEffect(()=>{setPaddockPage(1)},[debouncedPaddockFilter,paddockPageSize])
  useEffect(()=>{void loadPaddockHistoryForPids(visibleMasterPaddocks.map(row=>row.pid))},[visiblePidKey,paddockHistoryRefreshKey])

  const matrixMonthly=paddockHistoryMonthly
  const matrixActual=paddockHistoryActual
  const matrixActivities=useMemo(()=>[...new Set([
    ...masterActivities.filter(row=>row.active).map(row=>row.activity),
    ...matrixMonthly.map(row=>row.activity),
    ...matrixActual.map(row=>row.activity),
  ].filter(Boolean))].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true})),[masterActivities,matrixMonthly,matrixActual])
  const monthlyByPid=useMemo(()=>{const map=new Map<string,MonthlyRow[]>();for(const row of matrixMonthly){const list=map.get(row.pid)||[];list.push(row);map.set(row.pid,list)}return map},[matrixMonthly])
  const actualByPid=useMemo(()=>{const map=new Map<string,ActualRow[]>();for(const row of matrixActual){const list=map.get(row.pid)||[];list.push(row);map.set(row.pid,list)}return map},[matrixActual])
  const paddockActivityMatrix=useMemo<PaddockActivityMatrixRow[]>(()=>visibleMasterPaddocks.map(meta=>{
    const pid=meta.pid,mm=monthlyByPid.get(pid)||[],aa=actualByPid.get(pid)||[],fallbackArea=Math.max(0,...mm.map(x=>x.targetAreaHa))
    const cells=matrixActivities.map(activityName=>{
      const activityKey=normalizeActivity(activityName),actualRows=aa.filter(x=>normalizeActivity(x.activity)===activityKey),manual=mm.filter(x=>normalizeActivity(x.activity)===activityKey).reduce((sum,x)=>sum+x.manualActualAreaHa,0),area=actualRows.reduce((sum,x)=>sum+x.actualAreaHa,0)+manual,dates=[...new Set(actualRows.map(x=>x.date).filter(Boolean))].sort()
      return{activity:activityName,area,dates,manual}
    })
    return{pid,companyCode:meta.companyCode||mm[0]?.companyCode||aa[0]?.companyCode||'',farm:meta.farm||mm[0]?.farm||aa[0]?.farm||'',paddockAreaHa:meta.areaPlantedHa||fallbackArea,cells}
  }),[visibleMasterPaddocks,monthlyByPid,actualByPid,matrixActivities])
  const paddockOptions=useMemo(()=>masterPaddocks.map(row=>row.pid).sort((a,b)=>a.localeCompare(b,undefined,{numeric:true})),[masterPaddocks])

  async function downloadAllSummary(){
    const db=firestoreDb
    if(!db||!masterPaddocks.length){setExcelMessage('Master Paddock belum tersedia. Refresh Summary terlebih dahulu.');return}
    setExcelBusy(true);setExcelMessage('');setExcelProgress('Menyiapkan seluruh histori Master Paddock…')
    try{
      const result=await exportAllPlanSummary({
        db,paddocks:masterPaddocks,masterActivityNames:masterActivities.filter(row=>row.active).map(row=>row.activity),
        period:monthKey+(selectedWeek==='ALL'?' · Semua Week':' · '+selectedWeek),
        filterLabels:[
          company==='ALL'?'Semua Company':company,
          farm==='ALL'?'Semua Farm':farm,
          shift==='ALL'?'Semua Shift':'Shift '+shift,
          foreman==='ALL'?'Semua Mandor':foreman,
          jobType==='ALL'?'Semua Jenis':jobType,
          'Komposisi '+(activityBasis==='ACTUAL'?'Actual':'Daily Plan'),
        ],
        monthlyTarget,monthlyActual,manualActual,
        productivity:productivityRows,activityDays:dayMatrixRows,activityShares:activityPieRows,
        onProgress:setExcelProgress,
      })
      setExcelMessage('Export Excel selesai: '+result.paddocks+' PID, '+result.activities+' activity dan '+result.detailRows+' baris detail. Semua histori dicakup, tanpa batas pagination atau filter paddock.')
    }catch(error){setExcelMessage('Export Excel gagal: '+(error instanceof Error?error.message:'Tidak dapat menyiapkan file. Data belum diunduh.'))}
    finally{setExcelBusy(false);setExcelProgress('')}
  }

  function resetFilters(){setSelectedWeek('ALL');setCompany('ALL');setFarm('ALL');setShift('ALL');setForeman('ALL');setJobType('ALL')}

  return <section className="plan-summary-dashboard">
    <div className="section-head summary-compact-head"><div><div className="eyebrow">SUMMARY PLAN</div><h2>Dashboard Daily Plan & Aktual</h2><p className="muted">Produktivitas harian, pencapaian Monthly Plan, dan Summary Activity per tanggal dalam satu filter.</p></div><div className="row-actions summary-export-head-actions"><button type="button" className="summary-excel-button" onClick={()=>document.getElementById("monthly-plan-pdf-report")?.scrollIntoView({behavior:"smooth",block:"start"})}>Export Monthly PDF ↓</button><button type="button" className="summary-excel-button" disabled={excelBusy||busy||!masterPaddocks.length} onClick={()=>void downloadAllSummary()}>{excelBusy?'Menyiapkan Excel…':'Export Excel Semua Data'}</button><YinYangRefreshButton busy={busy||paddockHistoryBusy} label="Refresh Summary" onClick={()=>{void load(true);setPaddockHistoryRefreshKey(key=>key+1)}}/></div></div>
    {message&&<div className="alert summary-compact-alert">{message}</div>}
    {excelProgress&&<div className="alert summary-excel-progress" role="status">{excelProgress}</div>}
    {excelMessage&&<div className="alert summary-excel-progress" role="status">{excelMessage}</div>}

    <section className="panel summary-filter-panel premium-filter-panel">
      <div className="premium-filter-head">
        <div>
          <span className="premium-filter-kicker">FILTER DASHBOARD</span>
          <strong>Atur tampilan data</strong>
          <small>Periode, area kerja, shift, mandor, dan jenis pekerjaan.</small>
        </div>
        <button type="button" className="premium-filter-reset" onClick={resetFilters}>Reset Filter</button>
      </div>
      <div className="summary-filter-grid summary-filter-grid-main premium-filter-grid">
        <label className="premium-filter-field"><span>Tahun</span><select value={selectedYear} onChange={e=>setSelectedYear(e.target.value)}>{yearOptions.map(year=><option key={year} value={year}>{year}</option>)}</select></label>
        <label className="premium-filter-field"><span>Bulan</span><select value={selectedMonth} onChange={e=>setSelectedMonth(e.target.value)}>{MONTHS.map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
        <label className="premium-filter-field"><span>Week</span><select value={selectedWeek} onChange={e=>setSelectedWeek(e.target.value)}><option value="ALL">Semua Week</option>{availableWeeks.map(w=>{const cfg=monthWeeks.find(x=>x.code===w);return <option key={w} value={w}>{cfg?`${w} (${cfg.startDay}–${cfg.endDay})`:w}</option>})}</select></label>
        <label className="premium-filter-field"><span>Company</span><select value={company} onChange={e=>{setCompany(e.target.value);setFarm('ALL')}}><option value="ALL">Semua Company</option>{companies.map(x=><option key={x} value={x}>{x}</option>)}</select></label>
        <label className="premium-filter-field"><span>Farm</span><select value={farm} onChange={e=>setFarm(e.target.value)}><option value="ALL">Semua Farm</option>{farms.map(x=><option key={x} value={x}>{x}</option>)}</select></label>
        <label className="premium-filter-field"><span>Shift</span><select value={shift} onChange={e=>setShift(e.target.value)}><option value="ALL">Semua Shift</option>{shiftOptions.map(x=><option key={x} value={x}>Shift {x}</option>)}</select></label>
        <label className="premium-filter-field"><span>Mandor</span><select value={foreman} onChange={e=>setForeman(e.target.value)}><option value="ALL">Semua Mandor</option>{foremanOptions.map(x=><option key={x} value={x}>{x}</option>)}</select></label>
        <label className="premium-filter-field summary-job-type-filter"><span>Jenis Pekerjaan</span><select value={jobType} onChange={e=>setJobType(e.target.value as JobType)}><option value="ALL">Semua Jenis</option><option value="SPRAY">Spray</option><option value="FERTILIZER">Fertilizer</option></select></label>
      </div>
      <div className="premium-filter-chips" aria-label="Filter aktif">
        <span>{selectedYear}</span><span>{MONTHS.find(([value])=>value===selectedMonth)?.[1]||selectedMonth}</span><span>{selectedWeek==='ALL'?'Semua Week':selectedWeek}</span><span>{company==='ALL'?'Semua Company':company}</span><span>{farm==='ALL'?'Semua Farm':farm}</span><span>{shift==='ALL'?'Semua Shift':'Shift '+shift}</span><span>{foreman==='ALL'?'Semua Mandor':foreman}</span><span className="job-type-chip">{jobType==='ALL'?'Semua Jenis':jobType==='SPRAY'?'Spray':'Fertilizer'}</span>
      </div>
    </section>

    <div className="summary-dashboard-grid summary-main-charts">
      <section className="panel summary-chart-panel"><div className="section-head"><div><h3>Produktivitas Harian</h3><p className="muted">Daily Plan dibanding Aktual Plan per hari. Filter Tahun, Bulan, Week, Company, Farm, Shift, Mandor, dan Jenis Pekerjaan dipakai bersama.</p></div></div><DailyProductivityChart rows={productivityRows} onSelectDate={onSelectDate}/></section>
      <section className="panel summary-pie-panel"><div className="section-head"><div><h3>Progress Monthly Plan</h3><p className="muted">Target Monthly dibanding Aktual terhubung + progress manual. Progress mengikuti Tahun, Bulan, Week, Company, Farm, dan Jenis Pekerjaan.</p></div></div><MonthlyProgressDonut target={monthlyTarget} actual={monthlyActual}/></section>
    </div>

    <section className="panel summary-activity-composition-panel">
      <div className="section-head summary-activity-composition-head"><div><div className="eyebrow">KOMPOSISI ACTIVITY</div><h3>Persentase Activity per Jenis Pekerjaan</h3><p className="muted">{jobType==='ALL'?'Semua jenis pekerjaan':jobType==='SPRAY'?'Spray':'Fertilizer'} · {selectedActivity?'pencapaian target Monthly Plan vs Actual untuk '+selectedActivity:'persentase berdasarkan luasan '+(activityBasis==='ACTUAL'?'Actual':'Daily Plan')+'. Klik activity untuk melihat pencapaian Monthly.'}</p></div>{!selectedActivity&&<div className="summary-pie-basis-toggle" aria-label="Basis diagram activity"><button type="button" className={activityBasis==='ACTUAL'?'active':''} onClick={()=>setActivityBasis('ACTUAL')}>Actual</button><button type="button" className={activityBasis==='PLAN'?'active':''} onClick={()=>setActivityBasis('PLAN')}>Daily Plan</button></div>}</div>
      {selectedActivity
        ?monthlyLinked.monthKey!==monthKey||!monthlyLinked.ready
          ?<div className="summary-achievement-loading" role="status">Memuat hubungan Monthly Plan dan Actual untuk {selectedActivity}…</div>
          :monthlyLinked.error
            ?<div className="summary-achievement-loading" role="alert">Perhitungan pencapaian tidak tersedia: {monthlyLinked.error}. Actual tidak akan dianggap 0 jika datanya gagal dimuat. <button type="button" onClick={()=>void load()}>Coba lagi</button><button type="button" onClick={()=>setSelectedActivity(null)}>← Semua Activity</button></div>
            :selectedAchievement&&<ActivityAchievementDetail stats={selectedAchievement} pidRows={selectedActivityPidRows} onBack={()=>setSelectedActivity(null)}/>
        :<ActivityCompositionPie rows={activityPieRows} basisLabel={activityBasis==='ACTUAL'?'Actual Ha':'Daily Plan Ha'} pidCounts={activityPidCounts} onSelect={setSelectedActivity}/>}
    </section>

    <MonthlyPlanPdfReport monthKey={monthKey}/>

    <section className="panel summary-day-matrix-panel">
      <div className="section-head"><div><div className="eyebrow">PLAN VS AKTUAL HARIAN</div><h3>Summary Activity per Tanggal</h3><p className="muted">Semua activity ditampilkan bertahap per 50 baris. Filter sama dengan grafik Produktivitas Harian.</p></div><strong>{activityNames.length} activity</strong></div>
      <div className="summary-matrix-scope summary-matrix-scope-inline"><span>Periode</span><strong>{monthKey}{selectedWeek!=='ALL'?' · '+selectedWeek:''}</strong><small>{company==='ALL'?'Semua Company':company} · {farm==='ALL'?'Semua Farm':farm} · {shift==='ALL'?'Semua Shift':'Shift '+shift} · {foreman==='ALL'?'Semua Mandor':foreman} · {jobType==='ALL'?'Semua Jenis':jobType==='SPRAY'?'Spray':'Fertilizer'}</small></div>
      <div className="summary-wide-table"><table className="summary-plan-report-table"><thead><tr><th rowSpan={2} className="summary-sticky-col first">Kegiatan / Activity</th>{selectedDays.map(date=><th key={date} colSpan={2}>{dayLabel(date)}</th>)}</tr><tr>{selectedDays.map(date=><Fragment key={date}><th>Plan</th><th>Aktual</th></Fragment>)}</tr></thead><tbody>{busy&&!dayMatrixRows.length?<TableSkeletonRows columns={1+selectedDays.length*2} rows={5}/>:dayMatrixPager.visibleRows.map(row=><tr key={row.activity}><td className="summary-sticky-col first"><strong>{row.activity}</strong></td>{row.days.map(cell=><Fragment key={row.activity+'|'+cell.date}><td className={cell.plan>0?'summary-plan-cell':''}>{cell.plan>0?fmtNumber(cell.plan):'-'}</td><td className={cell.actual<=0&&cell.plan>0?'summary-actual-low':cell.actual>0&&cell.plan>0&&cell.actual>=cell.plan?'summary-actual-good':cell.actual>0?'summary-actual-only':''}>{cell.actual>0?fmtNumber(cell.actual):cell.plan>0?'0':'-'}</td></Fragment>)}</tr>)}</tbody></table></div>
      {!busy&&!dayMatrixRows.length&&<div className="daily-draft-empty">Belum ada activity pada kombinasi filter ini.</div>}
      <TablePaginationFooter
        visibleCount={dayMatrixPager.visibleCount}
        totalCount={dayMatrixPager.totalCount}
        hasMore={dayMatrixPager.hasMore}
        loading={busy&&!dayMatrixRows.length}
        onLoadMore={dayMatrixPager.loadMore}
        itemLabel="activity harian"
      />
      <div className="summary-matrix-note"><span className="good">Hijau</span> Aktual ≥ Plan · <span className="low">Merah</span> Aktual &lt; Plan · Progress manual/historis tidak dimasukkan ke tanggal karena tidak memiliki tanggal kerja asli.</div>
    </section>

    <section className="panel summary-matrix-panel">
      <div className="section-head"><div><div className="eyebrow">PADDOCK × ACTIVITY · SELURUH HISTORI</div><h3>Summary Paddock per Kegiatan</h3><p className="muted">Semua Master Paddock tetap tersedia, tetapi riwayat Actual dimuat per halaman agar dashboard tidak berat atau crash.</p></div><div className="summary-export-section-actions"><strong>{filteredMasterPaddocks.length} / {masterPaddocks.length} paddock · {matrixActivities.length} activity</strong><button type="button" className="summary-excel-button" disabled={excelBusy||busy||!masterPaddocks.length} onClick={()=>void downloadAllSummary()}>{excelBusy?'Memproses…':'Export Semua PID'}</button></div></div>
      <div className="summary-matrix-scope summary-paddock-all-history-scope"><span>Cakupan</span><strong>Seluruh data / semua periode</strong><small>Filter dashboard di atas tidak memengaruhi tabel ini. Sistem hanya mengambil histori untuk PID yang sedang terlihat.</small></div>
      <div className="summary-paddock-filter"><label><span>Filter Paddock / PID</span><input list="summary-paddock-filter-options" value={paddockFilter} onChange={e=>setPaddockFilter(e.target.value.toUpperCase())} placeholder="Contoh: A-007 / JAGF-1-A-007"/><datalist id="summary-paddock-filter-options">{paddockOptions.map(pid=><option key={pid} value={pid}/>)}</datalist><small>Pencarian tetap mencakup seluruh {masterPaddocks.length} Master Paddock.</small></label>{paddockFilter&&<button type="button" onClick={()=>setPaddockFilter('')}>Reset Paddock</button>}</div>
      <div className="summary-paddock-pager"><div><span>Baris per halaman</span><select value={paddockPageSize} onChange={e=>setPaddockPageSize(Number(e.target.value))}><option value={25}>25</option><option value={50}>50</option><option value={100}>100</option></select></div><strong>Halaman {Math.min(paddockPage,paddockPageCount)} / {paddockPageCount}</strong><div className="summary-paddock-pager-actions"><button type="button" disabled={paddockPage<=1||paddockHistoryBusy} onClick={()=>setPaddockPage(page=>Math.max(1,page-1))}>← Sebelumnya</button><button type="button" disabled={paddockPage>=paddockPageCount||paddockHistoryBusy} onClick={()=>setPaddockPage(page=>Math.min(paddockPageCount,page+1))}>Berikutnya →</button></div></div>
      {paddockHistoryBusy&&<div className="alert summary-paddock-loading">Memuat histori untuk {visibleMasterPaddocks.length} paddock pada halaman ini…</div>}
      {paddockHistoryError&&<div className="alert danger">{paddockHistoryError}</div>}
      <div className="summary-wide-table summary-paddock-table-scroll"><table className="summary-paddock-activity-table"><colgroup><col className="summary-col-paddock"/><col className="summary-col-paddock-area"/>{matrixActivities.map(name=><Fragment key={name}><col className="summary-col-activity-area"/><col className="summary-col-activity-date"/></Fragment>)}</colgroup><thead><tr><th rowSpan={2} className="summary-sticky-col first">Paddock</th><th rowSpan={2} className="summary-sticky-col second">Luas Paddock</th>{matrixActivities.map(name=><th key={name} colSpan={2} className="summary-activity-head">{name}</th>)}</tr><tr>{matrixActivities.map(name=><Fragment key={name}><th>Luas</th><th>Tanggal</th></Fragment>)}</tr></thead><tbody>{paddockHistoryBusy?<TableSkeletonRows columns={2+Math.max(2,matrixActivities.length*2)} rows={6}/>:paddockActivityMatrix.map(row=><tr key={row.pid}><td className="summary-sticky-col first"><strong>{row.pid}</strong><br/><span className="muted">{row.farm||'-'}</span></td><td className="summary-sticky-col second"><strong>{row.paddockAreaHa?fmtHa(row.paddockAreaHa):'-'}</strong></td>{row.cells.map(cell=><Fragment key={row.pid+'|'+cell.activity}><td className={cell.area>0?'summary-worked-cell':''}>{cell.area>0?fmtHa(cell.area):'-'}{cell.manual>0&&<small className="summary-manual-tag">Manual {fmtHa(cell.manual)}</small>}</td><td>{cell.dates.length?cell.dates.map(shortDate).join(', '):cell.manual>0?'Manual':'-'}</td></Fragment>)}</tr>)}</tbody></table></div>
      {!visibleMasterPaddocks.length&&<div className="daily-draft-empty">Tidak ada paddock yang cocok dengan filter <strong>{paddockFilter||'-'}</strong>.</div>}
      {!paddockHistoryBusy&&visibleMasterPaddocks.length>0&&paddockPage>=paddockPageCount&&<div className="prd-table-footer" role="status" aria-live="polite"><span className="prd-table-footer-count">Menampilkan <strong>{visibleMasterPaddocks.length}</strong> paddock pada halaman terakhir (total <strong>{filteredMasterPaddocks.length}</strong> paddock)</span><span className="prd-end-of-data-badge">✓ Akhir data — semua halaman paddock sudah ditampilkan</span></div>}
    </section>
  </section>
}