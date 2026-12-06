/**
 * Supabase Edge Function: Server-Side Session Revocation on Logout (`qc-session-revoke`).
 *
 * Security invariants:
 * - Strictly validates Origin against configured production origin (`https://form-qc-unm.web.app`).
 * - Verifies caller's Firebase ID Token (RS256 JWKS, audience, issuer, exp, auth_time).
 * - Only ever revokes the caller's OWN session (`sub` from verified JWT) — never accepts a target UID.
 * - Executes dual server-side revocation:
 *   1. Firebase Identity Toolkit `accounts:update` (`validSince`) when service account permits it.
 *   2. Monotonic `users/{uid}.session_revoked_at` patch in Firestore using the caller's own verified
 *      Firebase ID token (governed by `firestore.rules`), enforced on both Edge Functions and client.
 */
import { createRemoteJWKSet, jwtVerify } from 'npm:jose@6.1.0'
import { computeSessionRevokedAtSec, isTokenRevokedBySession } from '../_shared/qcSessionRevokePolicy.mjs'

const projectId = 'form-qc-unm'
const idPattern = /^[A-Za-z0-9_-]{1,160}$/
const jwks = createRemoteJWKSet(
  new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'),
)

type ServiceAccount = { project_id: string; client_email: string; private_key: string }

class RequestError extends Error {
  constructor(public status: number) {
    super('Request denied')
  }
}

const json = (status: number, data: unknown, origin?: string) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      Vary: 'Origin',
      ...(origin ? { 'Access-Control-Allow-Origin': origin } : {}),
    },
  })

function encodeBase64Url(value: string | Uint8Array) {
  const input = typeof value === 'string' ? new TextEncoder().encode(value) : value
  let binary = ''
  for (const b of input) binary += String.fromCharCode(b)
  return btoa(binary).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_')
}

async function googleAccessToken(service: ServiceAccount): Promise<string> {
  if (service.project_id !== projectId || !service.client_email || !service.private_key) {
    throw new RequestError(500)
  }
  const raw = service.private_key.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g, '')
  const der = Uint8Array.from(atob(raw), ch => ch.charCodeAt(0))
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign'])
  const now = Math.floor(Date.now() / 1000)
  const header = encodeBase64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const body = encodeBase64Url(
    JSON.stringify({
      iss: service.client_email,
      scope: 'https://www.googleapis.com/auth/cloud-platform',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 300,
    }),
  )
  const input = `${header}.${body}`
  const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(input)))
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${input}.${encodeBase64Url(sig)}`,
    }),
    signal: AbortSignal.timeout(10000),
  })
  if (!res.ok) throw new RequestError(503)
  const result = await res.json()
  if (typeof result.access_token !== 'string') throw new RequestError(503)
  return result.access_token
}

async function lookupFirebaseAccount(uid: string, oauth: string): Promise<any | null> {
  const res = await fetch(`https://identitytoolkit.googleapis.com/v1/projects/${projectId}/accounts:lookup`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${oauth}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ localId: [uid] }),
    signal: AbortSignal.timeout(10000),
  })
  if (!res.ok) return null
  const data = await res.json()
  return data?.users?.[0] ?? null
}

async function revokeFirebaseRefreshTokens(uid: string, revokedAtSec: number, oauth: string): Promise<boolean> {
  try {
    const res = await fetch(`https://identitytoolkit.googleapis.com/v1/projects/${projectId}/accounts:update`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${oauth}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        localId: uid,
        validSince: String(revokedAtSec),
      }),
      signal: AbortSignal.timeout(10000),
    })
    return res.ok
  } catch {
    return false
  }
}

async function patchFirestoreSessionRevokedAt(uid: string, revokedAtSec: number, callerJwt: string): Promise<boolean> {
  try {
    const url =
      `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/users/${encodeURIComponent(uid)}` +
      '?updateMask.fieldPaths=session_revoked_at'
    const res = await fetch(url, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${callerJwt}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        fields: {
          session_revoked_at: { integerValue: String(revokedAtSec) },
        },
      }),
      signal: AbortSignal.timeout(10000),
    })
    return res.ok
  } catch {
    return false
  }
}

const defaults = {
  jwtVerify,
  googleAccessToken,
  lookupFirebaseAccount,
  revokeFirebaseRefreshTokens,
  patchFirestoreSessionRevokedAt,
  nowSec: () => Math.floor(Date.now() / 1000),
  env: (key: string) => Deno.env.get(key),
}

export function createHandler(deps = defaults) {
  const counts = new Map<string, { count: number; reset: number }>()
  function rateLimit(uid: string) {
    const now = Date.now()
    const old = counts.get(uid)
    const state = !old || old.reset <= now ? { count: 0, reset: now + 60000 } : old
    if (state.count >= 20) return false
    state.count++
    counts.delete(uid)
    counts.set(uid, state)
    if (counts.size > 3000) counts.delete(counts.keys().next().value!)
    return true
  }

  return async (request: Request): Promise<Response> => {
    const expectedOrigin =
      deps.env('QC_SESSION_REVOKE_ALLOWED_ORIGIN') ||
      deps.env('QC_OPERATIONAL_EXCEL_ALLOWED_ORIGIN') ||
      deps.env('QC_OPERATIONAL_PHOTO_ALLOWED_ORIGIN') ||
      ''
    const origin = request.headers.get('Origin') || ''
    const cors = origin && origin === expectedOrigin ? origin : undefined
    if (!/^https:\/\/[^/]+$/.test(expectedOrigin)) return json(503, { error: 'NOT_CONFIGURED' })
    if (origin !== expectedOrigin) return json(403, { error: 'FORBIDDEN' })
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': expectedOrigin,
          'Access-Control-Allow-Methods': 'POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Authorization, Content-Type',
          'Access-Control-Max-Age': '300',
          'Cache-Control': 'no-store',
        },
      })
    }
    if (request.method !== 'POST') return json(405, { error: 'METHOD_NOT_ALLOWED' }, cors)

    try {
      const tokenHeader = request.headers.get('Authorization') || ''
      if (!/^Bearer [A-Za-z0-9_.-]+$/.test(tokenHeader)) throw new RequestError(401)
      const jwt = tokenHeader.slice(7)
      const verified = await deps.jwtVerify(jwt, jwks, {
        audience: projectId,
        issuer: `https://securetoken.google.com/${projectId}`,
        algorithms: ['RS256'],
        requiredClaims: ['exp', 'iat', 'sub', 'auth_time'],
        clockTolerance: 5,
      })
      const uid = verified.payload.sub
      const authTime = verified.payload.auth_time
      if (typeof uid !== 'string' || !idPattern.test(uid) || typeof authTime !== 'number') {
        throw new RequestError(401)
      }
      if (!rateLimit(uid)) throw new RequestError(429)

      const rawBody = await request.text()
      if (rawBody.length > 1024) throw new RequestError(413)
      let payload: any = {}
      try {
        if (rawBody.trim()) payload = JSON.parse(rawBody)
      } catch {
        throw new RequestError(400)
      }
      if (payload?.action !== 'revokeSession') throw new RequestError(400)

      let oauth = ''
      const accountText =
        deps.env('FIREBASE_AUTH_ADMIN_SERVICE_ACCOUNT_JSON') || deps.env('GOOGLE_SERVICE_ACCOUNT_JSON') || ''
      if (accountText) {
        try {
          oauth = await deps.googleAccessToken(JSON.parse(accountText))
        } catch {
          oauth = ''
        }
      }

      if (oauth) {
        const account = await deps.lookupFirebaseAccount(uid, oauth)
        if (account) {
          const validSince = Number(account.validSince || 0)
          if (account.disabled === true || isTokenRevokedBySession(authTime, validSince)) {
            throw new RequestError(401)
          }
        }
      }

      const revokedAtSec = computeSessionRevokedAtSec(authTime, deps.nowSec())
      const [firebaseAuthRevoked, firestoreSessionRevoked] = await Promise.all([
        oauth ? deps.revokeFirebaseRefreshTokens(uid, revokedAtSec, oauth) : Promise.resolve(false),
        deps.patchFirestoreSessionRevokedAt(uid, revokedAtSec, jwt),
      ])

      if (!firebaseAuthRevoked && !firestoreSessionRevoked) {
        return json(503, { error: 'SESSION_REVOKE_UNAVAILABLE' }, cors)
      }

      return json(
        200,
        {
          ok: true,
          uid,
          revokedAt: revokedAtSec,
          firebaseAuthRevoked,
          firestoreSessionRevoked,
        },
        cors,
      )
    } catch (error) {
      const status =
        error instanceof RequestError
          ? error.status
          : error instanceof Error && (error.name.startsWith('JWT') || error.name.startsWith('JWS'))
            ? 401
            : 500
      return json(
        status,
        { error: status === 403 ? 'FORBIDDEN' : status === 401 ? 'UNAUTHORIZED' : 'REQUEST_FAILED' },
        cors,
      )
    }
  }
}
