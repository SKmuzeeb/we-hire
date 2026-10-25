import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Copy, ExternalLink, PlayCircle } from "lucide-react";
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
import { Notice } from "@/components/feedback/Notices";
import { QueryState } from "@/components/feedback/QueryState";
import { useServices } from "@/app/providers/ServicesContext";
import { useAsync } from "@/hooks/useAsync";
import { ApiError } from "@/api/client";
import type { Interview } from "@/api/types";
import {
  InviteEmailStatus,
  inviteToast,
} from "@/features/interviews/InviteEmails";

const TIMEZONES = [
  "Asia/Kolkata",
  "Asia/Singapore",
  "Europe/London",
  "Europe/Berlin",
  "America/New_York",
  "America/Los_Angeles",
  "Australia/Sydney",
  "UTC",
];

/**
 * Schedule an interview: the backend generates 8–10 configured questions from
 * the job description (Groq or the deterministic fallback), stores them, and
 * returns a signed candidate link.
 */
export function InterviewRoomPage() {
  const { api } = useServices();
  const jds = useAsync(() => api.jobDescriptions(), []);
  const [form, setForm] = useState({
    name: "",
    email: "",
    jobDescriptionId: "",
    channel: "voice",
    timezone: "Asia/Kolkata",
    plannedDurationMin: 30,
    deadlineHours: 72,
    questionCount: 8,
  });
  const [sendInvite, setSendInvite] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{
    interview: Interview;
    candidateLink: string;
  } | null>(null);
  const set = (k: keyof typeof form, v: string | number) =>
    setForm((f) => ({ ...f, [k]: v }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const jobDescriptionId =
      form.jobDescriptionId || jds.data?.[0]?.jobDescriptionId;
    if (
      !form.name.trim() ||
      !/^\S+@\S+\.\S+$/.test(form.email) ||
      !jobDescriptionId
    ) {
      setError("Enter a candidate name, a valid email and a job description.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const r = await api.createInterview({
        candidate: { name: form.name.trim(), email: form.email.trim() },
        jobDescriptionId,
        channel: form.channel,
        timezone: form.timezone,
        plannedDurationMin: Number(form.plannedDurationMin),
        deadlineHours: Number(form.deadlineHours),
        questionCount: Number(form.questionCount),
        sendInvite,
      });
      setCreated(r);
      toast.success("Interview scheduled", {
        description: `${r.interview.questions.length} configured questions saved.`,
      });
      inviteToast(r.invite, r.emailProvider);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? `${err.message}${Array.isArray(err.body.issues) ? `: ${(err.body.issues as { path: string; message: string }[]).map((i) => `${i.path} ${i.message}`).join("; ")}` : ""}`
          : "Could not schedule the interview",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        title="AI Interview Room"
        description="Schedule an interview from a job description and send the candidate their link. The candidate room runs full-screen with camera, voice or text."
        breadcrumbs={[
          { label: "Overview", to: "/" },
          { label: "AI Interview Room" },
        ]}
      />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Schedule an interview</CardTitle>
              <CardDescription>
                Use synthetic candidates only in this prototype.
              </CardDescription>
            </div>
          </CardHeader>
          <CardContent>
            <QueryState state={jds} rows={6}>
              {(list) => (
                <form
                  className="grid gap-4 sm:grid-cols-2"
                  onSubmit={submit}
                  noValidate
                >
                  <div className="space-y-1.5">
                    <Label htmlFor="c-name">Candidate name</Label>
                    <Input
                      id="c-name"
                      value={form.name}
                      onChange={(e) => set("name", e.target.value)}
                      placeholder="Synthetic Candidate"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="c-email">Candidate email</Label>
                    <Input
                      id="c-email"
                      type="email"
                      value={form.email}
                      onChange={(e) => set("email", e.target.value)}
                      placeholder="name@candidate.example.test"
                    />
                  </div>
                  <div className="space-y-1.5 sm:col-span-2">
                    <div className="flex items-center justify-between">
                      <Label htmlFor="c-jd">Job description</Label>
                      <Link
                        to="/job-descriptions"
                        className="text-xs text-primary hover:underline"
                      >
                        + Create a job description
                      </Link>
                    </div>
                    <Select
                      id="c-jd"
                      value={
                        form.jobDescriptionId || list[0]?.jobDescriptionId || ""
                      }
                      onChange={(e) => set("jobDescriptionId", e.target.value)}
                    >
                      {list.map((j) => (
                        <option
                          key={j.jobDescriptionId}
                          value={j.jobDescriptionId}
                        >
                          {j.title} ({j.seniority}) — {j.requiredSkills.length}{" "}
                          skills
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="c-channel">Channel</Label>
                    <Select
                      id="c-channel"
                      value={form.channel}
                      onChange={(e) => set("channel", e.target.value)}
                    >
                      <option value="voice">Voice (browser)</option>
                      <option value="avatar">Avatar (3D interviewer)</option>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="c-tz">Candidate timezone</Label>
                    <Select
                      id="c-tz"
                      value={form.timezone}
                      onChange={(e) => set("timezone", e.target.value)}
                    >
                      {TIMEZONES.map((t) => (
                        <option key={t}>{t}</option>
                      ))}
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="c-qc">Questions</Label>
                    <Select
                      id="c-qc"
                      value={form.questionCount}
                      onChange={(e) =>
                        set("questionCount", Number(e.target.value))
                      }
                    >
                      {[8, 9, 10].map((n) => (
                        <option key={n}>{n}</option>
                      ))}
                    </Select>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <Label htmlFor="c-dur">Minutes</Label>
                      <Input
                        id="c-dur"
                        type="number"
                        min={5}
                        max={120}
                        value={form.plannedDurationMin}
                        onChange={(e) =>
                          set("plannedDurationMin", Number(e.target.value))
                        }
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="c-dl">Deadline (h)</Label>
                      <Input
                        id="c-dl"
                        type="number"
                        min={1}
                        max={720}
                        value={form.deadlineHours}
                        onChange={(e) =>
                          set("deadlineHours", Number(e.target.value))
                        }
                      />
                    </div>
                  </div>
                  <label className="flex items-center gap-2 text-sm text-ink sm:col-span-2">
                    <input
                      type="checkbox"
                      className="size-4 accent-[var(--color-primary)]"
                      checked={sendInvite}
                      onChange={(e) => setSendInvite(e.target.checked)}
                    />
                    Email the interview link to the candidate
                  </label>
                  {error && (
                    <p
                      role="alert"
                      className="text-sm text-danger sm:col-span-2"
                    >
                      {error}
                    </p>
                  )}
                  <Button
                    type="submit"
                    className="sm:col-span-2"
                    disabled={busy}
                  >
                    <PlayCircle aria-hidden />
                    {busy
                      ? "Generating questions…"
                      : sendInvite
                        ? "Schedule & email invite"
                        : "Schedule interview"}
                  </Button>
                </form>
              )}
            </QueryState>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div>
              <CardTitle>
                {created ? "Interview scheduled" : "Configured questions"}
              </CardTitle>
              <CardDescription>
                {created
                  ? `Plan source: ${created.interview.questionPlanSource.provider} (${created.interview.questionPlanSource.modelId}). Only these question IDs are ever asked or scored.`
                  : "Generated from the job description when you schedule. Fixed for the interview."}
              </CardDescription>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {created ? (
              <>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="secondary"
                    onClick={() => {
                      void navigator.clipboard?.writeText(
                        created.candidateLink,
                      );
                      toast.success("Candidate link copied");
                    }}
                  >
                    <Copy aria-hidden />
                    Copy candidate link
                  </Button>
                  <Button asChild variant="secondary">
                    <a
                      href={created.candidateLink}
                      target="_blank"
                      rel="noreferrer"
                    >
                      <ExternalLink aria-hidden />
                      Open as candidate
                    </a>
                  </Button>
                  <Button asChild variant="ghost">
                    <Link to={`/interviews/${created.interview.interviewId}`}>
                      Interview details
                    </Link>
                  </Button>
                </div>
                <section aria-labelledby="invite-heading" className="space-y-2">
                  <h3
                    id="invite-heading"
                    className="text-sm font-medium text-ink"
                  >
                    Invite email
                  </h3>
                  <InviteEmailStatus
                    interviewId={created.interview.interviewId}
                  />
                </section>
                <ol className="divide-y divide-border rounded-md border border-border">
                  {created.interview.questions.map((q) => (
                    <li
                      key={q.questionId}
                      className="flex flex-col gap-1.5 p-3"
                    >
                      <p className="text-sm text-ink">
                        <span className="mr-1 text-xs font-medium text-ink-muted">
                          Q{q.ordinal}
                        </span>
                        {q.text}
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        <Badge tone="primary">{q.competency}</Badge>
                        <Badge>{q.answerType}</Badge>
                        <Badge>weight {q.weight}</Badge>
                        <Badge
                          title="Rubric key points"
                          className="h-auto whitespace-normal"
                        >
                          {q.keyPoints.join(" · ")}
                        </Badge>
                      </div>
                    </li>
                  ))}
                </ol>
              </>
            ) : (
              <Notice tone="info" title="How it works">
                The backend asks the configured LLM (Groq when enabled,
                otherwise a deterministic generator) for 8–10 questions, each
                with a competency, weight, open/closed type and rubric key
                points. The candidate link carries a signed token scoped to that
                one interview.
              </Notice>
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
