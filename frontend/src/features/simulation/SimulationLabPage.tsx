import { useState } from 'react'
import { CircleDashed, Play, PlayCircle } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Tooltip } from '@/components/ui/misc'
import { Notice } from '@/components/feedback/Notices'
import { scenarios } from '@/data/demo/scenarios'
import type { ScenarioCategory } from '@/types/domain'
import { cn } from '@/utils/cn'

const categoryLabel: Record<ScenarioCategory, string> = {
  network: 'Network',
  events: 'Events',
  provider: 'AI provider',
  candidate: 'Candidate',
  security: 'Security',
  session: 'Session',
}

const RUNNER_PENDING = 'The scenario runner is built in the functionality phase, once the persistence and provider adapters exist.'

export function SimulationLabPage() {
  const [selectedId, setSelectedId] = useState(scenarios[0]!.id)
  const selected = scenarios.find((s) => s.id === selectedId) ?? scenarios[0]!

  return (
    <>
      <PageHeader
        title="Simulation Lab"
        description="Developer tool for exercising assessment scenarios against the frontend adapters."
        breadcrumbs={[{ label: 'Overview', to: '/' }, { label: 'Simulation Lab' }]}
        actions={
          <Tooltip content={RUNNER_PENDING}>
            <span tabIndex={0}>
              <Button disabled>
                <PlayCircle aria-hidden />
                Run all scenarios
              </Button>
            </span>
          </Tooltip>
        }
      />

      <Notice tone="warning" title="Frontend simulations only" className="mb-6">
        These scenarios exercise frontend behaviour. Passing them does not prove backend crash recovery, database
        guarantees, or exactly-once processing.
      </Notice>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_400px]">
        <Card>
          <ul className="divide-y divide-border" aria-label="Scenarios">
            {scenarios.map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => setSelectedId(s.id)}
                  aria-current={s.id === selectedId ? 'true' : undefined}
                  className={cn(
                    'flex w-full items-center gap-4 px-4 py-3 text-left transition-colors hover:bg-surface-muted/60',
                    s.id === selectedId && 'bg-primary-soft/60 hover:bg-primary-soft/60',
                  )}
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-ink">{s.name}</p>
                    <p className="truncate text-xs text-ink-muted">{s.description}</p>
                  </div>
                  <Badge className="hidden sm:inline-flex">{categoryLabel[s.category]}</Badge>
                  <Badge>
                    <CircleDashed aria-hidden />
                    Not run
                  </Badge>
                </button>
              </li>
            ))}
          </ul>
        </Card>

        <Card className="h-fit lg:sticky lg:top-20">
          <CardHeader>
            <div>
              <CardTitle>{selected.name}</CardTitle>
              <CardDescription className="font-mono">{selected.id}</CardDescription>
            </div>
            <Badge>{categoryLabel[selected.category]}</Badge>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <section>
              <h3 className="mb-1 text-xs font-medium text-ink-secondary">Scenario</h3>
              <p className="text-ink">{selected.description}</p>
            </section>
            <section>
              <h3 className="mb-1 text-xs font-medium text-ink-secondary">Expected behaviour</h3>
              <p className="text-ink">{selected.expectedBehaviour}</p>
            </section>
            <section>
              <h3 className="mb-1 text-xs font-medium text-ink-secondary">Observed result</h3>
              <p className="rounded-md bg-surface-muted px-3 py-2 text-ink-muted">Not run yet.</p>
            </section>
            <Tooltip content={RUNNER_PENDING}>
              <span tabIndex={0} className="block">
                <Button className="w-full" disabled>
                  <Play aria-hidden />
                  Run scenario
                </Button>
              </span>
            </Tooltip>
          </CardContent>
        </Card>
      </div>
    </>
  )
}
