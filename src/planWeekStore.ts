import { useCallback, useEffect, useState } from 'react'
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore'
import { canEditAccess } from './accessControl'
import { firebaseAuth, firebaseAuthPersistenceReady, firestoreDb } from './firebase'
import type { User } from './types'
import { getUserProfileDoc } from './userRepository'
import {
  buildDefaultMonthWeeks,
  getWeekRange,
  isValidMonthKey,
  normalizeMonthWeekConfig,
  validateMonthWeeks,
  type MonthWeekConfig,
  type PlanWeekItem,
} from './planWeekCore.mjs'

export const PLAN_WEEK_CONFIGS_COLLECTION = 'plan_week_configs'

const configCache = new Map<string, MonthWeekConfig>()
const loadedMonths = new Set<string>()
const inflightMonths = new Map<string, Promise<MonthWeekConfig>>()
const listeners = new Set<() => void>()

function emitChange() {
  listeners.forEach((listener) => {
    try {
      listener()
    } catch {
      // Ignore subscriber errors
    }
  })
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getCachedMonthWeekConfig(monthKey: string): MonthWeekConfig {
  const key = String(monthKey ?? '').trim()
  const cached = configCache.get(key)
  if (cached) return cached
  return normalizeMonthWeekConfig(key, null)
}

export function getCachedMonthWeeks(monthKey: string): PlanWeekItem[] {
  return getCachedMonthWeekConfig(monthKey).weeks
}

export async function loadMonthWeekConfig(monthKey: string, force = false): Promise<MonthWeekConfig> {
  const key = String(monthKey ?? '').trim()
  if (!isValidMonthKey(key)) return normalizeMonthWeekConfig(key, null)

  if (!force && loadedMonths.has(key) && configCache.has(key)) {
    return configCache.get(key)!
  }

  const inflight = inflightMonths.get(key)
  if (!force && inflight) return inflight

  if (!firestoreDb) {
    const fallback = normalizeMonthWeekConfig(key, null)
    configCache.set(key, fallback)
    return fallback
  }

  const db = firestoreDb
  const promise = getDoc(doc(db, PLAN_WEEK_CONFIGS_COLLECTION, key))
    .then((snap) => {
      const cfg = snap.exists()
        ? normalizeMonthWeekConfig(key, snap.data())
        : normalizeMonthWeekConfig(key, null)
      configCache.set(key, cfg)
      loadedMonths.add(key)
      emitChange()
      return cfg
    })
    .catch(() => {
      const existing = configCache.get(key) || normalizeMonthWeekConfig(key, null)
      configCache.set(key, existing)
      return existing
    })
    .finally(() => {
      inflightMonths.delete(key)
    })

  inflightMonths.set(key, promise)
  return promise
}

export async function loadYearWeekConfigs(year: number, force = false): Promise<Record<string, MonthWeekConfig>> {
  const y = Math.round(Number(year))
  const out: Record<string, MonthWeekConfig> = {}
  if (!Number.isInteger(y) || y < 2000 || y > 2100) return out

  const monthKeys = Array.from({ length: 12 }, (_, i) => `${y}-${String(i + 1).padStart(2, '0')}`)

  if (!firestoreDb) {
    for (const mk of monthKeys) {
      const cfg = configCache.get(mk) || normalizeMonthWeekConfig(mk, null)
      configCache.set(mk, cfg)
      out[mk] = cfg
    }
    return out
  }

  if (!force && monthKeys.every((mk) => loadedMonths.has(mk))) {
    for (const mk of monthKeys) out[mk] = getCachedMonthWeekConfig(mk)
    return out
  }

  const snap = await getDocs(query(collection(firestoreDb, PLAN_WEEK_CONFIGS_COLLECTION), where('year', '==', y)))
  const docsByMonth = new Map<string, unknown>()
  snap.docs.forEach((d) => {
    const data = d.data()
    const key = typeof data?.monthKey === 'string' && isValidMonthKey(data.monthKey) ? data.monthKey : d.id
    if (isValidMonthKey(key)) docsByMonth.set(key, data)
  })

  for (const mk of monthKeys) {
    const cfg = normalizeMonthWeekConfig(mk, docsByMonth.get(mk) ?? null)
    configCache.set(mk, cfg)
    loadedMonths.add(mk)
    out[mk] = cfg
  }
  emitChange()
  return out
}

async function ensureWeekConfigWriter(appUser: User) {
  const db = firestoreDb
  const auth = firebaseAuth
  if (!db || !auth) throw new Error('Firebase belum tersedia.')
  await firebaseAuthPersistenceReady
  if (typeof auth.authStateReady === 'function') await auth.authStateReady()
  const current = auth.currentUser
  if (!current) throw new Error('Sesi Firebase belum aktif. Login ulang lalu coba lagi.')
  const snap = await getUserProfileDoc(current.uid, { db })
  if (!snap.exists()) throw new Error('Profil user tidak ditemukan.')
  const profile = snap.data() as Record<string, unknown>
  if (profile.active !== true || !canEditAccess(appUser, 'data_plan_monthly')) {
    throw new Error('Hak akses Edit Monthly Plan belum diberikan.')
  }
  const username = String(profile.username ?? appUser.username ?? '').trim() || appUser.username
  return { db, username }
}

async function syncMonthlyPlanDatesForMonth(
  db: NonNullable<typeof firestoreDb>,
  monthKey: string,
  weeks: PlanWeekItem[],
  username: string,
): Promise<number> {
  const snap = await getDocs(query(collection(db, 'monthly_plans'), where('monthKey', '==', monthKey)))
  const updates: Array<{ ref: ReturnType<typeof doc>; startDate: string; endDate: string }> = []

  snap.docs.forEach((d) => {
    const data = d.data() as Record<string, unknown>
    if (data.deleted === true) return
    const weekCode = String(data.week ?? '').trim().toUpperCase()
    if (!weekCode) return
    const range = getWeekRange(monthKey, weekCode, weeks)
    if (!range.found) return
    const curStart = String(data.startDate ?? '').trim()
    const curEnd = String(data.endDate ?? '').trim()
    if (curStart !== range.start || curEnd !== range.end) {
      updates.push({ ref: doc(db, 'monthly_plans', d.id), startDate: range.start, endDate: range.end })
    }
  })

  let updatedCount = 0
  for (let i = 0; i < updates.length; i += 400) {
    const chunk = updates.slice(i, i + 400)
    const batch = writeBatch(db)
    chunk.forEach((item) => {
      batch.update(item.ref, {
        startDate: item.startDate,
        endDate: item.endDate,
        updatedAt: serverTimestamp(),
        updatedBy: username,
      })
    })
    await batch.commit()
    updatedCount += chunk.length
  }

  return updatedCount
}

export async function saveMonthWeekConfig(
  user: User,
  monthKey: string,
  weeks: Partial<PlanWeekItem>[],
  options: { syncExistingPlans?: boolean } = {},
): Promise<{ config: MonthWeekConfig; syncedPlansCount: number }> {
  const key = String(monthKey ?? '').trim()
  const validation = validateMonthWeeks(key, weeks)
  if (!validation.valid) {
    throw new Error(validation.errors[0] || 'Pengaturan Week belum valid.')
  }

  const { db, username } = await ensureWeekConfigWriter(user)
  const [year, month] = key.split('-').map(Number)

  await setDoc(doc(db, PLAN_WEEK_CONFIGS_COLLECTION, key), {
    monthKey: key,
    year,
    month,
    weeks: validation.normalizedWeeks,
    updatedAt: serverTimestamp(),
    updatedBy: username,
  })

  const syncedPlansCount =
    options.syncExistingPlans !== false
      ? await syncMonthlyPlanDatesForMonth(db, key, validation.normalizedWeeks, username)
      : 0

  const config: MonthWeekConfig = {
    monthKey: key,
    year,
    month,
    weeks: validation.normalizedWeeks,
    isCustom: true,
    updatedBy: username,
    updatedAt: new Date().toISOString(),
  }
  configCache.set(key, config)
  loadedMonths.add(key)
  emitChange()

  return { config, syncedPlansCount }
}

export async function resetMonthWeekConfig(
  user: User,
  monthKey: string,
  options: { syncExistingPlans?: boolean } = {},
): Promise<{ config: MonthWeekConfig; syncedPlansCount: number }> {
  const key = String(monthKey ?? '').trim()
  if (!isValidMonthKey(key)) throw new Error('Periode bulan tidak valid.')

  const { db, username } = await ensureWeekConfigWriter(user)
  await deleteDoc(doc(db, PLAN_WEEK_CONFIGS_COLLECTION, key))

  const defaults = buildDefaultMonthWeeks(key)
  const syncedPlansCount =
    options.syncExistingPlans !== false
      ? await syncMonthlyPlanDatesForMonth(db, key, defaults, username)
      : 0

  const config = normalizeMonthWeekConfig(key, null)
  configCache.set(key, config)
  loadedMonths.add(key)
  emitChange()

  return { config, syncedPlansCount }
}

export function useMonthWeekConfig(monthKey: string) {
  const key = String(monthKey ?? '').trim()
  const [, setVersion] = useState(0)
  const [loading, setLoading] = useState(() => isValidMonthKey(key) && !loadedMonths.has(key))

  useEffect(() => {
    return subscribe(() => setVersion((v) => v + 1))
  }, [])

  const reload = useCallback(async (force = true) => {
    if (!isValidMonthKey(key)) return normalizeMonthWeekConfig(key, null)
    setLoading(true)
    try {
      return await loadMonthWeekConfig(key, force)
    } finally {
      setLoading(false)
    }
  }, [key])

  useEffect(() => {
    if (!isValidMonthKey(key)) {
      setLoading(false)
      return
    }
    let active = true
    if (!loadedMonths.has(key)) setLoading(true)
    void loadMonthWeekConfig(key, false).finally(() => {
      if (active) setLoading(false)
    })
    return () => {
      active = false
    }
  }, [key])

  const config = getCachedMonthWeekConfig(key)
  return { config, weeks: config.weeks, loading, reload }
}

export function useYearWeekConfigs(year: number) {
  const y = Math.round(Number(year))
  const [, setVersion] = useState(0)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    return subscribe(() => setVersion((v) => v + 1))
  }, [])

  const reload = useCallback(async (force = true) => {
    setLoading(true)
    try {
      return await loadYearWeekConfigs(y, force)
    } finally {
      setLoading(false)
    }
  }, [y])

  useEffect(() => {
    let active = true
    setLoading(true)
    void loadYearWeekConfigs(y, false)
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [y])

  const byMonth: Record<string, MonthWeekConfig> = {}
  if (Number.isInteger(y) && y >= 2000 && y <= 2100) {
    for (let m = 1; m <= 12; m += 1) {
      const mk = `${y}-${String(m).padStart(2, '0')}`
      byMonth[mk] = getCachedMonthWeekConfig(mk)
    }
  }

  return { byMonth, loading, reload }
}
