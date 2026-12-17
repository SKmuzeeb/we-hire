import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Link } from 'react-router-dom'
import { AlertTriangle, Building2, CheckCircle2, Gift, IndianRupee, Moon, Receipt, Search, ShieldCheck, Wallet } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge, type BadgeTone } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Paginated } from '@/components/ui/pagination'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { EmptyState } from '@/components/feedback/EmptyState'
import { Notice } from '@/components/feedback/Notices'
import { QueryState } from '@/components/feedback/QueryState'
import { useServices } from '@/app/providers/ServicesContext'
import { useAsync } from '@/hooks/useAsync'
import type { CompanyHealth, PlanId, PlatformCompany } from '@/api/types'
import { formatDateTime, formatRelative } from '@/utils/format'
import { cn } from '@/utils/cn'
import { GrantCreditsDialog } from './GrantCreditsDialog'

export const money = (currency: string, n: number) => `${currency} ${n.toFixed(2)}`
export const inr = (n: number) => `₹${n.toLocaleString('en-IN')}`
const PLAN_NAMES: Record<PlanId, string> = { basic: 'Basic', growth: 'Growth', scale: 'Scale', custom: 'Custom' }
export const plansText = (plans: PlatformCompany['plansBought']) =>
  Object.entries(plans)
    .map(([id, n]) => `${PLAN_NAMES[id as PlanId] ?? id}${n && n > 1 ? ` ×${n}` : ''}`)
    .join(', ')

const HEALTH: Record<CompanyHealth['level'], { tone: BadgeTone; icon: typeof CheckCircle2 }> = {
  good: { tone: 'success', icon: CheckCircle2 },
  warning: { tone: 'warning', icon: AlertTriangle },
  critical: { tone: 'danger', icon: AlertTriangle },
  idle: { tone: 'neutral', icon: Moon },
}
export function HealthBadge({ health }: { health: CompanyHealth }) {
  const { tone, icon: Icon } = HEALTH[health.level]
  return (
    <Badge tone={tone} title={health.reasons.join('\n') || 'Active, has credits, interviews running fine'}>
      <Icon aria-hidden /> {health.label}
    </Badge>
  )
}

type Filter = 'all' | 'paying' | 'unpaid' | 'attention' | 'idle'
const FILTERS: { id: Filter; label: string; test: (c: PlatformCompany) => boolean }[] = [
  { id: 'all', label: 'All', test: () => true },
  { id: 'paying', label: 'Paid', test: (c) => c.purchasesPaid > 0 },
  { id: 'unpaid', label: 'Not paid yet', test: (c) => c.purchasesPaid === 0 },
  { id: 'attention', label: 'Needs attention', test: (c) => c.health.level === 'critical' || c.health.level === 'warning' },
  { id: 'idle', label: 'Inactive', test: (c) => c.health.level === 'idle' },
]

/**
 * Product admin home: every registered company, who paid and how much, credits left, usage and a
 * health verdict, with a one-click way to give free interview credits. Company data (candidates,
 * answers, reports) stays private; only the company's own staff contact is shown.
 */
export function PlatformOverviewPage() {
  const { api } = useServices()
  const navigate = useNavigate()
  const view = useAsync(() => api.platformOverview(), [], { pollMs: 30_000 })
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const [granting, setGranting] = useState<PlatformCompany | null>(null)

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    const test = FILTERS.find((f) => f.id === filter)!.test
    return (view.data?.companies ?? []).filter((c) => test(c) && (!q || c.name.toLowerCase().includes(q) || (c.owner?.email.toLowerCase().includes(q) ?? false)))
  }, [view.data, filter, query])

  return (
    <>
      <PageHeader
        title="Companies"
        description="Every registered company: who paid, how much, credits left and how they are doing."
        breadcrumbs={[{ label: 'Product admin' }, { label: 'Companies' }]}
        actions={
          <Button variant="secondary" size="sm" asChild>
            <Link to="/platform/payments">
              <Receipt aria-hidden />
              Review payments
            </Link>
          </Button>
        }
      />
      <QueryState state={view} rows={6}>
        {(v) => (
          <div className="space-y-6">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
              {(
                [
                  [Building2, 'Registered', String(v.totals.companies), `${v.totals.interviews} interviews run`],
                  [Wallet, 'Paying', String(v.totals.payingCompanies), `${v.totals.companies - v.totals.payingCompanies} not paid yet`],
                  [IndianRupee, 'Revenue', inr(v.totals.revenue), 'from plan purchases'],
                  [AlertTriangle, 'Needs attention', String(v.totals.needsAttention), 'out of credits, failing or waiting'],
                  [Gift, 'Free credits given', String(v.totals.freeCredits), `${v.totals.creditsLeft} credits unused overall`],
                  [CheckCircle2, 'Payments to approve', String(v.totals.pendingPayments), v.totals.pendingPayments ? 'open payment review' : 'nothing waiting'],
                ] as [typeof Building2, string, string, string][]
              ).map(([Icon, k, val, sub]) => (
                <Card key={k} className="p-4">
                  <p className="flex items-center gap-1.5 text-xs font-medium text-ink-secondary">
                    <Icon aria-hidden className="size-3.5" /> {k}
                  </p>
                  <p className="mt-2 text-2xl font-semibold text-ink tabular-nums">{val}</p>
                  <p className="mt-0.5 text-xs text-ink-muted">{sub}</p>
                </Card>
              ))}
            </div>

            <Card>
              <CardHeader className="flex-col items-stretch gap-3 sm:flex-row sm:items-center">
                <div>
                  <CardTitle>All companies</CardTitle>
                  <CardDescription>Newest first. Select a company for its plans, payments and interview schedule.</CardDescription>
                </div>
                <div className="relative sm:ml-auto sm:w-64">
                  <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-muted" />
                  <Input aria-label="Search companies" placeholder="Search name or email" value={query} onChange={(e) => setQuery(e.target.value)} className="pl-9" />
                </div>
              </CardHeader>
              <CardContent className="px-0">
                <div role="tablist" aria-label="Filter companies" className="flex gap-1 overflow-x-auto px-6 pb-3">
                  {FILTERS.map((f) => {
                    const n = v.companies.filter(f.test).length
                    return (
                      <button
                        key={f.id}
                        role="tab"
                        aria-selected={filter === f.id}
                        onClick={() => setFilter(f.id)}
                        className={cn('shrink-0 rounded-full px-3 py-1 text-sm transition-colors', filter === f.id ? 'bg-primary text-white' : 'text-ink-secondary hover:bg-surface-muted')}
                      >
                        {f.label} <span className="tabular-nums opacity-75">{n}</span>
                      </button>
                    )
                  })}
                </div>
                {v.companies.length === 0 ? (
                  <EmptyState icon={Building2} title="No companies yet" description="Companies appear here as soon as they register." />
                ) : shown.length === 0 ? (
                  <EmptyState icon={Search} title="No matching companies" description="Try another filter or search." />
                ) : (
                  <Paginated items={shown} noun="companies">
                    {(companies) => (
                      <div className="overflow-x-auto">
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>Company</TableHead>
                              <TableHead>Health</TableHead>
                              <TableHead>Paid</TableHead>
                              <TableHead className="text-right">Credits left</TableHead>
                              <TableHead className="hidden text-right md:table-cell">Interviews</TableHead>
                              <TableHead className="hidden lg:table-cell">Last active</TableHead>
                              <TableHead className="text-right">
                                <span className="sr-only">Actions</span>
                              </TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {companies.map((c) => {
                              const open = () => navigate(`/platform/companies/${c.tenantId}`)
                              return (
                                <TableRow key={c.tenantId} tabIndex={0} className="cursor-pointer" onClick={open} onKeyDown={(e) => e.key === 'Enter' && open()}>
                                  <TableCell>
                                    <p className="font-medium text-ink">{c.name}</p>
                                    <p className="text-xs text-ink-muted">
                                      {c.owner ? c.owner.email : 'No admin yet'}
                                      {c.owner && !c.owner.verified && ' (email not confirmed)'}
                                    </p>
                                    <p className="text-[11px] text-ink-muted">
                                      Joined {formatDateTime(c.registeredAt)} · {c.teamSize} {c.teamSize === 1 ? 'user' : 'users'}
                                    </p>
                                  </TableCell>
                                  <TableCell>
                                    <HealthBadge health={c.health} />
                                    {c.health.reasons[0] && <p className="mt-1 max-w-56 text-xs text-ink-muted">{c.health.reasons[0]}</p>}
                                  </TableCell>
                                  <TableCell>
                                    {c.purchasesPaid > 0 ? (
                                      <>
                                        <p className="font-medium text-ink tabular-nums">{inr(c.revenue)}</p>
                                        <p className="text-xs text-ink-muted">{plansText(c.plansBought)}</p>
                                      </>
                                    ) : (
                                      <Badge tone="neutral">Not paid yet</Badge>
                                    )}
                                    {c.pendingPayments > 0 && (
                                      <Badge tone="warning" className="mt-1">
                                        {c.pendingPayments} to approve
                                      </Badge>
                                    )}
                                  </TableCell>
                                  <TableCell className="text-right">
                                    <p className={cn('text-lg font-semibold tabular-nums', c.credits > 0 ? 'text-ink' : 'text-danger')}>{c.credits}</p>
                                    {c.freeCredits > 0 && <p className="text-xs text-ink-muted">{c.freeCredits} free given</p>}
                                  </TableCell>
                                  <TableCell className="hidden text-right md:table-cell">
                                    <p className="tabular-nums text-ink">{c.interviews.total}</p>
                                    <p className="text-xs text-ink-muted tabular-nums">
                                      {c.interviews.finished} done{c.resumesScreened ? ` · ${c.resumesScreened} CVs` : ''}
                                    </p>
                                  </TableCell>
                                  <TableCell className="hidden text-xs text-ink-muted lg:table-cell">{c.lastSeenAt ? formatRelative(c.lastSeenAt) : 'Never'}</TableCell>
                                  <TableCell className="text-right">
                                    <Button
                                      size="sm"
                                      variant="secondary"
                                      onClick={(e) => {
                                        e.stopPropagation()
                                        setGranting(c)
                                      }}
                                      onKeyDown={(e) => e.stopPropagation()}
                                    >
                                      <Gift aria-hidden /> Give credits
                                    </Button>
                                  </TableCell>
                                </TableRow>
                              )
                            })}
                          </TableBody>
                        </Table>
                      </div>
                    )}
                  </Paginated>
                )}
              </CardContent>
            </Card>
            <Notice tone="info" title="What the product admin can see">
              <span className="inline-flex items-start gap-1.5">
                <ShieldCheck aria-hidden className="mt-0.5 size-4 shrink-0" />
                Each company's admin contact, plans, payments, credits and usage counts. Candidate names, emails, answers and fit reports stay inside each company. Every view here is recorded in the audit log.
              </span>
            </Notice>
          </div>
        )}
      </QueryState>
      <GrantCreditsDialog company={granting} open={!!granting} onOpenChange={(o) => !o && setGranting(null)} onGranted={() => void view.reload(true)} />
    </>
  )
}
