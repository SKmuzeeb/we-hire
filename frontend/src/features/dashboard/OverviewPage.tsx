import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, ArrowUpRight, ClipboardCheck, Crown, FileClock, FileSearch, ListChecks, PauseCircle, PlayCircle, type LucideIcon } from 'lucide-react'
import { useAuth } from '@/app/providers/AuthContext'
import { PageHeader } from '@/components/layout/PageHeader'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/misc'
import { CompletionChart } from '@/components/charts/CompletionChart'
import { HumanDecisionStatement } from '@/components/feedback/Notices'
import { QueryState } from '@/components/feedback/QueryState'
import { EventStatusBadge, InterviewStatusBadge } from '@/components/feedback/StatusBadge'
import { EmptyState } from '@/components/feedback/EmptyState'
import { useServices } from '@/app/providers/ServicesContext'
import { useAsync } from '@/hooks/useAsync'
import { formatRelative } from '@/utils/format'

function Stat({ label, value, hint, to, icon: Icon }: { label: string; value: ReactNode; hint: string; to: string; icon: LucideIcon }) {
  return (
    <Link to={to} className="group flex flex-col rounded-lg border border-border bg-surface p-4 shadow-[var(--shadow-card)] transition-[transform,border-color,box-shadow] duration-200 hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-[var(--shadow-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 motion-reduce:transition-none">
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-2 text-xs font-medium text-ink-secondary">
          <span className="flex size-7 items-center justify-center rounded-md bg-primary-soft text-primary">
            <Icon aria-hidden className="size-3.5" />
          </span>
          {label}
        </span>
        <ArrowUpRight aria-hidden className="size-4 text-ink-muted opacity-0 transition-opacity group-hover:opacity-100" />
      </div>
      <span className="mt-3 text-2xl font-semibold tracking-tight text-ink tabular-nums">{value}</span>
      <span className="mt-1 text-xs text-ink-muted">{hint}</span>
    </Link>
  )
}

const greeting = () => {
  const h = new Date().getHours()
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}

/** The one thing to do next, most important first: decisions waiting, then the first interview, then more candidates. */
function nextStep(d: { total: number; pendingInbox: number }) {
  if (d.pendingInbox > 0)
    return { title: `${d.pendingInbox} candidate decision${d.pendingInbox === 1 ? '' : 's'} waiting for you`, text: 'The AI has evaluated these interviews. Read the evidence, then advance, hold or reject.', cta: 'Open Review Inbox', to: '/inbox', icon: ClipboardCheck }
  if (d.total === 0) return { title: 'Schedule your first AI interview', text: 'Pick a job description and add one or many candidate emails: every candidate gets their own questions and link.', cta: 'Schedule interviews', to: '/interview-room', icon: PlayCircle }
  return { title: 'Keep your pipeline moving', text: 'Shortlist resumes with the ATS check, then invite the best candidates in one go. Each gets a unique question set.', cta: 'Schedule interviews', to: '/interview-room', icon: PlayCircle }
}

function NextStep({ d }: { d: { total: number; pendingInbox: number } }) {
  const { me } = useAuth()
  const step = nextStep(d)
  const credits = me?.credits ?? 0
  const first = me?.displayName?.split(' ')[0]
  return (
    <section className="mb-6 grid gap-4 lg:grid-cols-3" aria-label="Your next step">
      <div className="relative overflow-hidden rounded-xl bg-gradient-brand px-5 py-5 text-white sm:px-6 sm:py-6 lg:col-span-2" data-testid="next-step">
        <div aria-hidden className="pointer-events-none absolute -top-24 -right-16 size-64 rounded-full bg-accent-blue/40 blur-3xl" />
        <div className="relative">
          <p className="text-xs text-blue-200">
            {greeting()}
            {first ? `, ${first}` : ''}
            {me?.tenantName ? ` · ${me.tenantName}` : ''}
          </p>
          <p className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-semibold tracking-wide text-blue-100 uppercase">
            <step.icon aria-hidden className="size-3.5" /> Your next step
          </p>
          <h2 className="mt-2 text-xl font-semibold tracking-tight sm:text-2xl">{step.title}</h2>
          <p className="mt-1 max-w-xl text-sm text-blue-100/85">{step.text}</p>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Button asChild size="lg" className="bg-white bg-none text-primary-ink shadow-none hover:bg-blue-50 max-sm:w-full">
              <Link to={step.to}>
                {step.cta} <ArrowRight aria-hidden />
              </Link>
            </Button>
            <Link to="/resume-screening" className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-100 underline-offset-4 hover:text-white hover:underline max-sm:w-full max-sm:justify-center">
              <FileSearch aria-hidden className="size-4" /> or shortlist resumes (ATS)
            </Link>
          </div>
        </div>
      </div>
      <Link to="/billing" className="flex flex-col rounded-xl border border-border bg-surface p-5 shadow-[var(--shadow-card)] transition-[transform,border-color] duration-200 hover:-translate-y-0.5 hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 motion-reduce:transition-none">
        <span className="flex items-center gap-2 text-xs font-medium text-ink-secondary">
          <span className="flex size-7 items-center justify-center rounded-md bg-primary-soft text-primary">
            <Crown aria-hidden className="size-3.5" />
          </span>
          Interview credits
        </span>
        <span className="mt-4 text-3xl font-semibold tracking-tight text-ink tabular-nums">{me?.creditsRequired ? credits : '∞'}</span>
        <span className="mt-1 text-xs text-ink-muted">{me?.creditsRequired ? (credits > 0 ? 'One credit per scheduled candidate' : 'Buy a plan to schedule candidates') : 'No credit limit on this workspace'}</span>
        <span className="mt-auto inline-flex items-center gap-1 pt-4 text-sm font-semibold text-link">
          Plans & billing <ArrowRight aria-hidden className="size-3.5" />
        </span>
      </Link>
    </section>
  )
}

export function OverviewPage() {
  const { api } = useServices()
  const dash = useAsync(() => api.dashboard(), [], { pollMs: 15_000 })

  return (
    <>
      <PageHeader
        title="Overview"
        description="Live interview activity, evaluation pipeline and human decisions for your workspace."
        actions={
          <Button asChild>
            <Link to="/interview-room">
              <PlayCircle aria-hidden />
              Schedule an interview
            </Link>
          </Button>
        }
      />
      <QueryState state={dash} rows={6}>
        {(d) => (
          <>
            <NextStep d={d} />
            <section aria-label="Key metrics" className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
              <Stat label="Total interviews" value={d.total} hint="All states" to="/interviews" icon={ListChecks} />
              <Stat label="In progress" value={(d.counts.in_progress ?? 0) + (d.counts.paused ?? 0)} hint="Answering now or paused" to="/interviews?status=in_progress" icon={PlayCircle} />
              <Stat label="Interrupted" value={d.counts.interrupted ?? 0} hint="Resumable — never restarted" to="/interviews?status=interrupted" icon={PauseCircle} />
              <Stat label="Evaluations queued" value={d.evaluationsQueued} hint="Waiting for the worker" to="/reliability" icon={FileClock} />
              <Stat label="Pending human decisions" value={d.pendingInbox} hint="Review Inbox" to="/inbox" icon={ClipboardCheck} />
            </section>

            <Card className="mt-6">
              <CardHeader>
                <div>
                  <CardTitle>Interview completion</CardTitle>
                  <CardDescription>Completed vs interrupted per day, last 14 days</CardDescription>
                </div>
              </CardHeader>
              <CardContent>
                <CompletionChart data={d.completionSeries.map((s) => ({ ...s, day: s.day.slice(5) }))} />
              </CardContent>
            </Card>

            <div className="mt-6 grid gap-6 xl:grid-cols-2">
              <Card>
                <CardHeader>
                  <CardTitle>Recent interviews</CardTitle>
                  <Button asChild variant="link" size="sm">
                    <Link to="/interviews">View all</Link>
                  </Button>
                </CardHeader>
                <CardContent className="px-0 pb-2">
                  {d.recentInterviews.length === 0 ? (
                    <EmptyState icon={ListChecks} title="No interviews yet" description="Schedule one from the AI Interview Room, or run a scenario in the Simulation Lab." />
                  ) : (
                    <ul className="divide-y divide-border">
                      {d.recentInterviews.map((i) => (
                        <li key={i.interviewId}>
                          <Link to={`/interviews/${i.interviewId}`} className="flex items-center gap-4 px-5 py-3 transition-colors duration-150 hover:bg-surface-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/40">
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm font-medium text-ink">{i.title}</p>
                              <p className="truncate font-mono text-xs text-ink-muted">{i.interviewId}</p>
                            </div>
                            <div className="hidden w-24 sm:block">
                              <Progress value={i.answered} max={i.total} label={`${i.interviewId} progress`} />
                              <p className="mt-1 text-[11px] text-ink-muted tabular-nums">
                                {i.answered}/{i.total} answered
                              </p>
                            </div>
                            <InterviewStatusBadge status={i.status} />
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </CardContent>
              </Card>
              <Card>
                <CardHeader>
                  <div>
                    <CardTitle>Recent events</CardTitle>
                    <CardDescription>Stored first, applied in sequence order</CardDescription>
                  </div>
                  <Button asChild variant="link" size="sm">
                    <Link to="/reliability">Reliability Center</Link>
                  </Button>
                </CardHeader>
                <CardContent className="px-0 pb-2">
                  {d.recentEvents.length === 0 ? (
                    <EmptyState icon={FileClock} title="No events yet" />
                  ) : (
                    <ul className="divide-y divide-border">
                      {d.recentEvents.map((e) => (
                        <li key={e.eventId} className="flex items-center gap-4 px-5 py-3">
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-mono text-xs text-ink">{e.type}</p>
                            <p className="truncate text-xs text-ink-muted">
                              {e.interviewId} · {formatRelative(e.receivedAt)}
                            </p>
                          </div>
                          <EventStatusBadge status={e.applyStatus} />
                        </li>
                      ))}
                    </ul>
                  )}
                </CardContent>
              </Card>
            </div>
          </>
        )}
      </QueryState>
      <HumanDecisionStatement className="mt-6" />
    </>
  )
}
