import { useEffect, useRef, useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { Ban, Bot, ChevronDown, Lightbulb, Mail, MessageSquareQuote, Pencil, Phone, PhoneCall, PhoneOff, RefreshCw, Send, ShieldAlert, Sparkles, Trash2, User } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input, Label, Select, Textarea } from '@/components/ui/input'
import { QueryState } from '@/components/feedback/QueryState'
import { useServices } from '@/app/providers/ServicesContext'
import { useAsync } from '@/hooks/useAsync'
import { ApiError } from '@/api/client'
import type { ProspectInput, SalesCall, SalesProspect, SalesStage } from '@/api/types'
import { formatDateTime, formatDuration, formatRelative } from '@/utils/format'
import { cn } from '@/utils/cn'
import { INTEREST, STAGES } from './SalesRoomPage'

const FINAL: SalesCall['status'][] = ['completed', 'busy', 'no_answer', 'failed', 'canceled']
const CALL_STATUS: Record<SalesCall['status'], string> = { queued: 'Dialling…', ringing: 'Ringing…', in_progress: 'On the call', completed: 'Ended', busy: 'Busy', no_answer: 'No answer', failed: 'Failed', canceled: 'Cancelled' }
const errMsg = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : fallback)

export function CompanyDetail({ prospectId, callsEnabled, onChanged, onDeleted }: { prospectId: string; callsEnabled: boolean; onChanged: () => void; onDeleted: () => void }) {
  const { api } = useServices()
  const data = useAsync(() => api.prospect(prospectId), [prospectId])
  const [live, setLive] = useState<SalesCall | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [emailing, setEmailing] = useState(false)

  // An unfinished call (after a reload) is picked up again.
  useEffect(() => {
    const open = data.data?.calls.find((c) => !FINAL.includes(c.status))
    if (open && !live) setLive(open)
  }, [data.data, live])

  // A real phone call is followed every 2 seconds until it ends.
  useEffect(() => {
    if (!live || live.mode !== 'twilio' || FINAL.includes(live.status)) return
    const t = setInterval(() => void api.salesCall(live.callId).then(setLive).catch(() => undefined), 2000)
    return () => clearInterval(t)
  }, [api, live])
  useEffect(() => {
    if (live && FINAL.includes(live.status)) {
      void data.reload(true)
      onChanged()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live?.status])

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label)
    try {
      await fn()
    } catch (err) {
      toast.error(errMsg(err, 'That did not work'))
    } finally {
      setBusy(null)
    }
  }
  const reload = () => {
    void data.reload(true)
    onChanged()
  }

  return (
    <QueryState state={data} rows={6}>
      {({ prospect: p, calls }) => {
        const callBlock = p.doNotCall ? 'They asked not to be called again.' : !p.consent ? 'Confirm they agreed to be contacted (Edit).' : !callsEnabled ? 'Add Twilio keys to switch on real calls.' : null
        const lastDone = calls.find((c) => FINAL.includes(c.status) && c.feedback)
        return (
          <div className="min-w-0 space-y-5">
            <Card>
              <CardHeader className="flex-col items-stretch gap-3 sm:flex-row sm:items-start">
                <div className="min-w-0">
                  <CardTitle className="text-lg">{p.company}</CardTitle>
                  <CardDescription className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                    {p.contactName && (
                      <span className="inline-flex items-center gap-1">
                        <User aria-hidden className="size-3.5" /> {p.contactName}
                      </span>
                    )}
                    <a href={`tel:${p.phone}`} className="inline-flex items-center gap-1 hover:text-ink">
                      <Phone aria-hidden className="size-3.5" /> {p.phone}
                    </a>
                    {p.email && (
                      <span className="inline-flex items-center gap-1">
                        <Mail aria-hidden className="size-3.5" /> {p.email}
                      </span>
                    )}
                    <Badge tone="neutral">{p.region === 'india' ? 'India' : 'Global'}</Badge>
                    {p.doNotCall && (
                      <Badge tone="danger">
                        <Ban aria-hidden /> Do not call
                      </Badge>
                    )}
                    {p.lastInterest && <Badge tone={INTEREST[p.lastInterest].tone}>{INTEREST[p.lastInterest].label}</Badge>}
                  </CardDescription>
                </div>
                <div className="flex shrink-0 items-center gap-2 sm:ml-auto">
                  <Select
                    aria-label="Stage"
                    className="h-8 w-40 text-xs"
                    value={p.stage}
                    onChange={(e) => void run('stage', async () => { await api.updateProspect(p.prospectId, { stage: e.target.value as SalesStage }); reload() })}
                  >
                    {Object.entries(STAGES).map(([id, s]) => (
                      <option key={id} value={id}>
                        {s.label}
                      </option>
                    ))}
                  </Select>
                  <Button size="icon" variant="ghost" aria-label="Edit company" onClick={() => setEditing(true)}>
                    <Pencil aria-hidden />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label="Delete company"
                    onClick={() => {
                      if (!window.confirm(`Delete ${p.company} and its call history?`)) return
                      void run('delete', async () => { await api.deleteProspect(p.prospectId); onDeleted() })
                    }}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="rounded-lg bg-surface-muted p-3">
                  <p className="text-xs font-medium text-ink-secondary">Call brief (what the AI agent knows)</p>
                  <p className="mt-1 text-sm whitespace-pre-wrap text-ink">{p.brief}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    disabled={!!callBlock || busy !== null || (!!live && !FINAL.includes(live.status))}
                    onClick={() => void run('call', async () => { setLive(await api.callProspect(p.prospectId)); toast.success(`Calling ${p.phone}…`) })}
                  >
                    <PhoneCall aria-hidden /> {busy === 'call' ? 'Starting…' : 'Call now'}
                  </Button>
                  <Button variant="secondary" disabled={busy !== null || (!!live && !FINAL.includes(live.status))} onClick={() => void run('rehearse', async () => setLive(await api.rehearse(p.prospectId)))}>
                    <Bot aria-hidden /> {busy === 'rehearse' ? 'Starting…' : 'Rehearse'}
                  </Button>
                  <Button variant="secondary" onClick={() => setEmailing(true)}>
                    <Mail aria-hidden /> Email proposal
                  </Button>
                  {callBlock && (
                    <span className="flex items-center gap-1.5 text-xs text-ink-muted">
                      <ShieldAlert aria-hidden className="size-3.5" /> {callBlock}
                    </span>
                  )}
                </div>
              </CardContent>
            </Card>

            {live && <CallPanel call={live} onChange={setLive} onClose={() => setLive(null)} />}
            {!live && lastDone?.feedback && <FeedbackCard call={lastDone} onRedo={() => reload()} />}
            <CallHistory calls={calls.filter((c) => c.callId !== live?.callId)} />
            {p.emails.length > 0 && (
              <Card>
                <CardHeader>
                  <CardTitle>Emails sent</CardTitle>
                </CardHeader>
                <CardContent>
                  <ul className="space-y-1.5 text-sm">
                    {[...p.emails].reverse().map((e) => (
                      <li key={e.sentAt} className="flex items-center justify-between gap-2 rounded-md border border-border p-2">
                        <span className="min-w-0 truncate text-ink">{e.subject}</span>
                        <span className="shrink-0 text-xs text-ink-muted">
                          {e.to} · {formatRelative(e.sentAt)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </CardContent>
              </Card>
            )}
            <ProspectFormDialog open={editing} onOpenChange={setEditing} prospect={p} onSaved={reload} />
            <ProposalDialog open={emailing} onOpenChange={setEmailing} prospect={p} onSent={reload} />
          </div>
        )
      }}
    </QueryState>
  )
}

/** The call as it happens: transcript, status, and (for a rehearsal) your reply box. */
function CallPanel({ call, onChange, onClose }: { call: SalesCall; onChange: (c: SalesCall) => void; onClose: () => void }) {
  const { api } = useServices()
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const end = useRef<HTMLDivElement>(null)
  const done = FINAL.includes(call.status)
  useEffect(() => {
    // Braces matter: newer browsers return a Promise from scrollIntoView, and an effect must return nothing or a cleanup.
    end.current?.scrollIntoView({ block: 'nearest' })
  }, [call.turns.length])

  const send = async (e: FormEvent) => {
    e.preventDefault()
    if (!text.trim()) return
    setSending(true)
    try {
      onChange(await api.rehearsalReply(call.callId, text.trim()))
      setText('')
    } catch (err) {
      toast.error(errMsg(err, 'Could not send'))
    } finally {
      setSending(false)
    }
  }
  const finish = async () => {
    setSending(true)
    try {
      onChange(await api.endSalesCall(call.callId))
    } catch (err) {
      toast.error(errMsg(err, 'Could not end the call'))
    } finally {
      setSending(false)
    }
  }

  return (
    <Card className={cn(!done && 'ring-1 ring-primary')}>
      <CardHeader>
        <div>
          <CardTitle className="flex items-center gap-2">
            {call.mode === 'twilio' ? <PhoneCall aria-hidden className="size-4 text-primary" /> : <Bot aria-hidden className="size-4 text-primary" />}
            {call.mode === 'twilio' ? 'Phone call' : 'Rehearsal (you play the company)'}
            <Badge tone={done ? 'neutral' : 'primary'} className={cn(!done && 'animate-pulse')}>
              {CALL_STATUS[call.status]}
            </Badge>
          </CardTitle>
          <CardDescription>{call.mode === 'twilio' ? 'The AI agent is talking. The transcript fills in as they speak.' : 'Type what the company would say. The AI agent answers like on a real call.'}</CardDescription>
        </div>
        {done ? (
          <Button size="sm" variant="ghost" onClick={onClose}>
            Close
          </Button>
        ) : (
          <Button size="sm" variant={call.mode === 'twilio' ? 'danger' : 'secondary'} onClick={() => void finish()} disabled={sending}>
            <PhoneOff aria-hidden /> {call.mode === 'twilio' ? 'Hang up' : 'End & get feedback'}
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        <Transcript call={call} />
        <div ref={end} />
        {call.error && <p className="text-sm text-danger">{call.error}</p>}
        {!done && call.mode === 'rehearsal' && (
          <form onSubmit={send} className="flex gap-2">
            <Input aria-label="Your reply as the company" placeholder="Reply as the company, e.g. “We already use a recruiter. What does it cost?”" value={text} onChange={(e) => setText(e.target.value)} disabled={sending} maxLength={1000} />
            <Button type="submit" disabled={sending || !text.trim()}>
              <Send aria-hidden /> {sending ? '…' : 'Send'}
            </Button>
          </form>
        )}
        {done && call.feedback && <FeedbackBody call={call} />}
        {done && !call.feedback && <p className="text-sm text-ink-muted">Writing the feedback…</p>}
      </CardContent>
    </Card>
  )
}

function Transcript({ call }: { call: SalesCall }) {
  return (
    <ol className="max-h-96 space-y-2 overflow-y-auto" aria-label="Transcript">
      {call.turns.map((t, i) => (
        <li key={i} className={cn('flex', t.role === 'prospect' && 'justify-end')}>
          <span className={cn('max-w-[85%] rounded-2xl px-3.5 py-2 text-sm', t.role === 'agent' ? 'rounded-tl-sm bg-primary-soft text-primary-ink' : 'rounded-tr-sm bg-surface-muted text-ink')}>
            <span className="mb-0.5 block text-[11px] font-medium opacity-70">{t.role === 'agent' ? 'Viva (AI agent)' : 'Company'}</span>
            {t.text}
          </span>
        </li>
      ))}
    </ol>
  )
}

function FeedbackBody({ call }: { call: SalesCall }) {
  const f = call.feedback!
  const block = (icon: typeof Lightbulb, title: string, items: string[], tone: string) =>
    items.length > 0 && (
      <div>
        <p className={cn('mb-1 flex items-center gap-1.5 text-xs font-semibold', tone)}>
          {(() => {
            const I = icon
            return <I aria-hidden className="size-3.5" />
          })()}
          {title}
        </p>
        <ul className="space-y-1 text-sm text-ink-secondary">
          {items.map((x) => (
            <li key={x}>• {x}</li>
          ))}
        </ul>
      </div>
    )
  return (
    <div className="space-y-4 rounded-xl border border-border bg-surface p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Sparkles aria-hidden className="size-4 text-primary" />
        <p className="text-sm font-semibold text-ink">Call feedback</p>
        <Badge tone={INTEREST[f.interest].tone}>{INTEREST[f.interest].label}</Badge>
        {call.durationS != null && <span className="text-xs text-ink-muted">{formatDuration(call.durationS)}</span>}
      </div>
      <p className="text-sm text-ink">{f.summary}</p>
      <div className="grid gap-4 md:grid-cols-2">
        {block(MessageSquareQuote, 'What they said', f.theySaid, 'text-ink')}
        {block(ShieldAlert, 'Objections', f.objections, 'text-warning')}
        {block(Lightbulb, 'Where to improve', f.improvements, 'text-primary')}
      </div>
      {f.nextStep && (
        <p className="rounded-lg bg-success-soft px-3 py-2 text-sm text-success">
          <b>Next step:</b> {f.nextStep}
        </p>
      )}
    </div>
  )
}

function FeedbackCard({ call, onRedo }: { call: SalesCall; onRedo: () => void }) {
  const { api } = useServices()
  const [busy, setBusy] = useState(false)
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Last call</CardTitle>
          <CardDescription>
            {call.mode === 'twilio' ? 'Phone call' : 'Rehearsal'} · {formatDateTime(call.createdAt)}
          </CardDescription>
        </div>
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() => {
            setBusy(true)
            void api.redoCallFeedback(call.callId).then(onRedo, (err) => toast.error(errMsg(err, 'Could not redo the feedback'))).finally(() => setBusy(false))
          }}
        >
          <RefreshCw aria-hidden className={cn(busy && 'animate-spin')} /> Redo feedback
        </Button>
      </CardHeader>
      <CardContent>
        <FeedbackBody call={call} />
      </CardContent>
    </Card>
  )
}

function CallHistory({ calls }: { calls: SalesCall[] }) {
  const [open, setOpen] = useState<string | null>(null)
  if (!calls.length) return null
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Call history</CardTitle>
          <CardDescription>{calls.length} call(s) and rehearsals. Open one for its transcript and feedback.</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="space-y-2">
        {calls.map((c) => (
          <div key={c.callId} className="rounded-lg border border-border">
            <button className="flex w-full items-center gap-3 px-3 py-2.5 text-left text-sm" onClick={() => setOpen(open === c.callId ? null : c.callId)} aria-expanded={open === c.callId}>
              {c.mode === 'twilio' ? <PhoneCall aria-hidden className="size-4 text-ink-muted" /> : <Bot aria-hidden className="size-4 text-ink-muted" />}
              <span className="text-ink">{c.mode === 'twilio' ? 'Phone call' : 'Rehearsal'}</span>
              <span className="text-xs text-ink-muted">{formatDateTime(c.createdAt)}</span>
              <span className="ml-auto flex items-center gap-2">
                {c.feedback && <Badge tone={INTEREST[c.feedback.interest].tone}>{INTEREST[c.feedback.interest].label}</Badge>}
                <Badge tone="neutral">{CALL_STATUS[c.status]}</Badge>
                <ChevronDown aria-hidden className={cn('size-4 text-ink-muted transition-transform', open === c.callId && 'rotate-180')} />
              </span>
            </button>
            {open === c.callId && (
              <div className="space-y-4 border-t border-border p-3">
                <Transcript call={c} />
                {c.feedback && <FeedbackBody call={c} />}
                {c.error && <p className="text-sm text-danger">{c.error}</p>}
              </div>
            )}
          </div>
        ))}
      </CardContent>
    </Card>
  )
}

const BRIEF_EXAMPLE = 'Who they are and what they need, e.g. "Logistics company in Hyderabad hiring ~40 drivers and 10 dispatchers a month; HR head Asha is overloaded with phone screens. Open by asking how they screen candidates today; offer 3 free interview credits to try."'

export function ProspectFormDialog({ open, onOpenChange, prospect, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; prospect?: SalesProspect; onSaved: (p: SalesProspect) => void }) {
  const { api } = useServices()
  const blank: ProspectInput = { company: '', contactName: '', phone: '', email: '', brief: '', region: 'india', consent: false }
  const [f, setF] = useState<ProspectInput>(blank)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (open) {
      setF(prospect ? { company: prospect.company, contactName: prospect.contactName ?? '', phone: prospect.phone, email: prospect.email ?? '', brief: prospect.brief, region: prospect.region, consent: prospect.consent } : blank)
      setError(null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, prospect])
  const set = <K extends keyof ProspectInput>(k: K, v: ProspectInput[K]) => setF((x) => ({ ...x, [k]: v }))

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const body = { ...f, contactName: f.contactName?.trim() || null, email: f.email?.trim() || null }
      const saved = prospect ? (await api.updateProspect(prospect.prospectId, body)).prospect : await api.createProspect(body)
      toast.success(prospect ? 'Company updated' : `${saved.company} added`)
      onOpenChange(false)
      onSaved(saved)
    } catch (err) {
      setError(errMsg(err, 'Could not save'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <form onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>{prospect ? 'Edit company' : 'Add a company to call'}</DialogTitle>
            <DialogDescription>The AI agent uses the brief to open and run the call.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="pf-company">Company</Label>
              <Input id="pf-company" required maxLength={120} value={f.company} onChange={(e) => set('company', e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pf-phone">Mobile number</Label>
              <Input id="pf-phone" required inputMode="tel" placeholder="+91 98765 43210" value={f.phone} onChange={(e) => set('phone', e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pf-region">Market</Label>
              <Select id="pf-region" value={f.region} onChange={(e) => set('region', e.target.value as ProspectInput['region'])}>
                <option value="india">India (Indian English voice)</option>
                <option value="global">Global (international English)</option>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pf-contact">Contact person (optional)</Label>
              <Input id="pf-contact" maxLength={120} value={f.contactName ?? ''} onChange={(e) => set('contactName', e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pf-email">Email (optional)</Label>
              <Input id="pf-email" type="email" maxLength={200} value={f.email ?? ''} onChange={(e) => set('email', e.target.value)} />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="pf-brief">How to start the call</Label>
              <Textarea id="pf-brief" required minLength={10} maxLength={3000} rows={5} placeholder={BRIEF_EXAMPLE} value={f.brief} onChange={(e) => set('brief', e.target.value)} />
            </div>
            <label className="flex items-start gap-2 text-sm text-ink-secondary sm:col-span-2">
              <input type="checkbox" className="mt-0.5 size-4 accent-[var(--color-primary)]" checked={f.consent} onChange={(e) => set('consent', e.target.checked)} />
              <span>This company agreed to be contacted (e.g. asked for a call, replied to an email, or is an existing contact). Required for an AI call.</span>
            </label>
          </div>
          {error && (
            <p role="alert" className="mt-3 text-sm text-danger">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? 'Saving…' : prospect ? 'Save' : 'Add company'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** AI-drafted proposal (editable, "Try another"), sent from the app's email account. */
function ProposalDialog({ open, onOpenChange, prospect, onSent }: { open: boolean; onOpenChange: (o: boolean) => void; prospect: SalesProspect; onSent: () => void }) {
  const { api } = useServices()
  const [to, setTo] = useState(prospect.email ?? '')
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [subjects, setSubjects] = useState<string[]>([])
  const [busy, setBusy] = useState<'draft' | 'send' | null>(null)

  const draft = async (previous: string[]) => {
    setBusy('draft')
    try {
      const d = await api.draftProposal(prospect.prospectId, previous)
      setSubject(d.subject)
      setBody(d.body)
      setSubjects((s) => [...s, d.subject].slice(-10))
    } catch (err) {
      toast.error(errMsg(err, 'Could not draft the proposal'))
    } finally {
      setBusy(null)
    }
  }
  useEffect(() => {
    if (open) {
      setTo(prospect.email ?? '')
      if (!body) void draft([])
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const send = async (e: FormEvent) => {
    e.preventDefault()
    setBusy('send')
    try {
      await api.sendProposal(prospect.prospectId, { to: to.trim(), subject: subject.trim(), body: body.trim() })
      toast.success(`Proposal sent to ${to.trim()}`)
      onOpenChange(false)
      setBody('')
      setSubject('')
      onSent()
    } catch (err) {
      toast.error(errMsg(err, 'Could not send the email'))
    } finally {
      setBusy(null)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <form onSubmit={send}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Mail aria-hidden className="size-4 text-primary" /> Proposal to {prospect.company}
            </DialogTitle>
            <DialogDescription>Written by the AI from your brief and the last call. Edit anything before sending.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="pp-to">To</Label>
              <Input id="pp-to" type="email" required value={to} onChange={(e) => setTo(e.target.value)} placeholder="hr@company.com" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pp-subject">Subject</Label>
              <Input id="pp-subject" required maxLength={150} value={subject} onChange={(e) => setSubject(e.target.value)} disabled={busy === 'draft'} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pp-body">Message</Label>
              <Textarea id="pp-body" required rows={12} maxLength={8000} value={body} onChange={(e) => setBody(e.target.value)} disabled={busy === 'draft'} placeholder={busy === 'draft' ? 'Writing…' : ''} />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" className="sm:mr-auto" disabled={busy !== null} onClick={() => void draft(subjects)}>
              <RefreshCw aria-hidden className={cn(busy === 'draft' && 'animate-spin')} /> {body ? 'Try another' : 'Generate'}
            </Button>
            <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy !== null || !body.trim() || !subject.trim() || !to.trim()}>
              <Send aria-hidden /> {busy === 'send' ? 'Sending…' : 'Send proposal'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
