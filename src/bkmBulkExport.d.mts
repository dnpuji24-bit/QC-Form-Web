export interface BkmZipEntry {
  name: string
  data: Uint8Array
  modifiedAt?: Date
}

export function crc32(bytes: Uint8Array): number
export function buildStoreZip(entries: BkmZipEntry[]): Uint8Array
export function sanitizeBkmFilePart(value: unknown, maxLen?: number): string
export function buildBkmBulkFileName(
  report: {
    date?: string
    company?: string
    division?: string
    number?: string
    inputtedByLabel?: string
  },
  index?: number,
  usedNames?: Set<string>,
): string
export function buildBkmBulkArchiveName(
  ext: 'zip' | 'pdf',
  dateFrom: string,
  dateTo: string,
  count: number,
): string
export function resolveBkmBulkTargets<
  T extends { id: string; date?: string; company?: string; number?: string },
>(saved: T[], selectedIds: string[]): T[]
