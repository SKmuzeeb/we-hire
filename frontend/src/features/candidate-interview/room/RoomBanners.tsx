import type { ReactNode } from 'react'
import { AlertTriangle, Info, Maximize, RefreshCw, WifiOff, X } from 'lucide-react'
import { cn } from '@/utils/cn'

export interface BannerSpec {
  id: string
  tone: 'info' | 'warning' | 'danger'
  text: ReactNode
  action?: { label: string; onClick: () => void; icon?: 'fullscreen' | 'retry' }
  onDismiss?: () => void
}

const toneClass = {
  info: 'border-info/20 bg-info-soft text-info',
  warning: 'border-warning/25 bg-warning-soft text-warning',
  danger: 'border-danger/25 bg-danger-soft text-danger',
}

export function RoomBanners({ banners }: { banners: BannerSpec[] }) {
  if (banners.length === 0) return null
  return (
    <div className="pointer-events-none absolute inset-x-0 top-3 z-20 flex flex-col items-center gap-2 px-4">
      {banners.map((b) => {
        const Icon = b.id === 'offline' ? WifiOff : b.tone === 'info' ? Info : AlertTriangle
        return (
          <div key={b.id} role="status" className={cn('pointer-events-auto flex w-full max-w-2xl items-center gap-3 rounded-lg border px-3 py-2 text-sm backdrop-blur', toneClass[b.tone])}>
            <Icon aria-hidden className="size-4 shrink-0" />
            <span className="flex-1">{b.text}</span>
            {b.action && (
              <button type="button" onClick={b.action.onClick} className="inline-flex shrink-0 items-center gap-1 rounded-md bg-white px-2 py-1 text-xs font-medium shadow-sm ring-1 ring-black/5 hover:bg-surface-muted">
                {b.action.icon === 'fullscreen' ? <Maximize aria-hidden className="size-3.5" /> : <RefreshCw aria-hidden className="size-3.5" />}
                {b.action.label}
              </button>
            )}
            {b.onDismiss && (
              <button type="button" onClick={b.onDismiss} aria-label="Dismiss" className="rounded p-1 hover:bg-black/5">
                <X aria-hidden className="size-3.5" />
              </button>
            )}
          </div>
        )
      })}
    </div>
  )
}
