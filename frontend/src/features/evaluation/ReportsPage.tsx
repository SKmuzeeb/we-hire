import { Link } from 'react-router-dom'
import { Eye, FileBarChart2, ShieldAlert } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Card } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Paginated } from '@/components/ui/pagination'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { EmptyState } from '@/components/feedback/EmptyState'
import { HumanDecisionStatement } from '@/components/feedback/Notices'
import { QueryState } from '@/components/feedback/QueryState'
import { BandBadge } from '@/components/feedback/StatusBadge'
import { useServices } from '@/app/providers/ServicesContext'
import { useAsync } from '@/hooks/useAsync'
import { formatDateTime } from '@/utils/format'
import { FitProgress } from './FitProgress'

export function ReportsPage() {
  const { api } = useServices()
  const reports = useAsync(() => api.reports(), [], { pollMs: 20_000 })
  return (
    <>
      <PageHeader title="Evaluation Reports" description="Fit reports: per-question labels, scores and evidence, aggregated by competency. Every report is pending human review." breadcrumbs={[{ label: 'Overview', to: '/' }, { label: 'Evaluation Reports' }]} />
      <Card>
        <QueryState state={reports}>
          {(list) =>
            list.length === 0 ? (
              <EmptyState icon={FileBarChart2} title="No reports yet" description="A report is generated when an interview ends (completed, withdrawn or expired). Interrupted interviews wait up to 48 hours for the candidate to continue." />
            ) : (
              <Paginated items={list} noun="reports">
                {(rows) => (
                  <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Interview</TableHead>
                    <TableHead>Band</TableHead>
                    <TableHead>Overall fit</TableHead>
                    <TableHead className="hidden md:table-cell">Scoring coverage</TableHead>
                    <TableHead className="hidden lg:table-cell">Flags</TableHead>
                    <TableHead className="hidden lg:table-cell">Model / rubric</TableHead>
                    <TableHead className="hidden sm:table-cell">Generated</TableHead>
                    <TableHead className="w-16 text-right">View</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((r) => (
                    <TableRow key={r.interviewId}>
                      <TableCell className="font-mono text-xs text-ink">{r.interviewId}</TableCell>
                      <TableCell>
                        <BandBadge band={r.band} />
                      </TableCell>
                      <TableCell>
                        <div className="min-w-24 space-y-1.5">
                          <span className="text-sm tabular-nums">{r.overall === null ? 'Not scored' : `${r.overall}%`}</span>
                          {r.overall !== null && <FitProgress value={r.overall} label={`Fit score for ${r.interviewId}`} />}
                        </div>
                      </TableCell>
                      <TableCell className="hidden md:table-cell">
                        <div className="min-w-20 space-y-1.5">
                          <span className="text-sm tabular-nums">{Math.round(r.coverage * 100)}%</span>
                          <FitProgress value={r.coverage * 100} kind="coverage" label={`Scoring coverage for ${r.interviewId}`} />
                        </div>
                      </TableCell>
                      <TableCell className="hidden lg:table-cell">
                        {r.integrityFlagCount ? (
                          <Badge tone="danger">
                            <ShieldAlert aria-hidden />
                            {r.integrityFlagCount}
                          </Badge>
                        ) : (
                          <span className="text-xs text-ink-muted">None</span>
                        )}
                      </TableCell>
                      <TableCell className="hidden font-mono text-[11px] lg:table-cell">
                        {r.modelId}
                        <br />
                        {r.rubricVersion}
                      </TableCell>
                      <TableCell className="hidden text-xs sm:table-cell">{formatDateTime(r.createdAt)}</TableCell>
                      <TableCell className="text-right">
                        <Button asChild variant="ghost" size="icon">
                          <Link to={`/reports/${encodeURIComponent(r.interviewId)}`} aria-label={`View report ${r.interviewId}`}>
                            <Eye aria-hidden />
                          </Link>
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
                  </Table>
                )}
              </Paginated>
            )
          }
        </QueryState>
      </Card>
      <HumanDecisionStatement className="mt-6" />
    </>
  )
}
