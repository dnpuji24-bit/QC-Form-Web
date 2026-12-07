import { useEffect, useState } from 'react'
import { DEFAULT_SEARCH_DEBOUNCE_MS, createDebounceScheduler } from './tablePaginationCore.mjs'

/**
 * Shared debounced search hook (default 350 ms; immediate clear on empty string).
 * Prevents redundant filtering / Firestore queries while typing in table search inputs.
 */
export function useDebouncedValue<T>(value: T, delayMs: number = DEFAULT_SEARCH_DEBOUNCE_MS): T {
  const [debounced, setDebounced] = useState<T>(value)

  useEffect(() => {
    const scheduler = createDebounceScheduler<T>((next) => setDebounced(next), delayMs, window)
    scheduler.schedule(value)
    return () => scheduler.cancel()
  }, [value, delayMs])

  return debounced
}
