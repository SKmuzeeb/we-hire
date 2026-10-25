import { useNavigate } from "react-router-dom";
import { Building2, ShieldCheck } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Paginated } from "@/components/ui/pagination";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { EmptyState } from "@/components/feedback/EmptyState";
import { Notice } from "@/components/feedback/Notices";
import { QueryState } from "@/components/feedback/QueryState";
import { useServices } from "@/app/providers/ServicesContext";
import { useAsync } from "@/hooks/useAsync";
import { formatDateTime, formatUsd } from "@/utils/format";

export const money = (currency: string, n: number) =>
  `${currency} ${n.toFixed(2)}`;

/**
 * Product admin home: every company's interview volume and status mix, model
 * cost, what they were billed, what they paid, and what is outstanding.
 * Aggregates only — company data (candidates, answers, reports) stays private.
 */
export function PlatformOverviewPage() {
  const { api } = useServices();
  const navigate = useNavigate();
  const view = useAsync(() => api.platformOverview(), [], { pollMs: 30_000 });
  return (
    <>
      <PageHeader
        title="Companies"
        description="Interviews, model cost and billing for every company on the platform."
        breadcrumbs={[{ label: "Product admin" }, { label: "Companies" }]}
      />
      <QueryState state={view} rows={6}>
        {(v) => (
          <div className="space-y-6">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {(
                [
                  ["Companies", String(v.totals.companies)],
                  [
                    "Interviews",
                    `${v.totals.interviews}`,
                    `${v.totals.finished} finished · ${v.totals.interrupted} interrupted`,
                  ],
                  [
                    "Model cost (Groq)",
                    formatUsd(v.totals.modelCostUsd, 4),
                    v.totals.interviews
                      ? `${formatUsd(v.totals.modelCostUsd / v.totals.interviews, 5)} per interview`
                      : undefined,
                  ],
                  [
                    "Billed / paid",
                    money(v.currency, v.totals.billed),
                    `${money(v.currency, v.totals.paid)} paid · ${money(v.currency, v.totals.outstanding)} outstanding`,
                  ],
                ] as [string, string, string?][]
              ).map(([k, val, sub]) => (
                <Card key={k} className="p-4">
                  <p className="text-xs font-medium text-ink-secondary">{k}</p>
                  <p className="mt-2 text-xl font-semibold text-ink tabular-nums">
                    {val}
                  </p>
                  {sub && (
                    <p className="mt-0.5 text-xs text-ink-muted tabular-nums">
                      {sub}
                    </p>
                  )}
                </Card>
              ))}
            </div>
            <Card>
              <CardHeader>
                <div>
                  <CardTitle>Per company</CardTitle>
                  <CardDescription>
                    Each completed interview is billed once at{" "}
                    {money(v.currency, v.unitPrice)}. Select a company for its
                    interview schedule and payments.
                  </CardDescription>
                </div>
              </CardHeader>
              <CardContent className="px-0">
                {v.companies.length === 0 ? (
                  <EmptyState
                    icon={Building2}
                    title="No companies yet"
                    description="Companies appear here once they are onboarded."
                  />
                ) : (
                  <Paginated items={v.companies} noun="companies">
                    {(companies) => (
                      <div className="overflow-x-auto">
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>Company</TableHead>
                              <TableHead className="text-right">
                                Interviews
                              </TableHead>
                              <TableHead className="text-right">
                                Completed
                              </TableHead>
                              <TableHead className="text-right">
                                Interrupted
                              </TableHead>
                              <TableHead className="hidden text-right md:table-cell">
                                Scheduled / live
                              </TableHead>
                              <TableHead className="hidden text-right lg:table-cell">
                                Withdrawn / expired
                              </TableHead>
                              <TableHead className="text-right">
                                Model cost
                              </TableHead>
                              <TableHead className="text-right">
                                Billed
                              </TableHead>
                              <TableHead className="text-right">Paid</TableHead>
                              <TableHead className="text-right">
                                Outstanding
                              </TableHead>
                              <TableHead className="hidden xl:table-cell">
                                Last activity
                              </TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {companies.map((c) => {
                              const open = () =>
                                navigate(`/platform/companies/${c.tenantId}`);
                              return (
                                <TableRow
                                  key={c.tenantId}
                                  tabIndex={0}
                                  className="cursor-pointer"
                                  onClick={open}
                                  onKeyDown={(e) => e.key === "Enter" && open()}
                                >
                                  <TableCell>
                                    <span className="font-medium text-ink">
                                      {c.name}
                                    </span>
                                    {c.status !== "active" && (
                                      <Badge tone="warning" className="ml-2">
                                        {c.status}
                                      </Badge>
                                    )}
                                  </TableCell>
                                  <TableCell className="text-right tabular-nums">
                                    {c.interviews.total}
                                  </TableCell>
                                  <TableCell className="text-right tabular-nums">
                                    {c.interviews.finished}
                                  </TableCell>
                                  <TableCell className="text-right tabular-nums">
                                    {c.interviews.interrupted}
                                  </TableCell>
                                  <TableCell className="hidden text-right tabular-nums md:table-cell">
                                    {c.interviews.scheduled +
                                      c.interviews.in_progress +
                                      c.interviews.paused}
                                  </TableCell>
                                  <TableCell className="hidden text-right tabular-nums lg:table-cell">
                                    {c.interviews.withdrawn +
                                      c.interviews.expired}
                                  </TableCell>
                                  <TableCell
                                    className="text-right tabular-nums"
                                    title={
                                      c.costEstimated
                                        ? "Includes stub calls projected at Groq prices"
                                        : "From Groq usage"
                                    }
                                  >
                                    {formatUsd(c.modelCostUsd, 4)}
                                  </TableCell>
                                  <TableCell className="text-right tabular-nums">
                                    {money(v.currency, c.billed)}
                                  </TableCell>
                                  <TableCell className="text-right tabular-nums">
                                    {money(v.currency, c.paid)}
                                  </TableCell>
                                  <TableCell className="text-right tabular-nums">
                                    {c.outstanding > 0 ? (
                                      <Badge tone="warning">
                                        {money(v.currency, c.outstanding)}
                                      </Badge>
                                    ) : (
                                      <Badge tone="success">Paid up</Badge>
                                    )}
                                  </TableCell>
                                  <TableCell className="hidden text-xs text-ink-muted xl:table-cell">
                                    {c.lastActivityAt
                                      ? formatDateTime(c.lastActivityAt)
                                      : "—"}
                                  </TableCell>
                                </TableRow>
                              );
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
                Counts, statuses, model cost and billing for every company.
                Candidate names, emails, answers and fit reports stay inside
                each company. Every view here is recorded in the audit log.
              </span>
            </Notice>
          </div>
        )}
      </QueryState>
    </>
  );
}
