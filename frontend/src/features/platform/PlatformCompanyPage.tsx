import { useMemo, useState, type FormEvent } from "react";
import { useParams } from "react-router-dom";
import { toast } from "sonner";
import { CalendarClock, Wallet } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { PAGE_SIZE, Paginated, Pagination } from "@/components/ui/pagination";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { EmptyState } from "@/components/feedback/EmptyState";
import { QueryState } from "@/components/feedback/QueryState";
import { InterviewStatusBadge } from "@/components/feedback/StatusBadge";
import { useServices } from "@/app/providers/ServicesContext";
import { useAsync } from "@/hooks/useAsync";
import { ApiError } from "@/api/client";
import type { InterviewStatus } from "@/api/types";
import { formatDateTime, formatUsd } from "@/utils/format";
import { money } from "./PlatformOverviewPage";

const STATUS_FILTERS: { value: InterviewStatus | ""; label: string }[] = [
  { value: "", label: "All" },
  { value: "scheduled", label: "Scheduled" },
  { value: "in_progress", label: "In progress" },
  { value: "interrupted", label: "Interrupted" },
  { value: "completed", label: "Completed" },
  { value: "decided", label: "Decided" },
  { value: "withdrawn", label: "Withdrawn" },
  { value: "expired", label: "Expired" },
  { value: "platform_failed", label: "Platform failed" },
];

/** One company, as the product admin sees it: its interview schedule and its payments. No candidate identity or answers. */
export function PlatformCompanyPage() {
  const { tenantId = "" } = useParams();
  const { api } = useServices();
  const [status, setStatus] = useState<InterviewStatus | "">("");
  const [page, setPage] = useState(1);
  const view = useAsync(
    () =>
      api.platformCompany(tenantId, {
        status: status || undefined,
        page,
        pageSize: PAGE_SIZE,
      }),
    [tenantId, status, page],
  );
  const overview = useAsync(() => api.platformOverview(), [tenantId]);
  const summary = overview.data?.companies.find((c) => c.tenantId === tenantId);

  return (
    <QueryState state={view} rows={8}>
      {(v) => (
        <>
          <PageHeader
            title={v.company.name}
            description={v.company.tenantId}
            breadcrumbs={[
              { label: "Companies", to: "/platform" },
              { label: v.company.name },
            ]}
          />
          {summary && overview.data && (
            <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-5">
              {(
                [
                  [
                    "Interviews",
                    String(summary.interviews.total),
                    `${summary.interviews.open} open`,
                  ],
                  [
                    "Completed",
                    String(summary.interviews.finished),
                    `${summary.interviews.interrupted} interrupted · ${summary.interviews.withdrawn + summary.interviews.expired} withdrawn/expired`,
                  ],
                  [
                    "Model cost",
                    formatUsd(summary.modelCostUsd, 4),
                    `${summary.modelCalls} model calls`,
                  ],
                  [
                    "Billed",
                    money(overview.data.currency, summary.billed),
                    `${summary.charges} charges`,
                  ],
                  [
                    "Paid / outstanding",
                    money(overview.data.currency, summary.paid),
                    `${money(overview.data.currency, summary.outstanding)} outstanding`,
                  ],
                ] as [string, string, string][]
              ).map(([k, val, sub]) => (
                <Card key={k} className="p-4">
                  <p className="text-xs font-medium text-ink-secondary">{k}</p>
                  <p className="mt-2 text-xl font-semibold text-ink tabular-nums">
                    {val}
                  </p>
                  <p className="mt-0.5 text-xs text-ink-muted">{sub}</p>
                </Card>
              ))}
            </div>
          )}
          <div className="grid gap-6 xl:grid-cols-3">
            <Card className="xl:col-span-2">
              <CardHeader>
                <div>
                  <CardTitle>Interview schedule</CardTitle>
                  <CardDescription>
                    {v.total} interview(s). Candidate identity and answers are
                    not shown to the product admin.
                  </CardDescription>
                </div>
                <Select
                  aria-label="Filter by status"
                  className="w-44"
                  value={status}
                  onChange={(e) => {
                    setStatus(e.target.value as InterviewStatus | "");
                    setPage(1);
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
                  <EmptyState
                    icon={CalendarClock}
                    title="No interviews"
                    description={
                      status
                        ? "None with this status."
                        : "This company has not scheduled any interviews yet."
                    }
                  />
                ) : (
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Interview</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead className="text-right">Answered</TableHead>
                          <TableHead className="hidden text-right md:table-cell">
                            Drops
                          </TableHead>
                          <TableHead className="text-right">
                            Model cost
                          </TableHead>
                          <TableHead className="text-right">Charge</TableHead>
                          <TableHead className="hidden lg:table-cell">
                            Scheduled
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {v.items.map((i) => (
                          <TableRow key={i.interviewId}>
                            <TableCell>
                              <p className="text-sm text-ink">{i.title}</p>
                              <p className="font-mono text-[11px] text-ink-muted">
                                {i.interviewId}
                              </p>
                            </TableCell>
                            <TableCell>
                              <InterviewStatusBadge status={i.status} />
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              {i.answered}/{i.total}
                            </TableCell>
                            <TableCell className="hidden text-right tabular-nums md:table-cell">
                              {i.interruptionCount}
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              {formatUsd(i.modelCostUsd, 5)}
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              {i.charged ? (
                                money(i.charged.currency, i.charged.amount)
                              ) : (
                                <span className="text-ink-muted">
                                  {i.billable === false ? "not billable" : "—"}
                                </span>
                              )}
                            </TableCell>
                            <TableCell className="hidden text-xs text-ink-muted lg:table-cell">
                              {formatDateTime(i.createdAt)}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
                <Pagination
                  page={page}
                  pageSize={v.pageSize}
                  total={v.total}
                  noun="interviews"
                  onPageChange={setPage}
                />
              </CardContent>
            </Card>
            <PaymentsCard
              tenantId={tenantId}
              currency={overview.data?.currency ?? "USD"}
              outstanding={summary?.outstanding ?? 0}
              payments={v.payments}
              onRecorded={() => {
                void view.reload();
                void overview.reload();
              }}
            />
          </div>
        </>
      )}
    </QueryState>
  );
}

function PaymentsCard({
  tenantId,
  currency,
  outstanding,
  payments,
  onRecorded,
}: {
  tenantId: string;
  currency: string;
  outstanding: number;
  payments: import("@/api/types").Payment[];
  onRecorded: () => void;
}) {
  const { api } = useServices();
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One key per form fill: a retried or double-clicked submit is recorded once.
  const [nonce, setNonce] = useState(0);
  const key = useMemo(
    () =>
      `pay-${tenantId}-${Date.now()}-${nonce}`.replace(/[^A-Za-z0-9:_-]/g, "-"),
    [tenantId, nonce],
  );

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const n = Number(amount);
    if (!(n > 0) || !reference.trim()) {
      setError("Enter a positive amount and a payment reference.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const r = await api.recordPayment(tenantId, key, {
        amount: n,
        reference: reference.trim(),
      });
      toast.success(
        r.replayed ? "Payment was already recorded" : "Payment recorded",
        {
          description: `${money(currency, r.payment.amount)} · ${r.payment.reference}`,
        },
      );
      setAmount("");
      setReference("");
      setNonce((x) => x + 1);
      onRecorded();
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Could not record the payment",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Payments</CardTitle>
          <CardDescription>
            {outstanding > 0
              ? `${money(currency, outstanding)} outstanding`
              : "Nothing outstanding"}
          </CardDescription>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <form className="space-y-3" onSubmit={submit} noValidate>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="pay-amount">Amount ({currency})</Label>
              <Input
                id="pay-amount"
                type="number"
                min={0}
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder={outstanding > 0 ? outstanding.toFixed(2) : "0.00"}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pay-ref">Reference</Label>
              <Input
                id="pay-ref"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder="Invoice / UTR no."
                maxLength={200}
              />
            </div>
          </div>
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          <Button type="submit" className="w-full" disabled={busy}>
            <Wallet aria-hidden />
            {busy ? "Recording…" : "Record payment received"}
          </Button>
        </form>
        {payments.length === 0 ? (
          <p className="text-sm text-ink-muted">No payments recorded yet.</p>
        ) : (
          <Paginated items={payments} noun="payments" footerClassName="px-0">
            {(rows) => (
              <ul className="space-y-2 text-sm" aria-label="Payments received">
                {rows.map((p) => (
                  <li
                    key={p.paymentId}
                    className="flex items-center justify-between gap-2 rounded-md border border-border p-2"
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-ink">
                        {p.reference}
                      </span>
                      <span className="text-xs text-ink-muted">
                        {formatDateTime(p.receivedAt)}
                      </span>
                    </span>
                    <Badge tone="success">{money(p.currency, p.amount)}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </Paginated>
        )}
      </CardContent>
    </Card>
  );
}
