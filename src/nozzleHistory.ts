/**
 * Persistent calculation history for Kalkulator Nozzle (PRD Fase 3: NOZZLE_CALC).
 * Instant localStorage cache + best-effort Firestore sync (`nozzle_calc`).
 */
import { collection, deleteDoc, doc, getDocs, query, serverTimestamp, setDoc, where } from 'firebase/firestore'
import { firebaseAuth, firestoreDb } from './firebase'
import type { DropletClass } from './nozzlePerformance'
import { formatWitTimestamp } from './witTime.mjs'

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
const COLLECTION = 'nozzle_calc'

function persistLocal(entries: NozzleCalcHistoryEntry[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(entries.slice(0, MAX_ENTRIES)))
  } catch {
    // Ignore storage quota errors.
  }
}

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

export async function syncNozzleHistoryFromFirestore(): Promise<NozzleCalcHistoryEntry[]> {
  const local = loadNozzleHistory()
  const db = firestoreDb
  const uid = firebaseAuth?.currentUser?.uid
  if (!db || !uid) return local
  try {
    const snap = await getDocs(query(collection(db, COLLECTION), where('uid', '==', uid)))
    const map = new Map<string, NozzleCalcHistoryEntry>()
    for (const item of local) map.set(item.id, item)
    for (const d of snap.docs) {
      const raw = d.data() as { entry?: NozzleCalcHistoryEntry }
      if (raw?.entry && typeof raw.entry.id === 'string') {
        map.set(raw.entry.id, raw.entry)
      }
    }
    const merged = [...map.values()].sort((a, b) => b.createdAtMs - a.createdAtMs).slice(0, MAX_ENTRIES)
    persistLocal(merged)
    return merged
  } catch {
    return local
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
  persistLocal(next)

  const db = firestoreDb
  const uid = firebaseAuth?.currentUser?.uid
  if (db && uid) {
    void setDoc(doc(db, COLLECTION, entry.id), {
      id_hitung: entry.id,
      uid,
      username: firebaseAuth?.currentUser?.email || uid,
      parameter: {
        nozzle: entry.nozzle,
        waterRate: entry.waterRate,
        spacingCm: entry.spacingCm,
        nozzleCount: entry.nozzleCount,
        pressureMode: entry.pressureMode,
        manualBar: entry.manualBar,
        targetDrop: entry.targetDrop,
      },
      hasil: entry.summary,
      dibuat_pada_wit: entry.createdAtWit,
      dibuat_pada: serverTimestamp(),
      entry,
    }).catch(() => {})
  }
  return next
}

export function deleteNozzleHistoryEntry(id: string): NozzleCalcHistoryEntry[] {
  const next = loadNozzleHistory().filter(item => item.id !== id)
  persistLocal(next)
  const db = firestoreDb
  if (db && firebaseAuth?.currentUser?.uid) {
    void deleteDoc(doc(db, COLLECTION, id)).catch(() => {})
  }
  return next
}
