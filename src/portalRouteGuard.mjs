/**
 * Pure URL/hash/query route parser and Owner-only direct-address guard for NativeSidebarPortal.
 * Keeps direct-URL protection deterministic and unit-testable in Node without a browser DOM.
 */

const USERS_ACCESS_ALIASES = new Set([
  'users',
  'users-access',
  'users_access',
  'pengguna',
  'hak-akses',
  'hak_akses',
  'pengguna-hak-akses',
  'pengguna_hak_akses',
  'admin-users',
  'admin_users',
])

export function normalizePortalRoute(raw) {
  const cleaned = String(raw || '')
    .trim()
    .replace(/^#/, '')
    .replace(/^\/+/, '')
    .replace(/^react(?:\/|$)/i, '')
    .replace(/\/+$/, '')
    .toLowerCase()
  if (!cleaned || cleaned === 'index.html' || cleaned === 'beranda') return ''
  if (USERS_ACCESS_ALIASES.has(cleaned) || cleaned.startsWith('users/') || cleaned.startsWith('pengguna/')) {
    return 'users'
  }
  if (cleaned === 'summary' || cleaned === 'calendar') return cleaned
  return cleaned
}

export function extractRequestedPortalRoute(loc) {
  if (!loc) return ''
  const fromHash = normalizePortalRoute(loc.hash || '')
  if (fromHash) return fromHash
  try {
    const search = String(loc.search || '')
    if (search) {
      const params = new URLSearchParams(search)
      for (const key of ['page', 'menu', 'view', 'tab']) {
        const candidate = normalizePortalRoute(params.get(key) || '')
        if (candidate) return candidate
      }
    }
  } catch {
    // Ignore malformed query strings.
  }
  return normalizePortalRoute(loc.pathname || '')
}

export function resolvePortalRouteAccess(requestedId, { role, offline = false, allowedIds = [] }) {
  const normalized = normalizePortalRoute(requestedId)
  if (!normalized || normalized === 'home') {
    return { allowed: true, targetId: 'home', reason: 'ok', message: '' }
  }
  const effectiveId = normalized === 'summary' || normalized === 'calendar' ? 'reports' : normalized
  if (effectiveId === 'users') {
    if (role !== 'owner') {
      return {
        allowed: false,
        targetId: 'home',
        reason: 'owner_only',
        message: 'Akses ditolak: halaman Pengguna & Hak Akses hanya dapat dibuka oleh Owner.',
      }
    }
    if (offline) {
      return {
        allowed: false,
        targetId: 'home',
        reason: 'offline',
        message: 'Halaman Pengguna & Hak Akses memerlukan koneksi online untuk verifikasi server.',
      }
    }
    return { allowed: true, targetId: 'users', reason: 'ok', message: '' }
  }
  if (allowedIds.includes(effectiveId)) {
    return { allowed: true, targetId: normalized, reason: 'ok', message: '' }
  }
  return {
    allowed: false,
    targetId: 'home',
    reason: 'forbidden',
    message: 'Akses ditolak: Anda tidak memiliki izin untuk membuka alamat halaman tersebut.',
  }
}
