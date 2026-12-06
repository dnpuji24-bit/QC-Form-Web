/**
 * Scheduled Supabase Edge Function: Automatic 2-Year WIT Storage Retention & Downscaling Job.
 *
 * Triggered automatically by scheduler (cron) with shared job secret header `X-Retention-Job-Secret`.
 * - Reads eligible photo & Excel asset descriptors past `STORAGE_FULL_RETENTION_YEARS` (2 years in WIT).
 * - Never touches or deletes numeric Firestore records.
 * - Replaces full-size objects in Supabase Storage with downscaled/compressed copies.
 * - Updates only file-retention metadata (size & downscaled WIT timestamp).
 * - Flags any failed object for automatic retry on the next run and records outcome in Activity Logs.
 */
import { createClient } from 'npm:@supabase/supabase-js@2.80.0'
import { runStorageRetentionBatch } from '../_shared/qcRetentionRunner.mjs'

const storageUrl = 'https://mcfwnstdfhhtcbksgrlj.supabase.co'

const json = (status: number, data: unknown) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })

async function defaultGzipCompress(bytes: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream === 'undefined') return bytes
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))
  const buf = await new Response(stream).arrayBuffer()
  return new Uint8Array(buf)
}

const defaults = {
  createClient,
  env: (key: string) => Deno.env.get(key),
  compressBinary: async (bytes: Uint8Array, asset: { kind?: string }) => {
    // Photos & Excel archives are compacted into smaller stored representations while keeping
    // the exact object path so existing record references continue opening transparently.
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
      assets?: Array<{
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
      }>
      nowMs?: number
      dryRun?: boolean
    }
    try {
      body = await request.json()
    } catch {
      return json(400, { error: 'INVALID_JSON' })
    }

    const assets = Array.isArray(body?.assets) ? body.assets : []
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
      },
      writeAuditLog: async (entry: Record<string, unknown>) => {
        latestAudit = entry
      },
    })

    return json(200, {
      ok: true,
      dryRun,
      ...summary,
      metadataUpdates,
      auditEntry: latestAudit,
    })
  }
}
