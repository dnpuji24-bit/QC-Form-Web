/**
 * Scheduled Supabase Edge Function: Automatic 2-Year WIT Storage Retention & Downscaling Job.
 *
 * Triggered automatically by scheduler (daily cron) with shared job secret header `X-Retention-Job-Secret`.
 * - When `assets` is omitted, automatically queries Firestore `import_batch` for Excel archives
 *   with `berkas_storage_path` not yet downscaled (using `GOOGLE_SERVICE_ACCOUNT_JSON`).
 * - Never touches or deletes numeric Firestore records.
 * - Replaces full-size objects in Supabase Storage with downscaled/compressed copies.
 * - Updates only file-retention metadata (size, state & downscaled WIT timestamp) in Firestore.
 * - Flags any failed object for automatic retry on the next run and records outcome in `activity_logs`.
 */
import { createClient } from 'npm:@supabase/supabase-js@2.80.0'
import { runStorageRetentionBatch } from '../_shared/qcRetentionRunner.mjs'
import { EXCEL_STORAGE_BUCKET } from '../_shared/qcExcelStorageAccess.mjs'

const projectId = 'form-qc-unm'
const storageUrl = 'https://mcfwnstdfhhtcbksgrlj.supabase.co'

type ServiceAccount = { project_id: string; client_email: string; private_key: string }
type RetentionAsset = {
  id: string
  kind: 'photo' | 'excel'
  bucket: string
  objectPath: string
  recordDateWit: string
  sizeBytes?: number
  retentionState?: string
  retryCount?: number
  nextRetryAtMs?: number | null
  contentType?: string
  firestoreDocPath?: string
}

const json = (status: number, data: unknown) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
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
    throw new Error('INVALID_SERVICE_ACCOUNT')
  }
  const raw = service.private_key.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g, '')
  const der = Uint8Array.from(atob(raw), ch => ch.charCodeAt(0))
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign'])
  const now = Math.floor(Date.now() / 1000)
  const header = encodeBase64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const body = encodeBase64Url(
    JSON.stringify({
      iss: service.client_email,
      scope: 'https://www.googleapis.com/auth/datastore',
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
  if (!res.ok) throw new Error('GOOGLE_OAUTH_FAILED')
  const result = await res.json()
  if (typeof result.access_token !== 'string') throw new Error('GOOGLE_OAUTH_NO_TOKEN')
  return result.access_token
}

function decodeFsFields(fields: Record<string, any> | undefined): Record<string, any> {
  if (!fields) return {}
  const out: Record<string, any> = {}
  for (const [k, v] of Object.entries(fields)) {
    if ('stringValue' in v) out[k] = v.stringValue
    else if ('booleanValue' in v) out[k] = v.booleanValue
    else if ('integerValue' in v) out[k] = Number(v.integerValue)
    else if ('doubleValue' in v) out[k] = Number(v.doubleValue)
    else if ('nullValue' in v) out[k] = null
  }
  return out
}

function encodeFsValue(value: unknown): Record<string, unknown> {
  if (value === null || value === undefined) return { nullValue: null }
  if (typeof value === 'boolean') return { booleanValue: value }
  if (typeof value === 'number') {
    return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value }
  }
  return { stringValue: String(value) }
}

const fsBaseUrl = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents`

async function discoverFirestoreExcelAssets(oauth: string): Promise<RetentionAsset[]> {
  const discovered: RetentionAsset[] = []
  let pageToken = ''
  for (let page = 0; page < 10; page++) {
    const url = `${fsBaseUrl}/import_batch?pageSize=200${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${oauth}` },
      signal: AbortSignal.timeout(10000),
    })
    if (!res.ok) break
    const payload = await res.json()
    const docs = Array.isArray(payload?.documents) ? payload.documents : []
    for (const docItem of docs) {
      const name = String(docItem?.name || '')
      const id = name.split('/').pop() || ''
      const data = decodeFsFields(docItem?.fields)
      const objectPath = String(data.berkas_storage_path || '').trim()
      if (!id || !objectPath) continue
      const retentionState = String(data.retention_state || 'full')
      if (retentionState === 'downscaled') continue
      const recordDateWit =
        String(data.tanggal_wit || '').trim() ||
        String(data.waktu_wit || '').slice(0, 10)
      if (!/^\d{4}-\d{2}-\d{2}$/.test(recordDateWit)) continue
      discovered.push({
        id,
        kind: 'excel',
        bucket: String(data.storage_bucket || EXCEL_STORAGE_BUCKET),
        objectPath,
        recordDateWit,
        sizeBytes: Number(data.size_bytes || 0) || undefined,
        retentionState,
        retryCount: Number(data.retry_count || 0),
        nextRetryAtMs: typeof data.next_retry_at_ms === 'number' ? data.next_retry_at_ms : null,
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        firestoreDocPath: `import_batch/${id}`,
      })
    }
    pageToken = typeof payload?.nextPageToken === 'string' ? payload.nextPageToken : ''
    if (!pageToken) break
  }
  return discovered
}

async function patchFirestoreRetentionMetadata(oauth: string, docPath: string, patch: Record<string, unknown>) {
  const fieldMap: Record<string, unknown> = {
    retention_state: patch.retentionState,
    ...(patch.downscaledAtWit ? { downscaled_at_wit: patch.downscaledAtWit } : {}),
    ...(typeof patch.originalSizeBytes === 'number' ? { original_size_bytes: patch.originalSizeBytes } : {}),
    ...(typeof patch.downscaledSizeBytes === 'number' ? { downscaled_size_bytes: patch.downscaledSizeBytes } : {}),
    ...(typeof patch.fullSizeRemoved === 'boolean' ? { full_size_removed: patch.fullSizeRemoved } : {}),
    ...(typeof patch.retryCount === 'number' ? { retry_count: patch.retryCount } : {}),
    ...(patch.nextRetryAtMs !== undefined ? { next_retry_at_ms: patch.nextRetryAtMs } : {}),
    ...(patch.lastError ? { retention_last_error: patch.lastError } : {}),
  }
  const keys = Object.keys(fieldMap)
  if (!keys.length) return
  const mask = keys.map(k => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join('&')
  const fields: Record<string, unknown> = {}
  for (const k of keys) fields[k] = encodeFsValue(fieldMap[k])
  await fetch(`${fsBaseUrl}/${docPath}?${mask}`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${oauth}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ fields }),
    signal: AbortSignal.timeout(10000),
  }).catch(() => {})
}

async function appendFirestoreRetentionAudit(oauth: string, entry: Record<string, unknown>) {
  const fields: Record<string, unknown> = {
    Timestamp: encodeFsValue(new Date().toISOString()),
    Username: encodeFsValue('system-retention'),
    FullName: encodeFsValue('Retensi Otomatis 2 Tahun WIT'),
    Role: encodeFsValue('system'),
    ActionType: encodeFsValue(String(entry.actionType || 'STORAGE_RETENTION_DOWNSCALE')),
    Description: encodeFsValue(
      `Run ${entry.runId || '-'} · Cutoff ${entry.cutoffDateWit || '-'} WIT · Diproses ${entry.processedCount || 0} (berhasil ${entry.succeededCount || 0}, retry ${entry.failedCount || 0}) · Hemat ${entry.bytesSaved || 0} byte · Data angka utuh`,
    ),
    IP_Device: encodeFsValue('supabase-edge-cron'),
    Source: encodeFsValue('qc-storage-retention'),
  }
  await fetch(`${fsBaseUrl}/activity_logs`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${oauth}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ fields }),
    signal: AbortSignal.timeout(10000),
  }).catch(() => {})
}

async function defaultGzipCompress(bytes: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream === 'undefined') return bytes
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))
  const buf = await new Response(stream).arrayBuffer()
  return new Uint8Array(buf)
}

const defaults = {
  createClient,
  googleAccessToken,
  discoverFirestoreExcelAssets,
  patchFirestoreRetentionMetadata,
  appendFirestoreRetentionAudit,
  env: (key: string) => Deno.env.get(key),
  compressBinary: async (bytes: Uint8Array, _asset: { kind?: string }) => {
    const compressed = await defaultGzipCompress(bytes)
    return compressed.byteLength < bytes.byteLength ? compressed : bytes
  },
}

export function createHandler(deps = defaults) {
  return async (request: Request): Promise<Response> => {
    if (request.method !== 'POST') return json(405, { error: 'METHOD_NOT_ALLOWED' })
    const expectedSecret = deps.env('QC_RETENTION_JOB_SECRET') || ''
    const suppliedSecret = request.headers.get('X-Retention-Job-Secret') || ''
    if (!expectedSecret || suppliedSecret !== expectedSecret) {
      return json(401, { error: 'UNAUTHORIZED' })
    }

    let body: {
      assets?: RetentionAsset[]
      nowMs?: number
      dryRun?: boolean
    } = {}
    try {
      const text = await request.text()
      if (text.trim()) body = JSON.parse(text)
    } catch {
      return json(400, { error: 'INVALID_JSON' })
    }

    const nowMs = typeof body?.nowMs === 'number' && Number.isFinite(body.nowMs) ? body.nowMs : Date.now()
    const dryRun = body?.dryRun === true

    const namedSecrets = deps.env('SUPABASE_SECRET_KEYS') || '{}'
    let parsedSecrets: Record<string, string> = {}
    try {
      parsedSecrets = JSON.parse(namedSecrets)
    } catch {
      parsedSecrets = {}
    }
    const secret = parsedSecrets.default || deps.env('SUPABASE_SECRET_KEY') || ''
    if (!dryRun && !secret.startsWith('sb_secret_')) {
      return json(503, { error: 'STORAGE_NOT_CONFIGURED' })
    }

    let oauth = ''
    const accountText = deps.env('GOOGLE_SERVICE_ACCOUNT_JSON') || ''
    if (accountText) {
      try {
        oauth = await deps.googleAccessToken(JSON.parse(accountText))
      } catch {
        oauth = ''
      }
    }

    let assets: RetentionAsset[] = Array.isArray(body?.assets) ? body.assets : []
    let discoveredFromFirestore = false
    if (!assets.length && oauth) {
      assets = await deps.discoverFirestoreExcelAssets(oauth)
      discoveredFromFirestore = true
    }

    const client = dryRun
      ? null
      : deps.createClient(storageUrl, secret, {
          auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        })

    const metadataUpdates: Array<{ id: string; patch: Record<string, unknown> }> = []
    let latestAudit: Record<string, unknown> | null = null

    const summary = await runStorageRetentionBatch({
      assets,
      nowMs,
      downloadObject: async (asset: any) => {
        if (dryRun || !client) return new Uint8Array(Math.max(16, Number(asset.sizeBytes || 1024)))
        const { data, error } = await client.storage.from(asset.bucket).download(asset.objectPath)
        if (error || !data) throw new Error('STORAGE_DOWNLOAD_FAILED')
        return new Uint8Array(await data.arrayBuffer())
      },
      downscaleBinary: async (bytes: Uint8Array, asset: any) => deps.compressBinary(bytes, asset),
      replaceObject: async (asset: any, compressed: Uint8Array) => {
        if (dryRun || !client) return
        const { error } = await client.storage.from(asset.bucket).upload(asset.objectPath, compressed, {
          upsert: true,
          contentType: asset.contentType || 'application/octet-stream',
        })
        if (error) throw new Error('STORAGE_REPLACE_FAILED')
      },
      updateAssetMetadata: async (asset: any, patch: Record<string, unknown>) => {
        metadataUpdates.push({ id: asset.id, patch })
        if (!dryRun && oauth && asset.firestoreDocPath) {
          await deps.patchFirestoreRetentionMetadata(oauth, asset.firestoreDocPath, patch)
        }
      },
      writeAuditLog: async (entry: Record<string, unknown>) => {
        latestAudit = entry
        if (!dryRun && oauth && (Number(entry.processedCount || 0) > 0 || discoveredFromFirestore)) {
          await deps.appendFirestoreRetentionAudit(oauth, entry)
        }
      },
    })

    return json(200, {
      ok: true,
      dryRun,
      discoveredFromFirestore,
      scannedAssetsCount: assets.length,
      ...summary,
      metadataUpdates,
      auditEntry: latestAudit,
    })
  }
}
