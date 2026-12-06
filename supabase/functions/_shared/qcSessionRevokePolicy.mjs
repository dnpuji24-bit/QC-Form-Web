/**
 * Pure server-side session revocation timestamp rules (shared between Deno Edge Functions and Node tests).
 *
 * Semantics mirror Firebase Auth `validSince` (epoch seconds):
 * - Any ID token whose `auth_time < sessionRevokedAt` is treated as revoked.
 * - On logout, `revokedAt = Math.max(nowSec, authTimeSec + 1)` so the current session token
 *   is immediately invalidated even if logout happens within the same second as login,
 *   while any subsequent fresh login produces a newer `auth_time >= revokedAt`.
 */

export const MIN_VALID_REVOKED_AT_SEC = 1700000000
export const MAX_VALID_REVOKED_AT_SEC = 4102444800

export function computeSessionRevokedAtSec(authTimeSec, nowSec = Math.floor(Date.now() / 1000)) {
  const safeAuth = Number.isFinite(authTimeSec) ? Math.floor(authTimeSec) : 0
  const safeNow = Number.isFinite(nowSec) ? Math.floor(nowSec) : Math.floor(Date.now() / 1000)
  return Math.max(safeNow, safeAuth + 1)
}

export function isTokenRevokedBySession(authTimeSec, sessionRevokedAtSec) {
  const revokedAt = Number(sessionRevokedAtSec || 0)
  if (!Number.isFinite(revokedAt) || revokedAt <= 0) return false
  const authTime = Number(authTimeSec || 0)
  if (!Number.isFinite(authTime) || authTime <= 0) return true
  return authTime < revokedAt
}
