import { Link, useNavigate } from 'react-router-dom'
import { ChevronLeft, ChevronRight, Eye, SearchX, Search, X } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input, Select } from '@/components/ui/input'
import { Progress } from '@/components/ui/misc'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { EmptyState } from '@/components/feedback/EmptyState'
import { DemoDataBadge } from '@/components/feedback/Notices'
import { EvaluationStatusBadge, InterviewStateBadge } from '@/components/feedback/StatusBadge'
import { interviewStateLabel } from '@/config/labels'
import { demoInterviews } from '@/data/demo/interviews'
import { DEMO_NOW } from '@/data/demo/clock'
import { formatRelative } from '@/utils/format'
import type { InterviewState } from '@/types/domain'
import { useInterviewFilters } from './useInterviewFilters'

const roles = [...new Set(demoInterviews.map((i) => i.role))]
const states = Object.keys(interviewStateLabel) as InterviewState[]

export function InterviewsPage() {
  const f = useInterviewFilters(demoInterviews)
  const navigate = useNavigate()

  return (
    <>
      <PageHeader
        title="Interviews"
        description="Every interview session in this workspace, its progress, and evaluation status."
        meta={<DemoDataBadge />}
        breadcrumbs={[{ label: 'Overview', to: '/' }, { label: 'Interviews' }]}
      />

      <Card>
        <div className="flex flex-col gap-3 border-b border-border p-4 lg:flex-row lg:items-end">
          <div className="relative flex-1">
            <label htmlFor="interview-search" className="sr-only">
              Search interviews
            </label>
            <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-muted" />
            <Input
              id="interview-search"
              placeholder="Search by interview ID, candidate, or reference"
              className="pl-9"
              value={f.query}
              onChange={(e) => f.update('q', e.target.value)}
            />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 lg:w-auto">
            <Select aria-label="Filter by state" value={f.state} onChange={(e) => f.update('state', e.target.value)}>
              <option value="all">All states</option>
              {states.map((s) => (
                <option key={s} value={s}>
                  {interviewStateLabel[s]}
                </option>
              ))}
            </Select>
            <Select aria-label="Filter by evaluation status" value={f.evaluation} onChange={(e) => f.update('evaluation', e.target.value)}>
              <option value="all">All evaluations</option>
              <option value="pending">Awaiting processing</option>
              <option value="completed">Completed</option>
              <option value="failed">Failed</option>
              <option value="not_started">Not started</option>
            </Select>
            <Select aria-label="Filter by role" value={f.role} onChange={(e) => f.update('role', e.target.value)}>
              <option value="all">All roles</option>
              {roles.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </Select>
          </div>
          {f.hasFilters && (
            <Button variant="ghost" onClick={f.clear}>
              <X aria-hidden />
              Clear
            </Button>
          )}
        </div>

        {f.rows.length === 0 ? (
          <EmptyState
            icon={SearchX}
            title="No interviews match these filters"
            description="Try a different search term or clear the filters."
            action={
              <Button variant="secondary" onClick={f.clear}>
                Clear filters
              </Button>
            }
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Interview</TableHead>
                <TableHead>Candidate</TableHead>
                <TableHead className="hidden md:table-cell">Role</TableHead>
                <TableHead>Progress</TableHead>
                <TableHead>State</TableHead>
                <TableHead className="hidden lg:table-cell">Evaluation</TableHead>
                <TableHead className="hidden sm:table-cell">Last activity</TableHead>
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {f.rows.map((i) => (
                <TableRow key={i.id} className="cursor-pointer" onClick={() => navigate(`/interviews/${i.id}`)}>
                  <TableCell className="font-mono text-xs text-ink">{i.id}</TableCell>
                  <TableCell>
                    <p className="font-medium text-ink">{i.candidateName}</p>
                    <p className="font-mono text-[11px] text-ink-muted">{i.candidateRef}</p>
                  </TableCell>
                  <TableCell className="hidden md:table-cell">{i.role}</TableCell>
                  <TableCell className="min-w-28">
                    <Progress value={i.answeredCount} max={i.totalQuestions} label={`${i.id} progress`} />
                    <p className="mt-1 text-[11px] tabular-nums">
                      {i.answeredCount} of {i.totalQuestions}
                    </p>
                  </TableCell>
                  <TableCell>
                    <InterviewStateBadge state={i.state} />
                  </TableCell>
                  <TableCell className="hidden lg:table-cell">
                    <EvaluationStatusBadge status={i.evaluationStatus} />
                  </TableCell>
                  <TableCell className="hidden text-xs whitespace-nowrap sm:table-cell">
                    {formatRelative(i.lastActivityAt, DEMO_NOW)}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button asChild variant="ghost" size="sm" onClick={(e) => e.stopPropagation()}>
                      <Link to={`/interviews/${i.id}`} aria-label={`View ${i.id}`}>
                        <Eye aria-hidden />
                        <span className="hidden xl:inline">View</span>
                      </Link>
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}

        <div className="flex items-center justify-between border-t border-border px-4 py-3 text-xs text-ink-muted">
          <span>
            {f.total} interview{f.total === 1 ? '' : 's'}
          </span>
          <div className="flex items-center gap-2">
            <span className="tabular-nums">
              Page {f.page} of {f.pageCount}
            </span>
            <Button
              variant="secondary"
              size="icon"
              className="size-8"
              aria-label="Previous page"
              disabled={f.page <= 1}
              onClick={() => f.update('page', String(f.page - 1))}
            >
              <ChevronLeft aria-hidden />
            </Button>
            <Button
              variant="secondary"
              size="icon"
              className="size-8"
              aria-label="Next page"
              disabled={f.page >= f.pageCount}
              onClick={() => f.update('page', String(f.page + 1))}
            >
              <ChevronRight aria-hidden />
            </Button>
          </div>
        </div>
      </Card>
    </>
  )
}
