export const DEFAULT_QC_WINDOW_DAYS = 30

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const MONTH_KEY_RE = /^(\d{4})-(0[1-9]|1[0-2])$/

export function shiftIsoDate(baseDate, deltaDays) {
  if (!ISO_DATE_RE.test(String(baseDate || ''))) return ''
  const [y, m, d] = String(baseDate).split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + Number(deltaDays || 0)))
  const yy = dt.getUTCFullYear()
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0')
  const dd = String(dt.getUTCDate()).padStart(2, '0')
  return `${yy}-${mm}-${dd}`
}

export function resolveQcDateRange(scope, todayWit) {
  const mode = scope?.mode || '30d'
  if (mode === 'all') {
    return { fromDate: null, toDate: null, mode: 'all' }
  }
  if (mode === 'month') {
    const monthKey = String(scope?.monthKey || '').trim()
    const match = MONTH_KEY_RE.exec(monthKey)
    if (match) {
      const year = Number(match[1])
      const month = Number(match[2])
      const lastDay = String(new Date(Date.UTC(year, month, 0)).getUTCDate()).padStart(2, '0')
      return {
        fromDate: `${monthKey}-01`,
        toDate: `${monthKey}-${lastDay}`,
        mode: 'month',
        monthKey,
      }
    }
  }
  const safeToday = ISO_DATE_RE.test(String(todayWit || ''))
    ? String(todayWit)
    : new Date().toISOString().slice(0, 10)
  return {
    fromDate: shiftIsoDate(safeToday, -(DEFAULT_QC_WINDOW_DAYS - 1)),
    toDate: null,
    mode: '30d',
  }
}

export function isDateOutsideQcRange(dateStr, range) {
  const clean = String(dateStr || '').trim()
  if (!ISO_DATE_RE.test(clean) || !range) return false
  if (range.fromDate && clean < range.fromDate) return true
  if (range.toDate && clean > range.toDate) return true
  return false
}

export function qcScopeKey(scope) {
  if (!scope || scope.mode === '30d') return '30d'
  if (scope.mode === 'all') return 'all'
  if (scope.mode === 'month' && MONTH_KEY_RE.test(String(scope.monthKey || '').trim())) {
    return `month:${String(scope.monthKey).trim()}`
  }
  return '30d'
}

export function formatQcScopeLabel(scope, range) {
  const mode = range?.mode || scope?.mode || '30d'
  if (mode === 'all') return 'Semua riwayat'
  if (mode === 'month' && range?.monthKey) {
    return `Bulan ${range.monthKey} (${range.fromDate} s/d ${range.toDate})`
  }
  return `30 hari terakhir (mulai ${range?.fromDate || '-'})`
}
