// Local verified offline profile, NOT a Firebase credential or authorization source.
// Usable only alongside the SDK-restored matching Firebase user while disconnected.
// No password, ID token, or refresh token is stored here.
//
// Policy (qc-form-lapangan-revisi-PRD):
// Offline access has NO hourly/time-based expiration limit. It stays active as long
// as the user remains signed in, and ends only when the user signs out or when the
// Owner disables/revokes approval (enforced by server on next online check).
// `verifiedAt` is retained purely as informational metadata showing data freshness.
export const OFFLINE_LEASE_MS = null
export const OFFLINE_PROFILE_KEY = 'qc_verified_offline_profile_v1'
const roles = ['owner', 'manager', 'admin', 'asisten', 'mandor_spraying', 'mandor_fertilizer', 'pengunjung']
const clean = x => (typeof x === 'string' ? x.trim() : '')
const email = x => clean(x).toLowerCase()

export function createOfflineLease(user, identity, projectId, now = Date.now()) {
  if (
    !identity?.uid ||
    user?.firebaseUid !== identity.uid ||
    !email(identity.email) ||
    email(user.email) !== email(identity.email) ||
    !roles.includes(user.role) ||
    user.status !== 'approved' ||
    !clean(user.username) ||
    !clean(user.fullName) ||
    !clean(projectId) ||
    !Number.isFinite(now) ||
    now <= 0
  ) {
    return null
  }
  const permissions = Object.fromEntries(
    Object.entries(user.permissions || {}).filter(
      ([key, value]) => /^[a-z_.]+$/.test(key) && ['none', 'view', 'edit'].includes(value),
    ),
  )
  return {
    version: 1,
    projectId,
    verifiedAt: now,
    expiresAt: null,
    user: {
      firebaseUid: identity.uid,
      email: identity.email,
      username: user.username,
      fullName: user.fullName,
      role: user.role,
      status: 'approved',
      permissions,
    },
  }
}

export function readOfflineLease(raw, identity, projectId, now = Date.now()) {
  if (!raw || !identity?.uid || !email(identity.email)) return null
  try {
    const value = typeof raw === 'string' ? JSON.parse(raw) : raw
    if (
      value?.version !== 1 ||
      value.projectId !== projectId ||
      !Number.isFinite(now) ||
      !Number.isFinite(value.verifiedAt) ||
      value.verifiedAt <= 0 ||
      value.verifiedAt > now
    ) {
      return null
    }
    // No time-based expiration check: offline access lasts as long as the user stays signed in.
    return createOfflineLease(value.user, identity, projectId, value.verifiedAt)
  } catch {
    return null
  }
}

export function isOfflineTransportFailure(error) {
  const code = clean(error?.code).replace(/^firestore\//, '')
  return ['unavailable', 'deadline-exceeded', 'auth/network-request-failed'].includes(code)
}
