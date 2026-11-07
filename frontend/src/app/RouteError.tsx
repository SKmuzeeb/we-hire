import { useRouteError } from 'react-router-dom'
import { AlertTriangle, RotateCw } from 'lucide-react'
import { Button } from '@/components/ui/button'

/** Shown instead of React Router's developer screen when a page crashes. Nothing is lost on the server: reloading is safe. */
export function RouteError() {
  const error = useRouteError()
  const detail = error instanceof Error ? error.message : null
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center px-6 text-center">
      <div className="mb-4 flex size-12 items-center justify-center rounded-full bg-danger-soft">
        <AlertTriangle aria-hidden className="size-6 text-danger" />
      </div>
      <h1 className="text-xl font-semibold text-ink">Something went wrong on this page</h1>
      <p className="mt-2 max-w-md text-sm text-ink-secondary">Your data is safe: everything is saved on the server. Reload to continue where you were.</p>
      {detail && <p className="mt-3 max-w-md font-mono text-xs text-ink-muted">{detail}</p>}
      <div className="mt-6 flex gap-3">
        <Button onClick={() => window.location.reload()}>
          <RotateCw aria-hidden /> Reload
        </Button>
        <Button variant="secondary" onClick={() => window.location.assign('/')}>
          Go home
        </Button>
      </div>
    </div>
  )
}
