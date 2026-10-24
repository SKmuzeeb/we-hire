import { useNavigate } from 'react-router-dom'
import { ShieldAlert } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Card } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { DemoDataBadge, HumanDecisionStatement, Notice } from '@/components/feedback/Notices'
import { EvaluationStatusBadge, HumanReviewBadge } from '@/components/feedback/StatusBadge'
import { demoReports } from '@/data/demo/evaluations'
import { formatDateTime } from '@/utils/format'

export function ReportsPage() {
  const navigate = useNavigate()
  return (
    <>
      <PageHeader
        title="Evaluation Reports"
        description="Per-answer evidence, classifications, and integrity flags produced by the evaluator, with rubric and evaluator versions."
        meta={<DemoDataBadge />}
        breadcrumbs={[{ label: 'Overview', to: '/' }, { label: 'Evaluation Reports' }]}
      />

      <Notice tone="accent" title="Sample evaluation records" className="mb-4">
        These reports are hand-written fixtures for interface development. They were not produced by an AI evaluator.
      </Notice>

      <Card>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Report</TableHead>
              <TableHead>Candidate</TableHead>
              <TableHead className="hidden md:table-cell">Rubric</TableHead>
              <TableHead>Evaluation</TableHead>
              <TableHead>Human review</TableHead>
              <TableHead className="hidden lg:table-cell">Flags</TableHead>
              <TableHead className="hidden sm:table-cell">Generated</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {demoReports.map((r) => {
              const flags = r.answers.reduce((n, a) => n + a.integrityFlags.length, 0)
              return (
                <TableRow
                  key={r.id}
                  tabIndex={0}
                  className="cursor-pointer focus-visible:bg-surface-muted"
                  onClick={() => navigate(`/reports/${r.id}`)}
                  onKeyDown={(e) => e.key === 'Enter' && navigate(`/reports/${r.id}`)}
                  aria-label={`Open report ${r.id} for ${r.candidateName}`}
                >
                  <TableCell className="font-mono text-xs text-ink">{r.id}</TableCell>
                  <TableCell>
                    <p className="font-medium text-ink">{r.candidateName}</p>
                    <p className="font-mono text-[11px] text-ink-muted">{r.interviewId}</p>
                  </TableCell>
                  <TableCell className="hidden font-mono text-xs md:table-cell">{r.rubricVersion}</TableCell>
                  <TableCell>
                    <EvaluationStatusBadge status={r.status} />
                  </TableCell>
                  <TableCell>
                    <HumanReviewBadge status={r.humanReviewStatus} />
                  </TableCell>
                  <TableCell className="hidden lg:table-cell">
                    {flags > 0 ? (
                      <Badge tone="danger">
                        <ShieldAlert aria-hidden />
                        {flags} flag{flags > 1 ? 's' : ''}
                      </Badge>
                    ) : (
                      <span className="text-xs text-ink-muted">None</span>
                    )}
                  </TableCell>
                  <TableCell className="hidden text-xs sm:table-cell">
                    {r.generatedAt ? formatDateTime(r.generatedAt) : '—'}
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </Card>

      <HumanDecisionStatement className="mt-6" />
    </>
  )
}
