/**
 * Single source of truth for Desktop Web vs Smartphone (mobile/touch) viewport
 * and pointer capability boundaries.
 *
 * CSS contract:
 * - Desktop Web: `@media (min-width: 800px)` and `html[data-ui-device="desktop"]`
 * - Smartphone:  `@media (max-width: 799px)` and `html[data-ui-device="smartphone"]`
 * - Fine pointer (mouse/trackpad hover effects): `@media (hover: hover) and (pointer: fine)`
 */

export const SMARTPHONE_MAX_WIDTH = 799
export const DESKTOP_MIN_WIDTH = 800

export const SMARTPHONE_MEDIA_QUERY = `(max-width: ${SMARTPHONE_MAX_WIDTH}px)`
export const DESKTOP_MEDIA_QUERY = `(min-width: ${DESKTOP_MIN_WIDTH}px)`
export const FINE_POINTER_MEDIA_QUERY = '(hover: hover) and (pointer: fine)'
export const REDUCED_MOTION_MEDIA_QUERY = '(prefers-reduced-motion: reduce)'

export type UiDeviceMode = 'desktop' | 'smartphone'
export type UiPointerMode = 'fine' | 'coarse'

function matchMediaSafe(query: string): MediaQueryList | null {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return null
  return window.matchMedia(query)
}

export function isSmartphoneViewport(): boolean {
  const mql = matchMediaSafe(SMARTPHONE_MEDIA_QUERY)
  if (mql) return mql.matches
  return typeof window !== 'undefined' ? window.innerWidth <= SMARTPHONE_MAX_WIDTH : false
}

export function isDesktopViewport(): boolean {
  return !isSmartphoneViewport()
}

export function getUiDeviceMode(): UiDeviceMode {
  return isSmartphoneViewport() ? 'smartphone' : 'desktop'
}

export function hasFineHoverPointer(): boolean {
  const mql = matchMediaSafe(FINE_POINTER_MEDIA_QUERY)
  return mql ? mql.matches : false
}

export function getUiPointerMode(): UiPointerMode {
  return hasFineHoverPointer() ? 'fine' : 'coarse'
}

export function prefersReducedMotion(): boolean {
  const mql = matchMediaSafe(REDUCED_MOTION_MEDIA_QUERY)
  return mql ? mql.matches : false
}

/**
 * Synchronizes `data-ui-device` ("desktop" | "smartphone") and `data-ui-pointer`
 * ("fine" | "coarse") on `<html>` so desktop and smartphone rules remain strictly
 * isolated and react live to viewport/orientation/pointer changes.
 */
export function syncDocumentDeviceAttributes(onChange?: (mode: UiDeviceMode, pointer: UiPointerMode) => void): () => void {
  const apply = () => {
    const mode = getUiDeviceMode()
    const pointer = getUiPointerMode()
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.dataset.uiDevice = mode
      document.documentElement.dataset.uiPointer = pointer
    }
    onChange?.(mode, pointer)
  }

  apply()

  const mqlDevice = matchMediaSafe(SMARTPHONE_MEDIA_QUERY)
  const mqlPointer = matchMediaSafe(FINE_POINTER_MEDIA_QUERY)
  mqlDevice?.addEventListener?.('change', apply)
  mqlPointer?.addEventListener?.('change', apply)

  return () => {
    mqlDevice?.removeEventListener?.('change', apply)
    mqlPointer?.removeEventListener?.('change', apply)
  }
}
