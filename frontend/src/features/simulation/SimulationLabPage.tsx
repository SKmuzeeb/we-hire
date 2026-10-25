import { useState } from "react";
import { Link } from "react-router-dom";
import { CheckCircle2, CircleDashed, Play, XCircle } from "lucide-react";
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
import { Paginated } from "@/components/ui/pagination";
import { Notice } from "@/components/feedback/Notices";
import { QueryState } from "@/components/feedback/QueryState";
import { useAuth } from "@/app/providers/AuthContext";
import { useServices } from "@/app/providers/ServicesContext";
import { useAsync } from "@/hooks/useAsync";
import type { ScenarioRun } from "@/api/types";
import { cn } from "@/utils/cn";
import { describeCheck, describeTarget, describeValue } from "./describeCheck";

/**
 * Runs the brief's scenario files against the REAL backend pipeline (ingest →
 * apply → jobs → evaluation → Inbox) in your tenant, on a virtual clock, and
 * shows each expected vs observed assertion.
 */
export function SimulationLabPage() {
  const { api } = useServices();
  const { me } = useAuth();
  const list = useAsync(() => api.simulations(), []);
  const [selected, setSelected] = useState(1);
  const [runs, setRuns] = useState<Record<number, ScenarioRun>>({});
  const [running, setRunning] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const isAdmin = me?.role === "admin";

  const run = async (n: number) => {
    setRunning(n);
    setError(null);
    try {
      const r = await api.runSimulation(n);
      setRuns((x) => ({ ...x, [n]: r }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Run failed");
    } finally {
      setRunning(null);
    }
  };

  return (
    <>
      <PageHeader
        title="Simulation Lab"
        description="The 28 assessment scenarios as executable files. Each run drives the real backend pipeline in your workspace and checks the expected outcome."
        breadcrumbs={[
          { label: "Overview", to: "/" },
          { label: "Simulation Lab" },
        ]}
      />
      <Notice tone="info" title="What a run does" className="mb-6">
        Creates synthetic interviews in your tenant, delivers the scenario’s
        events with its faults (duplicates, reordering, delays, crashes),
        advances a virtual clock so timers fire, then checks every expectation.
        Runs are real data — they appear in Interviews, Reports and the Inbox.
        {!isAdmin && " Only admins can start runs."}
      </Notice>
      <QueryState state={list}>
        {(scenarios) => {
          const s =
            scenarios.find((x) => x.number === selected) ?? scenarios[0]!;
          const r = runs[s.number];
          return (
            <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_480px]">
              <Card className="h-fit">
                <Paginated items={scenarios} noun="scenarios">
                  {(pageScenarios) => (
                    <ul
                      className="divide-y divide-border"
                      aria-label="Scenarios"
                    >
                      {pageScenarios.map((x) => {
                        const res = runs[x.number];
                        return (
                          <li key={x.number}>
                            <button
                              type="button"
                              onClick={() => setSelected(x.number)}
                              aria-current={
                                x.number === s.number ? "true" : undefined
                              }
                              className={cn(
                                "flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-surface-muted/60",
                                x.number === s.number && "bg-primary-soft/60",
                              )}
                            >
                              <span className="w-6 text-xs font-medium text-ink-muted tabular-nums">
                                {x.number}
                              </span>
                              <span className="min-w-0 flex-1 truncate text-sm text-ink">
                                {x.title}
                              </span>
                              <span className="hidden gap-1 sm:flex">
                                {x.proves.slice(0, 3).map((p) => (
                                  <Badge key={p}>{p}</Badge>
                                ))}
                              </span>
                              {res ? (
                                res.passed ? (
                                  <CheckCircle2
                                    aria-label="passed"
                                    className="size-4 text-success"
                                  />
                                ) : (
                                  <XCircle
                                    aria-label="failed"
                                    className="size-4 text-danger"
                                  />
                                )
                              ) : (
                                <CircleDashed
                                  aria-label="not run"
                                  className="size-4 text-ink-muted"
                                />
                              )}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </Paginated>
              </Card>
              <Card className="h-fit lg:sticky lg:top-20">
                <CardHeader>
                  <div>
                    <CardTitle>
                      {s.number}. {s.title}
                    </CardTitle>
                    <CardDescription>
                      Proves {s.proves.join(", ")} · {s.interviews} interview
                      {s.interviews > 1 ? "s" : ""}
                    </CardDescription>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4 text-sm">
                  <p className="text-ink-secondary">{s.description}</p>
                  <details>
                    <summary className="cursor-pointer text-xs font-medium text-ink-secondary">
                      Expected (from the scenario file)
                    </summary>
                    <pre className="mt-2 max-h-48 overflow-auto rounded-md bg-surface-muted p-2 font-mono text-[11px]">
                      {JSON.stringify(s.expected, null, 2)}
                    </pre>
                  </details>
                  <Button
                    className="w-full"
                    disabled={!isAdmin || running !== null}
                    onClick={() => void run(s.number)}
                    title={isAdmin ? undefined : "Admins only"}
                  >
                    <Play aria-hidden />
                    {running === s.number
                      ? `Running${s.interviews > 50 ? " (300 interviews — about a minute)" : ""}…`
                      : "Run scenario"}
                  </Button>
                  {error && (
                    <p role="alert" className="text-danger">
                      {error}
                    </p>
                  )}
                  {r && (
                    <div className="space-y-3">
                      {(() => {
                        const failed = r.assertions.filter(
                          (a) => !a.pass,
                        ).length;
                        return (
                          <div
                            className={cn(
                              "rounded-md px-3 py-2",
                              r.passed
                                ? "bg-success-soft text-success"
                                : "bg-danger-soft text-danger",
                            )}
                          >
                            <p className="font-semibold">
                              {r.passed
                                ? `Passed: all ${r.assertions.length} checks matched`
                                : `${failed} of ${r.assertions.length} checks did not match`}
                            </p>
                            <p className="text-xs opacity-90">
                              {r.eventsDelivered} events delivered in{" "}
                              {(r.durationMs / 1000).toFixed(1)} s
                            </p>
                          </div>
                        );
                      })()}
                      <p className="text-xs text-ink-muted">
                        Each check compares what the scenario expects with what
                        actually happened in this run. Scored with the built-in
                        deterministic scorer, so runs are repeatable and use no
                        AI quota.
                      </p>
                      <ul
                        className="divide-y divide-border rounded-md border border-border"
                        aria-label="Checks"
                      >
                        {r.assertions.map((a, i) => (
                          <li
                            key={i}
                            className={cn(
                              "flex gap-2 px-3 py-2",
                              !a.pass && "bg-danger-soft/40",
                            )}
                          >
                            {a.pass ? (
                              <CheckCircle2
                                aria-label="matched"
                                className="mt-0.5 size-4 shrink-0 text-success"
                              />
                            ) : (
                              <XCircle
                                aria-label="did not match"
                                className="mt-0.5 size-4 shrink-0 text-danger"
                              />
                            )}
                            <div className="min-w-0 text-sm">
                              <p className="text-ink">
                                <span className="text-ink-muted">
                                  {describeTarget(a.target)} ·{" "}
                                </span>
                                {describeCheck(a.check)}
                              </p>
                              <p
                                className={cn(
                                  "text-xs break-words",
                                  a.pass ? "text-ink-muted" : "text-danger",
                                )}
                              >
                                {a.pass
                                  ? describeValue(a.actual)
                                  : `Expected ${describeValue(a.expected)}, got ${describeValue(a.actual)}`}
                              </p>
                            </div>
                          </li>
                        ))}
                      </ul>
                      {r.notes.length > 0 && (
                        <p className="text-xs text-ink-muted">
                          Notes: {r.notes.join(" · ")}
                        </p>
                      )}
                      <div className="flex flex-wrap gap-2 pt-1">
                        {Object.entries(r.interviews)
                          .slice(0, 6)
                          .map(([k, id]) => (
                            <Link
                              key={id}
                              to={`/interviews/${id}`}
                              className="text-xs text-primary hover:underline"
                            >
                              Open {describeTarget(k).toLowerCase()} →
                            </Link>
                          ))}
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          );
        }}
      </QueryState>
    </>
  );
}
