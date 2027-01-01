import { compareWeekCodes, getWeekRange, resolveWeekFromDate } from './planWeekCore.mjs'

export const CALENDAR_WEEKDAYS_ID = Object.freeze(['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'])

const MONTH_KEY_RE = /^(\d{4})-(0[1-9]|1[0-2])$/
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/

function toFiniteNumber(val) {
  const n = Number(val)
  return Number.isFinite(n) ? n : 0
}

function roundArea(val) {
  return Math.round(toFiniteNumber(val) * 10000) / 10000
}

export function shiftMonthKey(monthKey, deltaMonths) {
  const match = MONTH_KEY_RE.exec(String(monthKey || '').trim())
  if (!match) return ''
  const year = Number(match[1])
  const monthIdx = Number(match[2]) - 1 + Number(deltaMonths || 0)
  const dt = new Date(Date.UTC(year, monthIdx, 1))
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`
}

export function isActiveCalendarPlanDoc(raw) {
  if (!raw || typeof raw !== 'object') return false
  if (raw.deleted === true) return false
  if (raw.cancelled === true) return false
  if (String(raw.sourceStatus || '').toUpperCase().includes('CANCEL')) return false
  return true
}

export function formatCalendarHa(area) {
  const safe = toFiniteNumber(area)
  return `${new Intl.NumberFormat('id-ID', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safe)} Ha`
}

export function formatCalendarHaCompact(area) {
  const safe = toFiniteNumber(area)
  const digits = Math.abs(safe) > 0 && Math.abs(safe) < 1 ? 2 : 1
  return `${new Intl.NumberFormat('id-ID', {
    minimumFractionDigits: 0,
    maximumFractionDigits: digits,
  }).format(safe)} Ha`
}

function sortWoItems(a, b) {
  if (Math.abs(b.areaHa - a.areaHa) > 0.0001) return b.areaHa - a.areaHa
  return a.wo.localeCompare(b.wo, undefined, { numeric: true })
}

export function buildMonthlyPlanCalendarModel(docs, monthKey, weekConfigs) {
  const match = MONTH_KEY_RE.exec(String(monthKey || '').trim())
  const year = match ? Number(match[1]) : new Date().getUTCFullYear()
  const month = match ? Number(match[2]) : new Date().getUTCMonth() + 1
  const normalizedMonthKey = `${year}-${String(month).padStart(2, '0')}`
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()

  const dateWoMaps = new Map()
  const undatedWeekMaps = new Map()
  const distinctWoSet = new Set()
  const undatedWoSet = new Set()
  let totalScheduledAreaHa = 0
  let undatedTotalAreaHa = 0

  for (const raw of Array.isArray(docs) ? docs : []) {
    if (!isActiveCalendarPlanDoc(raw)) continue
    const wo = String(raw.woNumber || '').trim().toUpperCase() || 'TANPA WO'
    const areaHa = Math.max(0, toFiniteNumber(raw.targetAreaHa))
    const plannedDate = String(raw.plannedDate || '').trim()
    const inThisMonth = ISO_DATE_RE.test(plannedDate) && plannedDate.startsWith(`${normalizedMonthKey}-`)

    if (inThisMonth) {
      let woMap = dateWoMaps.get(plannedDate)
      if (!woMap) {
        woMap = new Map()
        dateWoMaps.set(plannedDate, woMap)
      }
      const prev = woMap.get(wo) || { wo, areaHa: 0, lineCount: 0 }
      prev.areaHa = roundArea(prev.areaHa + areaHa)
      prev.lineCount += 1
      woMap.set(wo, prev)
      distinctWoSet.add(wo)
      totalScheduledAreaHa = roundArea(totalScheduledAreaHa + areaHa)
    } else {
      const weekCode = String(raw.week || '').trim().toUpperCase() || 'Tanpa Week'
      let woMap = undatedWeekMaps.get(weekCode)
      if (!woMap) {
        woMap = new Map()
        undatedWeekMaps.set(weekCode, woMap)
      }
      const prev = woMap.get(wo) || { wo, areaHa: 0, lineCount: 0 }
      prev.areaHa = roundArea(prev.areaHa + areaHa)
      prev.lineCount += 1
      woMap.set(wo, prev)
      undatedWoSet.add(wo)
      undatedTotalAreaHa = roundArea(undatedTotalAreaHa + areaHa)
    }
  }

  const byDate = {}
  for (const [date, woMap] of dateWoMaps.entries()) {
    const items = [...woMap.values()].sort(sortWoItems)
    const totalAreaHa = roundArea(items.reduce((sum, item) => sum + item.areaHa, 0))
    byDate[date] = { date, items, totalAreaHa }
  }

  const firstDow = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7
  const cells = []
  for (let i = 0; i < firstDow; i += 1) {
    cells.push({ key: `pad-pre-${i}`, inMonth: false })
  }
  for (let day = 1; day <= daysInMonth; day += 1) {
    const date = `${normalizedMonthKey}-${String(day).padStart(2, '0')}`
    const dayEntry = byDate[date]
    const weekCode = resolveWeekFromDate(date, weekConfigs)
    cells.push({
      key: date,
      date,
      day,
      inMonth: true,
      weekCode,
      items: dayEntry ? dayEntry.items : [],
      totalAreaHa: dayEntry ? dayEntry.totalAreaHa : 0,
    })
  }
  let postIdx = 0
  while (cells.length % 7 !== 0) {
    cells.push({ key: `pad-post-${postIdx}`, inMonth: false })
    postIdx += 1
  }

  const undatedGroups = [...undatedWeekMaps.entries()]
    .sort(([a], [b]) => {
      if (a === 'Tanpa Week') return 1
      if (b === 'Tanpa Week') return -1
      return compareWeekCodes(a, b)
    })
    .map(([weekCode, woMap]) => {
      const items = [...woMap.values()].sort(sortWoItems)
      const totalAreaHa = roundArea(items.reduce((sum, item) => sum + item.areaHa, 0))
      return { weekCode, items, totalAreaHa }
    })

  return {
    monthKey: normalizedMonthKey,
    daysInMonth,
    cells,
    byDate,
    activeDaysCount: Object.keys(byDate).length,
    distinctWoCount: distinctWoSet.size,
    totalScheduledAreaHa,
    undatedGroups,
    undatedTotalAreaHa,
    undatedWoCount: undatedWoSet.size,
    totalMonthAreaHa: roundArea(totalScheduledAreaHa + undatedTotalAreaHa),
  }
}

export function filterCalendarModelByWeek(model, weekCode, weekConfigs) {
  const cleanWeek = String(weekCode || 'ALL').trim().toUpperCase() || 'ALL'
  const monthDays = (Array.isArray(model?.cells) ? model.cells : []).filter((c) => c.inMonth && c.date)

  let days = monthDays
  let undatedGroups = Array.isArray(model?.undatedGroups) ? model.undatedGroups : []
  let startDay = 1
  let endDay = Number(model?.daysInMonth || monthDays.length)

  if (cleanWeek !== 'ALL') {
    const range = getWeekRange(model?.monthKey || '', cleanWeek, weekConfigs)
    if (range.found) {
      days = monthDays.filter((c) => Number(c.day) >= range.startDay && Number(c.day) <= range.endDay)
      startDay = range.startDay
      endDay = range.endDay
    } else {
      days = monthDays.filter((c) => String(c.weekCode || '').toUpperCase() === cleanWeek)
      startDay = Number(days[0]?.day || 0)
      endDay = Number(days[days.length - 1]?.day || 0)
    }
    undatedGroups = undatedGroups.filter((g) => String(g.weekCode || '').toUpperCase() === cleanWeek)
  }

  const distinctWoSet = new Set()
  let activeDaysCount = 0
  let totalScheduledAreaHa = 0
  for (const day of days) {
    const items = Array.isArray(day.items) ? day.items : []
    if (items.length > 0) activeDaysCount += 1
    totalScheduledAreaHa = roundArea(totalScheduledAreaHa + toFiniteNumber(day.totalAreaHa))
    for (const item of items) {
      if (item?.wo) distinctWoSet.add(item.wo)
    }
  }

  const undatedTotalAreaHa = roundArea(undatedGroups.reduce((sum, g) => sum + toFiniteNumber(g.totalAreaHa), 0))
  const undatedWoCount = new Set(undatedGroups.flatMap((g) => (g.items || []).map((i) => i.wo))).size

  return {
    weekCode: cleanWeek,
    startDay,
    endDay,
    days,
    activeDaysCount,
    distinctWoCount: distinctWoSet.size,
    totalScheduledAreaHa,
    undatedGroups,
    undatedTotalAreaHa,
    undatedWoCount,
    totalScopeAreaHa: roundArea(totalScheduledAreaHa + undatedTotalAreaHa),
  }
}
