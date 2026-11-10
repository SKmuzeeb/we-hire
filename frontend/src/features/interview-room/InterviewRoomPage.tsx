import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { Copy, ExternalLink, ListChecks, PlayCircle } from 'lucide-react'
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
import type { EditableQuestion, Interview } from '@/api/types'
import { InviteEmailStatus, inviteToast } from '@/features/interviews/InviteEmails'
import { QuestionEditor, questionProblems } from '@/features/interviews/QuestionEditor'

/** The count box accepts free typing; 1–20 is applied when the number is used. */
const clampCount = (n: number) => Math.max(1, Math.min(20, Math.round(n) || 1))

const TIMEZONES = ['Asia/Kolkata', 'Asia/Singapore', 'Europe/London', 'Europe/Berlin', 'America/New_York', 'America/Los_Angeles', 'Australia/Sydney', 'UTC']

/**
 * Schedule an interview. Questions can be generated from the job description and reviewed first (edit, delete,
 * add, reorder, generate more), or generated automatically when scheduling. The backend stores them and returns
 * a signed candidate link.
 */
export function InterviewRoomPage() {
  const { api } = useServices()
  const { me, refresh } = useAuth()
  const outOfCredits = Boolean(me?.creditsRequired) && (me?.credits ?? 0) < 1
  const jds = useAsync(() => api.jobDescriptions(), [])
  const [form, setForm] = useState({ name: '', email: '', jobDescriptionId: '', channel: 'voice', timezone: 'Asia/Kolkata', plannedDurationMin: 30, deadlineHours: 72, questionCount: 8 })
  const [sendInvite, setSendInvite] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [created, setCreated] = useState<{ interview: Interview; candidateLink: string } | null>(null)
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
    if (!form.name.trim() || !/^\S+@\S+\.\S+$/.test(form.email) || !jobDescriptionId) {
      setError('Enter a candidate name, a valid email and a job description.')
      return
    }
    const problems = drafted ? questionProblems(drafted) : []
    if (problems.length) {
      setError(problems.join(' '))
      return
    }
    setBusy(true)
    setError(null)
    try {
      const r = await api.createInterview({ candidate: { name: form.name.trim(), email: form.email.trim() }, jobDescriptionId, channel: form.channel, timezone: form.timezone, plannedDurationMin: Number(form.plannedDurationMin), deadlineHours: Number(form.deadlineHours), questionCount: clampCount(form.questionCount), sendInvite, ...(drafted ? { questions: drafted } : {}) })
      setCreated(r)
      setDrafted(null)
      void refresh()
      toast.success('Interview scheduled', { description: `${r.interview.questions.length} configured questions saved.` })
      inviteToast(r.invite, r.emailProvider)
    } catch (err) {
      setError(err instanceof ApiError ? `${err.message}${Array.isArray(err.body.issues) ? `: ${(err.body.issues as { path: string; message: string }[]).map((i) => `${i.path} ${i.message}`).join('; ')}` : ''}` : 'Could not schedule the interview')
    } finally {
      setBusy(false)
    }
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
                  <div className="space-y-1.5">
                    <Label htmlFor="c-name">Candidate name</Label>
                    <Input id="c-name" value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="Synthetic Candidate" />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="c-email">Candidate email</Label>
                    <Input id="c-email" type="email" value={form.email} onChange={(e) => set('email', e.target.value)} placeholder="name@candidate.example.test" />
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
                  <label className="flex items-center gap-2 text-sm text-ink sm:col-span-2">
                    <input type="checkbox" className="size-4 accent-[var(--color-primary)]" checked={sendInvite} onChange={(e) => setSendInvite(e.target.checked)} />
                    Email the interview link to the candidate
                  </label>
                  {error && (
                    <p role="alert" className="text-sm text-danger sm:col-span-2">
                      {error}
                    </p>
                  )}
                  <Button type="submit" className="sm:col-span-2" disabled={busy}>
                    <PlayCircle aria-hidden />
                    {busy ? (drafted ? 'Scheduling…' : 'Generating questions…') : sendInvite ? 'Schedule & email invite' : 'Schedule interview'}
                  </Button>
                </form>
              )}
            </QueryState>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div>
              <CardTitle>{created ? 'Interview scheduled' : drafted ? 'Review questions' : 'Configured questions'}</CardTitle>
              <CardDescription>
                {created
                  ? `Plan source: ${created.interview.questionPlanSource.provider} (${created.interview.questionPlanSource.modelId}). Only these question IDs are ever asked or scored.`
                  : drafted
                    ? 'Edit the wording, skill, weight and key points; delete, reorder or add your own. These exact questions are saved when you schedule.'
                    : 'Press “Generate to review” to see and edit them first, or they are generated when you schedule. They can still be edited until the candidate starts.'}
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
