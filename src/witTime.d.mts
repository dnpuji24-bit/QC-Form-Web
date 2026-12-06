export declare const WIT_TIMEZONE: string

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

export declare function witNowParts(reference?: Date): WitNowParts
export declare function witToday(reference?: Date): string
export declare function witMonthKey(reference?: Date): string
export declare function witGreeting(reference?: Date): string
export declare function formatWitTimestamp(timestampMs: number): string
export declare function isPlanOverdueWit(
  planDate: string,
  hasRealization: boolean,
  todayWit?: string,
): boolean
export declare function formatOfflineVerifiedAge(verifiedAtMs: number, nowMs?: number): string
export declare function formatOfflineLeaseRemaining(verifiedAtMs: number, nowMs?: number): string
