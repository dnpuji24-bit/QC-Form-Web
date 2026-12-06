/**
 * Client helper for server-side session revocation on logout (PRD K.4 & §6 Autentikasi).
 *
 * - Online logout: immediately POSTs `{ action: 'revokeSession' }` with the user's Firebase ID token
 *   to `VITE_QC_SESSION_REVOKE_URL` (falling back to `VITE_QC_NATIVE_ADMIN_URL` if set).
 * - Offline logout (or transient network failure): queues the cached ID token in localStorage
 *   so server-side revocation completes automatically as soon as the device reconnects.
 * - Never blocks local sign-out or clears offline QC drafts/queues.
 */
import type { User as FirebaseUser } from 'firebase/auth'

const PENDING_REVOKE_KEY = 'qc_pending_session_revoke'
const MAX_PENDING_AGE_MS = 60 * 60 * 1000 // Firebase ID tokens are valid for 1 hour.

export function getSessionRevokeEndpoint(): string {
  return String(
    import.meta.env.VITE_QC_SESSION_REVOKE_URL || import.meta.env.VITE_QC_NATIVE_ADMIN_URL || '',
  ).trim()
}

function queuePendingRevocation(token: string) {
  if (!token) return
  try {
    localStorage.setItem(PENDING_REVOKE_KEY, JSON.stringify({ token, queuedAtMs: Date.now() }))
  } catch {
    // Ignore storage quota / private mode failures.
  }
}

function clearPendingRevocation() {
  try {
    localStorage.removeItem(PENDING_REVOKE_KEY)
  } catch {
    // Ignore storage failures.
  }
}

async function postRevoke(endpoint: string, token: string): Promise<'ok' | 'terminal' | 'retry'> {
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ action: 'revokeSession' }),
      signal: AbortSignal.timeout(5000),
    })
    if (res.ok) return 'ok'
    // 400/401/403 means token is already expired, invalid, or revoked — no need to retry.
    if (res.status === 400 || res.status === 401 || res.status === 403) return 'terminal'
    return 'retry'
  } catch {
    return 'retry'
  }
}

export async function revokeSessionBestEffort(currentUser: FirebaseUser | null | undefined): Promise<void> {
  const endpoint = getSessionRevokeEndpoint()
  if (!endpoint || !currentUser) return
  let token = ''
  try {
    // Pass forceRefresh = false so offline logout reads the cached JWT without hanging on network.
    token = await currentUser.getIdToken(false)
  } catch {
    return
  }
  if (!token) return
  if (!navigator.onLine) {
    queuePendingRevocation(token)
    return
  }
  const outcome = await postRevoke(endpoint, token)
  if (outcome === 'retry') queuePendingRevocation(token)
  else clearPendingRevocation()
}

export async function flushPendingSessionRevocation(): Promise<void> {
  const endpoint = getSessionRevokeEndpoint()
  if (!endpoint || !navigator.onLine) return
  let raw: string | null = null
  try {
    raw = localStorage.getItem(PENDING_REVOKE_KEY)
  } catch {
    return
  }
  if (!raw) return
  let parsed: { token?: string; queuedAtMs?: number } | null = null
  try {
    parsed = JSON.parse(raw)
  } catch {
    clearPendingRevocation()
    return
  }
  const token = typeof parsed?.token === 'string' ? parsed.token : ''
  const queuedAtMs = typeof parsed?.queuedAtMs === 'number' ? parsed.queuedAtMs : 0
  if (!token || !queuedAtMs || Date.now() - queuedAtMs > MAX_PENDING_AGE_MS) {
    clearPendingRevocation()
    return
  }
  const outcome = await postRevoke(endpoint, token)
  if (outcome === 'ok' || outcome === 'terminal') clearPendingRevocation()
}
