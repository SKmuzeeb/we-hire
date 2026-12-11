import { cn } from '@/utils/cn'
import hirenzoWaveformMark from '@/assets/brand/hirenzo-waveform-mark.svg'

export function LogoMark({ className, animated = false, tone = 'default' }: { className?: string; animated?: boolean; tone?: 'default' | 'inverse' }) {
  void tone
  return <img src={hirenzoWaveformMark} alt="" aria-hidden="true" draggable={false} className={cn('size-7 shrink-0 object-contain', animated && 'motion-safe:animate-[wh-pop_0.5s_ease-out]', className)} />
}

export function Wordmark({ tone = 'default', className }: { tone?: 'default' | 'inverse'; className?: string }) {
  return <span className={cn('font-bold tracking-[0.18em] uppercase', tone === 'inverse' ? 'text-white' : 'text-primary-ink', className)}>HIRENZO</span>
}

export function Logo({
  subtitle = 'for companies',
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
        {subtitle && <p className={cn('text-xs tracking-wide', tone === 'inverse' ? 'text-white/70' : 'text-ink-muted')}>{subtitle}</p>}
      </div>
    )
  return (
    <div className={cn('flex items-center gap-2.5', className)}>
      <LogoMark tone={tone} />
      <div className="leading-tight">
        <Wordmark tone={tone} className="block text-[13px]" />
        {subtitle && <p className={cn('mt-0.5 text-[11px]', tone === 'inverse' ? 'text-white/70' : 'text-ink-muted')}>{subtitle}</p>}
      </div>
    </div>
  )
}
