import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { CalendarClock, ClipboardCheck, FileBarChart2, Gavel, Inbox } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/misc'
import { EmptyState } from '@/components/feedback/EmptyState'
import { DemoDataBadge, HumanDecisionStatement, Notice } from '@/components/feedback/Notices'
import { ReviewTaskBadge } from '@/components/feedback/StatusBadge'
import { reviewDecisionLabel } from '@/config/labels'
import { demoReviewTasks } from '@/data/demo/reviews'
import { DEMO_NOW } from '@/data/demo/clock'
import type { ReviewDecision, ReviewTask } from '@/types/domain'
import { cn } from '@/utils/cn'
import { formatDateTime } from '@/utils/format'
import { DecisionDialog } from './DecisionDialog'

type View = 'open' | 'closed' | 'all'

const isOpen = (t: ReviewTask) => t.status === 'pending' || t.status === 'in_review'

function dueLabel(t: ReviewTask) {
  const hours = Math.round((new Date(t.dueAt).getTime() - DEMO_NOW.getTime()) / 3_600_000)
  if (!isOpen(t)) return formatDateTime(t.dueAt)
  if (hours < 0) return 'Overdue'
  return hours === 0 ? 'Due within the hour' : `Due in ${hours}h`
}

export function InboxPage() {
  const [tasks, setTasks] = useState(demoReviewTasks)
  const [params, setParams] = useSearchParams()
  const [view, setView] = useState<View>('open')
  const [deciding, setDeciding] = useState(false)

  const visible = tasks.filter((t) => (view === 'all' ? true : view === 'open' ? isOpen(t) : !isOpen(t)))
  const selected = tasks.find((t) => t.id === params.get('task')) ?? visible[0]

  const select = (id: string) => setParams({ task: id }, { replace: true })

  const recordDecision = (decision: ReviewDecision) => {
    if (!selected) return
    setTasks((all) =>
      all.map((t) =>
        t.id === selected.id
          ? {
              ...t,
              status: 'resolved',
              decision,
              version: t.version + 1,
              history: [...t.history, { at: DEMO_NOW.toISOString(), actor: 'Sam Patel', action: `Decision recorded: ${reviewDecisionLabel[decision]} (simulated)` }],
            }
          : t,
      ),
    )
    setDeciding(false)
    toast.success('Decision recorded (simulated)', { description: 'Held in this tab only. Not sent to a backend.' })
  }

  return (
    <>
      <PageHeader
        title="Review Inbox"
        description="Evaluation reports that need a human decision. Inspect the evidence, then record a decision."
        meta={<DemoDataBadge />}
        breadcrumbs={[{ label: 'Overview', to: '/' }, { label: 'Review Inbox' }]}
      />

      <div className="grid gap-6 lg:grid-cols-[360px_minmax(0,1fr)]">
        <Card className="flex flex-col">
          <div className="border-b border-border p-3">
            <Tabs value={view} onValueChange={(v) => setView(v as View)}>
              <TabsList className="w-full" aria-label="Filter tasks">
                <TabsTrigger value="open" className="flex-1">
                  Open ({tasks.filter(isOpen).length})
                </TabsTrigger>
                <TabsTrigger value="closed" className="flex-1">
                  Closed
                </TabsTrigger>
                <TabsTrigger value="all" className="flex-1">
                  All
                </TabsTrigger>
              </TabsList>
            </Tabs>
          </div>
          {visible.length === 0 ? (
            <EmptyState icon={Inbox} title="Nothing here" description="No review tasks match this view." />
          ) : (
            <ul className="divide-y divide-border" aria-label="Review tasks">
              {visible.map((t) => (
                <li key={t.id}>
                  <button
                    type="button"
                    onClick={() => select(t.id)}
                    aria-current={selected?.id === t.id ? 'true' : undefined}
                    className={cn(
                      'w-full px-4 py-3 text-left transition-colors hover:bg-surface-muted/60',
                      selected?.id === t.id && 'bg-primary-soft/60 hover:bg-primary-soft/60',
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-medium text-ink">{t.candidateName}</span>
                      <ReviewTaskBadge status={t.status} />
                    </div>
                    <p className="mt-0.5 truncate text-xs text-ink-secondary">{t.reason}</p>
                    <p className="mt-1 flex items-center gap-1 text-[11px] text-ink-muted">
                      <CalendarClock aria-hidden className="size-3" />
                      {dueLabel(t)} · <span className="font-mono">{t.id}</span>
                    </p>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {selected ? (
          <div className="space-y-4">
            <Card>
              <CardHeader>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <CardTitle className="text-base">{selected.candidateName}</CardTitle>
                    <ReviewTaskBadge status={selected.status} />
                  </div>
                  <p className="mt-1 text-xs text-ink-muted">
                    <span className="font-mono">{selected.id}</span> · {selected.role} · Interview{' '}
                    <Link to={`/interviews/${selected.interviewId}`} className="font-mono text-primary hover:underline">
                      {selected.interviewId}
                    </Link>
                  </p>
                </div>
                <div className="flex shrink-0 gap-2">
                  <Button asChild variant="secondary" size="sm">
                    <Link to={`/reports/${selected.reportId}`}>
                      <FileBarChart2 aria-hidden />
                      Evidence
                    </Link>
                  </Button>
                  <Button size="sm" disabled={!isOpen(selected)} onClick={() => setDeciding(true)}>
                    <Gavel aria-hidden />
                    Decide
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="rounded-md bg-surface-muted p-3">
                    <p className="text-[11px] text-ink-muted">Reason</p>
                    <p className="text-sm font-medium text-ink">{selected.reason}</p>
                  </div>
                  <div className="rounded-md bg-surface-muted p-3">
                    <p className="text-[11px] text-ink-muted">Deadline</p>
                    <p className="text-sm font-medium text-ink">{dueLabel(selected)}</p>
                  </div>
                  <div className="rounded-md bg-surface-muted p-3">
                    <p className="text-[11px] text-ink-muted">Assignee</p>
                    <p className="text-sm font-medium text-ink">{selected.assignee ?? 'Unassigned'}</p>
                  </div>
                </div>
                <div>
                  <p className="mb-1 text-xs font-medium text-ink-secondary">Report summary</p>
                  <p className="text-sm text-ink-secondary">{selected.summary}</p>
                </div>
                {selected.decision && (
                  <Badge tone="primary">
                    <ClipboardCheck aria-hidden />
                    Decision: {reviewDecisionLabel[selected.decision]}
                  </Badge>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Resolution history</CardTitle>
              </CardHeader>
              <CardContent>
                <ol className="space-y-3 border-l border-border pl-4">
                  {selected.history.map((h) => (
                    <li key={`${h.at}-${h.action}`} className="relative">
                      <span aria-hidden className="absolute top-1.5 -left-[21px] size-2.5 rounded-full border-2 border-surface bg-primary" />
                      <p className="text-sm text-ink">{h.action}</p>
                      <p className="text-xs text-ink-muted">
                        {h.actor} · {formatDateTime(h.at)}
                      </p>
                    </li>
                  ))}
                </ol>
              </CardContent>
            </Card>

            <Notice tone="warning" title="Exactly-once decisions are not verified in frontend mode">
              The future backend will reject stale decisions with a conflict (HTTP 409) using the task version. This
              screen will then show the conflict and refresh the task.
            </Notice>
            <HumanDecisionStatement />

            <DecisionDialog task={selected} open={deciding} onOpenChange={setDeciding} onSubmit={recordDecision} />
          </div>
        ) : (
          <Card>
            <EmptyState icon={Inbox} title="Select a review task" description="Choose a task to inspect its evidence." />
          </Card>
        )}
      </div>
    </>
  )
}
