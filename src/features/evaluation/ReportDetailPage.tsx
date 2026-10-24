import type { ReactNode } from 'react'
import { Link, useParams } from 'react-router-dom'
import { FileQuestion, Hourglass, RefreshCw, XCircle } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Tooltip } from '@/components/ui/misc'
import { EmptyState } from '@/components/feedback/EmptyState'
import { DemoDataBadge, HumanDecisionStatement, Notice } from '@/components/feedback/Notices'
import { EvaluationStatusBadge, HumanReviewBadge } from '@/components/feedback/StatusBadge'
import { demoReports } from '@/data/demo/evaluations'
import { questionSets } from '@/data/demo/questionSets'
import { formatDateTime } from '@/utils/format'
import { AnswerEvaluationCard } from './AnswerEvaluationCard'

const allQuestions = questionSets[0]!.questions

export function ReportDetailPage() {
  const { reportId } = useParams()
  const report = demoReports.find((r) => r.id === reportId)

  if (!report) {
    return (
      <Card>
        <EmptyState
          icon={FileQuestion}
          title="Report not found"
          description={`No evaluation report with ID “${reportId}”.`}
          action={
            <Button asChild variant="secondary">
              <Link to="/reports">Back to reports</Link>
            </Button>
          }
        />
      </Card>
    )
  }

  const facts: [string, ReactNode][] = [
    ['Interview', <Link className="font-mono text-primary hover:underline" to={`/interviews/${report.interviewId}`}>{report.interviewId}</Link>],
    ['Rubric version', <span className="font-mono">{report.rubricVersion}</span>],
    ['Evaluator version', <span className="font-mono">{report.evaluatorVersion}</span>],
    ['Generated', report.generatedAt ? formatDateTime(report.generatedAt) : '—'],
    ['Evaluation', <EvaluationStatusBadge status={report.status} />],
    ['Human review', <HumanReviewBadge status={report.humanReviewStatus} />],
  ]

  return (
    <>
      <PageHeader
        title={`${report.candidateName} · ${report.id}`}
        description={report.role}
        meta={<DemoDataBadge />}
        breadcrumbs={[{ label: 'Evaluation Reports', to: '/reports' }, { label: report.id }]}
        actions={
          <Tooltip content="Re-scoring needs the backend evaluation API. The demo adapter does not support it.">
            <span tabIndex={0}>
              <Button variant="secondary" disabled>
                <RefreshCw aria-hidden />
                Re-score (unavailable)
              </Button>
            </span>
          </Tooltip>
        }
      />

      <HumanDecisionStatement className="mb-6" />

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>Summary</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-ink-secondary">{report.summary}</p>
            </CardContent>
          </Card>

          {report.status === 'failed' && (
            <Card>
              <EmptyState icon={XCircle} title="Evaluation failed" description="No answer evaluations were produced. Re-scoring will be available once the backend is connected." />
            </Card>
          )}
          {(report.status === 'processing' || report.status === 'queued') && (
            <Card>
              <EmptyState icon={Hourglass} title="Evaluation in progress" description="Answer evaluations will appear here when the evaluator finishes." />
            </Card>
          )}
          {report.answers.map((a) => (
            <AnswerEvaluationCard key={a.questionId} evaluation={a} question={allQuestions.find((q) => q.id === a.questionId)} />
          ))}
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Report details</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="space-y-3 text-sm">
                {facts.map(([k, v]) => (
                  <div key={k} className="flex items-center justify-between gap-4">
                    <dt className="text-ink-muted">{k}</dt>
                    <dd className="text-right text-ink">{v}</dd>
                  </div>
                ))}
              </dl>
            </CardContent>
          </Card>
          <Notice tone="accent" title="Sample record">
            Scores on this page were written by hand for UI development. They are not AI-generated.
          </Notice>
        </div>
      </div>
    </>
  )
}
