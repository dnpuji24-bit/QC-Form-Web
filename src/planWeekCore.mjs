export const DEFAULT_WEEKS = ['W1', 'W2', 'W3', 'W4']

const MONTH_KEY_RE = /^\d{4}-(0[1-9]|1[0-2])$/
const WEEK_CODE_RE = /^[Ww][1-9]\d*$/
const ISO_DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/
const SHORT_MONTH_NAMES_ID = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']

function pad2(n) {
  return String(n).padStart(2, '0')
}

export function isValidMonthKey(monthKey) {
  return typeof monthKey === 'string' && MONTH_KEY_RE.test(monthKey.trim())
}

export function isValidWeekCode(code) {
  return typeof code === 'string' && WEEK_CODE_RE.test(code.trim())
}

export function normalizeWeekCode(code) {
  const raw = String(code ?? '').trim().toUpperCase()
  return WEEK_CODE_RE.test(raw) ? raw : ''
}

export function compareWeekCodes(a, b) {
  const sa = String(a ?? '').trim().toUpperCase()
  const sb = String(b ?? '').trim().toUpperCase()
  const ma = /^W([1-9]\d*)$/.exec(sa)
  const mb = /^W([1-9]\d*)$/.exec(sb)
  if (ma && mb) {
    const na = Number(ma[1])
    const nb = Number(mb[1])
    if (na !== nb) return na - nb
  } else if (ma) {
    return -1
  } else if (mb) {
    return 1
  }
  return sa.localeCompare(sb, undefined, { numeric: true })
}

export function lastDayOfMonth(monthKey) {
  const key = String(monthKey ?? '').trim()
  if (!isValidMonthKey(key)) return 0
  const [year, month] = key.split('-').map(Number)
  return new Date(year, month, 0).getDate()
}

export function monthDays(monthKey) {
  const key = String(monthKey ?? '').trim()
  const last = lastDayOfMonth(key)
  if (!last) return []
  return Array.from({ length: last }, (_, index) => `${key}-${pad2(index + 1)}`)
}

function makeWeekItem(monthKey, code, startDay, endDay) {
  return {
    code,
    startDay,
    endDay,
    startDate: `${monthKey}-${pad2(startDay)}`,
    endDate: `${monthKey}-${pad2(endDay)}`,
  }
}

export function buildDefaultMonthWeeks(monthKey) {
  const key = String(monthKey ?? '').trim()
  const last = lastDayOfMonth(key)
  if (!last) return []
  return [
    makeWeekItem(key, 'W1', 1, Math.min(7, last)),
    makeWeekItem(key, 'W2', 8, Math.min(15, last)),
    makeWeekItem(key, 'W3', 16, Math.min(22, last)),
    makeWeekItem(key, 'W4', 23, last),
  ].filter((item) => item.startDay <= item.endDay)
}

export function buildCalendarPresetWeeks(monthKey, weekStartDow = 1) {
  const key = String(monthKey ?? '').trim()
  const last = lastDayOfMonth(key)
  if (!last) return []
  const [year, month] = key.split('-').map(Number)
  const startDow = ((Number(weekStartDow) % 7) + 7) % 7
  const items = []
  let day = 1
  let weekIndex = 1

  while (day <= last) {
    const startDay = day
    let endDay = day
    while (endDay < last) {
      const nextDow = new Date(year, month - 1, endDay + 1).getDay()
      if (nextDow === startDow) break
      endDay += 1
    }
    items.push(makeWeekItem(key, `W${weekIndex}`, startDay, endDay))
    weekIndex += 1
    day = endDay + 1
  }

  return items
}

export function buildEqualSplitWeeks(monthKey, count) {
  const key = String(monthKey ?? '').trim()
  const last = lastDayOfMonth(key)
  if (!last) return []
  const total = Math.max(1, Math.min(last, Math.round(Number(count) || 1)))
  const base = Math.floor(last / total)
  const rem = last % total
  const items = []
  let day = 1

  for (let i = 0; i < total; i += 1) {
    const span = base + (i < rem ? 1 : 0)
    const endDay = Math.min(last, day + span - 1)
    items.push(makeWeekItem(key, `W${i + 1}`, day, endDay))
    day = endDay + 1
  }

  return items
}

function parseDayFromItem(monthKey, valueDay, valueDate) {
  if (typeof valueDate === 'string' && valueDate.trim()) {
    const trimmed = valueDate.trim()
    if (ISO_DATE_RE.test(trimmed) && trimmed.startsWith(`${monthKey}-`)) {
      return Number(trimmed.slice(8, 10))
    }
  }
  const n = Number(valueDay)
  if (Number.isInteger(n) && n >= 1 && n <= 31) return n
  return null
}

export function proposeNextWeekItem(monthKey, currentWeeks = []) {
  const key = String(monthKey ?? '').trim()
  const last = lastDayOfMonth(key)
  if (!last) return { code: 'W1', startDay: 1, endDay: 1, startDate: '', endDate: '' }

  const list = Array.isArray(currentWeeks) ? currentWeeks : []
  let maxNum = 0
  const covered = new Array(last + 1).fill(false)

  for (const raw of list) {
    const code = normalizeWeekCode(raw?.code)
    if (code) {
      const n = Number(code.slice(1))
      if (n > maxNum) maxNum = n
    }
    const s = parseDayFromItem(key, raw?.startDay, raw?.startDate)
    const e = parseDayFromItem(key, raw?.endDay, raw?.endDate)
    if (s !== null && e !== null && s <= e) {
      for (let d = Math.max(1, s); d <= Math.min(last, e); d += 1) {
        covered[d] = true
      }
    }
  }

  const nextCode = `W${maxNum + 1}`

  // Prefer the first uncovered gap after the highest endDay
  let lastEnd = 0
  for (const raw of list) {
    const e = parseDayFromItem(key, raw?.endDay, raw?.endDate)
    if (e !== null && e > lastEnd) lastEnd = e
  }

  for (let start = Math.max(1, Math.min(last, lastEnd + 1)); start <= last; start += 1) {
    if (!covered[start]) {
      let end = start
      while (end < last && !covered[end + 1]) end += 1
      return makeWeekItem(key, nextCode, start, end)
    }
  }

  // Otherwise check any earlier uncovered gap
  for (let start = 1; start <= last; start += 1) {
    if (!covered[start]) {
      let end = start
      while (end < last && !covered[end + 1]) end += 1
      return makeWeekItem(key, nextCode, start, end)
    }
  }

  // Otherwise fall back to splitting the end of the longest existing week conceptually,
  // or returning the last day of the month for the user to adjust.
  let best = null
  let bestSpan = 0
  for (const raw of list) {
    const s = parseDayFromItem(key, raw?.startDay, raw?.startDate)
    const e = parseDayFromItem(key, raw?.endDay, raw?.endDate)
    if (s !== null && e !== null && e - s + 1 > bestSpan) {
      bestSpan = e - s + 1
      best = { s, e }
    }
  }

  if (best && bestSpan >= 2) {
    const mid = Math.floor((best.s + best.e) / 2)
    return makeWeekItem(key, nextCode, mid + 1, best.e)
  }

  return makeWeekItem(key, nextCode, last, last)
}

export function normalizeMonthWeekConfig(monthKey, raw) {
  const key = String(monthKey ?? '').trim()
  const [year, month] = isValidMonthKey(key) ? key.split('-').map(Number) : [0, 0]
  const fallbackWeeks = buildDefaultMonthWeeks(key)

  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.weeks) || raw.weeks.length === 0) {
    return {
      monthKey: key,
      year,
      month,
      weeks: fallbackWeeks,
      isCustom: false,
      updatedBy: '',
      updatedAt: null,
    }
  }

  const last = lastDayOfMonth(key)
  const parsed = []
  const seenCodes = new Set()

  for (const entry of raw.weeks) {
    if (!entry || typeof entry !== 'object') continue
    const code = normalizeWeekCode(entry.code)
    if (!code || seenCodes.has(code)) continue
    const startDay = parseDayFromItem(key, entry.startDay, entry.startDate)
    const endDay = parseDayFromItem(key, entry.endDay, entry.endDate)
    if (startDay === null || endDay === null) continue
    if (startDay < 1 || endDay > last || startDay > endDay) continue
    seenCodes.add(code)
    parsed.push(makeWeekItem(key, code, startDay, endDay))
  }

  if (!parsed.length) {
    return {
      monthKey: key,
      year,
      month,
      weeks: fallbackWeeks,
      isCustom: false,
      updatedBy: '',
      updatedAt: null,
    }
  }

  parsed.sort((a, b) => a.startDay - b.startDay || compareWeekCodes(a.code, b.code))

  return {
    monthKey: key,
    year,
    month,
    weeks: parsed,
    isCustom: true,
    updatedBy: typeof raw.updatedBy === 'string' ? raw.updatedBy.trim() : '',
    updatedAt: raw.updatedAt ?? null,
  }
}

export function validateMonthWeeks(monthKey, weeks = []) {
  const key = String(monthKey ?? '').trim()
  const errors = []
  const warnings = []
  const last = lastDayOfMonth(key)

  if (!isValidMonthKey(key) || !last) {
    return {
      valid: false,
      errors: [`Periode bulan "${key}" tidak valid (gunakan format YYYY-MM).`],
      warnings: [],
      normalizedWeeks: [],
      coverage: { totalDays: 0, coveredDays: 0, missingDays: [], overlapDays: [], dayMap: {} },
    }
  }

  const list = Array.isArray(weeks) ? weeks : []
  if (!list.length) {
    return {
      valid: false,
      errors: ['Minimal harus ada 1 Week dalam satu bulan.'],
      warnings: [],
      normalizedWeeks: [],
      coverage: {
        totalDays: last,
        coveredDays: 0,
        missingDays: Array.from({ length: last }, (_, i) => i + 1),
        overlapDays: [],
        dayMap: {},
      },
    }
  }

  if (list.length > last) {
    errors.push(`Jumlah Week (${list.length}) melebihi jumlah hari dalam bulan (${last} hari).`)
  }

  const dayMap = {}
  for (let d = 1; d <= last; d += 1) dayMap[d] = []

  const seenCodes = new Map()
  const normalizedWeeks = []

  list.forEach((raw, index) => {
    const rowLabel = `Baris ${index + 1}`
    const rawCode = String(raw?.code ?? '').trim()
    const code = normalizeWeekCode(rawCode)

    if (!code) {
      errors.push(`${rowLabel}: Kode Week "${rawCode || '(kosong)'}" tidak valid. Gunakan format W1, W2, W3, W4, W5, dst.`)
    } else if (seenCodes.has(code)) {
      errors.push(`${rowLabel}: Kode Week "${code}" duplikat dengan Baris ${seenCodes.get(code)}.`)
    } else {
      seenCodes.set(code, index + 1)
    }

    const startDateRaw = typeof raw?.startDate === 'string' ? raw.startDate.trim() : ''
    const endDateRaw = typeof raw?.endDate === 'string' ? raw.endDate.trim() : ''
    const startOutside = Boolean(startDateRaw) && (!ISO_DATE_RE.test(startDateRaw) || !startDateRaw.startsWith(`${key}-`))
    const endOutside = Boolean(endDateRaw) && (!ISO_DATE_RE.test(endDateRaw) || !endDateRaw.startsWith(`${key}-`))

    if (startOutside) {
      errors.push(`${code || rowLabel}: Tanggal mulai (${startDateRaw}) harus berada di dalam bulan ${key}.`)
    }
    if (endOutside) {
      errors.push(`${code || rowLabel}: Tanggal selesai (${endDateRaw}) harus berada di dalam bulan ${key}.`)
    }

    const startDay = startOutside ? null : parseDayFromItem(key, raw?.startDay, startDateRaw)
    const endDay = endOutside ? null : parseDayFromItem(key, raw?.endDay, endDateRaw)

    if (startDay === null && !startOutside) {
      errors.push(`${code || rowLabel}: Tanggal mulai wajib diisi dan berada di dalam bulan ${key}.`)
    }
    if (endDay === null && !endOutside) {
      errors.push(`${code || rowLabel}: Tanggal selesai wajib diisi dan berada di dalam bulan ${key}.`)
    }

    if (startDay !== null && (startDay < 1 || startDay > last)) {
      errors.push(`${code || rowLabel}: Tanggal mulai (${startDay}) di luar rentang 1–${last}.`)
    }
    if (endDay !== null && (endDay < 1 || endDay > last)) {
      errors.push(`${code || rowLabel}: Tanggal selesai (${endDay}) di luar rentang 1–${last}.`)
    }

    if (startDay !== null && endDay !== null && startDay >= 1 && endDay <= last) {
      if (startDay > endDay) {
        errors.push(`${code || rowLabel}: Tanggal mulai (${pad2(startDay)}) tidak boleh lebih besar dari tanggal selesai (${pad2(endDay)}).`)
      } else {
        const label = code || rowLabel
        for (let d = startDay; d <= endDay; d += 1) {
          dayMap[d].push(label)
        }
        if (code) {
          normalizedWeeks.push(makeWeekItem(key, code, startDay, endDay))
        }
      }
    }
  })

  const missingDays = []
  const overlapDays = []
  let coveredDays = 0

  for (let d = 1; d <= last; d += 1) {
    const owners = dayMap[d]
    if (owners.length === 0) {
      missingDays.push(d)
    } else {
      coveredDays += 1
      if (owners.length > 1) {
        overlapDays.push(d)
      }
    }
  }

  if (overlapDays.length > 0) {
    const details = []
    let i = 0
    while (i < overlapDays.length) {
      const start = overlapDays[i]
      let end = start
      const ownersKey = dayMap[start].join(' & ')
      while (i + 1 < overlapDays.length && overlapDays[i + 1] === end + 1 && dayMap[overlapDays[i + 1]].join(' & ') === ownersKey) {
        end = overlapDays[i + 1]
        i += 1
      }
      details.push(`tgl ${start === end ? start : `${start}–${end}`} (${ownersKey})`)
      i += 1
    }
    errors.push(`Tanggal tumpang tindih: ${details.join(', ')}.`)
  }

  if (missingDays.length > 0) {
    const ranges = []
    let i = 0
    while (i < missingDays.length) {
      const start = missingDays[i]
      let end = start
      while (i + 1 < missingDays.length && missingDays[i + 1] === end + 1) {
        end = missingDays[i + 1]
        i += 1
      }
      ranges.push(start === end ? `${start}` : `${start}–${end}`)
      i += 1
    }
    warnings.push(`${missingDays.length} hari belum masuk Week mana pun: tgl ${ranges.join(', ')}.`)
  }

  normalizedWeeks.sort((a, b) => a.startDay - b.startDay || compareWeekCodes(a.code, b.code))

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    normalizedWeeks,
    coverage: {
      totalDays: last,
      coveredDays,
      missingDays,
      overlapDays,
      dayMap,
    },
  }
}

export function getWeekRange(monthKey, weekCode, weeks) {
  const key = String(monthKey ?? '').trim()
  const last = lastDayOfMonth(key)
  if (!last) return { start: '', end: '', startDay: 0, endDay: 0, found: false }

  const normalized = normalizeWeekCode(weekCode) || String(weekCode ?? '').trim().toUpperCase()
  const source = Array.isArray(weeks) && weeks.length > 0 ? weeks : buildDefaultMonthWeeks(key)
  const foundItem = source.find((item) => String(item?.code ?? '').trim().toUpperCase() === normalized)

  if (foundItem) {
    return {
      start: foundItem.startDate || `${key}-${pad2(foundItem.startDay)}`,
      end: foundItem.endDate || `${key}-${pad2(foundItem.endDay)}`,
      startDay: foundItem.startDay,
      endDay: foundItem.endDay,
      found: true,
    }
  }

  return {
    start: `${key}-01`,
    end: `${key}-${pad2(last)}`,
    startDay: 1,
    endDay: last,
    found: false,
  }
}

export function resolveWeekFromDate(date, weeks) {
  const raw = String(date ?? '').trim()
  if (Array.isArray(weeks) && weeks.length > 0 && ISO_DATE_RE.test(raw)) {
    const match = weeks.find((item) => {
      const start = item.startDate
      const end = item.endDate
      return Boolean(start && end && raw >= start && raw <= end)
    })
    if (match) return match.code
  }

  const day = Number(raw.slice(-2))
  if (day <= 7) return 'W1'
  if (day <= 15) return 'W2'
  if (day <= 22) return 'W3'
  return 'W4'
}

export function formatWeekOptionLabel(item, style = 'compact', monthKey = '') {
  if (!item) return ''
  if (style === 'long') {
    const key = monthKey || String(item.startDate ?? '').slice(0, 7)
    const m = isValidMonthKey(key) ? Number(key.slice(5, 7)) : 0
    const monLabel = m ? SHORT_MONTH_NAMES_ID[m - 1] : ''
    return `${item.code} · ${pad2(item.startDay)}–${pad2(item.endDay)}${monLabel ? ` ${monLabel}` : ''}`
  }
  return `${item.code} (${item.startDay}–${item.endDay})`
}

export function formatWeekDateRangeId(monthKey, weekCode, weeks, ascii = false) {
  const key = String(monthKey ?? '').trim()
  const [year, m] = isValidMonthKey(key) ? key.split('-').map(Number) : [0, 0]
  if (!year || !m) return String(weekCode ?? '').trim()
  const range = getWeekRange(key, weekCode, weeks)
  const monLabel = SHORT_MONTH_NAMES_ID[m - 1] || pad2(m)
  const sep = ascii ? '-' : '–'
  return `${pad2(range.startDay)}${sep}${pad2(range.endDay)} ${monLabel} ${year}`
}

export function mergeWeekCodesForMonth(configuredWeeks = [], extraWeekCodes = []) {
  const set = new Set()
  for (const item of Array.isArray(configuredWeeks) ? configuredWeeks : []) {
    const code = typeof item === 'string' ? item.trim().toUpperCase() : String(item?.code ?? '').trim().toUpperCase()
    if (code) set.add(code)
  }
  for (const extra of Array.isArray(extraWeekCodes) ? extraWeekCodes : []) {
    const code = String(extra ?? '').trim().toUpperCase()
    if (code) set.add(code)
  }
  if (!set.size) {
    DEFAULT_WEEKS.forEach((w) => set.add(w))
  }
  return [...set].sort(compareWeekCodes)
}
