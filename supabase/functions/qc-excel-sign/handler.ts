/**
 * Supabase Edge Function: Firebase ID Token -> current Firestore role permissions
 * -> short-lived signed upload/download URL for private Supabase Storage Excel archives.
 *
 * Security invariants (mirroring qc-photo-sign-operational):
 * - Private bucket `qc-operational-excel` only; never returns public URLs.
 * - Verifies Firebase JWT signature, audience, issuer, disabled state & token revocation.
 * - Enforces active & approved user profile + fail-closed Firestore `role_access` permissions.
 * - Uses server-side `SUPABASE_SECRET_KEYS` / `SUPABASE_SECRET_KEY`; never exposed to clients.
 */
import { createRemoteJWKSet, jwtVerify } from 'npm:jose@6.1.0'
import { createClient } from 'npm:@supabase/supabase-js@2.80.0'
import { isOperationalPhotoIdentityAllowed } from '../_shared/qcOperationalPhotoIdentity.mjs'
import {
  EXCEL_SIGNED_URL_TTL_SECONDS,
  EXCEL_STORAGE_BUCKET,
  buildExcelStoragePath,
  mayAccessOperationalExcel,
  parseAndValidateExcelStoragePath,
} from '../_shared/qcExcelStorageAccess.mjs'

const projectId = 'form-qc-unm'
const storageUrl = 'https://mcfwnstdfhhtcbksgrlj.supabase.co'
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

async function googleJson(url: string, oauth: string, body?: unknown): Promise<any | null> {
  const res = await fetch(url, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      Authorization: `Bearer ${oauth}`,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(10000),
  })
  if (res.status === 404) return null
  if (!res.ok) throw new RequestError(503)
  return res.json()
}

const docPath = (path: string) =>
  `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/${path}`

function decodeFields(fields: Record<string, any> | undefined): Record<string, any> | null {
  if (!fields) return null
  const out: Record<string, any> = {}
  for (const [k, v] of Object.entries(fields)) {
    if ('stringValue' in v) out[k] = v.stringValue
    else if ('booleanValue' in v) out[k] = v.booleanValue
    else if ('integerValue' in v) out[k] = Number(v.integerValue)
    else if ('mapValue' in v) out[k] = decodeFields(v.mapValue.fields) || {}
  }
  return out
}

const defaults = {
  jwtVerify,
  googleAccessToken,
  googleJson,
  createClient,
  env: (key: string) => Deno.env.get(key),
}

export function createHandler(deps = defaults) {
  const counts = new Map<string, { count: number; reset: number }>()
  function rateLimit(uid: string) {
    const now = Date.now()
    const old = counts.get(uid)
    const state = !old || old.reset <= now ? { count: 0, reset: now + 60000 } : old
    if (state.count >= 40) return false
    state.count++
    counts.delete(uid)
    counts.set(uid, state)
    if (counts.size > 3000) counts.delete(counts.keys().next().value!)
    return true
  }

  return async (request: Request): Promise<Response> => {
    const expectedOrigin = deps.env('QC_OPERATIONAL_EXCEL_ALLOWED_ORIGIN') || deps.env('QC_OPERATIONAL_PHOTO_ALLOWED_ORIGIN') || ''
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
    if (deps.env('QC_OPERATIONAL_EXCEL_ENABLED') !== 'true') {
      return json(503, { error: 'OPERATIONAL_EXCEL_DISABLED' }, cors)
    }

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
      if (typeof uid !== 'string' || !idPattern.test(uid) || typeof verified.payload.auth_time !== 'number') {
        throw new RequestError(401)
      }
      if (!rateLimit(uid)) throw new RequestError(429)

      const rawBody = await request.text()
      if (rawBody.length > 2048) throw new RequestError(413)
      let payload: any
      try {
        payload = JSON.parse(rawBody)
      } catch {
        throw new RequestError(400)
      }
      const action = payload?.action
      if (action !== 'upload' && action !== 'download') throw new RequestError(400)

      let objectPath: string | null = null
      let pageKey = ''
      let direction = ''
      if (action === 'upload') {
        direction = String(payload.direction || '')
        pageKey = String(payload.pageKey || '')
        objectPath = buildExcelStoragePath({
          direction,
          pageKey,
          formatVersion: String(payload.formatVersion || ''),
          yearMonth: String(payload.yearMonth || ''),
          fileName: String(payload.fileName || ''),
        })
      } else {
        const parsed = parseAndValidateExcelStoragePath(String(payload.objectPath || ''))
        if (parsed) {
          objectPath = parsed.objectPath
          pageKey = parsed.pageKey
          direction = parsed.direction
        }
      }
      if (!objectPath) throw new RequestError(400)

      const namedSecrets = deps.env('SUPABASE_SECRET_KEYS') || '{}'
      let parsedSecrets: Record<string, string>
      try {
        parsedSecrets = JSON.parse(namedSecrets)
      } catch {
        throw new RequestError(503)
      }
      const secret = parsedSecrets.default || deps.env('SUPABASE_SECRET_KEY') || ''
      const accountText = deps.env('GOOGLE_SERVICE_ACCOUNT_JSON') || ''
      if (!secret.startsWith('sb_secret_') || !accountText) throw new RequestError(503)

      let account: ServiceAccount
      try {
        account = JSON.parse(accountText)
      } catch {
        throw new RequestError(503)
      }

      const oauth = await deps.googleAccessToken(account)
      const identity = await deps.googleJson(
        `https://identitytoolkit.googleapis.com/v1/projects/${projectId}/accounts:lookup`,
        oauth,
        { localId: [uid] },
      )
      const userAccount = identity?.users?.[0]
      const validSince = Number(userAccount?.validSince || 0)
      if (!userAccount || userAccount.disabled === true || !Number.isFinite(validSince) || Number(verified.payload.auth_time) < validSince) {
        throw new RequestError(401)
      }

      const userDoc = await deps.googleJson(docPath(`users/${uid}`), oauth)
      const profile = decodeFields(userDoc?.fields)
      if (!profile) throw new RequestError(403)
      const sessionRevokedAt = Number(profile.session_revoked_at || 0)
      if (Number.isFinite(sessionRevokedAt) && sessionRevokedAt > 0 && Number(verified.payload.auth_time) < sessionRevokedAt) {
        throw new RequestError(401)
      }
      if (!isOperationalPhotoIdentityAllowed({ uid, tokenEmail: verified.payload.email, account: userAccount, profile })) {
        throw new RequestError(403)
      }

      const roleTemplate =
        profile.role === 'owner'
          ? null
          : decodeFields((await deps.googleJson(docPath(`role_access/${profile.role}`), oauth))?.fields)

      if (!mayAccessOperationalExcel(profile, roleTemplate, { pageKey, action, direction })) {
        throw new RequestError(403)
      }

      const bucket = deps.env('QC_OPERATIONAL_EXCEL_BUCKET') || EXCEL_STORAGE_BUCKET
      const client = deps.createClient(storageUrl, secret, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      })

      if (action === 'upload') {
        const { data: signed, error } = await client.storage.from(bucket).createSignedUploadUrl(objectPath)
        if (error || !signed?.signedUrl) throw new RequestError(502)
        return json(
          200,
          {
            signedUrl: signed.signedUrl,
            token: signed.token || '',
            objectPath,
            bucket,
            expiresIn: EXCEL_SIGNED_URL_TTL_SECONDS,
          },
          cors,
        )
      }

      const { data: signed, error } = await client.storage
        .from(bucket)
        .createSignedUrl(objectPath, EXCEL_SIGNED_URL_TTL_SECONDS)
      if (error || !signed?.signedUrl) throw new RequestError(502)
      return json(
        200,
        {
          signedUrl: signed.signedUrl,
          objectPath,
          bucket,
          expiresIn: EXCEL_SIGNED_URL_TTL_SECONDS,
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
