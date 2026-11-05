import { useId } from 'react'
import { cn } from '@/utils/cn'

/**
 * We Hire mark: one continuous "W" stroke whose last rise lifts above the
 * baseline, with a spark at its tip — the right person, picked. Indigo → violet tile.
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
        d="M6.5 11 L11.2 22.5 L16 13.8 L20.8 22.5 L25.2 12"
        fill="none"
        stroke="#fff"
        strokeWidth="3.1"
        strokeLinecap="round"
        strokeLinejoin="round"
        pathLength={100}
        className={animated ? 'wh-draw' : undefined}
      />
      <circle cx="26" cy="6.6" r="2.1" fill="#c7d2fe" className={animated ? 'wh-spark' : undefined} />
    </svg>
  )
}

export function Logo({ subtitle, tone = 'default', className }: { subtitle?: string; tone?: 'default' | 'inverse'; className?: string }) {
  return (
    <div className={cn('flex items-center gap-2.5', className)}>
      <LogoMark />
      <div className="leading-tight">
        <p className={cn('text-sm font-semibold tracking-tight', tone === 'inverse' ? 'text-white' : 'text-ink')}>We Hire</p>
        {subtitle && <p className={cn('text-[11px]', tone === 'inverse' ? 'text-indigo-200' : 'text-ink-muted')}>{subtitle}</p>}
      </div>
    </div>
  )
}
