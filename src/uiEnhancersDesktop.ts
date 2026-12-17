/**
 * Desktop Web-only UI enhancers (hover/cursor spotlight glass effects).
 *
 * Strictly gated to fine-pointer desktop devices (`(hover: hover) and (pointer: fine)`)
 * and throttled via `requestAnimationFrame` so:
 * - Smartphones/touch devices incur ZERO `pointermove`/`mousemove` overhead.
 * - Desktop never runs more than one `getBoundingClientRect()` per animation frame.
 */
import { FINE_POINTER_MEDIA_QUERY, hasFineHoverPointer, prefersReducedMotion } from './uiViewport'

export const DESKTOP_SPOTLIGHT_SELECTOR = [
  '.ux-bounce-glass',
  '.ud-kpi-card',
  '.page-tabs button',
  '[role="tab"]',
  '.qc-side-item',
  '.qc-side-group-title',
  '.sidebar-nav button',
  '.app-sidebar button',
  '.nav-rail button',
  '.ant-menu-item',
  '.ant-menu-submenu-title',
  '.plan-primary-nav button',
  '.plan-secondary-nav button',
  '.unit-tab',
  '.choice-group button',
  '.prd-qc-action-btn',
  '.calendar-view-switch button',
  '.calendar-today-btn',
  '.excel-export-menu button',
  '.nozzle-pressure-head button',
  '.ud-status-pills button',
  '.unit-dispatch-workspace button',
  '.nozzle-workspace button',
  '.plan-summary-dashboard button',
  '.ua-workspace button',
  '.ua-page-tabs button',
  '.ua-tabs button',
  '.bbm-workspace button',
  '.material-withdrawal-workspace button',
  '.bkm-workspace .prd-page-tab',
  '.bkm-workspace .bkm-kpi-card',
  '.bkm-workspace .bkm-primary-cta',
  '.bkm-workspace .bkm-secondary-cta',
  '.bkm-workspace .bkm-sync-actual-btn',
  '.bkm-workspace .bkm-icon-button',
  '.qc-records-page .qc-refresh-button',
  '.qc-records-kpi-card',
  '.qc-section-jump-pill',
  '.qc-form-shell .ant-btn',
  '.cultivator-actions button',
  '.form-actions button.primary',
  '.monthly-plan-workspace .prd-page-tab',
  '.monthly-activity-summary-card',
  '.monthly-icon-action',
  '.monthly-daily-link-button',
  '.monthly-variety-chip',
  '.monthly-add-work-button',
  '.monthly-excel-trigger',
  '.monthly-pdf-trigger',
  '.monthly-primary-cta',
  '.monthly-secondary-cta',
  '.monthly-actual-source-chip',
  '.daily-plan-workspace .prd-page-tab',
  '.actual-plan-workspace .prd-page-tab',
  '.daily-icon-action',
  '.daily-draft-pill-btn',
  '.daily-quick-actual-btn',
  '.daily-pid-add-bottom',
  '.plan-primary-cta',
  '.plan-secondary-cta',
  '.plan-danger-cta',
  '.plan-period-export-trigger',
  '.ux-glass-trigger',
  '.ux-glass-option',
  '.ua-stat-card',
  '.ua-info-btn',
  '.lg-menu',
  '.ant-select-dropdown',
  '.qc-wheel-sheet',
  '.prd-date-popover',
].join(', ')

const POPOVER_SPOTLIGHT_SELECTOR = '.lg-menu, .ant-select-dropdown, .qc-wheel-sheet, .prd-date-popover'

/**
 * Enhances desktop glass popovers with rAF-throttled cursor spotlight tracking.
 * No-op on touch-only smartphones or when reduced motion is preferred.
 */
export function enhanceDesktopLiquidGlassSpotlights(): void {
  if (!hasFineHoverPointer() || prefersReducedMotion()) return
  document.querySelectorAll<HTMLElement>(POPOVER_SPOTLIGHT_SELECTOR).forEach(el => {
    if (el.dataset.lgSpotlight === '1') return
    el.dataset.lgSpotlight = '1'
    let rafId = 0
    let lastX = 0
    let lastY = 0
    el.addEventListener('mousemove', (ev: MouseEvent) => {
      lastX = ev.clientX
      lastY = ev.clientY
      if (rafId) return
      rafId = requestAnimationFrame(() => {
        rafId = 0
        const rect = el.getBoundingClientRect()
        el.style.setProperty('--spot-x', `${lastX - rect.left}px`)
        el.style.setProperty('--spot-y', `${lastY - rect.top}px`)
        el.style.setProperty('--spot-on', '1')
      })
    }, { passive: true })
    el.addEventListener('mouseleave', () => {
      if (rafId) {
        cancelAnimationFrame(rafId)
        rafId = 0
      }
      el.style.setProperty('--spot-on', '0')
    }, { passive: true })
  })
}

/**
 * Attaches rAF-throttled desktop spotlight listener ONLY when the device has a
 * fine hover pointer, and automatically detaches if the environment switches to
 * coarse/touch mode.
 */
export function attachDesktopSpotlights(): () => void {
  let active = false
  let rafId = 0
  let pendingTarget: HTMLElement | null = null
  let pendingX = 0
  let pendingY = 0
  let lastLitTarget: HTMLElement | null = null

  const flushSpot = () => {
    rafId = 0
    const target = pendingTarget
    pendingTarget = null
    if (!target || !target.isConnected) return
    if (lastLitTarget && lastLitTarget !== target && lastLitTarget.isConnected) {
      lastLitTarget.style.setProperty('--spot-on', '0')
    }
    const rect = target.getBoundingClientRect()
    target.style.setProperty('--spot-x', `${pendingX - rect.left}px`)
    target.style.setProperty('--spot-y', `${pendingY - rect.top}px`)
    target.style.setProperty('--spot-on', '1')
    lastLitTarget = target
  }

  const onPointerMove = (ev: PointerEvent) => {
    if (ev.pointerType === 'touch' || prefersReducedMotion()) return
    const target = (ev.target as HTMLElement | null)?.closest?.(DESKTOP_SPOTLIGHT_SELECTOR) as HTMLElement | null
    if (!target) {
      if (lastLitTarget && lastLitTarget.isConnected) {
        lastLitTarget.style.setProperty('--spot-on', '0')
        lastLitTarget = null
      }
      return
    }
    pendingTarget = target
    pendingX = ev.clientX
    pendingY = ev.clientY
    if (!rafId) rafId = requestAnimationFrame(flushSpot)
  }

  const enable = () => {
    if (active) return
    active = true
    document.addEventListener('pointermove', onPointerMove, { passive: true })
  }

  const disable = () => {
    if (!active) return
    active = false
    document.removeEventListener('pointermove', onPointerMove)
    if (rafId) {
      cancelAnimationFrame(rafId)
      rafId = 0
    }
    pendingTarget = null
    if (lastLitTarget && lastLitTarget.isConnected) {
      lastLitTarget.style.setProperty('--spot-on', '0')
    }
    lastLitTarget = null
  }

  const sync = () => {
    if (hasFineHoverPointer() && !prefersReducedMotion()) enable()
    else disable()
  }

  sync()
  const mql = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(FINE_POINTER_MEDIA_QUERY)
    : null
  mql?.addEventListener?.('change', sync)

  return () => {
    mql?.removeEventListener?.('change', sync)
    disable()
  }
}
