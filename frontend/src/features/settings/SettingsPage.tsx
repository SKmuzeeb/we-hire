import { useState, type FormEvent, type ReactNode } from 'react'
import { toast } from 'sonner'
import { KeyRound, LogOut } from 'lucide-react'
import { ApiError } from '@/api/client'
import { Button } from '@/components/ui/button'
import { Input, Label } from '@/components/ui/input'
import { PageHeader } from '@/components/layout/PageHeader'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Notice } from '@/components/feedback/Notices'
import { useAuth } from '@/app/providers/AuthContext'
import { useServices } from '@/app/providers/ServicesContext'
import { useAsync } from '@/hooks/useAsync'
import { env } from '@/config/env'

function Section({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>{title}</CardTitle>
          <CardDescription>{description}</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">{children}</CardContent>
    </Card>
  )
}

const Row = ({ k, v }: { k: string; v: ReactNode }) => (
  <div className="flex justify-between gap-4">
    <dt className="text-ink-muted">{k}</dt>
    <dd className="text-right text-ink">{v}</dd>
  </div>
)

/** Change your password (other devices are signed out) or sign out everywhere. */
function AccountSection() {
  const { api } = useServices()
  const { acceptSession, logout } = useAuth()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const change = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const formEl = e.currentTarget
    const f = new FormData(formEl)
    setBusy(true)
    setError(null)
    try {
      const r = await api.changePassword({ currentPassword: String(f.get('current')), newPassword: String(f.get('next')) })
      await acceptSession(r.token)
      formEl.reset()
      toast.success('Password changed', { description: 'Other devices were signed out.' })
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not change the password')
    } finally {
      setBusy(false)
    }
  }
  const everywhere = async () => {
    try {
      await api.logoutEverywhere()
    } finally {
      logout()
    }
  }
  return (
    <Section title="Your account" description="Sessions last 12 hours. Five wrong passwords lock the account for 15 minutes.">
      <form className="space-y-3" onSubmit={change}>
        <div className="space-y-1.5">
          <Label htmlFor="pw-current">Current password</Label>
          <Input id="pw-current" name="current" type="password" autoComplete="current-password" required />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="pw-next">New password</Label>
          <Input id="pw-next" name="next" type="password" autoComplete="new-password" minLength={10} maxLength={128} required />
          <p className="text-xs text-ink-muted">At least 10 characters, with a letter and a digit.</p>
        </div>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={busy}>
            <KeyRound aria-hidden />
            {busy ? 'Saving…' : 'Change password'}
          </Button>
          <Button type="button" variant="secondary" onClick={() => void everywhere()}>
            <LogOut aria-hidden />
            Sign out on all devices
          </Button>
        </div>
      </form>
    </Section>
  )
}

export function SettingsPage() {
  const { api } = useServices()
  const { me } = useAuth()
  const db = useAsync(() => api.healthDb(), [])
  const llm = useAsync(() => api.healthLlm(), [])
  const llmProvider = llm.data?.provider
  const llmProviderLabel = llmProvider === 'stub' ? 'Deterministic stub' : llmProvider === 'groq' ? 'Groq' : llmProvider === 'gemini' ? 'Gemini' : llmProvider === 'openrouter' ? 'OpenRouter' : '…'
  return (
    <>
      <PageHeader title="Settings" description="Live backend configuration and workspace identity." breadcrumbs={[{ label: 'Overview', to: '/' }, { label: 'Settings' }]} />
      <div className="grid gap-6 xl:grid-cols-2">
        <Section title="Database" description="MongoDB (Atlas or local replica set), from /health/db">
          <dl className="space-y-2">
            <Row k="Status" v={<Badge tone={db.data?.status === 'ok' ? 'success' : 'danger'}>{db.data?.status ?? (db.error ? 'unreachable' : '…')}</Badge>} />
            <Row k="Database" v={<span className="font-mono text-xs">{db.data?.database ?? '—'}</span>} />
            <Row k="Ping" v={db.data?.pingMs != null ? `${db.data.pingMs} ms` : '—'} />
            <Row k="Transactions" v={db.data?.transactionsSupported ? 'supported (replica set)' : 'not supported'} />
            <Row k="Schema" v={db.data && !db.data.missingCollections?.length && !db.data.missingIndexes?.length ? 'complete' : 'run npm run db:setup'} />
            <Row k="Outage breaker" v={db.data?.outageOpen ? 'OPEN' : 'closed'} />
          </dl>
        </Section>
        <Section title="AI provider" description="Called only by the backend. Keys never reach the browser.">
          <dl className="space-y-2">
            <Row k="Provider" v={<Badge tone={llmProvider && llmProvider !== 'stub' ? 'success' : 'accent'}>{llmProviderLabel}</Badge>} />
            <Row k="Interviewer / plan model" v={<span className="font-mono text-xs">{llm.data?.chatModel ?? '—'}</span>} />
            <Row k="Scoring model" v={<span className="font-mono text-xs">{llm.data?.evalModel ?? '—'}</span>} />
            <Row k="Health" v={llm.data ? `${llm.data.ok ? 'ok' : 'unavailable'} — ${llm.data.detail}` : '—'} />
          </dl>
          <Notice tone="info" icon={KeyRound} title="Switching providers">
            Set <code className="font-mono">LLM_PROVIDER=groq</code> and <code className="font-mono">GROQ_API_KEY</code> for the primary provider. Optionally add <code className="font-mono">GEMINI_API_KEY</code> and <code className="font-mono">OPENROUTER_API_KEY</code> for fallbacks, then redeploy.
          </Notice>
        </Section>
        <Section title="Frontend" description="Non-secret build configuration">
          <dl className="space-y-2">
            <Row k="API base URL" v={<span className="font-mono text-xs">{env.apiBaseUrl}</span>} />
            <Row k="Candidate speech input" v={env.speechInput} />
            <Row k="Silence prompt after" v={`${env.silenceSeconds}s`} />
          </dl>
        </Section>
        <AccountSection />
        <Section title="Workspace" description="Every API call is scoped to this tenant by your signed token.">
          <dl className="space-y-2">
            <Row k="Workspace" v={me?.tenantName} />
            <Row k="Tenant ID" v={<span className="font-mono text-xs">{me?.tenantId}</span>} />
            <Row k="Signed in as" v={`${me?.displayName} (${me?.role})`} />
          </dl>
        </Section>
      </div>
    </>
  )
}
