import { Link } from 'react-router-dom'
import {
  CircleCheck,
  ClipboardCheck,
  Cpu,
  Database,
  FileClock,
  ListChecks,
  PauseCircle,
  PlayCircle,
  Server,
  type LucideIcon,
} from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge, type BadgeTone } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/misc'
import { CompletionChart } from '@/components/charts/CompletionChart'
import { DemoDataBadge, HumanDecisionStatement } from '@/components/feedback/Notices'
import { EventStatusBadge, InterviewStateBadge } from '@/components/feedback/StatusBadge'
import { demoCompletionSeries, demoInterviews } from '@/data/demo/interviews'
import { demoEvents } from '@/data/demo/events'
import { demoReviewTasks } from '@/data/demo/reviews'
import { DEMO_NOW } from '@/data/demo/clock'
import { env, primaryProvider } from '@/config/env'
import { providerLabel } from '@/config/labels'
import { formatRelative } from '@/utils/format'
import { StatCard } from './StatCard'

const count = (pred: (i: (typeof demoInterviews)[number]) => boolean) => demoInterviews.filter(pred).length

const stats = [
  { label: 'Total interviews', value: demoInterviews.length, hint: 'All states', to: '/interviews', icon: ListChecks },
  { label: 'In progress', value: count((i) => i.state === 'in_progress'), hint: 'Candidates answering now', to: '/interviews?state=in_progress', icon: PlayCircle },
  { label: 'Interrupted', value: count((i) => i.state === 'interrupted'), hint: 'Awaiting resume', to: '/interviews?state=interrupted', icon: PauseCircle },
  {
    label: 'Evaluations awaiting',
    value: count((i) => i.evaluationStatus === 'queued' || i.evaluationStatus === 'processing'),
    hint: 'Queued or processing',
    to: '/interviews?evaluation=pending',
    icon: FileClock,
  },
  {
    label: 'Pending human review',
    value: demoReviewTasks.filter((t) => t.status === 'pending' || t.status === 'in_review').length,
    hint: 'Open review tasks',
    to: '/inbox',
    icon: ClipboardCheck,
  },
] satisfies { label: string; value: number; hint: string; to: string; icon: LucideIcon }[]

const systems: { name: string; icon: LucideIcon; status: string; tone: BadgeTone; detail: string }[] = [
  { name: 'Frontend', icon: CircleCheck, status: 'Running', tone: 'success', detail: 'This application' },
  {
    name: 'AI provider',
    icon: Cpu,
    status: primaryProvider === 'mock' ? 'Mock mode' : `${providerLabel[primaryProvider]} (configured)`,
    tone: primaryProvider === 'mock' ? 'accent' : 'info',
    detail: `Chain: ${env.aiProviderChain.join(' → ')} · health in Settings`,
  },
  { name: 'Backend API', icon: Server, status: 'Not connected', tone: 'neutral', detail: 'Node.js service not yet built' },
  { name: 'Persistence', icon: Database, status: 'Local demo only', tone: 'warning', detail: 'Not durable, not crash-safe' },
]

export function OverviewPage() {
  const recentInterviews = [...demoInterviews].sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt)).slice(0, 6)
  const recentEvents = demoEvents.slice(0, 6)

  return (
    <>
      <PageHeader
        title="Overview"
        description="Interview activity, evaluation pipeline, and system health for this workspace."
        meta={<DemoDataBadge />}
        actions={
          <Button asChild>
            <Link to="/interview-room">
              <PlayCircle aria-hidden />
              Open interview room
            </Link>
          </Button>
        }
      />

      <section aria-label="Key metrics" className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        {stats.map((s) => (
          <StatCard key={s.label} {...s} />
        ))}
      </section>

      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader>
            <div>
              <CardTitle>Interview completion</CardTitle>
              <CardDescription>Completed vs interrupted per day, last 14 days · synthetic</CardDescription>
            </div>
          </CardHeader>
          <CardContent>
            <CompletionChart data={demoCompletionSeries} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div>
              <CardTitle>System status</CardTitle>
              <CardDescription>Configured components for this build</CardDescription>
            </div>
          </CardHeader>
          <CardContent>
            <ul className="divide-y divide-border">
              {systems.map(({ name, icon: Icon, status, tone, detail }) => (
                <li key={name} className="flex items-center gap-3 py-2.5">
                  <Icon aria-hidden className="size-4 text-ink-muted" />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-ink">{name}</p>
                    <p className="truncate text-xs text-ink-muted">{detail}</p>
                  </div>
                  <Badge tone={tone}>{status}</Badge>
                </li>
              ))}
            </ul>
            <Button asChild variant="link" size="sm" className="mt-2">
              <Link to="/settings">Configure providers</Link>
            </Button>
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
            <ul className="divide-y divide-border">
              {recentInterviews.map((i) => (
                <li key={i.id}>
                  <Link to={`/interviews/${i.id}`} className="flex items-center gap-4 px-5 py-3 hover:bg-surface-muted/60">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-ink">{i.candidateName}</p>
                      <p className="truncate text-xs text-ink-muted">
                        <span className="font-mono">{i.id}</span> · {i.role}
                      </p>
                    </div>
                    <div className="hidden w-24 sm:block">
                      <Progress value={i.answeredCount} max={i.totalQuestions} label={`${i.candidateName} progress`} />
                      <p className="mt-1 text-[11px] text-ink-muted tabular-nums">
                        {i.answeredCount}/{i.totalQuestions} answered
                      </p>
                    </div>
                    <InterviewStateBadge state={i.state} />
                  </Link>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div>
              <CardTitle>Recent reliability events</CardTitle>
              <CardDescription>Simulated events · not from a live system</CardDescription>
            </div>
            <Button asChild variant="link" size="sm">
              <Link to="/reliability">View timeline</Link>
            </Button>
          </CardHeader>
          <CardContent className="px-0 pb-2">
            <ul className="divide-y divide-border">
              {recentEvents.map((e) => (
                <li key={e.id}>
                  <Link to={`/reliability?event=${e.id}`} className="flex items-center gap-4 px-5 py-3 hover:bg-surface-muted/60">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-mono text-xs text-ink">{e.type}</p>
                      <p className="truncate text-xs text-ink-muted">
                        {e.interviewId} · {formatRelative(e.timestamp, DEMO_NOW)}
                      </p>
                    </div>
                    <EventStatusBadge status={e.status} />
                  </Link>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </div>

      <HumanDecisionStatement className="mt-6" />
    </>
  )
}
