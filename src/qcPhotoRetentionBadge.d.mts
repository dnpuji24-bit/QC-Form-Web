export interface PhotoRetentionBadge {
  state: 'downscaled' | 'retry_pending' | 'full'
  label: string
}

export function formatRetentionBytes(bytes: unknown): string
export function getPhotoRetentionBadge(
  record: Record<string, unknown> | { photo_retention_meta?: unknown; operationalPhotoManifest?: unknown } | undefined | null,
  slot: string,
): PhotoRetentionBadge | null
