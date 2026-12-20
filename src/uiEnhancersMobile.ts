/**
 * Smartphone / Touch-only UI enhancer behaviors.
 *
 * Strictly scoped to smartphone viewports (`<= 799px`) and touch interactions so
 * changes to smartphone ergonomics never interfere with Desktop Web layout/events.
 */
import { isSmartphoneViewport, SMARTPHONE_MEDIA_QUERY } from './uiViewport'

export type MobileEnhancerHooks = {
  closeOpenPopovers: () => void
}

/**
 * Attaches smartphone-only lifecycle guards:
 * - Closes floating custom dropdown menus on orientation change or mobile viewport scroll
 *   so fixed menus never float detached from their trigger on 360px screens.
 * - Prevents stuck `--spot-on` glow styles after touch interactions.
 */
export function attachMobileEnhancers(hooks: MobileEnhancerHooks): () => void {
  let active = false

  const onOrientationChange = () => {
    hooks.closeOpenPopovers()
  }

  const onTouchScroll = (ev: Event) => {
    const target = ev.target as HTMLElement | null
    // Allow scrolling inside an open dropdown menu or wheel column itself.
    if (target?.closest?.('.ux-glass-menu, .qc-wheel-col, .qc-paper-calendar')) return
    hooks.closeOpenPopovers()
  }

  const enable = () => {
    if (active) return
    active = true
    window.addEventListener('orientationchange', onOrientationChange, { passive: true })
    window.addEventListener('scroll', onTouchScroll, { capture: true, passive: true })
  }

  const disable = () => {
    if (!active) return
    active = false
    window.removeEventListener('orientationchange', onOrientationChange)
    window.removeEventListener('scroll', onTouchScroll, true)
  }

  const sync = () => {
    if (isSmartphoneViewport()) enable()
    else disable()
  }

  sync()
  const mql = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(SMARTPHONE_MEDIA_QUERY)
    : null
  mql?.addEventListener?.('change', sync)

  return () => {
    mql?.removeEventListener?.('change', sync)
    disable()
  }
}
