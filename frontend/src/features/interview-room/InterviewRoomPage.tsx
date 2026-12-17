import { useEffect, useState, type FormEvent } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { AlertCircle, ArrowLeft, ArrowRight, CalendarCheck2, CheckCircle2, Code2, Copy, ExternalLink, ListChecks, Loader2, PlayCircle, XCircle } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input, Label, Select } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Notice } from '@/components/feedback/Notices'
import { QueryState } from '@/components/feedback/QueryState'
import { useServices } from '@/app/providers/ServicesContext'
import { useAuth } from '@/app/providers/AuthContext'
import { useAsync } from '@/hooks/useAsync'
import { ApiError } from '@/api/client'
import type { EditableQuestion, EmailProvider, Interview, InviteEmail } from '@/api/types'
import { Progress } from '@/components/ui/misc'
import { CandidateEmails, mergeCandidates, parseCandidates, type CandidateEntry } from './CandidateEmails'
import { InviteEmailStatus, inviteToast } from '@/features/interviews/InviteEmails'
import { QuestionEditor, questionProblems } from '@/features/interviews/QuestionEditor'
import { CodingCard } from '@/features/evaluation/CodingCard'

/** The count box accepts free typing; plan and system caps apply when the number is used. */
const clampCount = (n: number) => Math.max(1, Math.min(20, Math.round(n) || 1))

const TIMEZONES = ['Asia/Kolkata', 'Asia/Singapore', 'Europe/London', 'Europe/Berlin', 'America/New_York', 'America/Los_Angeles', 'Australia/Sydney', 'UTC']

/** One row of a batch: scheduled (with its link) or failed (with the reason). */
interface BatchResult {
  candidate: CandidateEntry
  interview?: Interview
  candidateLink?: string
  invite?: InviteEmail | null
  apiRequest?: { method: 'POST'; path: '/interviews'; status: number | null; correlationId: string | null }
  error?: string
}

interface PendingSchedule {
  jobDescriptionId: string
  candidates: CandidateEntry[]
}

interface ScheduleOutcome {
  kind: 'success' | 'partial' | 'failure'
  results: BatchResult[]
}

const errorText = (err: unknown) =>
  err instanceof ApiError ? `${err.message}${Array.isArray(err.body.issues) ? `: ${(err.body.issues as { path: string; message: string }[]).map((i) => `${i.path} ${i.message}`).join('; ')}` : ''}` : 'Could not schedule the interview'

function StepHeading({ number, title, description }: { number: string; title: string; description: string }) {
  return (
    <div className="flex items-start gap-3">
      <span className={`grid ${number.length > 2 ? 'min-h-8 min-w-8 px-1.5' : 'size-8'} shrink-0 place-items-center rounded-full bg-primary text-xs font-semibold text-ink-inverse`}>{number}</span>
      <div className="min-w-0">
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </div>
    </div>
  )
}

function InterviewSteps({ active }: { active: 1 | 2 | 3 }) {
  const steps = [
    { number: 1, title: 'Candidates & role' },
    { number: 2, title: 'Setup & AI questions' },
    { number: 3, title: 'Review & invite' },
  ] as const

  return (
    <nav aria-label="Interview creation steps" className="mb-6 rounded-2xl border border-border bg-surface p-4">
      <ol className="grid gap-4 sm:grid-cols-3">
        {steps.map((step) => (
          <li key={step.number} aria-current={active === step.number ? 'step' : undefined}>
            <div className={`mb-3 h-1 rounded-full ${active >= step.number ? 'bg-primary' : 'bg-surface-sunken'}`} />
            <div className="flex items-center gap-2.5">
              <span className={`grid size-7 shrink-0 place-items-center rounded-full text-xs font-semibold ${active === step.number ? 'bg-primary text-ink-inverse' : active > step.number ? 'bg-success-soft text-success' : 'bg-surface-muted text-ink-muted'}`}>
                {active > step.number ? <CheckCircle2 aria-hidden className="size-4" /> : step.number}
              </span>
              <div>
                <p className={`text-xs ${active === step.number ? 'font-semibold text-ink' : 'font-medium text-ink-muted'}`}>Step {step.number}</p>
                <p className={`text-sm ${active === step.number ? 'font-medium text-ink' : 'text-ink-secondary'}`}>{step.title}</p>
              </div>
            </div>
          </li>
        ))}
      </ol>
    </nav>
  )
}

/**
 * Schedule interviews for one or many candidates (multi-email). Questions can be generated from the job description and reviewed first (edit, delete,
 * add, reorder, generate more), or generated automatically when scheduling. The backend stores them and returns
 * a signed candidate link. With several candidates, each gets their own interview and, by default, their own
 * questions: every new set is generated avoiding the questions the earlier candidates in the batch got.
 */
export function InterviewRoomPage() {
  const { api } = useServices()
  const { me, refresh } = useAuth()
  const [searchParams] = useSearchParams()
  const outOfCredits = Boolean(me?.creditsRequired) && (me?.credits ?? 0) < 1
  const jds = useAsync(() => api.jobDescriptions(), [])
  const billing = useAsync(() => api.billing(), [])
  // Candidates handed over from Resume Screening (the ATS shortlist).
  const handoff = (useLocation().state ?? null) as { candidates?: CandidateEntry[]; jobDescriptionId?: string } | null
  const [candidates, setCandidates] = useState<CandidateEntry[]>(() => mergeCandidates([], handoff?.candidates ?? []))
  const [stage, setStage] = useState<1 | 2 | 3>(1)
  // Round 2: an optional technical coding round after the voice interview (needs the code runner).
  const codingInfo = useAsync(() => api.codingAvailability().catch(() => null), [])
  const [coding, setCoding] = useState({ enabled: false, questionCount: 2, visibleTests: 2 })
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [results, setResults] = useState<BatchResult[] | null>(null)
  const [pendingSchedule, setPendingSchedule] = useState<PendingSchedule | null>(null)
  const [scheduleOutcome, setScheduleOutcome] = useState<ScheduleOutcome | null>(null)
  const [form, setForm] = useState({ jobDescriptionId: handoff?.jobDescriptionId ?? searchParams.get('jobDescriptionId') ?? '', channel: 'voice', timezone: 'Asia/Kolkata', plannedDurationMin: 30, deadlineHours: 72, questionCount: 8 })
  const [sendInvite, setSendInvite] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const okResults = (results ?? []).filter((r) => r.interview)
  // One candidate scheduled: show its full detail view (questions, link, invite status).
  const created = results?.length === 1 && results[0]!.interview ? { interview: results[0]!.interview, candidateLink: results[0]!.candidateLink! } : null
  const set = (k: keyof typeof form, v: string | number) => setForm((f) => ({ ...f, [k]: v }))
  // AI-generated questions are previewed in Step 2 and edited manually in Step 3.
  const [drafted, setDrafted] = useState<EditableQuestion[] | null>(null)
  const [skills, setSkills] = useState<string[]>([])
  const [generating, setGenerating] = useState(false)
  const planFeatures = billing.data?.plans.find((plan) => plan.planId === 'custom')?.features
  const questionLimit = planFeatures?.questionLimit ?? 30
  const codingQuestionLimit = planFeatures?.codingQuestionLimit ?? 3
  const jdId = () => form.jobDescriptionId || jds.data?.[0]?.jobDescriptionId || ''
  const pendingJobTitle = jds.data?.find((job) => job.jobDescriptionId === pendingSchedule?.jobDescriptionId)?.title

  useEffect(() => {
    if (planFeatures?.includeCodingRound === false) setCoding((current) => ({ ...current, enabled: false }))
  }, [planFeatures?.includeCodingRound])

  const generate = async (count: number, mode: 'more' | 'replace') => {
    if (!jdId()) return
    const boundedCount = Math.min(clampCount(count), questionLimit)
    setGenerating(true)
    setError(null)
    try {
      // Never repeat a question already in the list (also when regenerating, so the new set is fresh).
      const r = await api.draftQuestions(jdId(), { count: boundedCount, avoid: (drafted ?? []).map((q) => q.text) })
      setSkills(r.skills)
      setDrafted(mode === 'more' ? [...(drafted ?? []), ...r.questions] : r.questions)
      toast.success(mode === 'more' ? `${r.questions.length} questions added` : `${r.questions.length} questions generated`, { description: 'Review and edit them before scheduling.' })
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not generate questions')
    } finally {
      setGenerating(false)
    }
  }

  const continueToSetup = () => {
    const typed = (document.getElementById('c-emails') as HTMLInputElement | null)?.value ?? ''
    const parsed = parseCandidates(typed)
    if (parsed.invalid.length) {
      setError(`Fix or remove these invalid email addresses: ${parsed.invalid.slice(0, 3).join(', ')}${parsed.invalid.length > 3 ? '…' : ''}`)
      return
    }
    const list = typed.trim() ? mergeCandidates(candidates, parsed.found) : candidates
    if (!list.length) {
      setError('Add at least one candidate email to continue.')
      return
    }
    if (list.some((candidate) => !candidate.name.trim())) {
      setError('Add a name for every candidate before continuing.')
      return
    }
    const jobDescriptionId = form.jobDescriptionId || jds.data?.[0]?.jobDescriptionId
    if (!jobDescriptionId) {
      setError('Choose a job description before continuing.')
      return
    }
    setCandidates(list)
    if (!form.jobDescriptionId) set('jobDescriptionId', jobDescriptionId)
    setError(null)
    setResults(null)
    setStage(2)
  }

  const continueToReview = () => {
    const problems = questionProblems(drafted ?? [], questionLimit)
    if (problems.length) {
      setError(problems.join(' '))
      return
    }
    setError(null)
    setResults(null)
    setStage(3)
  }

  const startAnother = () => {
    setCandidates([])
    setDrafted(null)
    setSkills([])
    setResults(null)
    setError(null)
    setStage(1)
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (stage !== 3) {
      setError('Generate questions in Step 2 before reviewing and scheduling.')
      return
    }
    const jobDescriptionId = form.jobDescriptionId || jds.data?.[0]?.jobDescriptionId
    // An address still in the box counts too.
    const typed = (document.getElementById('c-emails') as HTMLInputElement | null)?.value ?? ''
    const list = typed.trim() ? mergeCandidates(candidates, parseCandidates(typed).found) : candidates
    if (!list.length || !jobDescriptionId) {
      setError('Add at least one candidate email and choose a job description.')
      return
    }
    if (list.some((c) => !c.name.trim())) {
      setError('Every candidate needs a name.')
      return
    }
    if (me?.creditsRequired && (me.credits ?? 0) < list.length) {
      setError(`${list.length} candidates need ${list.length} interview credits; you have ${me.credits ?? 0}.`)
      return
    }
    const problems = drafted ? questionProblems(drafted, questionLimit) : []
    if (problems.length) {
      setError(problems.join(' '))
      return
    }
    setError(null)
    setScheduleOutcome(null)
    setPendingSchedule({ jobDescriptionId, candidates: list })
  }

  const schedule = async ({ jobDescriptionId, candidates: list }: PendingSchedule) => {
    setBusy(true)
    setError(null)
    setResults(null)
    setProgress({ done: 0, total: list.length })
    const out: BatchResult[] = []
    const used: string[] = (drafted ?? []).map((q) => q.text)
    for (const [i, candidate] of list.entries()) {
      // Every candidate gets different questions: the reviewed list goes to the first candidate; everyone after gets
      // a fresh set that repeats none of the earlier ones (the server also checks, and avoids recent interviews).
      const questions = i === 0 ? drafted : null
      try {
        const r = await api.createInterview({
          candidate: { name: candidate.name.trim(), email: candidate.email.trim() },
          jobDescriptionId,
          channel: form.channel,
          timezone: form.timezone,
          plannedDurationMin: Number(form.plannedDurationMin),
          deadlineHours: Number(form.deadlineHours),
          questionCount: Math.min(clampCount(form.questionCount), questionLimit),
          sendInvite,
          coding: coding.enabled ? { questionCount: Math.min(coding.questionCount, codingQuestionLimit), visibleTests: coding.visibleTests } : null,
          ...(questions ? { questions } : used.length ? { avoid: used.slice(-400) } : {}),
        })
        used.push(...r.interview.questions.map((q) => q.text))
        out.push({ candidate, interview: r.interview, candidateLink: r.candidateLink, invite: r.invite, apiRequest: r.apiRequest })
        if (list.length === 1) inviteToast(r.invite, r.emailProvider as EmailProvider)
      } catch (err) {
        out.push({
          candidate,
          error: errorText(err),
          apiRequest: {
            method: 'POST',
            path: '/interviews',
            status: err instanceof ApiError && err.status > 0 ? err.status : null,
            correlationId: err instanceof ApiError ? err.correlationId : null,
          },
        })
        // Out of credits: the rest would fail the same way.
        if (err instanceof ApiError && err.status === 402) {
          for (const rest of list.slice(i + 1)) out.push({ candidate: rest, error: 'Not scheduled: no interview credits left.' })
          setResults([...out])
          break
        }
      }
      setProgress({ done: out.length, total: list.length })
      setResults([...out])
    }
    setBusy(false)
    setProgress(null)
    void refresh()
    const ok = out.filter((r) => r.interview).length
    if (ok) {
      setDrafted(null)
      // Failed candidates stay in the list so they can be retried.
      setCandidates(list.filter((c) => out.some((r) => r.candidate.email === c.email && r.error)))
      if (ok < list.length) setStage(2)
    }
    if (!ok) setError(out[0]?.error ?? 'Could not schedule the interview')
    setPendingSchedule(null)
    setScheduleOutcome({ kind: ok === 0 ? 'failure' : ok === list.length ? 'success' : 'partial', results: out })
  }

  const confirmSchedule = () => {
    if (!pendingSchedule) return
    void schedule(pendingSchedule)
  }

  return (
    <>
      <PageHeader
        title="AI Interview Room"
        description="Add candidates, set up the interview, then review questions and send the invite."
        breadcrumbs={[{ label: 'Overview', to: '/' }, { label: 'AI Interview Room' }]}
      />
      {stage > 1 && (
        <div className="mb-2">
          <Button type="button" size="sm" variant="ghost" onClick={() => {
            setError(null)
            setStage(stage === 3 ? 2 : 1)
          }}>
            <ArrowLeft aria-hidden />
            Back to Step {stage === 3 ? 2 : 1}
          </Button>
        </div>
      )}
      <InterviewSteps active={stage} />
      {outOfCredits && (
        <Notice tone="warning" title="No interview credits left" className="mb-6">
          Each candidate interview uses one credit.{' '}
          <Link to="/billing" className="font-medium underline">
            Buy a plan
          </Link>{' '}
          to schedule candidates.
        </Notice>
      )}
      <QueryState state={jds} rows={5}>
        {(list) => (
          <form onSubmit={submit} noValidate>
            <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.15fr)_minmax(21rem,0.85fr)]">
              <div className="space-y-5">
                {stage === 1 ? (
                  <>
                    {!list.length && (
                      <Notice tone="info" title="Start with a job description">
                        Create a role first so the interview questions can match its skills.{' '}
                        <Link to="/job-descriptions" className="font-medium text-primary underline">Create a job description</Link>
                      </Notice>
                    )}
                    <Card>
                      <CardHeader>
                        <StepHeading number="01" title="Add candidates and choose a role" description="This is the only information needed to move to interview setup." />
                      </CardHeader>
                      <CardContent className="space-y-5">
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-3">
                            <Label htmlFor="c-emails">Candidate emails</Label>
                            {candidates.length > 0 && (
                              <span className="rounded-full bg-primary-soft px-2.5 py-1 text-xs font-medium text-primary-ink tabular-nums">
                                {candidates.length} of 50
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-ink-muted">Paste one or more email addresses, or upload a candidate sheet. Names can be edited before sending.</p>
                          <CandidateEmails value={candidates} onChange={setCandidates} disabled={busy} />
                        </div>
                        <div className="space-y-1.5 border-t border-border pt-4">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <Label htmlFor="c-jd">Job description</Label>
                            <Link to="/job-descriptions" className="text-xs font-medium text-primary hover:underline">Create a job description</Link>
                          </div>
                          <Select
                            id="c-jd"
                            value={form.jobDescriptionId || list[0]?.jobDescriptionId || ''}
                            disabled={!list.length}
                            onChange={(e) => {
                              set('jobDescriptionId', e.target.value)
                              setDrafted(null)
                            }}
                          >
                            {list.length ? list.map((job) => (
                              <option key={job.jobDescriptionId} value={job.jobDescriptionId}>
                                {job.title} · {job.seniority} · {job.requiredSkills.length} skills
                              </option>
                            )) : <option value="">Create a job description first</option>}
                          </Select>
                          <p className="text-xs text-ink-muted">The AI uses this role to prepare relevant interview questions.</p>
                        </div>
                        {error && <p role="alert" className="rounded-lg border border-danger/20 bg-danger-soft/40 p-3 text-sm text-danger">{error}</p>}
                        <div className="flex justify-end border-t border-border pt-4">
                          <Button type="button" onClick={continueToSetup}>
                            Continue to interview setup
                            <ArrowRight aria-hidden />
                          </Button>
                        </div>
                      </CardContent>
                    </Card>
                  </>
                ) : stage === 2 ? (
                  <>
                    <Card>
                      <CardHeader>
                        <StepHeading number="02" title="Interview setup" description="Choose how the interview runs and how long candidates have to complete it." />
                      </CardHeader>
                      <CardContent className="space-y-5">
                        <div className="grid gap-4 sm:grid-cols-2">
                          <div className="space-y-1.5">
                            <Label htmlFor="c-channel">Interview format</Label>
                            <Select id="c-channel" value={form.channel} onChange={(e) => set('channel', e.target.value)}>
                              <option value="voice">Voice interview</option>
                              <option value="avatar">3D avatar interviewer</option>
                            </Select>
                            <p className="text-xs text-ink-muted">{form.channel === 'voice' ? 'Candidates answer aloud in their browser.' : 'A 3D interviewer presents the questions.'}</p>
                          </div>
                          <div className="space-y-1.5">
                            <Label htmlFor="c-tz">Candidate timezone</Label>
                            <Select id="c-tz" value={form.timezone} onChange={(e) => set('timezone', e.target.value)}>
                              {TIMEZONES.map((timezone) => <option key={timezone}>{timezone}</option>)}
                            </Select>
                            <p className="text-xs text-ink-muted">Used for deadlines and interview messages.</p>
                          </div>
                          <div className="space-y-1.5">
                            <Label htmlFor="c-dur">Interview length (minutes)</Label>
                            <Input id="c-dur" type="number" min={5} max={120} value={form.plannedDurationMin} onChange={(e) => set('plannedDurationMin', Number(e.target.value))} />
                            <p className="text-xs text-ink-muted">Choose between 5 and 120 minutes.</p>
                          </div>
                          <div className="space-y-1.5">
                            <Label htmlFor="c-dl">Complete within (hours)</Label>
                            <Input id="c-dl" type="number" min={1} max={720} value={form.deadlineHours} onChange={(e) => set('deadlineHours', Number(e.target.value))} />
                            <p className="text-xs text-ink-muted">The link expires after this deadline.</p>
                          </div>
                        </div>
                        <div className="rounded-xl border border-border bg-surface-muted/40 p-4">
                          <label className="flex items-start gap-3 text-sm text-ink">
                            <input
                              type="checkbox"
                              className="mt-0.5 size-4 accent-[var(--color-primary)]"
                              checked={coding.enabled}
                              disabled={!codingInfo.data?.available || planFeatures?.includeCodingRound === false}
                              onChange={(e) => setCoding((current) => ({ ...current, enabled: e.target.checked }))}
                            />
                            <span className="min-w-0">
                              <span className="flex items-center gap-2 font-medium">
                                <Code2 aria-hidden className="size-4 text-primary" />
                                Add an optional coding round
                              </span>
                              <span className="mt-1 block text-xs leading-relaxed text-ink-secondary">
                                {planFeatures?.includeCodingRound === false
                                  ? 'Coding rounds are not included in your custom company plan.'
                                  : codingInfo.data?.available
                                  ? `After the interview, candidates solve job-related coding problems in ${codingInfo.data.allLanguages.filter((language) => language.runnable).map((language) => language.label).join(', ')}. Their code is checked against visible and hidden tests.`
                                  : codingInfo.loading
                                    ? 'Checking coding-round availability…'
                                    : 'Unavailable right now; the code runner must be enabled on the server.'}
                              </span>
                            </span>
                          </label>
                          {coding.enabled && (
                            <div className="mt-4 grid gap-3 border-t border-border pt-4 sm:grid-cols-2">
                              <div className="space-y-1.5">
                                <Label htmlFor="c-cq">Coding problems</Label>
                                <Select id="c-cq" value={Math.min(coding.questionCount, codingQuestionLimit)} onChange={(e) => setCoding((current) => ({ ...current, questionCount: Number(e.target.value) }))}>
                                  {Array.from({ length: codingQuestionLimit }, (_, i) => i + 1).map((count) => <option key={count} value={count}>{count}</option>)}
                                </Select>
                              </div>
                              <div className="space-y-1.5">
                                <Label htmlFor="c-ct">Visible tests per problem</Label>
                                <Select id="c-ct" value={coding.visibleTests} onChange={(e) => setCoding((current) => ({ ...current, visibleTests: Number(e.target.value) }))}>
                                  {[1, 2, 3].map((count) => <option key={count} value={count}>{count} + 4 hidden</option>)}
                                </Select>
                              </div>
                            </div>
                          )}
                        </div>
                      </CardContent>
                    </Card>
                  </>
                ) : (
                  <>
                    <Card>
                      <CardHeader>
                        <StepHeading number="03" title="Review and invite" description="Edit the questions, confirm invite delivery and schedule." />
                      </CardHeader>
                      <CardContent className="space-y-4">
                        {results && results.length > 1 ? (
                          <>
                            <p className="text-sm font-medium text-ink">{okResults.length} of {results.length} interviews scheduled</p>
                            <BatchResults results={results} />
                          </>
                        ) : created ? (
                          <>
                            <div className="rounded-xl border border-success/20 bg-success-soft/50 p-4">
                              <p className="text-sm font-medium text-ink">Your interview link is ready</p>
                              <p className="mt-1 text-xs text-ink-secondary">Share it with the candidate, or send the invite again from interview details.</p>
                            </div>
                            <div className="flex flex-wrap gap-2">
                              <Button variant="secondary" onClick={() => {
                                void navigator.clipboard?.writeText(created.candidateLink)
                                toast.success('Candidate link copied')
                              }}>
                                <Copy aria-hidden />
                                Copy candidate link
                              </Button>
                              <Button asChild variant="secondary">
                                <a href={created.candidateLink} target="_blank" rel="noreferrer">
                                  <ExternalLink aria-hidden />
                                  Preview candidate view
                                </a>
                              </Button>
                              <Button asChild variant="ghost">
                                <Link to={`/interviews/${created.interview.interviewId}`}>Interview details</Link>
                              </Button>
                            </div>
                            <section aria-labelledby="invite-heading" className="space-y-2">
                              <h3 id="invite-heading" className="text-sm font-medium text-ink">Invite status</h3>
                              {!scheduleOutcome && <InviteEmailStatus interviewId={created.interview.interviewId} />}
                            </section>
                          </>
                        ) : (
                          <>
                            <div className="rounded-xl border border-border p-4">
                              <p className="text-sm font-medium text-ink">Send the candidate their link</p>
                              <p className="mt-1 text-xs text-ink-muted">The invite includes the role, deadline and a private link to their interview.</p>
                              <label className="mt-3 flex items-start gap-3 rounded-lg bg-surface-muted/50 p-3 text-sm text-ink">
                                <input type="checkbox" className="mt-0.5 size-4 accent-[var(--color-primary)]" checked={sendInvite} onChange={(e) => setSendInvite(e.target.checked)} />
                                <span>
                                  <span className="font-medium">Email the interview link automatically</span>
                                  <span className="mt-1 block text-xs text-ink-muted">Turn this off to copy and share each link yourself.</span>
                                </span>
                              </label>
                            </div>
                            {results?.length === 1 && results[0]!.error && <Notice tone="warning" title="Interview not scheduled">{results[0]!.error}</Notice>}
                            {error && <p role="alert" className="rounded-lg border border-danger/20 bg-danger-soft/40 p-3 text-sm text-danger">{error}</p>}
                            {progress && progress.total > 1 && (
                              <div className="space-y-2 rounded-lg border border-border p-3" aria-live="polite">
                                <div className="flex justify-between gap-3 text-xs">
                                  <span className="font-medium text-ink">Scheduling interviews</span>
                                  <span className="text-ink-muted tabular-nums">{progress.done} / {progress.total}</span>
                                </div>
                                <Progress value={progress.done} max={progress.total} label="Scheduling progress" />
                              </div>
                            )}
                            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
                              <Button type="button" variant="ghost" size="sm" onClick={() => {
                                setError(null)
                                setStage(2)
                              }}>
                                Back to setup
                              </Button>
                              <p className="text-xs text-ink-muted">
                                {candidates.length} candidate{candidates.length === 1 ? '' : 's'}
                                {me?.creditsRequired ? ` · 1 credit each (${me.credits ?? 0} available)` : ''}
                              </p>
                            </div>
                            {(!results || results.some((result) => result.error)) && (
                              <Button type="submit" className="w-full" disabled={busy}>
                                <PlayCircle aria-hidden />
                                {busy
                                  ? 'Scheduling interviews…'
                                  : candidates.length > 1
                                    ? `Schedule ${candidates.length} interviews${sendInvite ? ' & email invites' : ''}`
                                    : sendInvite
                                      ? 'Schedule & email invite'
                                      : 'Schedule interview'}
                              </Button>
                            )}
                          </>
                        )}
                        {created && <Button type="button" variant="secondary" className="w-full" onClick={startAnother}>Schedule another interview</Button>}
                        {results && results.length > 1 && okResults.length === results.length && (
                          <Button type="button" variant="secondary" className="w-full" onClick={startAnother}>Schedule another batch</Button>
                        )}
                      </CardContent>
                    </Card>
                  </>
                )}
              </div>

              {stage === 1 ? (
                <Card className="h-fit">
                  <CardHeader>
                    <div>
                      <CardTitle>Your next steps</CardTitle>
                      <CardDescription>After Step 1, set up the interview and generate questions in Step 2.</CardDescription>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="flex items-start gap-3">
                      <span className="grid size-7 shrink-0 place-items-center rounded-full bg-primary-soft text-xs font-semibold text-primary-ink">02</span>
                      <div>
                        <p className="text-sm font-medium text-ink">Interview setup + AI questions</p>
                        <p className="mt-1 text-xs leading-relaxed text-ink-muted">Choose the format and timing, then generate role-specific questions.</p>
                      </div>
                    </div>
                    <div className="flex items-start gap-3">
                      <span className="grid size-7 shrink-0 place-items-center rounded-full bg-primary-soft text-xs font-semibold text-primary-ink">03</span>
                      <div>
                        <p className="text-sm font-medium text-ink">Review, edit and invite</p>
                        <p className="mt-1 text-xs leading-relaxed text-ink-muted">Make final manual edits and choose how to send the interview link.</p>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              ) : stage === 2 ? (
                <Card className="overflow-hidden">
                  <CardHeader className="border-b border-border bg-surface-muted/40">
                    <div>
                      <CardTitle>AI question generation</CardTitle>
                      <CardDescription>Use the selected job description to create a role-specific set. AI tools are only available in this step.</CardDescription>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-4 pt-5">
                    {results?.some((result) => result.error) && (
                      <Notice tone="warning" title="Some candidates still need an interview">
                        Fix any setup details, generate a fresh question set, then continue to review and retry.
                        <div className="mt-3"><BatchResults results={results} /></div>
                      </Notice>
                    )}
                    {drafted ? (
                      <>
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-success/20 bg-success-soft/40 p-3">
                          <div className="flex items-center gap-2 text-sm font-medium text-ink">
                            <CheckCircle2 aria-hidden className="size-4 text-success" />
                            {drafted.length} AI questions generated
                          </div>
                          <Button type="button" variant="ghost" size="sm" disabled={generating || busy} onClick={() => void generate(clampCount(drafted.length), 'replace')}>
                            {generating ? 'Generating…' : 'Generate another set'}
                          </Button>
                        </div>
                        <ol className="max-h-[28rem] divide-y divide-border overflow-y-auto rounded-xl border border-border" aria-label="Generated questions preview">
                          {drafted.map((question, index) => (
                            <li key={`${index}-${question.text}`} className="p-3">
                              <p className="text-sm leading-relaxed text-ink">
                                <span className="mr-2 text-xs font-semibold text-ink-muted">Q{index + 1}</span>
                                {question.text}
                              </p>
                              <div className="mt-2 flex flex-wrap gap-1.5">
                                <Badge tone="primary">{question.competency}</Badge>
                                <Badge>{question.answerType === 'open' ? 'Open answer' : 'Short answer'}</Badge>
                                <Badge>weight {question.weight}</Badge>
                              </div>
                            </li>
                          ))}
                        </ol>
                      </>
                    ) : (
                      <>
                        <div className="rounded-xl border border-border bg-surface-muted/30 p-4">
                          <Label htmlFor="c-qc">Number of questions</Label>
                          <div className="mt-2 flex flex-wrap items-center gap-2">
                              <Input id="c-qc" type="number" min={1} max={Math.min(20, questionLimit)} value={Math.min(form.questionCount, Math.min(20, questionLimit))} onChange={(e) => set('questionCount', Number(e.target.value))} className="w-24" />
                              <span className="text-xs text-ink-muted">Choose 1–{Math.min(20, questionLimit)} questions</span>
                          </div>
                          <p className="mt-2 text-xs leading-relaxed text-ink-secondary">The AI creates questions with skills and scoring points based on the selected role.</p>
                        </div>
                        <Button type="button" variant="secondary" className="w-full" disabled={generating || !list.length} onClick={() => void generate(clampCount(form.questionCount), 'replace')}>
                          <ListChecks aria-hidden />
                          {generating ? 'Generating questions…' : 'Generate questions with AI'}
                        </Button>
                        <p className="text-center text-xs text-ink-muted">You can edit the generated questions in Step 3. No AI generation controls appear there.</p>
                      </>
                    )}
                    {candidates.length > 1 && (
                      <p className="flex items-start gap-2 rounded-xl border border-primary/20 bg-primary-soft/50 p-3 text-sm text-ink" data-testid="unique-questions">
                        <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
                        <span>
                          <span className="font-medium">Different questions for every candidate</span>
                          <span className="mt-1 block text-xs text-ink-secondary">The reviewed question set is used for the first candidate. Others receive their own unique set.</span>
                        </span>
                      </p>
                    )}
                    {error && <p role="alert" className="rounded-lg border border-danger/20 bg-danger-soft/40 p-3 text-sm text-danger">{error}</p>}
                    <div className="border-t border-border pt-4">
                      <Button type="button" className="w-full" disabled={!drafted?.length || generating || busy} onClick={continueToReview}>
                        Continue to review & invite
                        <ArrowRight aria-hidden />
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ) : (
                <Card className="overflow-hidden">
                  <CardHeader className="border-b border-border bg-surface-muted/40">
                    <div>
                      <CardTitle>Review questions</CardTitle>
                      <CardDescription>Edit the prepared questions below. For AI generation, go back to Step 2.</CardDescription>
                    </div>
                  </CardHeader>
                  <CardContent className="pt-5">
                    {created ? (
                      <ol className="max-h-[70dvh] divide-y divide-border overflow-y-auto rounded-xl border border-border" aria-label="Scheduled interview questions">
                        {created.interview.questions.map((question) => (
                          <li key={question.questionId} className="p-3">
                            <p className="text-sm leading-relaxed text-ink"><span className="mr-2 text-xs font-semibold text-ink-muted">Q{question.ordinal}</span>{question.text}</p>
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              <Badge tone="primary">{question.competency}</Badge>
                              <Badge>{question.answerType}</Badge>
                              <Badge>weight {question.weight}</Badge>
                            </div>
                          </li>
                        ))}
                      </ol>
                    ) : drafted ? (
                      <QuestionEditor
                        questions={drafted}
                        onChange={setDrafted}
                        skills={skills}
                        onGenerate={(count, mode) => void generate(count, mode)}
                        allowGenerate={false}
                        busy={busy}
                        maxQuestions={questionLimit}
                      />
                    ) : results?.length ? (
                      <Notice tone="info" title="Questions saved with each interview">
                        Review each candidate’s interview from the Interviews page. Return to Step 2 to prepare questions for any failed candidate.
                      </Notice>
                    ) : (
                      <Notice tone="warning" title="Generate questions first">Return to Step 2 to generate a question set before reviewing and scheduling.</Notice>
                    )}
                  </CardContent>
                </Card>
              )}
              {created && coding.enabled && <CodingCard interviewId={created.interview.interviewId} />}
            </div>
          </form>
        )}
      </QueryState>
      <Dialog
        open={pendingSchedule !== null || scheduleOutcome !== null}
        onOpenChange={(open) => {
          if (!open && !busy) {
            setPendingSchedule(null)
            setScheduleOutcome(null)
          }
        }}
      >
        {(pendingSchedule || scheduleOutcome) && (
          <DialogContent>
            {scheduleOutcome ? (
              <>
                <div className={`mb-4 grid size-11 place-items-center rounded-full ${
                  scheduleOutcome.kind === 'success' ? 'bg-success-soft text-success' :
                    scheduleOutcome.kind === 'partial' ? 'bg-warning-soft text-warning' : 'bg-danger-soft text-danger'
                }`}>
                  {scheduleOutcome.kind === 'success'
                    ? <CheckCircle2 aria-hidden className="size-5" />
                    : scheduleOutcome.kind === 'partial'
                      ? <AlertCircle aria-hidden className="size-5" />
                      : <XCircle aria-hidden className="size-5" />}
                </div>
                <DialogHeader>
                  <DialogTitle>
                    {scheduleOutcome.kind === 'success'
                      ? scheduleOutcome.results.length === 1 ? 'Interview scheduled' : `${scheduleOutcome.results.length} of ${scheduleOutcome.results.length} interviews scheduled`
                      : scheduleOutcome.kind === 'partial'
                        ? `${scheduleOutcome.results.filter((result) => result.interview).length} of ${scheduleOutcome.results.length} interviews scheduled`
                        : 'Interview not scheduled'}
                  </DialogTitle>
                  <DialogDescription>
                    {scheduleOutcome.kind === 'success'
                      ? sendInvite
                        ? 'The interview is saved. Email delivery status will update here until the mail server accepts or rejects each invite.'
                        : 'The interview is saved. You can review it or copy the candidate link from interview details.'
                      : scheduleOutcome.kind === 'partial'
                        ? 'Some candidates were not scheduled. Review the reasons below, then retry the failed candidates.'
                        : 'No interview was created. Review the reason below and try again.'}
                  </DialogDescription>
                </DialogHeader>
                <ul className="max-h-56 divide-y divide-border overflow-y-auto rounded-lg border border-border" aria-label="Scheduling results">
                  {scheduleOutcome.results.map((result) => (
                    <li key={result.candidate.email} className="flex items-start gap-2.5 p-3">
                      {result.interview
                        ? <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
                        : <XCircle aria-hidden className="mt-0.5 size-4 shrink-0 text-danger" />}
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-ink">{result.candidate.name}</p>
                        <p className="text-xs text-ink-muted">{result.candidate.email}</p>
                        {result.apiRequest && (
                          <p role="status" className="mt-1 text-xs text-ink-muted">
                            Schedule API: <code>{result.apiRequest.method} {result.apiRequest.path}</code>
                            {' · '}
                            {result.apiRequest.status === null ? 'No HTTP response' : `HTTP ${result.apiRequest.status}`}
                            {result.apiRequest.correlationId ? ` · Ref ${result.apiRequest.correlationId}` : ''}
                          </p>
                        )}
                        {result.error && <p className="mt-1 text-xs text-danger">{result.error}</p>}
                        {result.invite?.status === 'skipped' && <p className="mt-1 text-xs text-warning">Invite skipped: candidate opted out.</p>}
                        {result.interview && result.invite && result.invite.status !== 'skipped' && (
                          <div className="mt-2">
                            <InviteEmailStatus interviewId={result.interview.interviewId} compact />
                          </div>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
                <DialogFooter>
                  <Button type="button" variant="secondary" onClick={() => {
                    setPendingSchedule(null)
                    setScheduleOutcome(null)
                  }}>Done</Button>
                  {scheduleOutcome.kind === 'success' ? (
                    <Button asChild>
                      <Link to="/interviews">View interviews</Link>
                    </Button>
                  ) : (
                    <Button type="button" onClick={() => {
                      setPendingSchedule(null)
                      setScheduleOutcome(null)
                    }}>
                      Review and retry
                    </Button>
                  )}
                </DialogFooter>
              </>
            ) : (
              <>
                <div className="mb-4 grid size-11 place-items-center rounded-full bg-primary-soft text-primary">
                  {busy ? <Loader2 aria-hidden className="size-5 animate-spin" /> : <CalendarCheck2 aria-hidden className="size-5" />}
                </div>
                <DialogHeader>
                  <DialogTitle>{busy ? 'Scheduling your interview' : 'Confirm interview scheduling'}</DialogTitle>
                  <DialogDescription>
                    {busy
                      ? `Scheduling ${pendingSchedule?.candidates.length ?? 0} interview${pendingSchedule?.candidates.length === 1 ? '' : 's'}${pendingJobTitle ? ` for ${pendingJobTitle}` : ''}…`
                      : <>Schedule {pendingSchedule?.candidates.length ?? 0} interview{pendingSchedule?.candidates.length === 1 ? '' : 's'}{pendingJobTitle ? ` for ${pendingJobTitle}` : ''}?</>}
                  </DialogDescription>
                </DialogHeader>
                <div className="space-y-2 rounded-lg border border-border bg-surface-muted/40 p-3 text-sm">
                  <p>{busy
                    ? 'Saving the interview and starting invite delivery…'
                    : sendInvite
                      ? 'An invite email will be queued for each candidate.'
                      : 'You can copy each candidate link after scheduling.'}</p>
                  <p className="text-xs text-ink-secondary">
                    {me?.creditsRequired
                      ? `${pendingSchedule?.candidates.length ?? 0} interview credit${pendingSchedule?.candidates.length === 1 ? '' : 's'} will be used.`
                      : 'Credits are not required in this environment; no credits will be deducted.'}
                  </p>
                </div>
                <DialogFooter>
                  <Button type="button" variant="secondary" disabled={busy} onClick={() => setPendingSchedule(null)}>Cancel</Button>
                  <Button type="button" disabled={busy} onClick={confirmSchedule}>
                    {busy ? <Loader2 aria-hidden className="animate-spin" /> : <CalendarCheck2 aria-hidden />}
                    {busy ? 'Scheduling…' : 'Confirm scheduling'}
                  </Button>
                </DialogFooter>
              </>
            )}
          </DialogContent>
        )}
      </Dialog>
    </>
  )
}

/** The outcome of a multi-candidate batch: one row per candidate with their link, question count and invite. */
function BatchResults({ results }: { results: BatchResult[] }) {
  const ok = results.filter((r) => r.interview)
  const copyAll = () => {
    void navigator.clipboard?.writeText(ok.map((r) => `${r.candidate.name} <${r.candidate.email}>: ${r.candidateLink}`).join('\n'))
    toast.success(`${ok.length} candidate links copied`)
  }
  return (
    <div className="space-y-3">
      {ok.length > 0 && (
        <Button variant="secondary" size="sm" onClick={copyAll}>
          <Copy aria-hidden /> Copy all links ({ok.length})
        </Button>
      )}
      <ul className="divide-y divide-border rounded-md border border-border" aria-label="Scheduled candidates">
        {results.map((r) => (
          <li key={r.candidate.email} className="flex items-start gap-3 p-3">
            {r.interview ? <CheckCircle2 aria-label="Scheduled" className="mt-0.5 size-4 shrink-0 text-success" /> : <XCircle aria-label="Failed" className="mt-0.5 size-4 shrink-0 text-danger" />}
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-ink">{r.candidate.name}</p>
              <p className="truncate text-xs text-ink-muted">{r.candidate.email}</p>
              {r.error ? (
                <p className="mt-1 text-xs text-danger">{r.error}</p>
              ) : (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  <Badge tone="primary">{r.interview!.questions.length} questions</Badge>
                  {r.invite && <Badge>{r.invite.status === 'skipped' ? 'invite skipped' : 'invite queued'}</Badge>}
                </div>
              )}
            </div>
            {r.interview && (
              <div className="flex shrink-0 gap-1">
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Copy link for ${r.candidate.email}`}
                  onClick={() => {
                    void navigator.clipboard?.writeText(r.candidateLink!)
                    toast.success('Candidate link copied')
                  }}
                >
                  <Copy aria-hidden />
                </Button>
                <Button asChild variant="ghost" size="sm">
                  <Link to={`/interviews/${r.interview.interviewId}`}>Details</Link>
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
