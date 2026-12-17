import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  AlertCircle,
  CheckCircle2,
  CircleSlash,
  Clock3,
  Copy,
  Gavel,
  ListChecks,
  PauseCircle,
  PlayCircle,
  Search,
  X,
} from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge, type BadgeTone } from '@/components/ui/badge'
import { Input, Select } from '@/components/ui/input'
import { toast } from 'sonner'
import { Progress } from '@/components/ui/misc'
import { PAGE_SIZE, Pagination } from '@/components/ui/pagination'
import { EmptyState } from '@/components/feedback/EmptyState'
import { QueryState } from '@/components/feedback/QueryState'
import { EvaluationStatusBadge } from '@/components/feedback/StatusBadge'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useServices } from '@/app/providers/ServicesContext'
import { useAsync } from '@/hooks/useAsync'
import type { InterviewDetail, InterviewStatus } from '@/api/types'
import { channelLabel, interviewStatusLabel } from '@/config/labels'
import { formatDateTime, formatRelative } from '@/utils/format'

const statuses = Object.keys(interviewStatusLabel) as InterviewStatus[]

const statusAppearance: Record<InterviewStatus, { tone: BadgeTone; Icon: typeof CheckCircle2 }> = {
  scheduled: { tone: 'neutral', Icon: Clock3 },
  in_progress: { tone: 'primary', Icon: PlayCircle },
  paused: { tone: 'info', Icon: PauseCircle },
  interrupted: { tone: 'warning', Icon: PauseCircle },
  completed: { tone: 'success', Icon: CheckCircle2 },
  withdrawn: { tone: 'neutral', Icon: CircleSlash },
  expired: { tone: 'danger', Icon: AlertCircle },
  platform_failed: { tone: 'danger', Icon: AlertCircle },
  decided: { tone: 'success', Icon: Gavel },
}

function InterviewState({ status }: { status: InterviewStatus }) {
  const { tone, Icon } = statusAppearance[status]
  return (
    <Badge tone={tone}>
      <Icon aria-hidden />
      {interviewStatusLabel[status]}
    </Badge>
  )
}

function InterviewAnswersDialog({ interviewId, onClose }: { interviewId: string; onClose: () => void }) {
  const { api } = useServices()
  const detail = useAsync(() => api.interview(interviewId), [interviewId])

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent aria-label="Interview answers" className="flex max-h-[92dvh] max-w-4xl flex-col overflow-hidden p-0">
        <QueryState state={detail} rows={5}>
          {(data) => <InterviewAnswers detail={data} />}
        </QueryState>
      </DialogContent>
    </Dialog>
  )
}

function answerQualityScore(detail: InterviewDetail): number | null {
  const reportScore = detail.report?.overall
  if (typeof reportScore === 'number' && Number.isFinite(reportScore)) return Math.round(Math.max(0, Math.min(100, reportScore)))

  const scoredRatings = (detail.ratings ?? []).filter((rating) => rating.score !== null && rating.maxScore > 0)
  if (scoredRatings.length === 0) return null
  const score = scoredRatings.reduce((sum, rating) => sum + (rating.score ?? 0), 0)
  const maximum = scoredRatings.reduce((sum, rating) => sum + rating.maxScore, 0)
  return maximum > 0 ? Math.round((score / maximum) * 100) : null
}

function AnswerScoreRing({ score }: { score: number | null }) {
  const color = score === null ? 'text-ink-muted' : score >= 80 ? 'text-success' : score >= 50 ? 'text-yellow-500' : 'text-danger'
  const radius = 35
  const circumference = 2 * Math.PI * radius
  const dashOffset = score === null ? circumference : circumference * (1 - score / 100)

  return (
    <div
      role="progressbar"
      aria-label={score === null ? 'Answer quality not scored' : `Answer quality ${score} out of 100`}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={score ?? undefined}
      className={`relative grid size-24 shrink-0 place-items-center ${color}`}
    >
      <svg aria-hidden className="absolute inset-0 size-full -rotate-90" viewBox="0 0 80 80">
        <circle cx="40" cy="40" r={radius} fill="none" className="stroke-surface-sunken" strokeWidth="7" />
        <circle
          cx="40"
          cy="40"
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth="7"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          className="transition-[stroke-dashoffset] duration-500"
        />
      </svg>
      <div className="relative text-center leading-none">
        <span className="text-xl font-semibold tabular-nums">{score ?? '—'}</span>
        <span className="mt-1 block text-[10px] text-ink-muted">{score === null ? 'not scored' : 'out of 100'}</span>
      </div>
    </div>
  )
}

function InterviewAnswers({ detail }: { detail: InterviewDetail }) {
  const interview = detail.interview
  const candidateName = detail.candidate?.name ?? 'Candidate'
  const answered = interview.progress.filter((item) => item.status === 'answered').length
  const qualityScore = answerQualityScore(detail)

  return (
    <>
      <DialogHeader className="mb-0 shrink-0 border-b border-border bg-surface-muted/50 px-5 py-5 pr-14 sm:px-7">
        <div className="flex flex-wrap items-center gap-2">
          <InterviewState status={interview.status} />
          <Badge>{answered} of {interview.questions.length} answered</Badge>
        </div>
        <DialogTitle className="mt-2 text-xl">{candidateName}</DialogTitle>
        <DialogDescription>{interview.title} · {channelLabel[interview.channel]}</DialogDescription>
      </DialogHeader>
      <div data-testid="interview-answers-scroll" className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5 sm:p-7">
        <div className="flex items-center justify-between gap-4 rounded-lg border border-border bg-surface p-4">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-ink">Interview progress</p>
            <p className="mt-1 text-xs text-ink-muted">Last updated {formatDateTime(interview.updatedAt)}</p>
            <div className="mt-3 flex max-w-sm items-center gap-3">
              <Progress value={answered} max={interview.questions.length} label="Interview answer progress" indicatorClassName="bg-violet-400" />
              <span className="shrink-0 text-xs tabular-nums text-ink-secondary">{answered}/{interview.questions.length}</span>
            </div>
          </div>
          <AnswerScoreRing score={qualityScore} />
        </div>
        {interview.questions.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border px-5 py-10 text-center">
            <p className="text-sm font-medium text-ink">No questions available</p>
            <p className="mt-1 text-sm text-ink-muted">This interview has no configured questions.</p>
          </div>
        ) : (
          <ol className="space-y-3">
            {interview.questions.map((question) => {
              const segments = detail.segments
                .filter((segment) => segment.questionId === question.questionId)
                .sort((a, b) => a.seq - b.seq)
              const progress = interview.progress.find((item) => item.questionId === question.questionId)
              const answers = segments.filter((segment) => segment.kind === 'answer')
              const followUps = segments.filter((segment) => segment.kind === 'follow_up')

              return (
                <li key={question.questionId} className="rounded-lg border border-border bg-surface p-4 sm:p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold uppercase tracking-wide text-primary">Question {question.ordinal}</p>
                      <h3 className="mt-1 text-sm font-semibold leading-relaxed text-ink">{question.text}</h3>
                    </div>
                    {progress && (
                      <Badge tone={progress.status === 'answered' ? 'success' : 'neutral'}>
                        {progress.status.replace(/_/g, ' ')}
                      </Badge>
                    )}
                  </div>
                  <div className="mt-4 grid gap-3">
                    <AnswerBlock title="Candidate answer" answers={answers} empty="No answer recorded." />
                    {followUps.length > 0 && <AnswerBlock title="Follow-up answer" answers={followUps} />}
                  </div>
                </li>
              )
            })}
          </ol>
        )}
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-border bg-surface px-5 py-3 sm:px-7">
        <p className="text-xs text-ink-muted">Answers shown here are the saved interview transcripts.</p>
        <Button asChild variant="primary" size="sm">
          <Link to={`/interviews/${encodeURIComponent(interview.interviewId)}`}>Open full interview</Link>
        </Button>
      </div>
    </>
  )
}

function AnswerBlock({ title, answers, empty }: { title: string; answers: InterviewDetail['segments']; empty?: string }) {
  return (
    <section className="rounded-md bg-surface-muted/70 p-3">
      <h4 className="text-xs font-semibold text-ink-secondary">{title}</h4>
      {answers.length === 0 ? (
        <p className="mt-1.5 text-sm italic text-ink-muted">{empty}</p>
      ) : (
        <div className="mt-1.5 space-y-3">
          {answers.map((answer) => (
            <div key={answer.segmentId}>
              <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-ink-secondary">{answer.transcript || '(Silence)'}</p>
              <p className="mt-1 text-[11px] text-ink-muted">Saved {formatDateTime(answer.persistedAt)} · {answer.language.toUpperCase()}</p>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

export function InterviewsPage() {
  const { api } = useServices()
  const [params, setParams] = useSearchParams()
  const [selectedInterviewId, setSelectedInterviewId] = useState<string | null>(null)
  const status = (params.get('status') ?? '') as InterviewStatus | ''
  const q = params.get('q') ?? ''
  const page = Math.max(1, Number(params.get('page') ?? '1') || 1)
  const set = (key: string, value: string) => {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    if (key !== 'page') next.delete('page')
    setParams(next, { replace: true })
  }
  const list = useAsync(() => api.interviews({ status: status || undefined, q: q || undefined, page, pageSize: PAGE_SIZE }), [status, q, page], { pollMs: 15_000 })

  return (
    <>
      <PageHeader
        title="Interviews"
        description="Track candidate progress, review answers and see what needs attention."
        breadcrumbs={[{ label: 'Overview', to: '/' }, { label: 'Interviews' }]}
        actions={
          <Button asChild>
            <Link to="/interview-room">Schedule an interview</Link>
          </Button>
        }
      />
      <Card className="overflow-hidden">
        <div className="border-b border-border bg-surface-muted/40 p-4 sm:p-5">
          <div className="flex flex-col gap-3 md:flex-row md:items-center">
            <Select aria-label="Filter by status" className="md:w-56" value={status} onChange={(e) => set('status', e.target.value)}>
              <option value="">All statuses</option>
              {statuses.map((item) => (
                <option key={item} value={item}>{interviewStatusLabel[item]}</option>
              ))}
            </Select>
            <div className="relative flex-1">
              <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-muted" />
              <Input aria-label="Search interviews" placeholder="Search candidates or roles" className="pl-9" value={q} onChange={(e) => set('q', e.target.value)} />
            </div>
            {(status || q) && (
              <Button variant="ghost" onClick={() => setParams(new URLSearchParams(), { replace: true })}>
                <X aria-hidden />
                Clear
              </Button>
            )}
          </div>
          <p className="mt-3 text-xs text-ink-muted">
            <span className="font-medium text-success">Green</span> indicates a completed interview; <span className="font-medium text-danger">red</span> flags an expired interview or platform failure.
          </p>
        </div>
        <QueryState state={list}>
          {(data) =>
            data.items.length === 0 ? (
              <EmptyState icon={ListChecks} title={status || q ? 'No interviews match these filters' : 'No interviews yet'} description="Schedule an interview from the AI Interview Room, or run a scenario in the Simulation Lab." />
            ) : (
              <>
                <div className="divide-y divide-border">
                  {data.items.map((interview) => (
                    <article key={interview.interviewId} className="grid gap-4 p-4 transition-colors hover:bg-surface-muted/30 sm:p-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(15rem,1fr)_auto] lg:items-center">
                      <div className="flex min-w-0 items-start gap-3">
                        <div aria-hidden className={`grid size-10 shrink-0 place-items-center rounded-full text-sm font-semibold ${interview.status === 'completed' || interview.status === 'decided' ? 'bg-success-soft text-success' : interview.status === 'expired' || interview.status === 'platform_failed' ? 'bg-danger-soft text-danger' : 'bg-primary-soft text-primary-ink'}`}>
                          {interview.candidateName.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase()}
                        </div>
                        <div className="min-w-0 flex-1">
                          <h2 className="truncate font-semibold text-ink">
                            <Link to={`/interviews/${encodeURIComponent(interview.interviewId)}`} className="hover:text-primary hover:underline">{interview.candidateName}</Link>
                          </h2>
                          <p className="mt-0.5 truncate text-sm text-ink-secondary">{interview.title}</p>
                          <p className="mt-1 text-xs text-ink-muted">{channelLabel[interview.channel]} interview · Updated {formatRelative(interview.updatedAt)}</p>
                        </div>
                      </div>
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <InterviewState status={interview.status} />
                          <EvaluationStatusBadge status={interview.evaluationStatus} />
                        </div>
                        <div className="flex items-center gap-3">
                          <Progress value={interview.answered} max={interview.total} label={`${interview.candidateName} interview progress`} indicatorClassName="bg-violet-400" />
                          <span className="shrink-0 text-xs tabular-nums text-ink-secondary">{interview.answered}/{interview.total}</span>
                        </div>
                        {interview.interruptionCount > 0 && (
                          <p className="text-xs text-warning">{interview.interruptionCount} interruption{interview.interruptionCount > 1 ? 's' : ''}</p>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {(interview.status === 'scheduled' || interview.status === 'in_progress' || interview.status === 'paused' || interview.status === 'interrupted') && (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={async () => {
                              const { url } = await api.candidateLink(interview.interviewId)
                              await navigator.clipboard?.writeText(url)
                              toast.success('Candidate link copied')
                            }}
                          >
                            <Copy aria-hidden />
                            Copy link
                          </Button>
                        )}
                        <Button variant="primary" size="sm" className="w-full sm:w-auto" onClick={() => setSelectedInterviewId(interview.interviewId)}>
                          Review answers
                        </Button>
                      </div>
                    </article>
                  ))}
                </div>
                <Pagination page={data.page} pageSize={data.pageSize} total={data.total} noun="interviews" onPageChange={(nextPage) => set('page', String(nextPage))} />
              </>
            )
          }
        </QueryState>
      </Card>
      {selectedInterviewId && (
        <InterviewAnswersDialog interviewId={selectedInterviewId} onClose={() => setSelectedInterviewId(null)} />
      )}
    </>
  )
}
