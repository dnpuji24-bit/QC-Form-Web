/**
 * Shared horizontally scrollable page tab bar (PRD Fase 1: Komponen Tab Halaman).
 * Chip-styled (999px radius), clear active state, touch-friendly at 360px+.
 */

export type PageTabOption<T extends string = string> = {
  value: T
  label: string
  badge?: number | string
  disabled?: boolean
}

type Props<T extends string> = {
  ariaLabel: string
  value: T
  options: PageTabOption<T>[]
  onChange: (value: T) => void
  className?: string
}

export default function PageTabs<T extends string>({
  ariaLabel,
  value,
  options,
  onChange,
  className = '',
}: Props<T>) {
  if (options.length <= 1 && !options.length) return null
  return (
    <div
      className={`prd-page-tabs ${className}`.trim()}
      role="tablist"
      aria-label={ariaLabel}
    >
      {options.map(option => {
        const active = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            role="tab"
            aria-selected={active}
            disabled={option.disabled}
            className={`prd-page-tab${active ? ' is-active' : ''}`}
            onClick={() => onChange(option.value)}
          >
            <span>{option.label}</span>
            {option.badge !== undefined && option.badge !== '' && (
              <span className="prd-page-tab-badge">{option.badge}</span>
            )}
          </button>
        )
      })}
    </div>
  )
}
