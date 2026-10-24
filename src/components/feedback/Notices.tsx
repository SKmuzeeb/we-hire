import type { ReactNode } from 'react'
import { AlertTriangle, FlaskConical, Info, Scale, type LucideIcon } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Tooltip } from '@/components/ui/misc'
import { cn } from '@/utils/cn'

/** Marks any surface that renders synthetic data instead of live backend data. */
export function DemoDataBadge({ className }: { className?: string }) {
  return (
    <Tooltip content="Synthetic seed data bundled with the frontend. Not live production measurements.">
      <span tabIndex={0} className={cn('inline-flex rounded-full', className)}>
        <Badge tone="accent">
          <FlaskConical aria-hidden />
          Demo data
        </Badge>
      </span>
    </Tooltip>
  )
}

type NoticeTone = 'info' | 'warning' | 'accent'

const noticeStyles: Record<NoticeTone, { box: string; icon: LucideIcon; iconClass: string }> = {
  info: { box: 'border-info/20 bg-info-soft', icon: Info, iconClass: 'text-info' },
  warning: { box: 'border-warning/25 bg-warning-soft', icon: AlertTriangle, iconClass: 'text-warning' },
  accent: { box: 'border-accent/20 bg-accent-soft', icon: FlaskConical, iconClass: 'text-accent' },
}

export function Notice({
  tone = 'info',
  title,
  children,
  className,
  icon,
}: {
  tone?: NoticeTone
  title: string
  children?: ReactNode
  className?: string
  icon?: LucideIcon
}) {
  const style = noticeStyles[tone]
  const Icon = icon ?? style.icon
  return (
    <div role="note" className={cn('flex gap-3 rounded-lg border px-4 py-3', style.box, className)}>
      <Icon aria-hidden className={cn('mt-0.5 size-4 shrink-0', style.iconClass)} />
      <div className="text-sm">
        <p className="font-medium text-ink">{title}</p>
        {children && <div className="mt-0.5 text-ink-secondary">{children}</div>}
      </div>
    </div>
  )
}

export function HumanDecisionStatement({ className }: { className?: string }) {
  return (
    <Notice tone="info" icon={Scale} className={className} title="Human decisions">
      AI-generated evaluation supports human review. Final hiring decisions remain with authorized humans.
    </Notice>
  )
}
