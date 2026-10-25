import { Link, useSearchParams } from "react-router-dom";
import { Activity, X } from "lucide-react";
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
import { Input, Select } from "@/components/ui/input";
import { LazyList, Paginated } from "@/components/ui/pagination";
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
import { EventStatusBadge } from "@/components/feedback/StatusBadge";
import { useAuth } from "@/app/providers/AuthContext";
import { useServices } from "@/app/providers/ServicesContext";
import { useAsync } from "@/hooks/useAsync";
import { eventStatusLabel } from "@/config/labels";
import { formatDateTime } from "@/utils/format";

const TYPES = [
  "interview.started",
  "question.asked",
  "question.audio_completed",
  "answer.segment",
  "answer.completed",
  "followup.asked",
  "connection.dropped",
  "connection.restored",
  "interviewer.silent",
  "candidate.stop_requested",
  "interview.ended",
];

export function ReliabilityPage() {
  const { api } = useServices();
  const { me } = useAuth();
  const [params, setParams] = useSearchParams();
  const interviewId = params.get("interviewId") ?? "";
  const type = params.get("type") ?? "";
  const status = params.get("status") ?? "";
  const set = (k: string, v: string) => {
    const n = new URLSearchParams(params);
    if (v) n.set(k, v);
    else n.delete(k);
    setParams(n, { replace: true });
  };
  const events = useAsync(
    () =>
      api.events({
        interviewId: /^[A-Za-z0-9_-]{1,64}$/.test(interviewId)
          ? interviewId
          : undefined,
        type: type || undefined,
        status: status || undefined,
        limit: 200,
      }),
    [interviewId, type, status],
    { pollMs: 10_000 },
  );
  const isPrivileged = me?.role === "admin" || me?.role === "reviewer";
  const jobs = useAsync(
    () => (isPrivileged ? api.jobs() : Promise.resolve(null)),
    [isPrivileged],
    { pollMs: 10_000 },
  );
  const inv = useAsync(
    () => (me?.role === "admin" ? api.invariants() : Promise.resolve(null)),
    [me?.role],
  );

  return (
    <>
      <PageHeader
        title="Reliability Center"
        description="Persisted events, the durable job queue, once-only side effects and the A1 invariants for your workspace."
        breadcrumbs={[
          { label: "Overview", to: "/" },
          { label: "Reliability Center" },
        ]}
      />
      {inv.data && (
        <Card className="mb-6">
          <CardHeader>
            <div>
              <CardTitle>Invariants (A1)</CardTitle>
              <CardDescription>
                Computed from MongoDB for this tenant
              </CardDescription>
            </div>
            <Badge tone={inv.data.ok ? "success" : "danger"}>
              {inv.data.ok ? "All hold" : "Violated"}
            </Badge>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            {(
              [
                "lostAnswers",
                "duplicateCharges",
                "duplicateInboxItems",
                "duplicateSideEffects",
                "missingCharges",
                "chargesForNonCompleted",
                "duplicateSegments",
                "machineDecisions",
              ] as const
            ).map((k) => (
              <div key={k} className="rounded-md bg-surface-muted p-2">
                <p className="text-[11px] text-ink-muted">
                  {k.replace(/([A-Z])/g, " $1").toLowerCase()}
                </p>
                <p
                  className={`text-lg font-semibold tabular-nums ${inv.data![k] ? "text-danger" : "text-ink"}`}
                >
                  {inv.data![k]}
                </p>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
      <Card>
        <div className="flex flex-col gap-3 border-b border-border p-4 md:flex-row">
          <Input
            aria-label="Filter by interview ID"
            placeholder="Interview ID"
            className="md:w-72"
            value={interviewId}
            onChange={(e) => set("interviewId", e.target.value.trim())}
          />
          <Select
            aria-label="Filter by event type"
            value={type}
            onChange={(e) => set("type", e.target.value)}
          >
            <option value="">All types</option>
            {TYPES.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </Select>
          <Select
            aria-label="Filter by status"
            value={status}
            onChange={(e) => set("status", e.target.value)}
          >
            <option value="">All statuses</option>
            {Object.entries(eventStatusLabel).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
          {(interviewId || type || status) && (
            <Button
              variant="ghost"
              onClick={() =>
                setParams(new URLSearchParams(), { replace: true })
              }
            >
              <X aria-hidden />
              Clear
            </Button>
          )}
        </div>
        <QueryState state={events}>
          {(rows) =>
            rows.length === 0 ? (
              <EmptyState icon={Activity} title="No events" />
            ) : (
              <Paginated
                items={rows}
                noun="events"
                resetKey={`${interviewId}|${type}|${status}`}
              >
                {(pageRows) => (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Seq / type</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead className="hidden md:table-cell">
                          Interview
                        </TableHead>
                        <TableHead className="hidden lg:table-cell">
                          Event ID
                        </TableHead>
                        <TableHead className="hidden xl:table-cell">
                          Note
                        </TableHead>
                        <TableHead>Received</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {pageRows.map((e) => (
                        <TableRow key={e.eventId}>
                          <TableCell className="font-mono text-xs">
                            #{e.seq} {e.type}
                          </TableCell>
                          <TableCell>
                            <EventStatusBadge status={e.applyStatus} />
                          </TableCell>
                          <TableCell className="hidden md:table-cell">
                            <Link
                              to={`/interviews/${e.interviewId}`}
                              className="font-mono text-xs text-primary hover:underline"
                            >
                              {e.interviewId}
                            </Link>
                          </TableCell>
                          <TableCell className="hidden max-w-48 truncate font-mono text-[11px] lg:table-cell">
                            {e.eventId}
                          </TableCell>
                          <TableCell
                            className="hidden max-w-72 truncate text-xs xl:table-cell"
                            title={e.applyNote ?? ""}
                          >
                            {e.applyNote ?? "—"}
                          </TableCell>
                          <TableCell className="text-xs whitespace-nowrap">
                            {formatDateTime(e.receivedAt)}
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
      {jobs.data && (
        <div className="mt-6 grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Job queue</CardTitle>
                <CardDescription>
                  Transactional outbox: leases, retries with back-off,
                  dead-letter after 6 attempts
                </CardDescription>
              </div>
              <Badge tone={jobs.data.outageOpen ? "danger" : "success"}>
                {jobs.data.outageOpen
                  ? "Outage breaker OPEN"
                  : "Breaker closed"}
              </Badge>
            </CardHeader>
            <CardContent className="max-h-96 overflow-y-auto px-0">
              <LazyList items={jobs.data.jobs}>
                {(visible) => (
                  <ul className="divide-y divide-border text-xs">
                    {visible.map((j) => (
                      <li
                        key={j.jobId}
                        className="flex items-center gap-3 px-5 py-2"
                      >
                        <span
                          className="min-w-0 flex-1 truncate font-mono"
                          title={j.jobId}
                        >
                          {j.kind} · {j.jobId}
                        </span>
                        <Badge
                          tone={
                            j.status === "done"
                              ? "success"
                              : j.status === "failed"
                                ? "danger"
                                : "info"
                          }
                        >
                          {j.status}
                        </Badge>
                        <span className="text-ink-muted">×{j.attempts}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </LazyList>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Side effects (executed once)</CardTitle>
                <CardDescription>
                  Emails, reminders, resumes — each keyed by a unique effect key
                </CardDescription>
              </div>
            </CardHeader>
            <CardContent className="max-h-96 overflow-y-auto px-0">
              {jobs.data.sideEffects.length === 0 ? (
                <p className="px-5 text-sm text-ink-muted">None yet.</p>
              ) : (
                <LazyList items={jobs.data.sideEffects}>
                  {(visible) => (
                    <ul className="divide-y divide-border text-xs">
                      {visible.map((s) => (
                        <li key={s.effectKey} className="flex gap-3 px-5 py-2">
                          <Badge>{s.kind}</Badge>
                          <span className="truncate font-mono">
                            {s.effectKey}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </LazyList>
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </>
  );
}
