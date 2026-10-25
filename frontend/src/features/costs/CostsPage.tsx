import { Link } from "react-router-dom";
import { CircleDollarSign } from "lucide-react";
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
import { InterviewStatusBadge } from "@/components/feedback/StatusBadge";
import { useServices } from "@/app/providers/ServicesContext";
import { useAsync } from "@/hooks/useAsync";
import { purposeLabel } from "@/config/labels";
import { formatUsd } from "@/utils/format";

/**
 * Cost per interview: every model call (question plan, interviewer turns,
 * scoring, transcription) is recorded with its token/audio usage and priced.
 */
export function CostsPage() {
  const { api } = useServices();
  const costs = useAsync(() => api.costs(), [], { pollMs: 30_000 });
  return (
    <>
      <PageHeader
        title="Costs"
        description="Model cost per interview from the call ledger, next to what the customer is billed (one charge per completed interview)."
        breadcrumbs={[{ label: "Overview", to: "/" }, { label: "Costs" }]}
      />
      <QueryState state={costs}>
        {(c) => (
          <div className="space-y-6">
            {c.estimated && (
              <Notice tone="accent" title="Includes projected costs">
                Calls made by the deterministic stub are priced as if they had
                run on the configured Groq models (token counts estimated).
                Calls made with LLM_PROVIDER=groq use Groq’s own reported usage.
              </Notice>
            )}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
              {[
                [
                  "Avg model cost / interview",
                  formatUsd(c.avgCostPerInterviewUsd, 5),
                ],
                ["Highest / interview", formatUsd(c.maxCostPerInterviewUsd, 5)],
                ["Total model cost", formatUsd(c.totalUsd, 4)],
                ["Charges (completed interviews)", String(c.charges)],
                ["Revenue", `${c.currency} ${c.revenue.toFixed(2)}`],
              ].map(([k, v]) => (
                <Card key={k} className="p-4">
                  <p className="text-xs font-medium text-ink-secondary">{k}</p>
                  <p className="mt-2 text-xl font-semibold text-ink tabular-nums">
                    {v}
                  </p>
                </Card>
              ))}
            </div>
            <div className="grid gap-6 lg:grid-cols-2">
              <Card>
                <CardHeader>
                  <div>
                    <CardTitle>By purpose</CardTitle>
                    <CardDescription>
                      All interviews in this workspace
                    </CardDescription>
                  </div>
                </CardHeader>
                <CardContent className="px-0">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Purpose</TableHead>
                        <TableHead className="text-right">Calls</TableHead>
                        <TableHead className="text-right">
                          Tokens in / out
                        </TableHead>
                        <TableHead className="text-right">Cost</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {Object.entries(c.byPurpose).map(([k, v]) => (
                        <TableRow key={k}>
                          <TableCell>{purposeLabel[k] ?? k}</TableCell>
                          <TableCell className="text-right tabular-nums">
                            {v.calls}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {v.inputTokens.toLocaleString()} /{" "}
                            {v.outputTokens.toLocaleString()}
                            {v.audioSeconds
                              ? ` · ${Math.round(v.audioSeconds)}s audio`
                              : ""}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {formatUsd(v.costUsd, 5)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
              <Card>
                <CardHeader>
                  <div>
                    <CardTitle>Price table</CardTitle>
                    <CardDescription>
                      USD, Groq on-demand (Oct 2026). Override with PRICE_* env
                      vars on the backend.
                    </CardDescription>
                  </div>
                </CardHeader>
                <CardContent className="px-0">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Model</TableHead>
                        <TableHead className="text-right">Input / 1M</TableHead>
                        <TableHead className="text-right">
                          Output / 1M
                        </TableHead>
                        <TableHead className="text-right">
                          Audio / hour
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {Object.entries(c.priceTable).map(([m, p]) => (
                        <TableRow key={m}>
                          <TableCell className="font-mono text-xs">
                            {m}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {p.inputPerM ? `$${p.inputPerM}` : "—"}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {p.outputPerM ? `$${p.outputPerM}` : "—"}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {p.audioPerHour ? `$${p.audioPerHour}` : "—"}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            </div>
            <Card>
              <CardHeader>
                <div>
                  <CardTitle>Cost per interview</CardTitle>
                  <CardDescription>
                    Most expensive first. Billing is independent: one charge
                    only when an interview completes.
                  </CardDescription>
                </div>
              </CardHeader>
              <CardContent className="px-0">
                {c.perInterview.length === 0 ? (
                  <EmptyState
                    icon={CircleDollarSign}
                    title="No model calls yet"
                  />
                ) : (
                  <Paginated items={c.perInterview} noun="interviews">
                    {(rows) => (
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Interview</TableHead>
                            <TableHead>Status</TableHead>
                            <TableHead>Billing</TableHead>
                            <TableHead className="text-right">
                              Model cost
                            </TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {rows.map((r) => (
                            <TableRow key={r.interviewId}>
                              <TableCell>
                                <Link
                                  to={`/interviews/${r.interviewId}`}
                                  className="font-mono text-xs text-primary hover:underline"
                                >
                                  {r.interviewId}
                                </Link>
                                <p className="text-xs text-ink-muted">
                                  {r.title}
                                </p>
                              </TableCell>
                              <TableCell>
                                {r.status && (
                                  <InterviewStatusBadge status={r.status} />
                                )}
                              </TableCell>
                              <TableCell>
                                <Badge
                                  tone={r.billable ? "primary" : "neutral"}
                                >
                                  {r.billable === null
                                    ? "not yet"
                                    : r.billable
                                      ? `charged ${c.currency} ${c.unitPrice}`
                                      : "not charged"}
                                </Badge>
                              </TableCell>
                              <TableCell className="text-right tabular-nums">
                                {formatUsd(r.costUsd, 5)}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    )}
                  </Paginated>
                )}
              </CardContent>
            </Card>
          </div>
        )}
      </QueryState>
    </>
  );
}
