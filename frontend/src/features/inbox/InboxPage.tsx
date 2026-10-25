import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { CalendarClock, FileBarChart2, Gavel, Inbox } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label, Textarea } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/misc";
import { Paginated } from "@/components/ui/pagination";
import { EmptyState } from "@/components/feedback/EmptyState";
import { HumanDecisionStatement, Notice } from "@/components/feedback/Notices";
import { QueryState } from "@/components/feedback/QueryState";
import { InboxStatusBadge } from "@/components/feedback/StatusBadge";
import { useAuth } from "@/app/providers/AuthContext";
import { useServices } from "@/app/providers/ServicesContext";
import { useAsync } from "@/hooks/useAsync";
import { ApiError } from "@/api/client";
import type { HumanDecision, InboxItem } from "@/api/types";
import { decisionLabel, inboxKindLabel } from "@/config/labels";
import { cn } from "@/utils/cn";
import { formatDateTime, formatRelative } from "@/utils/format";

type View = "pending" | "resolved" | "all";

function DecisionForm({
  item,
  onDone,
}: {
  item: InboxItem;
  onDone: () => void;
}) {
  const { api } = useServices();
  const [decision, setDecision] = useState<HumanDecision | "">("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One Idempotency-Key per intended decision: a retry (double click, network retry) reuses it.
  const key = useMemo(
    () => `ui-${item.itemId}-${crypto.randomUUID()}`,
    [item.itemId],
  );

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!decision) return setError("Choose a decision.");
    if (reason.trim().length < 10)
      return setError("Add a justification of at least 10 characters.");
    setBusy(true);
    setError(null);
    try {
      await api.decide(item.itemId, key, { decision, reason: reason.trim() });
      toast.success("Decision recorded", {
        description: "Resolved exactly once on the server.",
      });
      onDone();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        toast.error("Already resolved by someone else", {
          description: `${String(err.body.decision ?? "")} by ${String(err.body.resolvedBy ?? "another reviewer")}. The item has been refreshed.`,
        });
        onDone();
      } else
        setError(
          err instanceof Error ? err.message : "Could not record the decision",
        );
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-3" noValidate>
      <fieldset>
        <legend className="mb-2 text-xs font-medium text-ink-secondary">
          Your decision
        </legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {item.allowedDecisions.map((d) => (
            <label
              key={d}
              className="flex cursor-pointer items-center gap-2 rounded-md border border-border px-3 py-2 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary-soft"
            >
              <input
                type="radio"
                name="decision"
                value={d}
                checked={decision === d}
                onChange={() => setDecision(d)}
                className="accent-primary"
              />
              {decisionLabel[d]}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="space-y-1.5">
        <Label htmlFor="reason">Justification</Label>
        <Textarea
          id="reason"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Explain the evidence behind this decision."
        />
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <Button type="submit" disabled={busy}>
        <Gavel aria-hidden />
        {busy ? "Recording…" : "Record decision"}
      </Button>
    </form>
  );
}

export function InboxPage() {
  const { api } = useServices();
  const { me } = useAuth();
  const [params, setParams] = useSearchParams();
  const [view, setView] = useState<View>("pending");
  const list = useAsync(
    () => api.inbox(view === "all" ? {} : { status: view }),
    [view],
    { pollMs: 15_000 },
  );
  const selectedId = params.get("item") ?? list.data?.[0]?.itemId ?? null;
  const detail = useAsync(
    () => (selectedId ? api.inboxItem(selectedId) : Promise.resolve(null)),
    [selectedId],
  );
  const canDecide = me?.role === "admin" || me?.role === "reviewer";
  useEffect(() => {
    if (params.get("item") && view !== "all") setView("all");
    // only on first load with a deep link
  }, []);

  const refresh = async () => {
    await Promise.all([list.reload(), detail.reload()]);
  };

  return (
    <>
      <PageHeader
        title="Review Inbox"
        description="The only place a human is asked anything. Each decision resolves exactly once and resumes the work once."
        breadcrumbs={[
          { label: "Overview", to: "/" },
          { label: "Review Inbox" },
        ]}
      />
      <div className="grid gap-6 lg:grid-cols-[380px_minmax(0,1fr)]">
        <Card className="flex flex-col">
          <div className="border-b border-border p-3">
            <Tabs value={view} onValueChange={(v) => setView(v as View)}>
              <TabsList className="w-full" aria-label="Filter items">
                <TabsTrigger value="pending" className="flex-1">
                  Pending
                </TabsTrigger>
                <TabsTrigger value="resolved" className="flex-1">
                  Resolved
                </TabsTrigger>
                <TabsTrigger value="all" className="flex-1">
                  All
                </TabsTrigger>
              </TabsList>
            </Tabs>
          </div>
          <QueryState state={list}>
            {(items) =>
              items.length === 0 ? (
                <EmptyState
                  icon={Inbox}
                  title="Nothing here"
                  description="Decisions appear when interviews finish, expire, hit a limit, or a candidate withdraws."
                />
              ) : (
                <Paginated items={items} noun="items" resetKey={view}>
                  {(pageItems) => (
                    <ul
                      className="divide-y divide-border"
                      aria-label="Inbox items"
                    >
                      {pageItems.map((t) => (
                        <li key={t.itemId}>
                          <button
                            type="button"
                            onClick={() =>
                              setParams({ item: t.itemId }, { replace: true })
                            }
                            aria-current={
                              selectedId === t.itemId ? "true" : undefined
                            }
                            className={cn(
                              "w-full px-4 py-3 text-left transition-colors hover:bg-surface-muted/60",
                              selectedId === t.itemId && "bg-primary-soft/60",
                            )}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate text-sm font-medium text-ink">
                                {inboxKindLabel[t.kind]}
                              </span>
                              <InboxStatusBadge item={t} />
                            </div>
                            <p className="mt-0.5 truncate font-mono text-xs text-ink-muted">
                              {t.interviewId}
                            </p>
                            <p className="mt-1 flex items-center gap-1 text-[11px] text-ink-muted">
                              <CalendarClock aria-hidden className="size-3" />
                              due {formatRelative(t.deadlineAt)}
                              {t.reminderCount > 0 &&
                                ` · ${t.reminderCount} reminder(s) sent`}
                            </p>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </Paginated>
              )
            }
          </QueryState>
        </Card>

        <div className="space-y-4">
          {!selectedId ? (
            <Card>
              <EmptyState icon={Inbox} title="Select an item" />
            </Card>
          ) : (
            <QueryState state={detail}>
              {(item: InboxItem | null) =>
                !item ? null : (
                  <>
                    <Card>
                      <CardHeader>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <CardTitle className="text-base">
                              {inboxKindLabel[item.kind]}
                            </CardTitle>
                            <InboxStatusBadge item={item} />
                          </div>
                          <p className="mt-1 text-xs text-ink-muted">
                            Interview{" "}
                            <Link
                              to={`/interviews/${item.interviewId}`}
                              className="font-mono text-primary hover:underline"
                            >
                              {item.interviewId}
                            </Link>{" "}
                            · deadline {formatDateTime(item.deadlineAt)}
                          </p>
                        </div>
                        <Button asChild variant="secondary" size="sm">
                          <Link to={`/reports/${item.interviewId}`}>
                            <FileBarChart2 aria-hidden />
                            Evidence
                          </Link>
                        </Button>
                      </CardHeader>
                      <CardContent className="space-y-4">
                        <p className="text-sm text-ink-secondary">
                          {item.summary}
                        </p>
                        {item.status === "resolved" ? (
                          <Badge tone="success">
                            Resolved:{" "}
                            {item.decision && decisionLabel[item.decision]} by{" "}
                            {item.resolvedBy} ·{" "}
                            {formatDateTime(item.resolvedAt)}
                          </Badge>
                        ) : canDecide ? (
                          <DecisionForm
                            item={item}
                            onDone={() => void refresh()}
                          />
                        ) : (
                          <Notice tone="info" title="Reviewer role required">
                            Recruiters can view items; reviewers and admins
                            decide.
                          </Notice>
                        )}
                      </CardContent>
                    </Card>
                    <Card>
                      <CardHeader>
                        <CardTitle>Decision history</CardTitle>
                      </CardHeader>
                      <CardContent>
                        {item.history?.length ? (
                          <ol className="space-y-2 border-l border-border pl-4 text-sm">
                            {item.history.map((h, i) => (
                              <li key={i}>
                                {decisionLabel[h.decision]} by {h.by} —{" "}
                                <Badge
                                  tone={
                                    h.status === "applied"
                                      ? "success"
                                      : "warning"
                                  }
                                >
                                  {h.status === "applied"
                                    ? "applied"
                                    : "conflict (409)"}
                                </Badge>
                                <span className="ml-2 text-xs text-ink-muted">
                                  {formatDateTime(h.at)}
                                </span>
                              </li>
                            ))}
                          </ol>
                        ) : (
                          <p className="text-sm text-ink-muted">
                            No decision attempts yet. Reminders:{" "}
                            {item.reminderCount}.
                          </p>
                        )}
                      </CardContent>
                    </Card>
                    <HumanDecisionStatement />
                  </>
                )
              }
            </QueryState>
          )}
        </div>
      </div>
    </>
  );
}
