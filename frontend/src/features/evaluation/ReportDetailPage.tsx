import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ChevronDown, MessageSquareQuote, Quote, RefreshCw, Repeat, ShieldAlert } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { HumanDecisionStatement, Notice } from '@/components/feedback/Notices'
import { QueryState } from '@/components/feedback/QueryState'
import { BandBadge, LabelBadge } from '@/components/feedback/StatusBadge'
import { useAuth } from '@/app/providers/AuthContext'
import { useServices } from '@/app/providers/ServicesContext'
import { useAsync } from '@/hooks/useAsync'
import type { RescoreResult } from '@/api/types'
import { NON_ANSWERS } from '@/config/labels'
import { formatDateTime } from '@/utils/format'
import { IntegrityCard } from './IntegrityCard'
import { PersonalityCard } from './PersonalityCard'
import { CodingCard } from './CodingCard'
import { FollowUpTrail } from './FollowUpTrail'
import { FitProgress } from './FitProgress'

function scorePercent(score: number | null, maxScore: number): number | null {
  if (score === null || maxScore <= 0) return null
  return Math.max(0, Math.min(100, Math.round((score / maxScore) * 100)))
}

export function ReportDetailPage() {
  const { reportId = '' } = useParams()
  const { api } = useServices()
  const { me } = useAuth()
  const view = useAsync(() => api.report(reportId), [reportId])
  const [rescore, setRescore] = useState<{ mode: string; result: RescoreResult } | null>(null)
  const [busy, setBusy] = useState(false)
  const canRescore = me?.role === 'admin' || me?.role === 'reviewer'

  const run = async (mode: 'cached' | 'replay') => {
    setBusy(true)
    try {
      setRescore({ mode, result: await api.rescore(reportId, mode) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <QueryState state={view} rows={8}>
      {(v) => {
        // Reports keep the scale they were scored on (older ones are 0–4).
        const maxScore = v.evaluations[0]?.maxScore ?? 5
        const ordinal = (questionId: string | null) => v.questions.find((q) => q.questionId === questionId)?.ordinal ?? null
        return (
        <>
          <PageHeader
            title={`Fit report · ${v.interview.title}`}
            description="Role fit, question-by-question evidence, and interview signals."
            breadcrumbs={[{ label: 'Evaluation Reports', to: '/reports' }, { label: 'Fit report' }]}
            actions={
              canRescore && (
                <>
                  <Button variant="secondary" disabled={busy} onClick={() => void run('cached')}>
                    <RefreshCw aria-hidden />
                    Re-score
                  </Button>
                  <Button variant="ghost" disabled={busy} onClick={() => void run('replay')} title="Bypass the cache and call the model again; nothing is written">
                    <Repeat aria-hidden />
                    Replay (fresh)
                  </Button>
                </>
              )
            }
          />
          <HumanDecisionStatement className="mb-4" />
          {rescore && (
            <Notice tone={rescore.result.identical ? 'info' : 'warning'} title={rescore.result.identical ? `${rescore.mode === 'replay' ? 'Replay' : 'Re-score'}: identical labels, scores and band` : `${rescore.mode} differs from the stored result`} className="mb-4">
              Stored: {rescore.result.stored?.band} / {rescore.result.stored?.overall ?? '—'} · Recomputed: {rescore.result.recomputed.band} / {rescore.result.recomputed.overall ?? '—'}
              {rescore.result.diffs.length > 0 && ` · ${rescore.result.diffs.length} question(s) differ — the stored result remains authoritative.`}
            </Notice>
          )}
          {v.integrity.verdict === 'likely_cheating' && (
            <Notice tone="warning" icon={ShieldAlert} title="Possible cheating — please review the Integrity section" className="mb-4">
              {v.integrity.reasons[0]} Camera snapshots and the full timeline are below. A person decides what this means.
            </Notice>
          )}
          {!v.report ? (
            <div className="space-y-4">
              <Notice tone="info" title="Evaluation in progress">The worker has not produced a report for this interview yet.</Notice>
              <CodingCard interviewId={v.interview.interviewId} />
              <IntegrityCard api={api} reportId={reportId} integrity={v.integrity} questionOrdinal={ordinal} />
            </div>
          ) : (
            <>
              <Card className="mb-6 overflow-hidden">
                <CardHeader className="border-b border-border bg-surface-muted/40">
                  <div>
                    <CardTitle>Candidate fit</CardTitle>
                    <CardDescription>Score and skill alignment from scored answers only. Non-answers are excluded, not treated as zero.</CardDescription>
                  </div>
                  <BandBadge band={v.report.band} />
                </CardHeader>
                <CardContent className="grid gap-6 pt-5 lg:grid-cols-[minmax(13rem,0.8fr)_minmax(0,1.2fr)]">
                  <section aria-label="Overall candidate fit" className="space-y-3 rounded-xl border border-border bg-surface p-4">
                    <div className="flex items-end justify-between gap-3">
                      <p className="text-sm font-medium text-ink">Overall fit</p>
                      <p className="text-3xl font-semibold tracking-tight text-ink tabular-nums">
                        {v.report.overall === null ? '—' : `${v.report.overall}%`}
                      </p>
                    </div>
                    {v.report.overall === null ? (
                      <p className="text-xs text-ink-muted">No overall fit score is available.</p>
                    ) : (
                      <FitProgress value={v.report.overall} label="Overall candidate fit" />
                    )}
                    <div className="border-t border-border pt-3">
                      <div className="mb-2 flex items-center justify-between gap-3 text-sm">
                        <span className="text-ink-secondary">Scoring coverage</span>
                        <span className="font-medium tabular-nums">{Math.round(v.report.coverage * 100)}%</span>
                      </div>
                      <FitProgress value={v.report.coverage * 100} kind="coverage" label="Report scoring coverage" />
                      <p className="mt-2 text-xs text-ink-muted">How much of the interview contributed to this report.</p>
                    </div>
                  </section>
                  <section aria-labelledby="skill-fit-heading" className="space-y-3">
                    <div>
                      <h2 id="skill-fit-heading" className="text-sm font-semibold text-ink">Role fit by skill</h2>
                      <p className="mt-1 text-xs text-ink-muted">Weighted question scores, normalized to a percentage.</p>
                    </div>
                    {v.report.competencyScores.length === 0 ? (
                      <p className="rounded-lg border border-dashed border-border p-4 text-sm text-ink-muted">No skill scores are available.</p>
                    ) : (
                      <ul className="space-y-3" aria-label="Skill fit progress">
                        {v.report.competencyScores.map((competency) => {
                          const percent = competency.percent ?? scorePercent(competency.score, maxScore)
                          return (
                            <li key={competency.competency} className="space-y-1.5">
                              <div className="flex justify-between gap-3 text-sm">
                                <span className="min-w-0 truncate font-medium text-ink">
                                  {competency.competency}
                                  <span className="ml-2 text-xs font-normal text-ink-muted">{competency.scored}/{competency.total} scored</span>
                                </span>
                                <span className="shrink-0 tabular-nums text-ink-secondary">{percent === null ? 'Not scored' : `${Math.round(percent)}%`}</span>
                              </div>
                              {percent !== null && <FitProgress value={percent} label={`${competency.competency} fit progress`} />}
                            </li>
                          )
                        })}
                      </ul>
                    )}
                  </section>
                </CardContent>
              </Card>
              <div className="grid gap-6 lg:grid-cols-3">
                <div className="space-y-4 lg:col-span-2">
                  <PersonalityCard api={api} reportId={reportId} initial={v.personality} canGenerate={me?.role === 'admin' || me?.role === 'recruiter' || me?.role === 'reviewer'} />
                  <CodingCard interviewId={v.interview.interviewId} />
                  <Card className="overflow-hidden">
                    <CardHeader className="border-b border-border bg-surface-muted/40">
                      <div>
                        <CardTitle>Question review</CardTitle>
                        <CardDescription>Open a question for its answer, follow-up, evidence and reasoning. The first six fit here; scroll this box for the rest.</CardDescription>
                      </div>
                      <Badge tone="primary">{v.questions.length} questions</Badge>
                    </CardHeader>
                    <CardContent className="pt-4">
                      <div role="region" aria-label="Question review list" className="max-h-[37.5rem] overflow-y-auto pr-1">
                      <ol className="space-y-3" aria-label="Interview question evaluations">
                        {v.questions.map((q) => {
                          const e = v.evaluations.find((x) => x.questionId === q.questionId)
                          if (!e) return null
                          const said = v.answers.find((x) => x.questionId === q.questionId)
                          const fu = v.followUps.find((x) => x.questionId === q.questionId)
                          const questionPercent = scorePercent(e.score, e.maxScore)
                          return (
                            <li key={q.questionId}>
                              <details className="group rounded-xl border border-border bg-surface">
                                <summary className="flex h-[5.5rem] cursor-pointer list-none items-center gap-3 overflow-hidden p-3 [&::-webkit-details-marker]:hidden">
                                  <div className="min-w-0 flex-1">
                                    <div className="flex min-w-0 items-center gap-1.5 overflow-hidden text-xs">
                                      <span className="text-xs font-semibold text-primary">Q{q.ordinal}</span>
                                      <span className="truncate text-ink-secondary">{q.competency}</span>
                                      <LabelBadge label={e.label} />
                                    </div>
                                    <p className="mt-1 truncate text-sm font-medium text-ink">{q.text}</p>
                                    {questionPercent !== null ? (
                                      <div className="mt-1 flex items-center gap-2">
                                        <FitProgress value={questionPercent} label={`Question ${q.ordinal} score progress`} className="flex-1" />
                                        <span className="shrink-0 text-xs tabular-nums text-ink-secondary">{questionPercent}%</span>
                                      </div>
                                    ) : (
                                      <p className="mt-1 truncate text-xs text-ink-muted">Not scored{NON_ANSWERS.has(e.label) ? ' · Non-answer, not wrong' : ''}</p>
                                    )}
                                  </div>
                                  <ChevronDown aria-hidden className="mt-1 size-4 shrink-0 text-ink-muted transition-transform group-open:rotate-180" />
                                </summary>
                                <div className="space-y-4 border-t border-border p-4">
                                  <p className="text-sm font-medium leading-relaxed text-ink">{q.text}</p>
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <Badge>{e.score === null ? 'Not scored' : `Score ${e.score}/${e.maxScore}`}</Badge>
                                    <Badge>Weight {q.weight}</Badge>
                                    <Badge>{q.answerType}</Badge>
                                    {e.language !== 'en' && <Badge tone="info">{e.language === 'hi' ? 'Hindi' : 'Telugu'} — scored on content</Badge>}
                                    {e.integrityFlags.map((f) => (
                                      <Badge key={f} tone="danger">
                                        <ShieldAlert aria-hidden />
                                        Prompt injection
                                      </Badge>
                                    ))}
                                  </div>
                                  {fu ? (
                                    <FollowUpTrail fu={fu} ordinal={q.ordinal} answer={said?.answer ?? ''} followUpAnswer={said?.followUpAnswer ?? ''} />
                                  ) : (
                                    said?.answer && (
                                      <div className="rounded-md border border-border p-3 text-sm">
                                        <p className="mb-1 flex items-center gap-1.5 text-xs font-medium text-ink-muted">
                                          <MessageSquareQuote aria-hidden className="size-3.5" />
                                          Candidate&apos;s answer
                                        </p>
                                        <p className="whitespace-pre-wrap text-ink-secondary">{said.answer}</p>
                                      </div>
                                    )
                                  )}
                                  {e.evidence.length > 0 && (
                                    <ul className="space-y-1.5">
                                      {e.evidence.map((x, i) => (
                                        <li key={i} className={`flex gap-2 rounded-md px-3 py-2 text-sm ${x.type === 'integrity' ? 'bg-danger-soft text-danger' : 'bg-surface-muted text-ink-secondary'}`}>
                                          <Quote aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                                          <span>
                                            {x.text}
                                            <span className="ml-2 text-[11px] text-ink-muted">
                                              {x.type}
                                              {x.start >= 0 ? ` · chars ${x.start}–${x.end}` : ''}
                                            </span>
                                          </span>
                                        </li>
                                      ))}
                                    </ul>
                                  )}
                                  <p className="text-sm text-ink-secondary">
                                    <span className="font-medium text-ink">Reasoning: </span>
                                    {e.reasoning}
                                  </p>
                                  <p className="font-mono text-[11px] text-ink-muted">
                                    {e.modelId} · {e.rubricVersion} · {e.promptVersion} · cache {e.cacheKey.slice(0, 12)}
                                  </p>
                                </div>
                              </details>
                            </li>
                          )
                        })}
                      </ol>
                      </div>
                    </CardContent>
                  </Card>
                </div>
                <div className="space-y-4">
                  <IntegrityCard api={api} reportId={reportId} integrity={v.integrity} questionOrdinal={ordinal} />
                  <Card>
                    <CardHeader>
                      <div>
                        <CardTitle>Report details</CardTitle>
                        <CardDescription>Scoring provenance and report version.</CardDescription>
                      </div>
                    </CardHeader>
                    <CardContent>
                      <dl className="space-y-2 text-sm">
                        <div className="flex justify-between gap-3">
                          <dt className="text-ink-muted">Scoring policy</dt>
                          <dd className="font-mono text-xs">{v.report.scoringPolicyVersion}</dd>
                        </div>
                        <div className="flex justify-between gap-3">
                          <dt className="text-ink-muted">Model</dt>
                          <dd className="font-mono text-xs">{v.report.modelId}</dd>
                        </div>
                        <div className="flex justify-between gap-3">
                          <dt className="text-ink-muted">Rubric</dt>
                          <dd className="font-mono text-xs">{v.report.rubricVersion}</dd>
                        </div>
                        <div className="flex justify-between gap-3">
                          <dt className="text-ink-muted">Prompt</dt>
                          <dd className="font-mono text-xs">{v.report.promptVersion}</dd>
                        </div>
                        <div className="flex justify-between gap-3">
                          <dt className="text-ink-muted">Generated</dt>
                          <dd className="text-xs">{formatDateTime(v.report.createdAt)}</dd>
                        </div>
                        <div className="flex justify-between gap-3">
                          <dt className="text-ink-muted">Report hash</dt>
                          <dd className="font-mono text-xs">{v.report.reportHash.slice(0, 16)}</dd>
                        </div>
                      </dl>
                    </CardContent>
                  </Card>
                  <Button asChild variant="secondary" className="w-full">
                    <Link to={`/interviews/${v.interview.interviewId}`}>Answers and events</Link>
                  </Button>
                </div>
              </div>
            </>
          )}
        </>
        )
      }}
    </QueryState>
  )
}
