import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { CheckCircle2, Loader2, Mail, XCircle } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useServices } from '@/app/providers/ServicesContext'
import { useAsync } from '@/hooks/useAsync'
import { ApiError } from '@/api/client'
import type { EmailProvider, InviteEmail } from '@/api/types'
import { formatDateTime } from '@/utils/format'

const statusTone = { queued: 'info', sent: 'success', logged: 'warning', failed: 'danger', skipped: 'warning' } as const
const statusLabel = { queued: 'sending…', sent: 'sent', logged: 'not delivered (log mode)', failed: 'failed', skipped: 'skipped (do not contact)' } as const
const notifiedDeliveryStates = new Set<string>()

function notifyDeliveryStatus(email: InviteEmail) {
  const key = `${email.emailId}:${email.status}`
  if (notifiedDeliveryStates.has(key)) return
  notifiedDeliveryStates.add(key)
  if (email.status === 'sent') {
    toast.success('Candidate invite sent', {
      description: `SMTP accepted the message for ${email.to}. If it is not visible, check spam or verify the address.`,
      icon: <CheckCircle2 aria-hidden className="size-4 text-success" />,
    })
  } else if (email.status === 'failed') {
    toast.error('Candidate invite could not be sent', {
      description: email.error ?? 'Delivery failed after retries. You can resend it from interview details.',
      icon: <XCircle aria-hidden className="size-4 text-danger" />,
    })
  } else if (email.status === 'logged') {
    toast.warning('Candidate invite was not delivered', { description: 'The server is in log-only email mode.' })
  } else if (email.status === 'skipped') {
    toast.warning('Candidate invite was skipped', { description: 'This candidate has opted out of contact.' })
  }
}

export function inviteToast(invite: InviteEmail | null, provider: EmailProvider) {
  if (!invite) return
  if (invite.status === 'skipped') toast.warning('Invite not emailed', { description: 'The candidate asked not to be contacted.' })
  else if (provider === 'log') toast.info(`Invite email recorded for ${invite.to}`, { description: 'Log mode: nothing is delivered until SMTP is configured in backend/.env (EMAIL_PROVIDER=smtp).' })
  else toast.info(`Invite email queued for ${invite.to}`, { description: 'This popup will update when delivery succeeds or fails.' })
}

/** "Send invite email" button: queues a (re)send through the backend job queue. */
export function SendInviteButton({ interviewId, onSent, variant = 'secondary' }: { interviewId: string; onSent?: () => void; variant?: 'secondary' | 'ghost' | 'primary' }) {
  const { api } = useServices()
  const [busy, setBusy] = useState(false)
  return (
    <Button
      variant={variant}
      disabled={busy}
      onClick={async () => {
        setBusy(true)
        try {
          const r = await api.sendInvite(interviewId)
          inviteToast(r.invite, r.emailProvider)
          onSent?.()
        } catch (err) {
          toast.error('Could not send the invite', { description: err instanceof ApiError ? err.message : undefined })
        } finally {
          setBusy(false)
        }
      }}
    >
      <Mail aria-hidden />
      {busy ? 'Sending…' : 'Send invite email'}
    </Button>
  )
}

/** Live invite status for a just-scheduled interview (polls until the worker has sent it). */
export function InviteEmailStatus({ interviewId, compact = false }: { interviewId: string; compact?: boolean }) {
  const { api } = useServices()
  const [tick, setTick] = useState(0)
  const state = useAsync(() => api.inviteEmails(interviewId), [interviewId, tick], { pollMs: 3_000 })
  const notified = useRef(new Set<string>())
  useEffect(() => {
    for (const email of state.data?.emails ?? []) {
      if (email.status === 'queued') continue
      const key = `${email.emailId}:${email.status}`
      if (notified.current.has(key)) continue
      notified.current.add(key)
      notifyDeliveryStatus(email)
    }
  }, [state.data])
  return (
    <div className="space-y-2">
      {state.error && <p role="alert" className="text-xs text-danger">Could not check invite delivery: {state.error.message}</p>}
      {state.data ? compact ? (
        state.data.emails.length
          ? <div className="space-y-1.5" aria-live="polite">{state.data.emails.map((email) => (
            <EmailDeliveryResult key={email.emailId} email={email} />
          ))}</div>
          : <p className="text-xs text-ink-muted">No invite email was queued.</p>
      ) : <InviteEmailList emails={state.data.emails} /> : <p className="text-sm text-ink-muted">Checking invite delivery…</p>}
      {!compact && <SendInviteButton interviewId={interviewId} variant="ghost" onSent={() => setTick((n) => n + 1)} />}
    </div>
  )
}

function EmailDeliveryResult({ email }: { email: InviteEmail }) {
  if (email.status === 'queued') {
    return (
      <p role="status" className="flex items-center gap-2 text-sm text-ink-secondary">
        <Loader2 aria-hidden className="size-4 shrink-0 animate-spin" />
        {email.error ? 'Temporary mail issue; retrying delivery…' : 'Sending invite email…'}
      </p>
    )
  }
  if (email.status === 'sent') {
    return (
      <p role="status" className="flex items-center gap-2 text-sm text-success">
        <CheckCircle2 aria-hidden className="size-4 shrink-0" />
        Email accepted by the mail server
      </p>
    )
  }
  if (email.status === 'failed') {
    return (
      <p role="alert" className="flex items-center gap-2 text-sm text-danger">
        <XCircle aria-hidden className="size-4 shrink-0" />
        <span>Delivery failed after retries{email.error ? `: ${email.error}` : '.'}</span>
      </p>
    )
  }
  return (
    <p role="status" className="flex items-center gap-2 text-sm text-ink-secondary">
      {email.status === 'logged'
        ? 'Not delivered: the server is in log-only mode.'
        : 'Invite skipped: this candidate opted out of contact.'}
    </p>
  )
}

export function InviteEmailList({ emails }: { emails: InviteEmail[] }) {
  if (emails.length === 0) return <p className="text-sm text-ink-muted">No invite emailed yet.</p>
  return (
    <ul className="space-y-2 text-sm" aria-label="Invite emails">
      {emails.map((e) => (
        <li key={e.emailId} className="flex flex-col gap-0.5 rounded-md border border-border p-2">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-ink">{e.to}</span>
            <Badge tone={statusTone[e.status]}>{statusLabel[e.status]}</Badge>
          </div>
          <span className="text-xs text-ink-muted">
            {formatDateTime(e.sentAt ?? e.createdAt)}
            {e.attempts > 1 ? ` · ${e.attempts} attempts` : ''}
            {e.error && e.status === 'failed' ? ` · ${e.error}` : ''}
          </span>
        </li>
      ))}
    </ul>
  )
}
