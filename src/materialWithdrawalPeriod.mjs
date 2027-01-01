import { shiftIsoDate } from './qcWindowCore.mjs'

export const BKM_RECONCILE_FORWARD_DAYS = 14

export const MONTH_OPTIONS_ID = Object.freeze([
  { value: '01', label: 'Januari' },
  { value: '02', label: 'Februari' },
  { value: '03', label: 'Maret' },
  { value: '04', label: 'April' },
  { value: '05', label: 'Mei' },
  { value: '06', label: 'Juni' },
  { value: '07', label: 'Juli' },
  { value: '08', label: 'Agustus' },
  { value: '09', label: 'September' },
  { value: '10', label: 'Oktober' },
  { value: '11', label: 'November' },
  { value: '12', label: 'Desember' },
])

const ISO_DATE_RE = /^(\d{4})-(0[1-9]|1[0-2])-(\d{2})$/
const YEAR_RE = /^\d{4}$/
const MONTH_RE = /^(0[1-9]|1[0-2])$/
const MONTH_KEY_RE = /^(\d{4})-(0[1-9]|1[0-2])$/

function monthLabel(month) {
  return MONTH_OPTIONS_ID.find(item => item.value === month)?.label || month
}

export function getDefaultWithdrawalPeriod(todayWit) {
  const match = ISO_DATE_RE.exec(String(todayWit || '').trim())
  if (match) {
    return { year: match[1], month: match[2] }
  }
  const iso = new Date().toISOString()
  return { year: iso.slice(0, 4), month: iso.slice(5, 7) }
}

export function buildWithdrawalYearOptions(currentYear, minYear = 2024) {
  const cur = Number.isFinite(Number(currentYear)) ? Number(currentYear) : new Date().getUTCFullYear()
  const floor = Math.min(Number(minYear) || 2024, cur - 3)
  const out = []
  for (let y = cur + 1; y >= floor; y -= 1) {
    out.push(String(y))
  }
  return out
}

export function previousMonthKey(monthKey) {
  const match = MONTH_KEY_RE.exec(String(monthKey || '').trim())
  if (!match) return ''
  let year = Number(match[1])
  let month = Number(match[2]) - 1
  if (month < 1) {
    month = 12
    year -= 1
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`
}

export function resolveWithdrawalPeriodRange(
  { year = 'ALL', month = 'ALL' } = {},
  forwardPadDays = BKM_RECONCILE_FORWARD_DAYS,
) {
  const cleanYear = String(year || 'ALL').trim()
  const cleanMonth = String(month || 'ALL').trim()

  if (cleanYear === 'ALL' || !YEAR_RE.test(cleanYear)) {
    return {
      year: 'ALL',
      month: 'ALL',
      fromDate: null,
      toDate: null,
      bkmFromDate: null,
      bkmToDate: null,
      monthKey: null,
      prevMonthKey: null,
      cacheKeySuffix: 'ALL',
      label: 'Semua Periode',
    }
  }

  if (MONTH_RE.test(cleanMonth)) {
    const lastDay = String(new Date(Date.UTC(Number(cleanYear), Number(cleanMonth), 0)).getUTCDate()).padStart(2, '0')
    const fromDate = `${cleanYear}-${cleanMonth}-01`
    const toDate = `${cleanYear}-${cleanMonth}-${lastDay}`
    const mk = `${cleanYear}-${cleanMonth}`
    return {
      year: cleanYear,
      month: cleanMonth,
      fromDate,
      toDate,
      bkmFromDate: fromDate,
      bkmToDate: shiftIsoDate(toDate, forwardPadDays),
      monthKey: mk,
      prevMonthKey: previousMonthKey(mk),
      cacheKeySuffix: mk,
      label: `${monthLabel(cleanMonth)} ${cleanYear}`,
    }
  }

  const fromDate = `${cleanYear}-01-01`
  const toDate = `${cleanYear}-12-31`
  return {
    year: cleanYear,
    month: 'ALL',
    fromDate,
    toDate,
    bkmFromDate: fromDate,
    bkmToDate: shiftIsoDate(toDate, forwardPadDays),
    monthKey: null,
    prevMonthKey: null,
    cacheKeySuffix: `${cleanYear}-ALL`,
    label: `Tahun ${cleanYear} (Semua Bulan)`,
  }
}

export function resolveMonthlyPlanKeysForWithdrawal(
  { year = 'ALL', month = 'ALL' } = {},
  todayWit = '',
  extraMonthKeys = [],
) {
  const cleanYear = String(year || '').trim()
  const cleanMonth = String(month || '').trim()
  const fallback = getDefaultWithdrawalPeriod(todayWit)
  const baseMonthKey = YEAR_RE.test(cleanYear) && MONTH_RE.test(cleanMonth)
    ? `${cleanYear}-${cleanMonth}`
    : `${fallback.year}-${fallback.month}`

  const keys = []
  const push = (val) => {
    const clean = String(val || '').trim()
    if (!MONTH_KEY_RE.test(clean) || keys.includes(clean)) return
    keys.push(clean)
  }

  push(baseMonthKey)
  push(previousMonthKey(baseMonthKey))
  for (const extra of Array.isArray(extraMonthKeys) ? extraMonthKeys : []) {
    push(extra)
  }

  return keys.slice(0, 10)
}
