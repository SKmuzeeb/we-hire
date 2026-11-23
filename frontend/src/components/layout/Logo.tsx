import { useId } from 'react'
import { cn } from '@/utils/cn'

/**
 * HIRENZO brand mark, "the bridge": two forward-leaning pillars — the employer (deep blue) and the candidate
 * (bright blue, set a step higher: career progression) — linked by a rising band that passes over the first and
 * under the second, so the two are woven together (the match). Same geometry as src/assets/brand/*.svg.
 * `tone="inverse"` uses lighter tints for dark surfaces; `animated` draws the band in.
 */
export function LogoMark({ className, animated = false, tone = 'default' }: { className?: string; animated?: boolean; tone?: 'default' | 'inverse' }) {
  const id = useId()
  const [employer, candidate] = tone === 'inverse' ? ['#a8c9ff', '#4288f5'] : ['var(--color-primary)', 'var(--color-accent-blue)']
  return (
    <svg viewBox="0 0 40 40" aria-hidden className={cn('size-7 shrink-0', className)}>
      <defs>
        <linearGradient id={`${id}-bridge`} x1="11" y1="27" x2="28" y2="16" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor={employer} />
          <stop offset="1" stopColor={candidate} />
        </linearGradient>
        {/* The band passes over the employer pillar: a gap is cut in the pillar around it. */}
        <mask id={`${id}-over`} maskUnits="userSpaceOnUse" x="0" y="0" width="40" height="40">
          <rect width="40" height="40" fill="#fff" />
          <path d="M11.4 26.6 L27.6 17.2" stroke="#000" strokeWidth="9.4" strokeLinecap="round" />
        </mask>
        {/* ...and under the candidate pillar: a gap is cut in the band around that pillar. */}
        <mask id={`${id}-under`} maskUnits="userSpaceOnUse" x="0" y="0" width="40" height="40">
          <rect width="40" height="40" fill="#fff" />
          <path d="M25.2 27.5 L30.4 4.5" stroke="#000" strokeWidth="10.2" strokeLinecap="round" />
        </mask>
      </defs>
      <path d="M8.2 35 L13.4 12" stroke={employer} strokeWidth="6" strokeLinecap="round" mask={`url(#${id}-over)`} />
      <path d="M11.4 26.6 L27.6 17.2" stroke={`url(#${id}-bridge)`} strokeWidth="5" strokeLinecap="round" mask={`url(#${id}-under)`} pathLength={100} className={animated ? 'wh-draw' : undefined} />
      <path d="M25.2 27.5 L30.4 4.5" stroke={candidate} strokeWidth="6" strokeLinecap="round" />
    </svg>
  )
}

/** The name: HIRENZO in capitals, bold with open letter spacing. */
export function Wordmark({ tone = 'default', className }: { tone?: 'default' | 'inverse'; className?: string }) {
  return <span className={cn('font-bold tracking-[0.18em] uppercase', tone === 'inverse' ? 'text-white' : 'text-ink', className)}>Hirenzo</span>
}

/**
 * The logo. `horizontal` (default) for headers and the sidebar, with an optional subtitle; `stacked` is the
 * primary lock-up for splash and auth screens; `compact` (mark only) for mobile bars and tight spaces.
 */
export function Logo({
  subtitle,
  tone = 'default',
  variant = 'horizontal',
  className,
}: {
  subtitle?: string
  tone?: 'default' | 'inverse'
  variant?: 'horizontal' | 'stacked' | 'compact'
  className?: string
}) {
  if (variant === 'compact') return <LogoMark tone={tone} className={cn('size-8', className)} />
  if (variant === 'stacked')
    return (
      <div className={cn('flex flex-col items-center gap-3 text-center', className)}>
        <LogoMark tone={tone} className="size-14" />
        <Wordmark tone={tone} className="text-xl" />
        {subtitle && <p className={cn('text-xs tracking-wide', tone === 'inverse' ? 'text-blue-200' : 'text-ink-muted')}>{subtitle}</p>}
      </div>
    )
  return (
    <div className={cn('flex items-center gap-2.5', className)}>
      <LogoMark tone={tone} />
      <div className="leading-tight">
        <Wordmark tone={tone} className="block text-[13px]" />
        {subtitle && <p className={cn('mt-0.5 text-[11px]', tone === 'inverse' ? 'text-blue-200' : 'text-ink-muted')}>{subtitle}</p>}
      </div>
    </div>
  )
}
