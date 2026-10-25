import { useNavigate } from "react-router-dom";
import { FileBarChart2, ShieldAlert } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { Card } from "@/components/ui/card";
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
import { HumanDecisionStatement } from "@/components/feedback/Notices";
import { QueryState } from "@/components/feedback/QueryState";
import { BandBadge } from "@/components/feedback/StatusBadge";
import { useServices } from "@/app/providers/ServicesContext";
import { useAsync } from "@/hooks/useAsync";
import { formatDateTime } from "@/utils/format";

export function ReportsPage() {
  const { api } = useServices();
  const navigate = useNavigate();
  const reports = useAsync(() => api.reports(), [], { pollMs: 20_000 });
  return (
    <>
      <PageHeader
        title="Evaluation Reports"
        description="Fit reports: per-question labels, scores and evidence, aggregated by competency. Every report is pending human review."
        breadcrumbs={[
          { label: "Overview", to: "/" },
          { label: "Evaluation Reports" },
        ]}
      />
      <Card>
        <QueryState state={reports}>
          {(list) =>
            list.length === 0 ? (
              <EmptyState
                icon={FileBarChart2}
                title="No reports yet"
                description="A report is generated when an interview ends (completed, withdrawn or expired). Interrupted interviews wait up to 48 hours for the candidate to continue."
              />
            ) : (
              <Paginated items={list} noun="reports">
                {(rows) => (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Interview</TableHead>
                        <TableHead>Band</TableHead>
                        <TableHead>Overall</TableHead>
                        <TableHead className="hidden md:table-cell">
                          Coverage
                        </TableHead>
                        <TableHead className="hidden lg:table-cell">
                          Flags
                        </TableHead>
                        <TableHead className="hidden lg:table-cell">
                          Model / rubric
                        </TableHead>
                        <TableHead className="hidden sm:table-cell">
                          Generated
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {rows.map((r) => (
                        <TableRow
                          key={r.interviewId}
                          tabIndex={0}
                          className="cursor-pointer"
                          onClick={() => navigate(`/reports/${r.interviewId}`)}
                          onKeyDown={(e) =>
                            e.key === "Enter" &&
                            navigate(`/reports/${r.interviewId}`)
                          }
                        >
                          <TableCell className="font-mono text-xs text-ink">
                            {r.interviewId}
                          </TableCell>
                          <TableCell>
                            <BandBadge band={r.band} />
                          </TableCell>
                          <TableCell className="tabular-nums">
                            {r.overall === null ? "—" : `${r.overall}%`}
                          </TableCell>
                          <TableCell className="hidden tabular-nums md:table-cell">
                            {Math.round(r.coverage * 100)}%
                          </TableCell>
                          <TableCell className="hidden lg:table-cell">
                            {r.integrityFlagCount ? (
                              <Badge tone="danger">
                                <ShieldAlert aria-hidden />
                                {r.integrityFlagCount}
                              </Badge>
                            ) : (
                              <span className="text-xs text-ink-muted">
                                None
                              </span>
                            )}
                          </TableCell>
                          <TableCell className="hidden font-mono text-[11px] lg:table-cell">
                            {r.modelId}
                            <br />
                            {r.rubricVersion}
                          </TableCell>
                          <TableCell className="hidden text-xs sm:table-cell">
                            {formatDateTime(r.createdAt)}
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
      <HumanDecisionStatement className="mt-6" />
    </>
  );
}
