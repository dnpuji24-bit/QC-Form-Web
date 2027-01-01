import {getWeekRange,isValidMonthKey,type PlanWeekItem} from './planWeekCore.mjs'

/** Daily uses Monthly as authoritative WO source; planned shift is metadata,
 * never a restriction on actual shift selected by the foreman.
 */
export type DailyWoChoice={
  id:string;planLineId:string;woNumber:string;pid:string;activity:string;
  description:string;coaCode:string;operationCode:string;department:string;
  plannedShift:string;plannedDate?:string;startDate?:string;endDate?:string;
  targetAreaHa:number;monthKey:string;week:string
}
export type MonthlyDateRange={start:string;end:string}

const ISO_DATE_RE=/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/
function isIsoDate(value:unknown):value is string{
  return typeof value==='string'&&ISO_DATE_RE.test(value.trim())
}

export function resolveMonthlyPlanDateRange(
  row:Pick<DailyWoChoice,'monthKey'|'week'|'startDate'|'endDate'|'plannedDate'>,
  weeks?:PlanWeekItem[],
):MonthlyDateRange|null{
  const start=String(row.startDate??'').trim()
  const end=String(row.endDate??'').trim()
  if(isIsoDate(start)&&isIsoDate(end)&&start<=end){
    return {start,end}
  }
  const monthKey=String(row.monthKey??'').trim()
  if(isValidMonthKey(monthKey)){
    const range=getWeekRange(monthKey,row.week||'',weeks)
    if(range.start&&range.end){
      return {start:range.start,end:range.end}
    }
  }
  const plannedDate=String(row.plannedDate??'').trim()
  if(isIsoDate(plannedDate)){
    return {start:plannedDate,end:plannedDate}
  }
  return null
}

export function isDateWithinMonthlyRange(
  dailyDate:string,
  row:Pick<DailyWoChoice,'monthKey'|'week'|'startDate'|'endDate'|'plannedDate'>,
  weeks?:PlanWeekItem[],
):boolean{
  const target=String(dailyDate??'').trim()
  if(!isIsoDate(target))return false
  const range=resolveMonthlyPlanDateRange(row,weeks)
  if(!range)return true
  return target>=range.start&&target<=range.end
}

export function formatMonthlyDateRange(range:MonthlyDateRange|null):string{
  return range?`${range.start} s.d. ${range.end}`:''
}

export function intersectMonthlyDateRanges(ranges:Array<MonthlyDateRange|null|undefined>):MonthlyDateRange|null{
  const valid=ranges.filter((r):r is MonthlyDateRange=>Boolean(r&&isIsoDate(r.start)&&isIsoDate(r.end)&&r.start<=r.end))
  if(!valid.length)return null
  let start=valid[0].start
  let end=valid[0].end
  for(let i=1;i<valid.length;i++){
    if(valid[i].start>start)start=valid[i].start
    if(valid[i].end<end)end=valid[i].end
  }
  return start<=end?{start,end}:null
}

export function normalizeWo(value:string):string{return String(value||'').trim().toUpperCase()}
export function searchDailyWo(rows:DailyWoChoice[],query:string,limit=12):DailyWoChoice[]{
  const q=normalizeWo(query)
  const match=rows.filter(row=>row.woNumber&&
    (!q||normalizeWo(row.woNumber).includes(q)||normalizeWo(row.pid).includes(q)||
      normalizeWo(row.operationCode).includes(q)))
  return match.sort((a,b)=>{
    const score=(r:DailyWoChoice)=>normalizeWo(r.woNumber)===q?0:normalizeWo(r.woNumber).startsWith(q)?1:2
    return score(a)-score(b)||b.monthKey.localeCompare(a.monthKey)
      ||a.woNumber.localeCompare(b.woNumber,'id',{numeric:true})
  }).slice(0,Math.max(1,limit))
}
export function dailyWoSnapshot(row:DailyWoChoice|undefined){
  return {
    woNumber:row?.woNumber||'',plannedShift:row?.plannedShift||'',
    coaCode:row?.coaCode||'',operationCode:row?.operationCode||'',
    department:row?.department||'',monthlyPlanLineId:row?.planLineId||'',
  }
}
export function shiftIsCrossOver(plannedShift:string,actualShift:string):boolean{
  return Boolean(plannedShift&&plannedShift!=='ALL'&&actualShift&&plannedShift!==actualShift)
}
