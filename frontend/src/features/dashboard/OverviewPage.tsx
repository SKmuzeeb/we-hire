import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ArrowUpRight, CircleDollarSign, ClipboardCheck, Database, FileClock, ListChecks, PauseCircle, PlayCircle, ServerCrash, type LucideIcon } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/misc'
import { CompletionChart } from '@/components/charts/CompletionChart'
import { HumanDecisionStatement } from '@/components/feedback/Notices'
import { QueryState } from '@/components/feedback/QueryState'
import { EventStatusBadge, InterviewStatusBadge } from '@/components/feedback/StatusBadge'
import { EmptyState } from '@/components/feedback/EmptyState'
import { useServices } from '@/app/providers/ServicesContext'
import { useAsync } from '@/hooks/useAsync'
import { formatRelative, formatUsd } from '@/utils/format'

function Stat({ label, value, hint, to, icon: Icon }: { label: string; value: ReactNode; hint: string; to: string; icon: LucideIcon }) {
  return (
    <Link to={to} className="group flex flex-col rounded-lg border border-border bg-surface p-4 shadow-[var(--shadow-card)] transition-colors hover:border-primary/40">
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-2 text-xs font-medium text-ink-secondary">
          <Icon aria-hidden className="size-4 text-ink-muted" />
          {label}
        </span>
        <ArrowUpRight aria-hidden className="size-4 text-ink-muted opacity-0 transition-opacity group-hover:opacity-100" />
      </div>
      <span className="mt-3 text-2xl font-semibold tracking-tight text-ink tabular-nums">{value}</span>
      <span className="mt-1 text-xs text-ink-muted">{hint}</span>
    </Link>
  )
}

export function OverviewPage() {
  const { api } = useServices()
  const dash = useAsync(() => api.dashboard(), [], { pollMs: 15_000 })
  const db = useAsync(() => api.healthDb(), [])
  const llm = useAsync(() => api.healthLlm(), [])

  return (
    <>
      <PageHeader
        title="Overview"
        description="Live interview activity, evaluation pipeline, human decisions and model cost for your workspace — read from MongoDB."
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
            <section aria-label="Key metrics" className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
              <Stat label="Total interviews" value={d.total} hint="All states" to="/interviews" icon={ListChecks} />
              <Stat label="In progress" value={(d.counts.in_progress ?? 0) + (d.counts.paused ?? 0)} hint="Answering now or paused" to="/interviews?status=in_progress" icon={PlayCircle} />
              <Stat label="Interrupted" value={d.counts.interrupted ?? 0} hint="Resumable — never restarted" to="/interviews?status=interrupted" icon={PauseCircle} />
              <Stat label="Evaluations queued" value={d.evaluationsQueued} hint="Waiting for the worker" to="/reliability" icon={FileClock} />
              <Stat label="Pending human decisions" value={d.pendingInbox} hint="Review Inbox" to="/inbox" icon={ClipboardCheck} />
              <Stat label="Avg model cost / interview" value={formatUsd(d.costs.avgCostPerInterviewUsd)} hint={d.costs.estimated ? 'Stub — projected at Groq prices' : 'Groq usage'} to="/costs" icon={CircleDollarSign} />
            </section>

            <div className="mt-6 grid gap-6 xl:grid-cols-3">
              <Card className="xl:col-span-2">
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
              <Card>
                <CardHeader>
                  <div>
                    <CardTitle>System status</CardTitle>
                    <CardDescription>Live health checks</CardDescription>
                  </div>
                </CardHeader>
                <CardContent>
                  <ul className="divide-y divide-border text-sm">
                    <li className="flex items-center gap-3 py-2.5">
                      <Database aria-hidden className="size-4 text-ink-muted" />
                      <span className="flex-1 text-ink">MongoDB</span>
                      <Badge tone={db.data?.status === 'ok' ? 'success' : 'danger'}>{db.data ? `${db.data.status} · ${db.data.pingMs ?? '—'} ms` : db.error ? 'unreachable' : '…'}</Badge>
                    </li>
                    <li className="flex items-center gap-3 py-2.5">
                      <CircleDollarSign aria-hidden className="size-4 text-ink-muted" />
                      <span className="flex-1 text-ink">LLM provider</span>
                      <Badge tone={llm.data?.ok ? (llm.data.provider === 'groq' ? 'success' : 'accent') : 'warning'}>{llm.data ? (llm.data.provider === 'groq' ? 'Groq' : 'Deterministic stub') : '…'}</Badge>
                    </li>
                    <li className="flex items-center gap-3 py-2.5">
                      <ServerCrash aria-hidden className="size-4 text-ink-muted" />
                      <span className="flex-1 text-ink">Outage circuit breaker</span>
                      <Badge tone={d.system.outageOpen ? 'danger' : 'success'}>{d.system.outageOpen ? 'OPEN' : 'closed'}</Badge>
                    </li>
                    <li className="flex items-center gap-3 py-2.5">
                      <FileClock aria-hidden className="size-4 text-ink-muted" />
                      <span className="flex-1 text-ink">Job queue</span>
                      <Badge tone={d.system.jobsFailed ? 'danger' : 'neutral'}>
                        {d.system.jobsPending} pending · {d.system.jobsFailed} failed
                      </Badge>
                    </li>
                  </ul>
                  <p className="mt-3 text-xs text-ink-muted">
                    Charges: {d.costs.charges} · revenue {d.costs.currency} {d.costs.revenue.toFixed(2)} · model cost {formatUsd(d.costs.totalUsd)}
                  </p>
                </CardContent>
              </Card>
            </div>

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
                          <Link to={`/interviews/${i.interviewId}`} className="flex items-center gap-4 px-5 py-3 hover:bg-surface-muted/60">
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
