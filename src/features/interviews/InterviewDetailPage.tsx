import type { ReactNode } from 'react'
import { Link, useParams } from 'react-router-dom'
import { CheckCircle2, Circle, FileBarChart2, FileQuestion, History } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/misc'
import { EmptyState } from '@/components/feedback/EmptyState'
import { DemoDataBadge, Notice } from '@/components/feedback/Notices'
import { EvaluationStatusBadge, EventStatusBadge, InterviewStateBadge } from '@/components/feedback/StatusBadge'
import { billingStatusLabel, competencyLabel, questionTypeLabel } from '@/config/labels'
import { demoInterviews } from '@/data/demo/interviews'
import { questionSets } from '@/data/demo/questionSets'
import { demoEvents } from '@/data/demo/events'
import { demoReports } from '@/data/demo/evaluations'
import { formatDateTime } from '@/utils/format'

export function InterviewDetailPage() {
  const { interviewId } = useParams()
  const interview = demoInterviews.find((i) => i.id === interviewId)

  if (!interview) {
    return (
      <Card>
        <EmptyState
          icon={FileQuestion}
          title="Interview not found"
          description={`No interview with ID “${interviewId}” exists in this workspace.`}
          action={
            <Button asChild variant="secondary">
              <Link to="/interviews">Back to interviews</Link>
            </Button>
          }
        />
      </Card>
    )
  }

  const set = questionSets.find((s) => s.id === interview.questionSetId)
  const events = demoEvents.filter((e) => e.interviewId === interview.id)
  const report = demoReports.find((r) => r.interviewId === interview.id)

  const facts: [string, ReactNode][] = [
    ['Candidate reference', <span className="font-mono">{interview.candidateRef}</span>],
    ['Role', interview.role],
    ['Question set', set ? `${set.name} · v${set.version}` : interview.questionSetId],
    ['Started', interview.startedAt ? formatDateTime(interview.startedAt) : 'Not started'],
    ['Last activity', formatDateTime(interview.lastActivityAt)],
  ]

  return (
    <>
      <PageHeader
        title={interview.candidateName}
        description={`${interview.id} · ${interview.role}`}
        meta={
          <>
            <InterviewStateBadge state={interview.state} />
            <DemoDataBadge />
          </>
        }
        breadcrumbs={[
          { label: 'Interviews', to: '/interviews' },
          { label: interview.id },
        ]}
        actions={
          report && (
            <Button asChild variant="secondary">
              <Link to={`/reports/${report.id}`}>
                <FileBarChart2 aria-hidden />
                View evaluation report
              </Link>
            </Button>
          )
        }
      />

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Configured questions</CardTitle>
                <CardDescription>
                  {interview.answeredCount} of {interview.totalQuestions} answered
                </CardDescription>
              </div>
            </CardHeader>
            <CardContent>
              <Notice tone="info" title="Answer text is not available in demo mode" className="mb-4">
                Answer records are stored by the backend. This view shows which configured questions have an
                accepted answer, based on synthetic progress data. Billing status is computed by the backend
                (one completed interview per candidate; platform failures are not billed) and only displayed here.
              </Notice>
              <ol className="space-y-2">
                {set?.questions.slice(0, interview.totalQuestions).map((q) => {
                  const answered = q.order <= interview.answeredCount
                  return (
                    <li key={q.id} className="flex gap-3 rounded-md border border-border p-3">
                      {answered ? (
                        <CheckCircle2 aria-label="Answered" className="mt-0.5 size-4 shrink-0 text-success" />
                      ) : (
                        <Circle aria-label="Not answered" className="mt-0.5 size-4 shrink-0 text-ink-muted" />
                      )}
                      <div className="min-w-0">
                        <p className="text-sm text-ink">
                          <span className="mr-1 font-medium text-ink-muted">Q{q.order}.</span>
                          {q.prompt}
                        </p>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          <Badge tone="primary">{competencyLabel[q.competency]}</Badge>
                          <Badge>{questionTypeLabel[q.type]}</Badge>
                        </div>
                      </div>
                    </li>
                  )
                })}
              </ol>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Summary</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <Progress value={interview.answeredCount} max={interview.totalQuestions} label="Interview progress" />
                <p className="mt-1.5 text-xs text-ink-muted tabular-nums">
                  Question {Math.min(interview.answeredCount + 1, interview.totalQuestions)} of {interview.totalQuestions}
                </p>
              </div>
              <dl className="space-y-2.5 text-sm">
                {facts.map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-4">
                    <dt className="text-ink-muted">{k}</dt>
                    <dd className="text-right text-ink">{v}</dd>
                  </div>
                ))}
                <div className="flex items-center justify-between gap-4">
                  <dt className="text-ink-muted">Evaluation</dt>
                  <dd>
                    <EvaluationStatusBadge status={interview.evaluationStatus} />
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-4">
                  <dt className="text-ink-muted">Billing</dt>
                  <dd className="text-right">
                    <Badge tone={interview.billingStatus === 'billable' ? 'primary' : 'neutral'}>{billingStatusLabel[interview.billingStatus]}</Badge>
                  </dd>
                </div>
              </dl>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div>
                <CardTitle>Event history</CardTitle>
                <CardDescription>Synthetic reliability events</CardDescription>
              </div>
            </CardHeader>
            <CardContent>
              {events.length === 0 ? (
                <EmptyState icon={History} title="No events recorded" className="py-6" />
              ) : (
                <ol className="space-y-3 border-l border-border pl-4">
                  {events.map((e) => (
                    <li key={e.id} className="relative">
                      <span aria-hidden className="absolute top-1.5 -left-[21px] size-2.5 rounded-full border-2 border-surface bg-primary" />
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs text-ink">{e.type}</span>
                        <EventStatusBadge status={e.status} />
                      </div>
                      <p className="mt-0.5 text-xs text-ink-muted">{formatDateTime(e.timestamp)}</p>
                    </li>
                  ))}
                </ol>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  )
}
