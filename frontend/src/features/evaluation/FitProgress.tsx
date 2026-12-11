import { Progress } from '@/components/ui/misc'

export function FitProgress({
  value,
  label,
  kind = 'fit',
  className,
}: {
  value: number
  label: string
  kind?: 'fit' | 'coverage'
  className?: string
}) {
  const percent = Math.max(0, Math.min(100, Math.round(value)))
  const indicatorClassName =
    kind === 'coverage' ? 'bg-primary' : percent >= 80 ? 'bg-success' : percent >= 50 ? 'bg-warning' : 'bg-danger'

  return <Progress value={percent} label={label} className={className} indicatorClassName={indicatorClassName} />
}
