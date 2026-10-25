import { cn } from '@/utils/cn'

/** "wH" monogram for We Hire: a lowercase w and a capital H in rounded strokes on the brand square. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden className={cn('size-7', className)}>
      <rect width="32" height="32" rx="8" className="fill-primary" />
      <g fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4.8 13l2.6 8.5 2.7-6.3 2.7 6.3 2.6-8.5" />
        <path d="M19.2 9v13.5M27 9v13.5M19.2 15.8H27" />
      </g>
    </svg>
  )
}

export function Logo({ subtitle }: { subtitle?: string }) {
  return (
    <div className="flex items-center gap-2.5">
      <LogoMark />
      <div className="leading-tight">
        <p className="text-sm font-semibold tracking-tight text-ink">We Hire</p>
        {subtitle && <p className="text-[11px] text-ink-muted">{subtitle}</p>}
      </div>
    </div>
  )
}
