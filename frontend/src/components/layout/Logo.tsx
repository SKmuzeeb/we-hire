import { cn } from '@/utils/cn'

/** "RIS" monogram for Resilient Interview Swarm: white letters on the brand square. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden className={cn('size-7', className)}>
      <rect width="32" height="32" rx="8" className="fill-primary" />
      <text x="16" y="20.5" textAnchor="middle" fill="#fff" fontSize="11.5" fontWeight="700" letterSpacing="0.4" fontFamily="system-ui, -apple-system, 'Segoe UI', sans-serif">
        RIS
      </text>
    </svg>
  )
}

export function Logo({ subtitle }: { subtitle?: string }) {
  return (
    <div className="flex items-center gap-2.5">
      <LogoMark />
      <div className="leading-tight">
        <p className="text-sm font-semibold tracking-tight text-ink">Resilient Interview Swarm</p>
        {subtitle && <p className="text-[11px] text-ink-muted">{subtitle}</p>}
      </div>
    </div>
  )
}
