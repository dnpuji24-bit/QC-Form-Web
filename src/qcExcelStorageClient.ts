/**
 * Client helper for private Supabase Storage Excel archives (PRD Architecture).
 *
 * Security:
 * - Never embeds Supabase service role keys or admin credentials.
 * - Requests short-lived signed upload/download URLs from the `qc-excel-sign`
 *   Edge Function authenticated with the active Firebase ID token.
 * - Falls back gracefully when `VITE_QC_EXCEL_SIGN_URL` is not configured or offline.
 */
import { firebaseAuth } from './firebase'
import { witToday } from './witTime.mjs'

export interface ArchivedExcelResult {
  objectPath: string
  bucket: string
}

function getSignEndpoint(): string {
  return String(import.meta.env.VITE_QC_EXCEL_SIGN_URL || '').trim()
}

export function isExcelStorageConfigured(): boolean {
  return /^https:\/\/[^/]+/.test(getSignEndpoint())
}

/**
 * Best-effort uploads an `.xlsx` binary payload to the private Supabase Storage bucket
 * via a short-lived signed upload URL. Returns `{ objectPath, bucket }` on success or `null`
 * if the endpoint is unconfigured, offline, or temporarily unreachable.
 */
export async function archiveExcelToPrivateStorage(input: {
  direction: 'import' | 'export'
  pageKey: string
  formatVersion: string
  fileName: string
  bytes: Uint8Array | ArrayBuffer
}): Promise<ArchivedExcelResult | null> {
  const endpoint = getSignEndpoint()
  if (!endpoint || typeof navigator !== 'undefined' && !navigator.onLine) return null
  const currentUser = firebaseAuth?.currentUser
  if (!currentUser) return null

  try {
    const token = await currentUser.getIdToken()
    const yearMonth = witToday().slice(0, 7)
    const signRes = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        action: 'upload',
        direction: input.direction,
        pageKey: input.pageKey,
        formatVersion: input.formatVersion,
        yearMonth,
        fileName: input.fileName,
      }),
    })
    if (!signRes.ok) return null
    const signed = (await signRes.json()) as {
      signedUrl?: string
      objectPath?: string
      bucket?: string
    }
    if (!signed.signedUrl || !signed.objectPath || !signed.bucket) return null

    const bodyBytes = input.bytes instanceof Uint8Array ? input.bytes : new Uint8Array(input.bytes)
    const putRes = await fetch(signed.signedUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      },
      body: bodyBytes.slice().buffer,
    })
    if (!putRes.ok) return null

    return {
      objectPath: signed.objectPath,
      bucket: signed.bucket,
    }
  } catch {
    return null
  }
}

/**
 * Requests a short-lived signed download URL for an archived Excel file in Supabase Storage.
 * Never constructs or exposes a public Storage URL.
 */
export async function getSignedExcelDownloadUrl(objectPath: string): Promise<string | null> {
  const endpoint = getSignEndpoint()
  if (!endpoint || typeof navigator !== 'undefined' && !navigator.onLine) return null
  const currentUser = firebaseAuth?.currentUser
  if (!currentUser) return null

  try {
    const token = await currentUser.getIdToken()
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        action: 'download',
        objectPath,
      }),
    })
    if (!res.ok) return null
    const data = (await res.json()) as { signedUrl?: string }
    return typeof data.signedUrl === 'string' && data.signedUrl.startsWith('https://') ? data.signedUrl : null
  } catch {
    return null
  }
}
