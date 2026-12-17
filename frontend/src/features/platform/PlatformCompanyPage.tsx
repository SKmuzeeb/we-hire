import { useState } from 'react'
import { useParams } from 'react-router-dom'
import { CalendarClock, Gift, Mail, Receipt } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge, type BadgeTone } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Select } from '@/components/ui/input'
import { PAGE_SIZE, Pagination } from '@/components/ui/pagination'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { EmptyState } from '@/components/feedback/EmptyState'
import { QueryState } from '@/components/feedback/QueryState'
import { InterviewStatusBadge } from '@/components/feedback/StatusBadge'
import { useServices } from '@/app/providers/ServicesContext'
import { useAsync } from '@/hooks/useAsync'
import type { InterviewStatus, PlatformCompany, PlatformCompanyInterviews } from '@/api/types'
import { formatDateTime, formatRelative, formatUsd } from '@/utils/format'
import { GrantCreditsDialog } from './GrantCreditsDialog'
import { CustomPlanCard } from './CustomPlanCard'
import { HealthBadge, inr, plansText } from './PlatformOverviewPage'

const STATUS_FILTERS: { value: InterviewStatus | ''; label: string }[] = [
  { value: '', label: 'All' },
  { value: 'scheduled', label: 'Scheduled' },
  { value: 'in_progress', label: 'In progress' },
  { value: 'interrupted', label: 'Interrupted' },
  { value: 'completed', label: 'Completed' },
  { value: 'decided', label: 'Decided' },
  { value: 'withdrawn', label: 'Withdrawn' },
  { value: 'expired', label: 'Expired' },
  { value: 'platform_failed', label: 'Platform failed' },
]

/** One company, as the product admin sees it: health, plans and payments, free credits, and its interview schedule. No candidate identity or answers. */
export function PlatformCompanyPage() {
  const { tenantId = '' } = useParams()
  const { api } = useServices()
  const [status, setStatus] = useState<InterviewStatus | ''>('')
  const [page, setPage] = useState(1)
  const [granting, setGranting] = useState(false)
  const view = useAsync(() => api.platformCompany(tenantId, { status: status || undefined, page, pageSize: PAGE_SIZE }), [tenantId, status, page])
  const overview = useAsync(() => api.platformOverview(), [tenantId])
  const summary = overview.data?.companies.find((c) => c.tenantId === tenantId)
  const reload = () => {
    void view.reload(true)
    void overview.reload(true)
  }

  return (
    <QueryState state={view} rows={8}>
      {(v) => (
        <>
          <PageHeader
            title={v.company.name}
            description={summary?.owner ? `${summary.owner.name} · ${summary.owner.email}` : v.company.tenantId}
            breadcrumbs={[{ label: 'Companies', to: '/platform' }, { label: v.company.name }]}
            actions={
              <Button onClick={() => setGranting(true)} disabled={!summary}>
                <Gift aria-hidden /> Give free credits
              </Button>
            }
          />
          {summary && <Summary c={summary} />}
          <div className="grid gap-6 xl:grid-cols-3">
            <Card className="xl:col-span-2">
              <CardHeader>
                <div>
                  <CardTitle>Interview schedule</CardTitle>
                  <CardDescription>{v.total} interview(s). Candidate identity and answers are not shown to the product admin.</CardDescription>
                </div>
                <Select
                  aria-label="Filter by status"
                  className="w-44"
                  value={status}
                  onChange={(e) => {
                    setStatus(e.target.value as InterviewStatus | '')
                    setPage(1)
                  }}
                >
                  {STATUS_FILTERS.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.label}
                    </option>
                  ))}
                </Select>
              </CardHeader>
              <CardContent className="px-0">
                {v.items.length === 0 ? (
                  <EmptyState icon={CalendarClock} title="No interviews" description={status ? 'None with this status.' : 'This company has not scheduled any interviews yet.'} />
                ) : (
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Interview</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead className="text-right">Answered</TableHead>
                          <TableHead className="hidden text-right md:table-cell">Drops</TableHead>
                          <TableHead className="text-right">Model cost</TableHead>
                          <TableHead className="hidden lg:table-cell">Scheduled</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {v.items.map((i) => (
                          <TableRow key={i.interviewId}>
                            <TableCell>
                              <p className="text-sm text-ink">{i.title}</p>
                              <p className="font-mono text-[11px] text-ink-muted">{i.interviewId}</p>
                            </TableCell>
                            <TableCell>
                              <InterviewStatusBadge status={i.status} />
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              {i.answered}/{i.total}
                            </TableCell>
                            <TableCell className="hidden text-right tabular-nums md:table-cell">{i.interruptionCount}</TableCell>
                            <TableCell className="text-right tabular-nums">{formatUsd(i.modelCostUsd, 5)}</TableCell>
                            <TableCell className="hidden text-xs text-ink-muted lg:table-cell">{formatDateTime(i.createdAt)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
                <Pagination page={page} pageSize={v.pageSize} total={v.total} noun="interviews" onPageChange={setPage} />
              </CardContent>
            </Card>
            <div className="space-y-6">
              <CustomPlanCard tenantId={tenantId} />
              <PlansCard purchases={v.purchases} grants={v.grants} onGive={() => setGranting(true)} />
            </div>
          </div>
          <GrantCreditsDialog company={summary ? { tenantId, name: summary.name, credits: summary.credits } : null} open={granting} onOpenChange={setGranting} onGranted={reload} />
        </>
      )}
    </QueryState>
  )
}

function Summary({ c }: { c: PlatformCompany }) {
  return (
    <div className="mb-6 space-y-3">
      <Card className="flex flex-wrap items-center gap-x-6 gap-y-2 p-4">
        <HealthBadge health={c.health} />
        {c.health.reasons.length ? (
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-ink-secondary">
            {c.health.reasons.map((r) => (
              <li key={r}>• {r}</li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-ink-secondary">Active, has credits and interviews are running fine.</p>
        )}
        <p className="flex items-center gap-1.5 text-xs text-ink-muted sm:ml-auto">
          <Mail aria-hidden className="size-3.5" /> {c.owner?.email ?? 'no admin'} · joined {formatDateTime(c.registeredAt)} · last active {c.lastSeenAt ? formatRelative(c.lastSeenAt) : 'never'}
        </p>
      </Card>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {(
          [
            ['Paid', c.purchasesPaid ? inr(c.revenue) : 'Not yet', c.purchasesPaid ? plansText(c.plansBought) : 'no plan bought'],
            ['Credits left', String(c.credits), c.freeCredits ? `${c.freeCredits} given free` : 'none given free'],
            ['Interviews', String(c.interviews.total), `${c.interviews.finished} done · ${c.interviews.open} open · ${c.interviews.interrupted} interrupted`],
            ['Resumes screened', String(c.resumesScreened), 'ATS + job fit'],
            ['Team', String(c.teamSize), c.lastLoginAt ? `last sign-in ${formatRelative(c.lastLoginAt)}` : 'never signed in'],
          ] as [string, string, string][]
        ).map(([k, val, sub]) => (
          <Card key={k} className="p-4">
            <p className="text-xs font-medium text-ink-secondary">{k}</p>
            <p className="mt-2 text-xl font-semibold text-ink tabular-nums">{val}</p>
            <p className="mt-0.5 text-xs text-ink-muted">{sub}</p>
          </Card>
        ))}
      </div>
    </div>
  )
}

const PURCHASE: Record<string, { label: string; tone: BadgeTone }> = {
  approved: { label: 'Paid', tone: 'success' },
  submitted: { label: 'To approve', tone: 'warning' },
  rejected: { label: 'Rejected', tone: 'danger' },
}
const METHOD: Record<string, string> = { cashfree: 'Cashfree', razorpay: 'Razorpay', upi_manual: 'UPI (manual)' }

function PlansCard({ purchases, grants, onGive }: { purchases: PlatformCompanyInterviews['purchases']; grants: PlatformCompanyInterviews['grants']; onGive: () => void }) {
  const rows = [
    ...purchases.map((p) => ({ key: p.purchaseId, at: p.reviewedAt ?? p.createdAt, kind: 'purchase' as const, p })),
    ...grants.map((g) => ({ key: g.grantId, at: g.createdAt, kind: 'grant' as const, g })),
  ].sort((a, b) => b.at.localeCompare(a.at))
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle className="flex items-center gap-2">
            <Receipt aria-hidden className="size-4 text-primary" /> Plans & credits
          </CardTitle>
          <CardDescription>Plans bought and free credits given, newest first.</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {rows.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border p-4 text-center">
            <p className="text-sm text-ink-secondary">No plan bought and no free credits yet.</p>
            <Button size="sm" className="mt-3" onClick={onGive}>
              <Gift aria-hidden /> Give free credits to try it
            </Button>
          </div>
        ) : (
          <ul className="space-y-2 text-sm" aria-label="Plans and credits">
            {rows.map((r) =>
              r.kind === 'purchase' ? (
                <li key={r.key} className="flex items-center justify-between gap-2 rounded-md border border-border p-2.5">
                  <span className="min-w-0">
                    <span className="block text-ink">
                      {r.p.planId[0]!.toUpperCase() + r.p.planId.slice(1)} · {r.p.interviews} {r.p.interviews === 1 ? 'interview' : 'interviews'}
                    </span>
                    <span className="text-xs text-ink-muted">
                      {inr(r.p.amount)} · {METHOD[r.p.method] ?? r.p.method} · {r.p.reference} · {formatDateTime(r.at)}
                    </span>
                  </span>
                  <Badge tone={PURCHASE[r.p.status]?.tone ?? 'neutral'}>{PURCHASE[r.p.status]?.label ?? r.p.status}</Badge>
                </li>
              ) : (
                <li key={r.key} className="flex items-center justify-between gap-2 rounded-md border border-border p-2.5">
                  <span className="min-w-0">
                    <span className="block truncate text-ink">{r.g.note}</span>
                    <span className="text-xs text-ink-muted">Free credits · {formatDateTime(r.at)}</span>
                  </span>
                  <Badge tone="primary">
                    <Gift aria-hidden /> +{r.g.credits}
                  </Badge>
                </li>
              ),
            )}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}
