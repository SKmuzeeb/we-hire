import { useId } from 'react'
import { cn } from '@/utils/cn'

/**
 * VivaXAI mark: a single "V" stroke whose right arm rises to a spark — a viva
 * (spoken interview) answered, with AI at the tip. Indigo → violet tile.
 * `animated` draws the stroke in (used on the sign-in screen).
 */
export function LogoMark({ className, animated = false }: { className?: string; animated?: boolean }) {
  const id = useId()
  return (
    <svg viewBox="0 0 32 32" aria-hidden className={cn('size-7', className)}>
      <defs>
        <linearGradient id={`${id}-tile`} x1="0" y1="0" x2="32" y2="32" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="var(--color-primary)" />
          <stop offset="1" stopColor="var(--color-accent)" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="9" fill={`url(#${id}-tile)`} />
      <path
        d="M8 11.5 L14.6 22.5 L23.4 9.6"
        fill="none"
        stroke="#fff"
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        pathLength={100}
        className={animated ? 'wh-draw' : undefined}
      />
      <circle cx="25.6" cy="6.6" r="2.1" fill="#c7d2fe" className={animated ? 'wh-spark' : undefined} />
    </svg>
  )
}

/** "Viva" in ink, "XAI" in the brand colour. */
export function Wordmark({ tone = 'default', className }: { tone?: 'default' | 'inverse'; className?: string }) {
  return (
    <span className={cn('font-semibold tracking-tight', tone === 'inverse' ? 'text-white' : 'text-ink', className)}>
      Viva<span className={tone === 'inverse' ? 'text-indigo-300' : 'text-primary'}>XAI</span>
    </span>
  )
}

export function Logo({ subtitle, tone = 'default', className }: { subtitle?: string; tone?: 'default' | 'inverse'; className?: string }) {
  return (
    <div className={cn('flex items-center gap-2.5', className)}>
      <LogoMark />
      <div className="leading-tight">
        <Wordmark tone={tone} className="block text-sm" />
        {subtitle && <p className={cn('text-[11px]', tone === 'inverse' ? 'text-indigo-200' : 'text-ink-muted')}>{subtitle}</p>}
      </div>
    </div>
  )
}
