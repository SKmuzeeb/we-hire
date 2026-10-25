import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Eye, ListChecks, Search, X } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Progress } from "@/components/ui/misc";
import { PAGE_SIZE, Pagination } from "@/components/ui/pagination";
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
import {
  EvaluationStatusBadge,
  InterviewStatusBadge,
} from "@/components/feedback/StatusBadge";
import { useServices } from "@/app/providers/ServicesContext";
import { useAsync } from "@/hooks/useAsync";
import type { InterviewStatus } from "@/api/types";
import {
  channelLabel,
  decisionLabel,
  interviewStatusLabel,
} from "@/config/labels";
import { formatRelative } from "@/utils/format";

const statuses = Object.keys(interviewStatusLabel) as InterviewStatus[];

export function InterviewsPage() {
  const { api } = useServices();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const status = (params.get("status") ?? "") as InterviewStatus | "";
  const q = params.get("q") ?? "";
  const page = Math.max(1, Number(params.get("page") ?? "1") || 1);
  const set = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key !== "page") next.delete("page");
    setParams(next, { replace: true });
  };
  const list = useAsync(
    () =>
      api.interviews({
        status: status || undefined,
        q: q || undefined,
        page,
        pageSize: PAGE_SIZE,
      }),
    [status, q, page],
    { pollMs: 15_000 },
  );

  return (
    <>
      <PageHeader
        title="Interviews"
        description="Every interview in this workspace with its live state, progress, evaluation and billing."
        breadcrumbs={[{ label: "Overview", to: "/" }, { label: "Interviews" }]}
        actions={
          <Button asChild>
            <Link to="/interview-room">Schedule an interview</Link>
          </Button>
        }
      />
      <Card>
        <div className="flex flex-col gap-3 border-b border-border p-4 md:flex-row md:items-center">
          <div className="relative flex-1">
            <Search
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-muted"
            />
            <Input
              aria-label="Search interviews"
              placeholder="Search by interview ID, role or candidate name"
              className="pl-9"
              value={q}
              onChange={(e) => set("q", e.target.value)}
            />
          </div>
          <div className="md:w-56">
            <Select
              aria-label="Filter by status"
              value={status}
              onChange={(e) => set("status", e.target.value)}
            >
              <option value="">All statuses</option>
              {statuses.map((s) => (
                <option key={s} value={s}>
                  {interviewStatusLabel[s]}
                </option>
              ))}
            </Select>
          </div>
          {(status || q) && (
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
        <QueryState state={list}>
          {(data) =>
            data.items.length === 0 ? (
              <EmptyState
                icon={ListChecks}
                title={
                  status || q
                    ? "No interviews match these filters"
                    : "No interviews yet"
                }
                description="Schedule an interview from the AI Interview Room, or run a scenario in the Simulation Lab."
              />
            ) : (
              <>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Candidate</TableHead>
                      <TableHead className="hidden md:table-cell">
                        Role
                      </TableHead>
                      <TableHead>Progress</TableHead>
                      <TableHead>State</TableHead>
                      <TableHead className="hidden lg:table-cell">
                        Evaluation
                      </TableHead>
                      <TableHead className="hidden xl:table-cell">
                        Billing / decision
                      </TableHead>
                      <TableHead className="hidden sm:table-cell">
                        Updated
                      </TableHead>
                      <TableHead>
                        <span className="sr-only">Actions</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.items.map((i) => (
                      <TableRow
                        key={i.interviewId}
                        className="cursor-pointer"
                        onClick={() => navigate(`/interviews/${i.interviewId}`)}
                      >
                        <TableCell>
                          <p className="font-medium text-ink">
                            {i.candidateName}
                          </p>
                          <p className="font-mono text-[11px] text-ink-muted">
                            {i.interviewId}
                          </p>
                        </TableCell>
                        <TableCell className="hidden md:table-cell">
                          {i.title}
                          <p className="text-[11px] text-ink-muted">
                            {channelLabel[i.channel]}
                          </p>
                        </TableCell>
                        <TableCell className="min-w-28">
                          <Progress
                            value={i.answered}
                            max={i.total}
                            label={`${i.interviewId} progress`}
                          />
                          <p className="mt-1 text-[11px] tabular-nums">
                            {i.answered} of {i.total}
                            {i.interruptionCount
                              ? ` · ${i.interruptionCount} interruption${i.interruptionCount > 1 ? "s" : ""}`
                              : ""}
                          </p>
                        </TableCell>
                        <TableCell>
                          <InterviewStatusBadge status={i.status} />
                        </TableCell>
                        <TableCell className="hidden lg:table-cell">
                          <EvaluationStatusBadge status={i.evaluationStatus} />
                        </TableCell>
                        <TableCell className="hidden text-xs xl:table-cell">
                          {i.billable === null
                            ? "Not billable yet"
                            : i.billable
                              ? "Charged once"
                              : "Not charged"}
                          {i.decision && (
                            <p className="text-ink-muted">
                              {decisionLabel[i.decision]}
                            </p>
                          )}
                        </TableCell>
                        <TableCell className="hidden text-xs whitespace-nowrap sm:table-cell">
                          {formatRelative(i.updatedAt)}
                        </TableCell>
                        <TableCell className="text-right">
                          <Button
                            asChild
                            variant="ghost"
                            size="sm"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <Link
                              to={`/interviews/${i.interviewId}`}
                              aria-label={`View ${i.interviewId}`}
                            >
                              <Eye aria-hidden />
                            </Link>
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                <Pagination
                  page={data.page}
                  pageSize={data.pageSize}
                  total={data.total}
                  noun="interviews"
                  onPageChange={(n) => set("page", String(n))}
                />
              </>
            )
          }
        </QueryState>
      </Card>
    </>
  );
}
