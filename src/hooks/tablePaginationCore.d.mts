export const DEFAULT_TABLE_PAGE_SIZE: 50
export const DEFAULT_SEARCH_DEBOUNCE_MS: 350

export function stableSortRows<T>(
  rows: readonly T[],
  comparator?: ((a: T, b: T) => number) | null,
  getId?: ((row: T) => string) | null,
  direction?: 'asc' | 'desc',
): T[]

export function mergePaginatedPage<T>(
  existingRows: readonly T[],
  incomingRows: readonly T[],
  getId?: ((row: T) => string) | null,
): T[]

export function paginateWithCursor<T>(
  allRows: readonly T[],
  options?: {
    cursorId?: string | null
    pageSize?: number
    sortComparator?: ((a: T, b: T) => number) | null
    sortDirection?: 'asc' | 'desc'
    filterPredicate?: ((row: T) => boolean) | null
    getId?: (row: T) => string
  },
): {
  items: T[]
  hasMore: boolean
  nextCursorId: string | null
  totalMatched: number
}

export function createDebounceScheduler<T>(
  onEmit: (value: T) => void,
  delayMs?: number,
  timerApi?: Pick<typeof globalThis, 'setTimeout' | 'clearTimeout'>,
): {
  schedule: (value: T) => void
  cancel: () => void
}

export function validateFirestoreIndexesConfig(config: unknown): {
  valid: boolean
  errors: string[]
}
