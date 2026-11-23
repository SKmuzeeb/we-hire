import { useState, type FormEvent } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { toast } from 'sonner'
import { CheckCircle2, Code2, Copy, ExternalLink, ListChecks, PlayCircle, XCircle } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input, Label, Select } from '@/components/ui/input'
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

/** The count box accepts free typing; 1–20 is applied when the number is used. */
const clampCount = (n: number) => Math.max(1, Math.min(20, Math.round(n) || 1))

const TIMEZONES = ['Asia/Kolkata', 'Asia/Singapore', 'Europe/London', 'Europe/Berlin', 'America/New_York', 'America/Los_Angeles', 'Australia/Sydney', 'UTC']

/** One row of a batch: scheduled (with its link) or failed (with the reason). */
interface BatchResult {
  candidate: CandidateEntry
  interview?: Interview
  candidateLink?: string
  invite?: InviteEmail | null
  error?: string
}

const asEditable = (iv: Interview): EditableQuestion[] => iv.questions.map((q) => ({ text: q.text, competency: q.competency, weight: q.weight, answerType: q.answerType, keyPoints: q.keyPoints }))
const errorText = (err: unknown) =>
  err instanceof ApiError ? `${err.message}${Array.isArray(err.body.issues) ? `: ${(err.body.issues as { path: string; message: string }[]).map((i) => `${i.path} ${i.message}`).join('; ')}` : ''}` : 'Could not schedule the interview'

/**
 * Schedule interviews for one or many candidates (multi-email). Questions can be generated from the job description and reviewed first (edit, delete,
 * add, reorder, generate more), or generated automatically when scheduling. The backend stores them and returns
 * a signed candidate link. With several candidates, each gets their own interview and, by default, their own
 * questions: every new set is generated avoiding the questions the earlier candidates in the batch got.
 */
export function InterviewRoomPage() {
  const { api } = useServices()
  const { me, refresh } = useAuth()
  const outOfCredits = Boolean(me?.creditsRequired) && (me?.credits ?? 0) < 1
  const jds = useAsync(() => api.jobDescriptions(), [])
  // Candidates handed over from Resume Screening (the ATS shortlist).
  const handoff = (useLocation().state ?? null) as { candidates?: CandidateEntry[]; jobDescriptionId?: string } | null
  const [candidates, setCandidates] = useState<CandidateEntry[]>(() => mergeCandidates([], handoff?.candidates ?? []))
  const [unique, setUnique] = useState(true)
  // Round 2: an optional technical coding round after the voice interview (needs the code runner).
  const codingInfo = useAsync(() => api.codingAvailability().catch(() => null), [])
  const [coding, setCoding] = useState({ enabled: false, questionCount: 2, visibleTests: 2 })
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [results, setResults] = useState<BatchResult[] | null>(null)
  const [form, setForm] = useState({ jobDescriptionId: handoff?.jobDescriptionId ?? '', channel: 'voice', timezone: 'Asia/Kolkata', plannedDurationMin: 30, deadlineHours: 72, questionCount: 8 })
  const [sendInvite, setSendInvite] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const okResults = (results ?? []).filter((r) => r.interview)
  // One candidate scheduled: show its full detail view (questions, link, invite status).
  const created = results?.length === 1 && results[0]!.interview ? { interview: results[0]!.interview, candidateLink: results[0]!.candidateLink! } : null
  const set = (k: keyof typeof form, v: string | number) => setForm((f) => ({ ...f, [k]: v }))
  // Questions generated for review; null until "Generate questions to review" is pressed.
  const [drafted, setDrafted] = useState<EditableQuestion[] | null>(null)
  const [skills, setSkills] = useState<string[]>([])
  const [generating, setGenerating] = useState(false)
  const jdId = () => form.jobDescriptionId || jds.data?.[0]?.jobDescriptionId || ''

  const generate = async (count: number, mode: 'more' | 'replace') => {
    if (!jdId()) return
    setGenerating(true)
    setError(null)
    try {
      // Never repeat a question already in the list (also when regenerating, so the new set is fresh).
      const r = await api.draftQuestions(jdId(), { count, avoid: (drafted ?? []).map((q) => q.text) })
      setSkills(r.skills)
      setDrafted(mode === 'more' ? [...(drafted ?? []), ...r.questions] : r.questions)
      toast.success(mode === 'more' ? `${r.questions.length} questions added` : `${r.questions.length} questions generated`, { description: 'Review and edit them before scheduling.' })
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not generate questions')
    } finally {
      setGenerating(false)
    }
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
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
    const problems = drafted ? questionProblems(drafted) : []
    if (problems.length) {
      setError(problems.join(' '))
      return
    }
    setBusy(true)
    setError(null)
    setResults(null)
    setProgress({ done: 0, total: list.length })
    const out: BatchResult[] = []
    const used: string[] = (drafted ?? []).map((q) => q.text)
    let shared: EditableQuestion[] | null = drafted
    for (const [i, candidate] of list.entries()) {
      // Unique: the reviewed list goes to the first candidate; everyone after gets a fresh set avoiding all earlier ones.
      // Shared: everyone gets the reviewed list (or the first candidate's generated one).
      const questions = unique ? (i === 0 ? drafted : null) : shared
      try {
        const r = await api.createInterview({
          candidate: { name: candidate.name.trim(), email: candidate.email.trim() },
          jobDescriptionId,
          channel: form.channel,
          timezone: form.timezone,
          plannedDurationMin: Number(form.plannedDurationMin),
          deadlineHours: Number(form.deadlineHours),
          questionCount: clampCount(form.questionCount),
          sendInvite,
          coding: coding.enabled ? { questionCount: coding.questionCount, visibleTests: coding.visibleTests } : null,
          ...(questions ? { questions } : used.length ? { avoid: used.slice(-60) } : {}),
        })
        used.push(...r.interview.questions.map((q) => q.text))
        if (!shared) shared = asEditable(r.interview)
        out.push({ candidate, interview: r.interview, candidateLink: r.candidateLink, invite: r.invite })
        if (list.length === 1) inviteToast(r.invite, r.emailProvider as EmailProvider)
      } catch (err) {
        out.push({ candidate, error: errorText(err) })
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
    }
    if (list.length === 1 && ok) toast.success('Interview scheduled', { description: `${out[0]!.interview!.questions.length} configured questions saved.` })
    else if (ok === list.length) toast.success(`${ok} interviews scheduled`, { description: unique ? 'Every candidate has their own questions.' : 'All candidates share the same questions.' })
    else if (ok) toast.warning(`${ok} of ${list.length} interviews scheduled`, { description: 'The failed ones stay in the list: fix and try again.' })
    else setError(out[0]?.error ?? 'Could not schedule the interview')
  }

  return (
    <>
      <PageHeader
        title="AI Interview Room"
        description="Schedule an interview from a job description and send the candidate their link. The candidate room runs full-screen with camera, voice or text."
        breadcrumbs={[{ label: 'Overview', to: '/' }, { label: 'AI Interview Room' }]}
      />
      {outOfCredits && (
        <Notice tone="warning" title="No interview credits left" className="mb-6">
          Each interview uses one credit.{' '}
          <Link to="/billing" className="font-medium underline">
            Buy a plan
          </Link>{' '}
          to schedule candidates.
        </Notice>
      )}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Schedule an interview</CardTitle>
              <CardDescription>Use synthetic candidates only in this prototype.</CardDescription>
            </div>
          </CardHeader>
          <CardContent>
            <QueryState state={jds} rows={6}>
              {(list) => (
                <form className="grid gap-4 sm:grid-cols-2" onSubmit={submit} noValidate>
                  <div className="space-y-1.5 sm:col-span-2">
                    <div className="flex items-center justify-between">
                      <Label htmlFor="c-emails">Candidate emails</Label>
                      {candidates.length > 0 && <span className="text-xs text-ink-muted tabular-nums">{candidates.length} candidate{candidates.length === 1 ? '' : 's'}</span>}
                    </div>
                    <CandidateEmails value={candidates} onChange={setCandidates} disabled={busy} />
                  </div>
                  <div className="space-y-1.5 sm:col-span-2">
                    <div className="flex items-center justify-between">
                      <Label htmlFor="c-jd">Job description</Label>
                      <Link to="/job-descriptions" className="text-xs text-primary hover:underline">
                        + Create a job description
                      </Link>
                    </div>
                    <Select id="c-jd" value={form.jobDescriptionId || list[0]?.jobDescriptionId || ''} onChange={(e) => {
                        set('jobDescriptionId', e.target.value)
                        // Questions are drafted from one job description: a different job starts over.
                        setDrafted(null)
                      }}>
                      {list.map((j) => (
                        <option key={j.jobDescriptionId} value={j.jobDescriptionId}>
                          {j.title} ({j.seniority}) — {j.requiredSkills.length} skills
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="c-channel">Channel</Label>
                    <Select id="c-channel" value={form.channel} onChange={(e) => set('channel', e.target.value)}>
                      <option value="voice">Voice (browser)</option>
                      <option value="avatar">Avatar (3D interviewer)</option>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="c-tz">Candidate timezone</Label>
                    <Select id="c-tz" value={form.timezone} onChange={(e) => set('timezone', e.target.value)}>
                      {TIMEZONES.map((t) => (
                        <option key={t}>{t}</option>
                      ))}
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="c-qc">Questions</Label>
                    <div className="flex gap-2">
                      <Input id="c-qc" type="number" min={1} max={20} value={drafted ? drafted.length : form.questionCount} disabled={!!drafted} onChange={(e) => set('questionCount', Number(e.target.value))} className="w-20" />
                      <Button type="button" variant="secondary" disabled={generating || !list.length} onClick={() => void generate(clampCount(form.questionCount), 'replace')}>
                        <ListChecks aria-hidden />
                        {generating ? 'Generating…' : drafted ? 'Start over' : 'Generate to review'}
                      </Button>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <Label htmlFor="c-dur">Minutes</Label>
                      <Input id="c-dur" type="number" min={5} max={120} value={form.plannedDurationMin} onChange={(e) => set('plannedDurationMin', Number(e.target.value))} />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="c-dl">Deadline (h)</Label>
                      <Input id="c-dl" type="number" min={1} max={720} value={form.deadlineHours} onChange={(e) => set('deadlineHours', Number(e.target.value))} />
                    </div>
                  </div>
                  <div className="rounded-md border border-border p-3 sm:col-span-2">
                    <label className="flex items-start gap-2 text-sm text-ink">
                      <input
                        type="checkbox"
                        className="mt-0.5 size-4 accent-[var(--color-primary)]"
                        checked={coding.enabled}
                        disabled={!codingInfo.data?.available}
                        onChange={(e) => setCoding((c) => ({ ...c, enabled: e.target.checked }))}
                      />
                      <span className="min-w-0">
                        <span className="flex items-center gap-1.5 font-medium">
                          <Code2 aria-hidden className="size-4 text-primary" /> Add a technical coding round
                        </span>
                        <span className="block text-xs text-ink-secondary">
                          {codingInfo.data?.available
                            ? `After the voice interview the candidate solves DSA problems written for this job, in ${codingInfo.data.allLanguages.filter((l) => l.runnable).map((l) => l.label).join(', ')}. Code runs against visible and hidden tests; you get the score, the code and an AI review.`
                            : codingInfo.loading
                              ? 'Checking the code runner…'
                              : 'Needs the code runner (PISTON_URL) on the server.'}
                        </span>
                      </span>
                    </label>
                    {coding.enabled && (
                      <div className="mt-3 grid grid-cols-2 gap-3 pl-6">
                        <div className="space-y-1.5">
                          <Label htmlFor="c-cq">Coding problems</Label>
                          <Select id="c-cq" value={coding.questionCount} onChange={(e) => setCoding((c) => ({ ...c, questionCount: Number(e.target.value) }))}>
                            {[1, 2, 3].map((n) => (
                              <option key={n} value={n}>
                                {n}
                              </option>
                            ))}
                          </Select>
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor="c-ct">Visible tests each</Label>
                          <Select id="c-ct" value={coding.visibleTests} onChange={(e) => setCoding((c) => ({ ...c, visibleTests: Number(e.target.value) }))}>
                            {[1, 2, 3].map((n) => (
                              <option key={n} value={n}>
                                {n} + 4 hidden
                              </option>
                            ))}
                          </Select>
                        </div>
                      </div>
                    )}
                  </div>
                  {candidates.length > 1 && (
                    <label className="flex items-start gap-2 rounded-md border border-primary/20 bg-primary-soft/60 p-3 text-sm text-ink sm:col-span-2">
                      <input type="checkbox" className="mt-0.5 size-4 accent-[var(--color-primary)]" checked={unique} onChange={(e) => setUnique(e.target.checked)} />
                      <span>
                        <span className="font-medium">Different questions for every candidate</span>
                        <span className="block text-xs text-ink-secondary">
                          {unique
                            ? `Each of the ${candidates.length} candidates gets a fresh set from the job description that repeats no one else’s, so answers can’t be shared.${drafted ? ' Your reviewed list goes to the first candidate.' : ''}`
                            : `All ${candidates.length} candidates get the same questions${drafted ? ' (your reviewed list)' : ''}.`}
                        </span>
                      </span>
                    </label>
                  )}
                  <label className="flex items-center gap-2 text-sm text-ink sm:col-span-2">
                    <input type="checkbox" className="size-4 accent-[var(--color-primary)]" checked={sendInvite} onChange={(e) => setSendInvite(e.target.checked)} />
                    Email the interview link to the candidate
                  </label>
                  {error && (
                    <p role="alert" className="text-sm text-danger sm:col-span-2">
                      {error}
                    </p>
                  )}
                  {progress && progress.total > 1 && (
                    <div className="space-y-1 sm:col-span-2" aria-live="polite">
                      <Progress value={progress.done} max={progress.total} label="Scheduling progress" />
                      <p className="text-xs text-ink-muted tabular-nums">
                        Scheduling {Math.min(progress.done + 1, progress.total)} of {progress.total}… each candidate’s questions are written separately.
                      </p>
                    </div>
                  )}
                  <Button type="submit" className="sm:col-span-2" disabled={busy}>
                    <PlayCircle aria-hidden />
                    {busy
                      ? (progress?.total ?? 0) > 1 || drafted
                        ? 'Scheduling…'
                        : 'Generating questions…'
                      : candidates.length > 1
                        ? `Schedule ${candidates.length} interviews${sendInvite ? ' & email invites' : ''}`
                        : sendInvite
                          ? 'Schedule & email invite'
                          : 'Schedule interview'}
                  </Button>
                </form>
              )}
            </QueryState>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div>
              <CardTitle>{created ? 'Interview scheduled' : results && results.length > 1 ? `${okResults.length} of ${results.length} interviews scheduled` : drafted ? 'Review questions' : 'Configured questions'}</CardTitle>
              <CardDescription>
                {results && results.length > 1
                  ? 'Each candidate has their own interview and link. Open one to see or edit its questions before the candidate starts.'
                  : created
                  ? `Plan source: ${created.interview.questionPlanSource.provider} (${created.interview.questionPlanSource.modelId}). Only these question IDs are ever asked or scored.`
                  : drafted
                    ? 'Edit the wording, skill, weight and key points; delete, reorder or add your own. These exact questions are saved when you schedule.'
                    : 'Press “Generate to review” to see and edit them first, or they are generated when you schedule. They can still be edited until the candidate starts.'}
              </CardDescription>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {results && results.length > 1 ? (
              <BatchResults results={results} />
            ) : results?.length === 1 && results[0]!.error ? (
              <Notice tone="warning" title="Not scheduled">
                {results[0]!.error}
              </Notice>
            ) : created ? (
              <>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="secondary"
                    onClick={() => {
                      void navigator.clipboard?.writeText(created.candidateLink)
                      toast.success('Candidate link copied')
                    }}
                  >
                    <Copy aria-hidden />
                    Copy candidate link
                  </Button>
                  <Button asChild variant="secondary">
                    <a href={created.candidateLink} target="_blank" rel="noreferrer">
                      <ExternalLink aria-hidden />
                      Open as candidate
                    </a>
                  </Button>
                  <Button asChild variant="ghost">
                    <Link to={`/interviews/${created.interview.interviewId}`}>Interview details</Link>
                  </Button>
                </div>
                <section aria-labelledby="invite-heading" className="space-y-2">
                  <h3 id="invite-heading" className="text-sm font-medium text-ink">
                    Invite email
                  </h3>
                  <InviteEmailStatus interviewId={created.interview.interviewId} />
                </section>
                <ol className="divide-y divide-border rounded-md border border-border">
                  {created.interview.questions.map((q) => (
                    <li key={q.questionId} className="flex flex-col gap-1.5 p-3">
                      <p className="text-sm text-ink">
                        <span className="mr-1 text-xs font-medium text-ink-muted">Q{q.ordinal}</span>
                        {q.text}
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        <Badge tone="primary">{q.competency}</Badge>
                        <Badge>{q.answerType}</Badge>
                        <Badge>weight {q.weight}</Badge>
                        <Badge title="Rubric key points" className="h-auto whitespace-normal">
                          {q.keyPoints.join(' · ')}
                        </Badge>
                      </div>
                    </li>
                  ))}
                </ol>
              </>
            ) : drafted ? (
              <QuestionEditor questions={drafted} onChange={setDrafted} skills={skills} onGenerate={(n, mode) => void generate(n, mode)} busy={generating || busy} />
            ) : (
              <Notice tone="info" title="How it works">
                The AI writes the number of questions you choose (1–20) from the job description, each with a skill, weight, open/short answer type and scoring key points. Generate them first to edit, delete, reorder, add your own or generate more.
                The candidate link carries a signed token scoped to that one interview.
              </Notice>
            )}
          </CardContent>
        </Card>
      </div>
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
