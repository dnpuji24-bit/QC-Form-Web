/**
 * Persistent calculation history for Kalkulator Nozzle (PRD Fase 3: NOZZLE_CALC).
 * Allows saving nozzle calculation inputs & outputs with WIT timestamps and reusing them.
 */
import type { DropletClass } from './nozzlePerformance'
import { formatWitTimestamp } from './witTime'

export type NozzleCalcHistoryEntry = {
  id: string
  createdAtMs: number
  createdAtWit: string
  label: string
  nozzle: string
  waterRate: string
  spacingCm: string
  nozzleCount: string
  pressureMode: 'AUTO' | 'MANUAL'
  manualBar: string
  targetDrop: DropletClass | 'ANY'
  minSpeed: string
  maxSpeed: string
  preferredSpeed: string
  summary: {
    bar: number
    droplet: DropletClass | null
    flowPerNozzle: number
    speedKmh: number
    totalFlow: number
    areaPerHour: number
  }
}

const STORAGE_KEY = 'qc_nozzle_calc_history_v1'
const MAX_ENTRIES = 30

export function loadNozzleHistory(): NozzleCalcHistoryEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (item): item is NozzleCalcHistoryEntry =>
        Boolean(item) && typeof item.id === 'string' && typeof item.nozzle === 'string',
    )
  } catch {
    return []
  }
}

export function saveNozzleHistoryEntry(
  input: Omit<NozzleCalcHistoryEntry, 'id' | 'createdAtMs' | 'createdAtWit'>,
): NozzleCalcHistoryEntry[] {
  const now = Date.now()
  const entry: NozzleCalcHistoryEntry = {
    ...input,
    id: `nc_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    createdAtMs: now,
    createdAtWit: formatWitTimestamp(now),
  }
  const next = [entry, ...loadNozzleHistory()].slice(0, MAX_ENTRIES)
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    // Ignore storage quota errors.
  }
  return next
}

export function deleteNozzleHistoryEntry(id: string): NozzleCalcHistoryEntry[] {
  const next = loadNozzleHistory().filter(item => item.id !== id)
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    // Ignore storage quota errors.
  }
  return next
}
