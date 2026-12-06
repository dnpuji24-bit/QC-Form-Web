/**
 * Official WIT (Asia/Jayapura, UTC+9) time utilities and shared overdue rule.
 * Used consistently across Beranda, Daily/Actual Plan, Calendar Rekap, and logs.
 */

export const WIT_TIMEZONE = 'Asia/Jayapura'

export type WitNowParts = {
  date: string
  time: string
  year: number
  month: number
  day: number
  hour: number
  minute: number
  monthKey: string
}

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

export function witNowParts(reference: Date = new Date()): WitNowParts {
  const parts = witPartsFormatter.formatToParts(reference)
  const pick = (type: string) => parts.find(item => item.type === type)?.value || '00'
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

export function witToday(reference: Date = new Date()): string {
  return witNowParts(reference).date
}

export function witMonthKey(reference: Date = new Date()): string {
  return witNowParts(reference).monthKey
}

export function witGreeting(reference: Date = new Date()): string {
  const { hour } = witNowParts(reference)
  if (hour >= 4 && hour < 11) return 'Selamat pagi'
  if (hour >= 11 && hour < 15) return 'Selamat siang'
  if (hour >= 15 && hour < 18) return 'Selamat sore'
  return 'Selamat malam'
}

export function formatWitTimestamp(timestampMs: number): string {
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) return '—'
  return `${witTimestampFormatter.format(new Date(timestampMs))} WIT`
}

/**
 * Shared overdue rule (PRD):
 * A plan is considered overdue once 00:00 WIT of the day after planDate has passed
 * without any realization (i.e., planDate < todayWit && !hasRealization).
 */
export function isPlanOverdueWit(
  planDate: string,
  hasRealization: boolean,
  todayWit: string = witToday(),
): boolean {
  const cleanPlan = String(planDate || '').trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanPlan)) return false
  if (hasRealization) return false
  return cleanPlan < todayWit
}

/**
 * Formats remaining time for the 12-hour offline access lease.
 */
export function formatOfflineLeaseRemaining(expiresAtMs: number, nowMs: number = Date.now()): string {
  const remainingMs = expiresAtMs - nowMs
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) return 'Masa akses offline berakhir'
  const totalMinutes = Math.ceil(remainingMs / 60000)
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  if (hours <= 0) return `Sisa offline ${minutes} mnt`
  if (minutes === 0) return `Sisa offline ${hours} jam`
  return `Sisa offline ${hours} jam ${minutes} mnt`
}
