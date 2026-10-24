import { Link } from 'react-router-dom'
import { ArrowUpRight, type LucideIcon } from 'lucide-react'

export function StatCard({
  label,
  value,
  hint,
  to,
  icon: Icon,
}: {
  label: string
  value: number
  hint: string
  to: string
  icon: LucideIcon
}) {
  return (
    <Link
      to={to}
      className="group flex flex-col rounded-lg border border-border bg-surface p-4 shadow-[var(--shadow-card)] transition-colors hover:border-primary/40"
    >
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-2 text-xs font-medium text-ink-secondary">
          <Icon aria-hidden className="size-4 text-ink-muted" />
          {label}
        </span>
        <ArrowUpRight aria-hidden className="size-4 text-ink-muted opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />
      </div>
      <span className="mt-3 text-2xl font-semibold tracking-tight text-ink tabular-nums">{value}</span>
      <span className="mt-1 text-xs text-ink-muted">{hint}</span>
    </Link>
  )
}
