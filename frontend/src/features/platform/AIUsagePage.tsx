import { Bot, IndianRupee, Landmark, Search } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { PageHeader } from '@/components/layout/PageHeader'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { EmptyState } from '@/components/feedback/EmptyState'
import { QueryState } from '@/components/feedback/QueryState'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useAsync } from '@/hooks/useAsync'
import { useServices } from '@/app/providers/ServicesContext'
import { formatUsd } from '@/utils/format'
import { inr } from './PlatformOverviewPage'

export function AIUsagePage() {
  const { api } = useServices()
  const navigate = useNavigate()
  const view = useAsync(() => api.platformOverview(), [])
  const [query, setQuery] = useState('')

  const companies = useMemo(() => {
    const q = query.trim().toLowerCase()
    return (view.data?.companies ?? [])
      .filter((company) => !q || company.name.toLowerCase().includes(q) || (company.owner?.email.toLowerCase().includes(q) ?? false))
      .sort((a, b) => b.modelCostUsd - a.modelCostUsd)
  }, [view.data, query])

  return (
    <>
      <PageHeader
        title="AI usage"
        description="Model calls and provider cost across every HIRENZO company."
        breadcrumbs={[{ label: 'Product admin' }, { label: 'AI usage' }]}
      />
      <QueryState state={view} rows={6}>
        {(data) => (
          <div className="space-y-6">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {[
                [Bot, 'Model calls', String(companies.reduce((n, company) => n + company.modelCalls, 0)), 'across all companies'],
                [Landmark, 'Model cost', formatUsd(data.totals.modelCostUsd, 5), 'provider cost'],
                [IndianRupee, 'Billed', inr(data.totals.billed), 'completed interview charges'],
                [IndianRupee, 'Outstanding', inr(data.totals.outstanding), 'approved but unpaid'],
              ].map(([Icon, label, value, detail]) => {
                const I = Icon as typeof Bot
                return (
                  <Card key={String(label)} className="p-4">
                    <p className="flex items-center gap-1.5 text-xs font-medium text-ink-secondary"><I aria-hidden className="size-3.5" />{String(label)}</p>
                    <p className="mt-2 text-2xl font-semibold text-ink tabular-nums">{String(value)}</p>
                    <p className="mt-0.5 text-xs text-ink-muted">{String(detail)}</p>
                  </Card>
                )
              })}
            </div>

            <Card>
              <CardHeader className="flex-col items-stretch gap-3 sm:flex-row sm:items-center">
                <div>
                  <CardTitle>Usage by company</CardTitle>
                  <CardDescription>Highest provider cost first. Open a company for its plans and interview schedule.</CardDescription>
                </div>
                <div className="relative sm:ml-auto sm:w-64">
                  <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-muted" />
                  <Input aria-label="Search companies" placeholder="Search name or email" value={query} onChange={(event) => setQuery(event.target.value)} className="pl-9" />
                </div>
              </CardHeader>
              <CardContent className="px-0">
                {companies.length === 0 ? (
                  <EmptyState icon={Bot} title="No AI usage" description="Model usage appears after HIRENZO completes an AI call." />
                ) : (
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Company</TableHead>
                          <TableHead className="text-right">Interviews</TableHead>
                          <TableHead className="text-right">Model calls</TableHead>
                          <TableHead className="text-right">Provider cost</TableHead>
                          <TableHead className="hidden text-right md:table-cell">Billing</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {companies.map((company) => (
                          <TableRow
                            key={company.tenantId}
                            tabIndex={0}
                            className="cursor-pointer"
                            onClick={() => navigate(`/platform/companies/${company.tenantId}`)}
                            onKeyDown={(event) => event.key === 'Enter' && navigate(`/platform/companies/${company.tenantId}`)}
                          >
                            <TableCell>
                              <p className="font-medium text-ink">{company.name}</p>
                              <p className="text-xs text-ink-muted">{company.owner?.email ?? 'No admin yet'}</p>
                            </TableCell>
                            <TableCell className="text-right tabular-nums">{company.interviews.total}</TableCell>
                            <TableCell className="text-right tabular-nums">{company.modelCalls}</TableCell>
                            <TableCell className="text-right tabular-nums">{formatUsd(company.modelCostUsd, 5)}</TableCell>
                            <TableCell className="hidden text-right md:table-cell">
                              <p className="tabular-nums text-ink">{inr(company.billed)}</p>
                              <p className="text-xs text-ink-muted">{inr(company.outstanding)} outstanding</p>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        )}
      </QueryState>
    </>
  )
}
