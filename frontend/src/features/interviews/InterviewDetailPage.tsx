import type { ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { toast } from "sonner";
import {
  CheckCircle2,
  Circle,
  CircleDot,
  Copy,
  FileBarChart2,
  PauseCircle,
  ServerCrash,
} from "lucide-react";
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
import { Progress } from "@/components/ui/misc";
import { LazyList } from "@/components/ui/pagination";
import { QueryState } from "@/components/feedback/QueryState";
import {
  BandBadge,
  EvaluationStatusBadge,
  EventStatusBadge,
  InterviewStatusBadge,
} from "@/components/feedback/StatusBadge";
import { useAuth } from "@/app/providers/AuthContext";
import { useServices } from "@/app/providers/ServicesContext";
import { useAsync } from "@/hooks/useAsync";
import {
  channelLabel,
  decisionLabel,
  inboxKindLabel,
  purposeLabel,
} from "@/config/labels";
import { formatDateTime, formatDuration, formatUsd } from "@/utils/format";
import { InviteEmailList, SendInviteButton } from "./InviteEmails";

const statusIcon = {
  answered: CheckCircle2,
  partially_answered: CircleDot,
  asked: CircleDot,
  unheard: PauseCircle,
  not_asked: Circle,
} as const;

export function InterviewDetailPage() {
  const { interviewId = "" } = useParams();
  const { api } = useServices();
  const { me } = useAuth();
  const detail = useAsync(() => api.interview(interviewId), [interviewId], {
    pollMs: 10_000,
  });

  return (
    <QueryState state={detail} rows={8}>
      {(d) => {
        const iv = d.interview;
        const answered = iv.progress.filter(
          (p) => p.status === "answered",
        ).length;
        const facts: [string, ReactNode][] = [
          ["Candidate", d.candidate ? `${d.candidate.name}` : iv.candidateId],
          [
            "Channel / timezone",
            `${channelLabel[iv.channel]} · ${iv.timezone}`,
          ],
          // G2: the candidate's link only opens the interview until this time.
          [
            iv.startedAt ? "Deadline" : "Link valid until",
            `${formatDateTime(iv.deadlineAt)}${!iv.outcome && new Date(iv.deadlineAt).getTime() < Date.now() ? " (passed)" : ""}`,
          ],
          [
            "Time used / remaining",
            `${formatDuration(iv.timeUsedS)} / ${formatDuration(d.remainingS)}`,
          ],
          [
            "Interruptions / continuations",
            `${iv.interruptionCount} / ${iv.continuationCount}${iv.interruptionCause ? ` (last: ${iv.interruptionCause})` : ""}`,
          ],
          [
            "Question plan",
            `${iv.questionPlanSource.provider} · ${iv.questionPlanSource.modelId}`,
          ],
          [
            "Billing",
            d.charge
              ? `Charged once: ${d.charge.currency} ${d.charge.amount.toFixed(2)}`
              : iv.billable === false
                ? "Not charged (not completed)"
                : "Not billable yet",
          ],
          [
            "Decision",
            iv.decision
              ? `${decisionLabel[iv.decision]} by ${iv.decidedBy}`
              : "Awaiting a human",
          ],
        ];
        return (
          <>
            <PageHeader
              title={d.candidate?.name ?? iv.interviewId}
              description={`${iv.title} · ${iv.interviewId}`}
              meta={<InterviewStatusBadge status={iv.status} />}
              breadcrumbs={[
                { label: "Interviews", to: "/interviews" },
                { label: iv.interviewId },
              ]}
              actions={
                <>
                  {!iv.outcome && (
                    <Button
                      variant="secondary"
                      onClick={async () => {
                        const { url } = await api.candidateLink(iv.interviewId);
                        await navigator.clipboard?.writeText(url);
                        toast.success("Candidate link copied");
                      }}
                    >
                      <Copy aria-hidden />
                      Candidate link
                    </Button>
                  )}
                  {!iv.outcome && me?.role !== "reviewer" && (
                    <SendInviteButton
                      interviewId={iv.interviewId}
                      onSent={() => void detail.reload()}
                    />
                  )}
                  {iv.evaluationStatus === "completed" && (
                    <Button asChild variant="secondary">
                      <Link to={`/reports/${iv.interviewId}`}>
                        <FileBarChart2 aria-hidden />
                        Fit report
                      </Link>
                    </Button>
                  )}
                  {me?.role === "admin" && !iv.outcome && (
                    <Button
                      variant="ghost"
                      onClick={async () => {
                        if (
                          !confirm(
                            "Mark this interview as a platform failure? It will never be charged.",
                          )
                        )
                          return;
                        await api.platformFailure(
                          iv.interviewId,
                          "marked by admin from the console",
                        );
                        await detail.reload();
                      }}
                    >
                      <ServerCrash aria-hidden />
                      Platform failure
                    </Button>
                  )}
                </>
              }
            />
            <div className="grid gap-6 lg:grid-cols-3">
              <div className="space-y-6 lg:col-span-2">
                <Card>
                  <CardHeader>
                    <div>
                      <CardTitle>
                        Configured questions and captured answers
                      </CardTitle>
                      <CardDescription>
                        {answered} of {iv.questions.length} answered. Answer
                        segments are append-only — never overwritten.
                      </CardDescription>
                    </div>
                  </CardHeader>
                  <CardContent>
                    <ol className="space-y-3">
                      {iv.questions.map((q) => {
                        const p = iv.progress.find(
                          (x) => x.questionId === q.questionId,
                        )!;
                        const Icon = statusIcon[p.status];
                        const segs = d.segments.filter(
                          (s) => s.questionId === q.questionId,
                        );
                        const rating = d.ratings?.find(
                          (r) => r.questionId === q.questionId,
                        );
                        return (
                          <li
                            key={q.questionId}
                            className="rounded-md border border-border p-3"
                          >
                            <div className="flex gap-3">
                              <Icon
                                aria-label={p.status}
                                className={`mt-0.5 size-4 shrink-0 ${p.status === "answered" ? "text-success" : "text-ink-muted"}`}
                              />
                              <div className="min-w-0 flex-1">
                                <div className="flex items-start justify-between gap-3">
                                  <p className="text-sm text-ink">
                                    <span className="mr-1 font-medium text-ink-muted">
                                      Q{q.ordinal}.
                                    </span>
                                    {q.text}
                                  </p>
                                  {rating && (
                                    <span
                                      className="shrink-0 rounded-md border border-border bg-surface-muted px-2 py-0.5 text-sm font-semibold text-ink tabular-nums"
                                      title={
                                        rating.score === null
                                          ? `${rating.label.replace(/_/g, " ")} — not scored, not wrong`
                                          : `Rating ${rating.score} of ${rating.maxScore}`
                                      }
                                    >
                                      {rating.score === null ? (
                                        <span className="text-xs font-medium text-ink-muted">
                                          Not scored
                                        </span>
                                      ) : (
                                        `${rating.score}/${rating.maxScore}`
                                      )}
                                    </span>
                                  )}
                                </div>
                                <div className="mt-1.5 flex flex-wrap gap-1.5">
                                  <Badge tone="primary">{q.competency}</Badge>
                                  <Badge>{q.answerType}</Badge>
                                  <Badge>weight {q.weight}</Badge>
                                  <Badge>{p.status.replace("_", " ")}</Badge>
                                  {p.attempts > 1 && (
                                    <Badge tone="warning">
                                      asked {p.attempts}×
                                    </Badge>
                                  )}
                                </div>
                                {segs.map((s) => (
                                  <p
                                    key={s.segmentId}
                                    className={`mt-2 border-l-2 pl-2 text-sm whitespace-pre-wrap ${s.excludedReason ? "border-warning/40 text-ink-muted" : "border-primary/30 text-ink-secondary"}`}
                                  >
                                    {s.transcript || <em>(silence)</em>}
                                    <span className="mt-0.5 block text-[11px] text-ink-muted">
                                      seq {s.seq} · {s.kind} · {s.language} ·
                                      saved {formatDateTime(s.persistedAt)}
                                      {s.excludedReason &&
                                        ` · excluded: ${s.excludedReason.replace(/_/g, " ")}`}
                                    </span>
                                  </p>
                                ))}
                              </div>
                            </div>
                          </li>
                        );
                      })}
                    </ol>
                    {d.segments.some(
                      (s) =>
                        !iv.questions.some(
                          (q) => q.questionId === s.questionId,
                        ),
                    ) && (
                      <p className="mt-3 text-xs text-warning">
                        {
                          d.segments.filter(
                            (s) =>
                              !iv.questions.some(
                                (q) => q.questionId === s.questionId,
                              ),
                          ).length
                        }{" "}
                        segment(s) answered an unconfigured question — kept,
                        never scored.
                      </p>
                    )}
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader>
                    <div>
                      <CardTitle>Event history</CardTitle>
                      <CardDescription>
                        Applied strictly in seq order; duplicates are stored
                        once
                      </CardDescription>
                    </div>
                  </CardHeader>
                  <CardContent className="max-h-[480px] overflow-y-auto">
                    <LazyList items={d.events}>
                      {(events) => (
                        <ol className="space-y-2 border-l border-border pl-4">
                          {events.map((e) => (
                            <li key={e.eventId} className="relative">
                              <span
                                aria-hidden
                                className="absolute top-1.5 -left-[21px] size-2.5 rounded-full border-2 border-surface bg-primary"
                              />
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono text-xs text-ink">
                                  #{e.seq} {e.type}
                                </span>
                                <EventStatusBadge status={e.applyStatus} />
                              </div>
                              <p className="text-xs text-ink-muted">
                                {formatDateTime(e.occurredAt)} · {e.source}
                                {e.applyNote ? ` · ${e.applyNote}` : ""}
                              </p>
                            </li>
                          ))}
                        </ol>
                      )}
                    </LazyList>
                  </CardContent>
                </Card>
              </div>
              <div className="space-y-6">
                <Card>
                  <CardHeader>
                    <CardTitle>Summary</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <Progress
                      value={answered}
                      max={iv.questions.length}
                      label="Interview progress"
                    />
                    <dl className="space-y-2.5 text-sm">
                      {facts.map(([k, v]) => (
                        <div key={k} className="flex justify-between gap-4">
                          <dt className="text-ink-muted">{k}</dt>
                          <dd className="text-right text-ink">{v}</dd>
                        </div>
                      ))}
                      <div className="flex items-center justify-between gap-4">
                        <dt className="text-ink-muted">Evaluation</dt>
                        <dd>
                          <EvaluationStatusBadge status={iv.evaluationStatus} />
                        </dd>
                      </div>
                      {d.report && (
                        <div className="flex items-center justify-between gap-4">
                          <dt className="text-ink-muted">Fit band</dt>
                          <dd>
                            <BandBadge band={d.report.band} />
                          </dd>
                        </div>
                      )}
                    </dl>
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader>
                    <div>
                      <CardTitle>Model cost</CardTitle>
                      <CardDescription>
                        {d.cost.estimated
                          ? "Stub calls projected at Groq prices"
                          : "From Groq usage"}
                      </CardDescription>
                    </div>
                    <span className="text-lg font-semibold text-ink tabular-nums">
                      {formatUsd(d.cost.totalUsd, 5)}
                    </span>
                  </CardHeader>
                  <CardContent>
                    <ul className="space-y-1.5 text-sm">
                      {Object.entries(d.cost.byPurpose).map(([k, v]) => (
                        <li key={k} className="flex justify-between">
                          <span className="text-ink-secondary">
                            {purposeLabel[k] ?? k}{" "}
                            <span className="text-xs text-ink-muted">
                              ({v.calls} calls, {v.inputTokens + v.outputTokens}{" "}
                              tokens
                              {v.audioSeconds
                                ? `, ${Math.round(v.audioSeconds)}s audio`
                                : ""}
                              )
                            </span>
                          </span>
                          <span className="tabular-nums">
                            {formatUsd(v.costUsd, 5)}
                          </span>
                        </li>
                      ))}
                      {Object.keys(d.cost.byPurpose).length === 0 && (
                        <li className="text-ink-muted">No model calls yet.</li>
                      )}
                    </ul>
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader>
                    <div>
                      <CardTitle>Invite emails</CardTitle>
                      <CardDescription>
                        {d.emailProvider === "smtp"
                          ? "Delivered over SMTP"
                          : "Log mode — recorded, not delivered"}
                      </CardDescription>
                    </div>
                  </CardHeader>
                  <CardContent>
                    <InviteEmailList emails={d.emails ?? []} />
                  </CardContent>
                </Card>
                {d.inbox.length > 0 && (
                  <Card>
                    <CardHeader>
                      <CardTitle>Human decisions</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-2 text-sm">
                      {d.inbox.map((i) => (
                        <Link
                          key={i.itemId}
                          to={`/inbox?item=${i.itemId}`}
                          className="flex justify-between rounded-md border border-border p-2 hover:bg-surface-muted"
                        >
                          <span>{inboxKindLabel[i.kind]}</span>
                          <Badge
                            tone={
                              i.status === "pending" ? "warning" : "success"
                            }
                          >
                            {i.status === "pending"
                              ? "pending"
                              : (i.decision ?? "resolved")}
                          </Badge>
                        </Link>
                      ))}
                    </CardContent>
                  </Card>
                )}
              </div>
            </div>
          </>
        );
      }}
    </QueryState>
  );
}
