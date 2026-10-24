import { useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { Bot, Cpu, KeyRound, Mic, Monitor, Moon, Sun } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input, Label, Select } from '@/components/ui/input'
import { Tooltip } from '@/components/ui/misc'
import { Notice } from '@/components/feedback/Notices'
import { env } from '@/config/env'
import { questionSets } from '@/data/demo/questionSets'
import { cn } from '@/utils/cn'

function Section({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>{title}</CardTitle>
          <CardDescription>{description}</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">{children}</CardContent>
    </Card>
  )
}

const providers = [
  { id: 'mock', name: 'Mock interviewer', icon: Bot, detail: 'Scripted, deterministic responses. No keys or network required.' },
  { id: 'ollama', name: 'Local LLM (Ollama)', icon: Cpu, detail: 'Runs against a model on your machine. Requires Ollama and CORS configuration.' },
] as const

export function SettingsPage() {
  const [questionSet, setQuestionSet] = useState(questionSets[0]!.id)

  return (
    <>
      <PageHeader
        title="Settings"
        description="AI provider, interview configuration, and workspace preferences."
        breadcrumbs={[{ label: 'Overview', to: '/' }, { label: 'Settings' }]}
      />

      <div className="grid gap-6 xl:grid-cols-2">
        <Section title="AI provider" description="Which conversation provider the interview room uses.">
          <div role="radiogroup" aria-label="AI provider" className="grid gap-3">
            {providers.map(({ id, name, icon: Icon, detail }) => {
              const active = env.aiProvider === id
              return (
                <div
                  key={id}
                  role="radio"
                  aria-checked={active}
                  aria-disabled={!active}
                  className={cn('flex gap-3 rounded-md border p-3', active ? 'border-primary bg-primary-soft/50' : 'border-border')}
                >
                  <Icon aria-hidden className="mt-0.5 size-4 text-ink-muted" />
                  <div className="flex-1">
                    <p className="flex items-center gap-2 text-sm font-medium text-ink">
                      {name}
                      {active && <Badge tone="primary">Active</Badge>}
                    </p>
                    <p className="text-xs text-ink-muted">{detail}</p>
                    {!active && (
                      <p className="mt-1 text-xs text-ink-secondary">
                        To enable, set <code className="font-mono">VITE_AI_PROVIDER={id}</code> in <code className="font-mono">.env.local</code> and restart the dev server.
                      </p>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
          <Notice tone="info" icon={KeyRound} title="No secrets in the browser">
            Provider API keys are never stored in this app or in localStorage. Hosted providers must issue short-lived
            credentials from a server.
          </Notice>
        </Section>

        <Section title="Local model endpoint" description="Used only when the Ollama provider is active.">
          <div className="space-y-1.5">
            <Label htmlFor="ollama-url">Endpoint URL</Label>
            <Input id="ollama-url" value={env.ollamaUrl} readOnly aria-describedby="ollama-url-help" />
            <p id="ollama-url-help" className="text-xs text-ink-muted">
              Set by <code className="font-mono">VITE_OLLAMA_URL</code>. Read-only at runtime.
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ollama-model">Model</Label>
            <Input id="ollama-model" value={env.ollamaModel} readOnly />
          </div>
          <Tooltip content="Connection testing is added with the Ollama adapter in the functionality phase.">
            <span tabIndex={0} className="inline-block">
              <Button variant="secondary" disabled>
                Test connection
              </Button>
            </span>
          </Tooltip>
        </Section>

        <Section title="Voice" description="Real-time voice answers for candidates.">
          <div className="flex items-center gap-3 rounded-md border border-border p-3">
            <Mic aria-hidden className="size-4 text-ink-muted" />
            <div className="flex-1">
              <p className="text-sm font-medium text-ink">Real-time voice</p>
              <p className="text-xs text-ink-muted">Requires a backend that issues short-lived provider credentials.</p>
            </div>
            <Badge>Not configured</Badge>
          </div>
          <p className="text-xs text-ink-muted">Candidates use text answers until voice is configured.</p>
        </Section>

        <Section title="Interview configuration" description="Default question set for new sample interviews.">
          <div className="space-y-1.5">
            <Label htmlFor="default-set">Default question set</Label>
            <Select id="default-set" value={questionSet} onChange={(e) => setQuestionSet(e.target.value)}>
              {questionSets.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} · {s.questions.length} questions · v{s.version}
                </option>
              ))}
            </Select>
          </div>
          <Button
            onClick={() =>
              toast.success('Default question set updated', { description: 'Applies to this browser tab only until the backend is connected.' })
            }
          >
            Save
          </Button>
        </Section>

        <Section title="Appearance" description="Interface theme.">
          <div role="radiogroup" aria-label="Theme" className="grid grid-cols-3 gap-2">
            {[
              { id: 'light', label: 'Light', icon: Sun, available: true },
              { id: 'dark', label: 'Dark', icon: Moon, available: false },
              { id: 'system', label: 'System', icon: Monitor, available: false },
            ].map(({ id, label, icon: Icon, available }) => (
              <div
                key={id}
                role="radio"
                aria-checked={id === 'light'}
                aria-disabled={!available}
                title={available ? undefined : 'Dark theme is planned but not yet available'}
                className={cn(
                  'flex flex-col items-center gap-1 rounded-md border p-3 text-sm',
                  id === 'light' ? 'border-primary bg-primary-soft/50 text-ink' : 'border-border text-ink-muted opacity-60',
                )}
              >
                <Icon aria-hidden className="size-4" />
                {label}
                {!available && <span className="text-[10px]">Coming later</span>}
              </div>
            ))}
          </div>
        </Section>

        <Section title="Workspace" description="Tenant information for this workspace.">
          <dl className="space-y-2.5 text-sm">
            {[
              ['Workspace', 'Acme Talent (demo)'],
              ['Workspace ID', 'ws_demo_acme'],
              ['Data source', env.apiMode === 'demo' ? 'Bundled demo data' : env.apiBaseUrl],
              ['Persistence', 'Local demo only — not durable'],
            ].map(([k, v]) => (
              <div key={k} className="flex justify-between gap-4">
                <dt className="text-ink-muted">{k}</dt>
                <dd className="text-right text-ink">{v}</dd>
              </div>
            ))}
          </dl>
        </Section>
      </div>
    </>
  )
}
