/**
 * Official WIT (Asia/Jayapura, UTC+9) time utilities and shared overdue rule.
 * Single shared runtime module imported by Beranda, Calendar Rekap, Pekerjaan Belum Jelas, and Node tests.
 */

export const WIT_TIMEZONE = 'Asia/Jayapura'

const witPartsFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: WIT_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

const witTimestampFormatter = new Intl.DateTimeFormat('id-ID', {
  timeZone: WIT_TIMEZONE,
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

export function witNowParts(reference = new Date()) {
  const parts = witPartsFormatter.formatToParts(reference)
  const pick = type => parts.find(item => item.type === type)?.value || '00'
  const y = pick('year')
  const m = pick('month')
  const d = pick('day')
  const hh = pick('hour')
  const mm = pick('minute')
  return {
    date: `${y}-${m}-${d}`,
    time: `${hh}:${mm}`,
    year: Number(y),
    month: Number(m),
    day: Number(d),
    hour: Number(hh),
    minute: Number(mm),
    monthKey: `${y}-${m}`,
  }
}

export function witToday(reference = new Date()) {
  return witNowParts(reference).date
}

export function witMonthKey(reference = new Date()) {
  return witNowParts(reference).monthKey
}

export function witGreeting(reference = new Date()) {
  const { hour } = witNowParts(reference)
  if (hour >= 4 && hour < 11) return 'Selamat pagi'
  if (hour >= 11 && hour < 15) return 'Selamat siang'
  if (hour >= 15 && hour < 18) return 'Selamat sore'
  return 'Selamat malam'
}

export function formatWitTimestamp(timestampMs) {
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) return '—'
  return `${witTimestampFormatter.format(new Date(timestampMs))} WIT`
}

/**
 * Shared overdue rule (PRD):
 * A plan is considered overdue once 00:00 WIT of the day after planDate has passed
 * without any realization (i.e., planDate < todayWit && !hasRealization).
 */
export function isPlanOverdueWit(planDate, hasRealization, todayWit = witToday()) {
  const cleanPlan = String(planDate || '').trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanPlan)) return false
  if (hasRealization) return false
  return cleanPlan < todayWit
}

/**
 * Formats an informational freshness label showing when the user's offline profile/data
 * was last verified online in WIT (never blocks or expires access).
 */
export function formatOfflineVerifiedAge(verifiedAtMs, nowMs = Date.now()) {
  if (!Number.isFinite(verifiedAtMs) || verifiedAtMs <= 0) return 'Offline · belum tersegarkan'
  const elapsedMs = Math.max(0, nowMs - verifiedAtMs)
  const totalMinutes = Math.floor(elapsedMs / 60000)
  if (totalMinutes < 1) return `Offline · tersegarkan baru saja`
  if (totalMinutes < 60) return `Offline · ${totalMinutes} mnt lalu`
  const hours = Math.floor(totalMinutes / 60)
  if (hours < 24) return `Offline · ${hours} jam lalu`
  const days = Math.floor(hours / 24)
  return `Offline · ${days} hari lalu`
}

export function formatOfflineLeaseRemaining(verifiedAtMs, nowMs = Date.now()) {
  return formatOfflineVerifiedAge(verifiedAtMs, nowMs)
}
