/**
 * User display, field accessibility, and sync preferences (PRD Fase 2 & Fase 5).
 * Persists per user in localStorage and applies global attributes on <html>.
 */

export type ContrastMode = 'normal' | 'high'
export type TextSizeMode = 'normal' | 'large'

export type UserDisplayPreferences = {
  contrast: ContrastMode
  textSize: TextSizeMode
  autoSync: boolean
  autoClearSynced: boolean
  updatedAt: string
}

const STORAGE_PREFIX = 'qc_user_preferences_v1:'
const EVENT_NAME = 'qc-user-preferences-changed'

export const DEFAULT_USER_PREFERENCES: UserDisplayPreferences = {
  contrast: 'normal',
  textSize: 'normal',
  autoSync: true,
  autoClearSynced: true,
  updatedAt: '',
}

function keyFor(userKey: string): string {
  const clean = String(userKey || 'default').trim().toLowerCase()
  return STORAGE_PREFIX + (clean || 'default')
}

export function loadUserPreferences(userKey: string): UserDisplayPreferences {
  try {
    const raw = localStorage.getItem(keyFor(userKey))
    if (!raw) return { ...DEFAULT_USER_PREFERENCES }
    const parsed = JSON.parse(raw) as Partial<UserDisplayPreferences>
    return {
      contrast: parsed.contrast === 'high' ? 'high' : 'normal',
      textSize: parsed.textSize === 'large' ? 'large' : 'normal',
      autoSync: parsed.autoSync !== false,
      autoClearSynced: parsed.autoClearSynced !== false,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '',
    }
  } catch {
    return { ...DEFAULT_USER_PREFERENCES }
  }
}

export function applyUserPreferences(prefs: Pick<UserDisplayPreferences, 'contrast' | 'textSize'>): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  root.dataset.contrast = prefs.contrast === 'high' ? 'high' : 'normal'
  root.dataset.textSize = prefs.textSize === 'large' ? 'large' : 'normal'
}

export function saveUserPreferences(
  userKey: string,
  next: Partial<UserDisplayPreferences>,
): UserDisplayPreferences {
  const merged: UserDisplayPreferences = {
    ...loadUserPreferences(userKey),
    ...next,
    updatedAt: new Date().toISOString(),
  }
  try {
    localStorage.setItem(keyFor(userKey), JSON.stringify(merged))
  } catch {
    // Ignore storage quota errors; still apply in-memory.
  }
  applyUserPreferences(merged)
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: merged }))
  }
  return merged
}

export function subscribeUserPreferences(
  userKey: string,
  listener: (prefs: UserDisplayPreferences) => void,
): () => void {
  if (typeof window === 'undefined') return () => {}
  const handler = () => listener(loadUserPreferences(userKey))
  window.addEventListener(EVENT_NAME, handler)
  window.addEventListener('storage', handler)
  return () => {
    window.removeEventListener(EVENT_NAME, handler)
    window.removeEventListener('storage', handler)
  }
}
