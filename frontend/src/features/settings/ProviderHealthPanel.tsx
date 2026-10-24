import { useCallback, useEffect, useState } from 'react'
import { Activity, Bot, Cpu, Server } from 'lucide-react'
import { Badge, type BadgeTone } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useServices } from '@/app/providers/ServicesContext'
import type { ConversationProviderId, ProviderHealth } from '@/services/ai/types'

const icons: Record<ConversationProviderId, typeof Bot> = { mock: Bot, proxy: Server, ollama: Cpu }
const tone: Record<ProviderHealth['status'], BadgeTone> = { ok: 'success', unavailable: 'danger', misconfigured: 'warning' }
const statusText: Record<ProviderHealth['status'], string> = { ok: 'Healthy', unavailable: 'Unavailable', misconfigured: 'Misconfigured' }

/** Live health of each provider in the configured chain, in fallback order. */
export function ProviderHealthPanel() {
  const { conversation } = useServices()
  const [health, setHealth] = useState<Partial<Record<ConversationProviderId, ProviderHealth>>>({})
  const [checking, setChecking] = useState(false)

  const check = useCallback(async () => {
    setChecking(true)
    const results = await Promise.all(
      conversation.providers.map((p) =>
        p.healthCheck(AbortSignal.timeout(8_000)).catch((): ProviderHealth => ({ providerId: p.id, status: 'unavailable', detail: 'Health check timed out' })),
      ),
    )
    setHealth(Object.fromEntries(results.map((r) => [r.providerId, r])))
    setChecking(false)
  }, [conversation])

  useEffect(() => {
    void check()
  }, [check])

  return (
    <div className="space-y-3">
      <ol className="space-y-2" aria-label="Provider chain in fallback order">
        {conversation.providers.map((p, i) => {
          const Icon = icons[p.id]
          const h = health[p.id]
          return (
            <li key={p.id} className="flex gap-3 rounded-md border border-border p-3">
              <span className="mt-0.5 w-4 text-xs font-medium text-ink-muted tabular-nums">{i + 1}</span>
              <Icon aria-hidden className="mt-0.5 size-4 text-ink-muted" />
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
                  {p.label}
                  {i === 0 && <Badge tone="primary">Primary</Badge>}
                  {!p.generative && <Badge>No model calls</Badge>}
                </p>
                <p className="text-xs break-words text-ink-muted">{h?.detail ?? 'Checking…'}</p>
              </div>
              {h ? (
                <Badge tone={tone[h.status]}>
                  {statusText[h.status]}
                  {h.latencyMs !== undefined && h.status === 'ok' ? ` · ${h.latencyMs} ms` : ''}
                </Badge>
              ) : (
                <Badge>Checking</Badge>
              )}
            </li>
          )
        })}
      </ol>
      <Button variant="secondary" size="sm" onClick={() => void check()} disabled={checking}>
        <Activity aria-hidden />
        {checking ? 'Checking…' : 'Check again'}
      </Button>
    </div>
  )
}
