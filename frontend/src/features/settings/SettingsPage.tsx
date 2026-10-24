import { useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { KeyRound, Mic, Monitor, Moon, Sun, Volume2 } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input, Label, Select } from '@/components/ui/input'
import { Notice } from '@/components/feedback/Notices'
import { useServices } from '@/app/providers/ServicesContext'
import { env } from '@/config/env'
import { questionSets } from '@/data/demo/questionSets'
import { DEMO_TENANT_ID, DEMO_TENANT_NAME } from '@/data/demo/tenant'
import { cn } from '@/utils/cn'
import { ProviderHealthPanel } from './ProviderHealthPanel'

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

function Code({ children }: { children: ReactNode }) {
  return <code className="rounded bg-surface-muted px-1 font-mono text-[11px]">{children}</code>
}

export function SettingsPage() {
  const { speechInputs, speechOutput, persistence } = useServices()
  const [questionSet, setQuestionSet] = useState(questionSets[0]!.id)

  return (
    <>
      <PageHeader
        title="Settings"
        description="AI providers, speech, interview configuration, and workspace information."
        breadcrumbs={[{ label: 'Overview', to: '/' }, { label: 'Settings' }]}
      />

      <div className="grid gap-6 xl:grid-cols-2">
        <Section title="AI interviewer providers" description="Tried in order; the scripted mock is always the final fallback.">
          <ProviderHealthPanel />
          <p className="text-xs text-ink-muted">
            Change the order with <Code>VITE_AI_PROVIDER_CHAIN</Code> (e.g. <Code>proxy,ollama,mock</Code>) in <Code>.env.local</Code> and restart the dev
            server. The interviewer only phrases configured questions — it never chooses questions or scores answers.
          </p>
          <Notice tone="info" icon={KeyRound} title="No secrets in the browser">
            Hosted-provider keys (Groq, Gemini) live only in <Code>proxy/.env</Code> on the local proxy. Nothing here stores keys, and nothing is written to localStorage except demo interview progress.
          </Notice>
        </Section>

        <Section title="Endpoints" description="Non-secret URLs from build-time configuration.">
          {[
            ['AI proxy', env.aiProxyUrl, 'VITE_AI_PROXY_URL'],
            ['Ollama', `${env.ollamaUrl} · ${env.ollamaModel}`, 'VITE_OLLAMA_URL / VITE_OLLAMA_MODEL'],
            ['Backend API', env.apiMode === 'http' ? env.apiBaseUrl : 'Not used (demo mode)', 'VITE_API_MODE / VITE_API_BASE_URL'],
          ].map(([label, value, variable]) => (
            <div key={label} className="space-y-1.5">
              <Label htmlFor={`ep-${label}`}>{label}</Label>
              <Input id={`ep-${label}`} value={value} readOnly aria-describedby={`ep-${label}-help`} />
              <p id={`ep-${label}-help`} className="text-xs text-ink-muted">
                Set by <Code>{variable}</Code>. Read-only at runtime. Timeout per AI call: {env.aiTimeoutMs} ms.
              </p>
            </div>
          ))}
        </Section>

        <Section title="Speech" description="How candidates speak and hear the interviewer.">
          <ul className="space-y-2">
            {speechInputs.length === 0 && (
              <li className="flex items-center gap-3 rounded-md border border-border p-3 text-sm text-ink">
                <Mic aria-hidden className="size-4 text-ink-muted" />
                <span className="flex-1">Speech input disabled (VITE_SPEECH_INPUT=none) — text answers only</span>
              </li>
            )}
            {speechInputs.map((p, i) => (
              <li key={p.id} className="flex items-start gap-3 rounded-md border border-border p-3">
                <Mic aria-hidden className="mt-0.5 size-4 text-ink-muted" />
                <div className="flex-1">
                  <p className="text-sm font-medium text-ink">
                    {i + 1}. {p.label}
                  </p>
                  <p className="text-xs text-ink-muted">{p.privacyNote}</p>
                </div>
                <Badge tone={p.isSupported() ? 'success' : 'neutral'}>{p.isSupported() ? 'Supported' : 'Not supported here'}</Badge>
              </li>
            ))}
            <li className="flex items-center gap-3 rounded-md border border-border p-3">
              <Volume2 aria-hidden className="size-4 text-ink-muted" />
              <span className="flex-1 text-sm font-medium text-ink">Interviewer voice (speechSynthesis)</span>
              <Badge tone={speechOutput.isSupported() ? 'success' : 'neutral'}>{speechOutput.isSupported() ? 'Supported' : 'Captions only'}</Badge>
            </li>
          </ul>
          <p className="text-xs text-ink-muted">
            Typed answers are always available. Real-time voice-to-voice (e.g. Gemini Live) is not implemented in this prototype.
          </p>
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
          <Button onClick={() => toast.success('Default question set updated', { description: 'Applies to this browser tab only until the backend is connected.' })}>Save</Button>
        </Section>

        <Section title="Appearance" description="Interface theme. The candidate interview room always uses its own dark theme.">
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
                title={available ? undefined : 'Dark recruiter theme is planned but not yet available'}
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

        <Section title="Workspace" description="Tenant information. Every API call carries this tenant ID.">
          <dl className="space-y-2.5 text-sm">
            {[
              ['Workspace', DEMO_TENANT_NAME],
              ['Tenant ID', DEMO_TENANT_ID],
              ['Data source', env.apiMode === 'demo' ? 'Bundled demo data' : env.apiBaseUrl],
              ['Interview persistence', persistence.durable ? 'Server (durable)' : persistence.savedLabel],
            ].map(([k, v]) => (
              <div key={k} className="flex justify-between gap-4">
                <dt className="text-ink-muted">{k}</dt>
                <dd className="text-right font-mono text-xs text-ink">{v}</dd>
              </div>
            ))}
          </dl>
        </Section>
      </div>
    </>
  )
}
