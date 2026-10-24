import type { ReactNode } from 'react'
import { AlertTriangle, RefreshCw, ServerOff } from 'lucide-react'
import { ApiError } from '@/api/client'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/misc'

export function LoadingBlock({ rows = 4 }: { rows?: number }) {
  return (
    <Card className="space-y-3 p-5" role="status" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-5" style={{ width: `${90 - i * 12}%` }} />
      ))}
    </Card>
  )
}

export function ErrorBlock({ error, onRetry }: { error: Error; onRetry?: () => void }) {
  const offline = error instanceof ApiError && error.isNetwork
  const Icon = offline ? ServerOff : AlertTriangle
  return (
    <Card role="alert" className="flex flex-col items-center gap-2 px-6 py-10 text-center">
      <Icon aria-hidden className="size-6 text-danger" />
      <p className="text-sm font-medium text-ink">{offline ? 'Backend not reachable' : 'Something went wrong'}</p>
      <p className="max-w-md text-sm text-ink-secondary">{error.message}</p>
      {offline && <p className="text-xs text-ink-muted">Start it with <code className="font-mono">cd backend &amp;&amp; npm start</code>.</p>}
      {onRetry && (
        <Button variant="secondary" size="sm" className="mt-2" onClick={onRetry}>
          <RefreshCw aria-hidden />
          Retry
        </Button>
      )}
    </Card>
  )
}

/** Render loading / error / data states uniformly. */
export function QueryState<T>({ state, children, rows }: { state: { data: T | undefined; error: Error | null; loading: boolean; reload: () => void }; children: (data: T) => ReactNode; rows?: number }) {
  if (state.error && state.data === undefined) return <ErrorBlock error={state.error} onRetry={state.reload} />
  if (state.data === undefined) return <LoadingBlock rows={rows} />
  return <>{children(state.data)}</>
}
