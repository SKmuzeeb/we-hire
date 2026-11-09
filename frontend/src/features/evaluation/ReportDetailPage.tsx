import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { CornerDownRight, MessageSquareQuote, Quote, RefreshCw, Repeat, ShieldAlert } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge, type BadgeTone } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { HumanDecisionStatement, Notice } from '@/components/feedback/Notices'
import { QueryState } from '@/components/feedback/QueryState'
import { BandBadge, LabelBadge } from '@/components/feedback/StatusBadge'
import { useAuth } from '@/app/providers/AuthContext'
import { useServices } from '@/app/providers/ServicesContext'
import { useAsync } from '@/hooks/useAsync'
import type { FollowUpAssessment, RescoreResult } from '@/api/types'
import { NON_ANSWERS } from '@/config/labels'
import { formatDateTime } from '@/utils/format'
import { IntegrityCard } from './IntegrityCard'
import { PersonalityCard } from './PersonalityCard'

const ASSESSMENT: Record<FollowUpAssessment, { label: string; tone: BadgeTone }> = {
  complete: { label: 'Complete answer', tone: 'success' },
  partial: { label: 'Partial answer', tone: 'warning' },
  wrong: { label: 'Contains a mistake', tone: 'danger' },
  off_topic: { label: 'Off topic', tone: 'warning' },
  non_answer: { label: 'No answer', tone: 'neutral' },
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
            description={v.interview.interviewId}
            meta={v.report && <BandBadge band={v.report.band} />}
            breadcrumbs={[{ label: 'Evaluation Reports', to: '/reports' }, { label: v.interview.interviewId }]}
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
              <IntegrityCard api={api} reportId={reportId} integrity={v.integrity} questionOrdinal={ordinal} />
            </div>
          ) : (
            <div className="grid gap-6 lg:grid-cols-3">
              <div className="space-y-4 lg:col-span-2">
                <PersonalityCard api={api} reportId={reportId} initial={v.personality} canGenerate={me?.role === 'admin' || me?.role === 'recruiter' || me?.role === 'reviewer'} />
                {v.questions.map((q) => {
                  const e = v.evaluations.find((x) => x.questionId === q.questionId)
                  if (!e) return null
                  const said = v.answers.find((x) => x.questionId === q.questionId)
                  const fu = v.followUps.find((x) => x.questionId === q.questionId)
                  return (
                    <Card key={q.questionId}>
                      <CardContent className="space-y-3 pt-5">
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-medium text-ink-muted">
                              Q{q.ordinal} · {q.competency} · weight {q.weight} · {q.answerType}
                            </p>
                            <p className="mt-0.5 text-sm font-medium text-ink">{q.text}</p>
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              <LabelBadge label={e.label} />
                              {e.language !== 'en' && <Badge tone="info">{e.language === 'hi' ? 'Hindi' : 'Telugu'} — scored on content</Badge>}
                              {e.integrityFlags.map((f) => (
                                <Badge key={f} tone="danger">
                                  <ShieldAlert aria-hidden />
                                  Prompt injection
                                </Badge>
                              ))}
                            </div>
                          </div>
                          <div className="shrink-0 rounded-md border border-border bg-surface-muted px-3 py-2 text-center sm:min-w-24">
                            <p className="text-[11px] text-ink-muted">Score</p>
                            {e.score === null ? (
                              <>
                                <p className="text-sm font-medium text-ink-secondary">Not scored</p>
                                {NON_ANSWERS.has(e.label) && <p className="text-[11px] text-ink-muted">Non-answer, not wrong</p>}
                              </>
                            ) : (
                              <p className="text-lg font-semibold text-ink tabular-nums">
                                {e.score}
                                <span className="text-sm font-normal text-ink-muted">/{e.maxScore}</span>
                              </p>
                            )}
                          </div>
                        </div>
                        {said?.answer && (
                          <div className="rounded-md border border-border p-3 text-sm">
                            <p className="mb-1 flex items-center gap-1.5 text-xs font-medium text-ink-muted">
                              <MessageSquareQuote aria-hidden className="size-3.5" />
                              Candidate&apos;s answer
                            </p>
                            <p className="whitespace-pre-wrap text-ink-secondary">{said.answer}</p>
                          </div>
                        )}
                        {fu && (
                          <div className="space-y-2 rounded-md border border-border bg-surface-muted p-3 text-sm" aria-label={`Follow-up for question ${q.ordinal}`}>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-xs font-medium text-ink-muted">Live check (LangGraph):</span>
                              <Badge tone={ASSESSMENT[fu.assessment].tone}>{ASSESSMENT[fu.assessment].label}</Badge>
                            </div>
                            <p className="text-ink-secondary">{fu.reason}</p>
                            {fu.gaps.length > 0 && <p className="text-xs text-ink-muted">Missing or mistaken: {fu.gaps.join(' · ')}</p>}
                            {fu.question && (
                              <div className="border-l-2 border-primary pl-3">
                                <p className="flex items-center gap-1.5 text-xs font-medium text-ink-muted">
                                  <CornerDownRight aria-hidden className="size-3.5" />
                                  Follow-up asked
                                </p>
                                <p className="font-medium text-ink">{fu.question}</p>
                                <p className="mt-1 whitespace-pre-wrap text-ink-secondary">{said?.followUpAnswer || <span className="text-ink-muted italic">No answer to the follow-up.</span>}</p>
                              </div>
                            )}
                          </div>
                        )}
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
                        <p className="text-sm text-ink-secondary">
                          <span className="font-medium text-ink">Reasoning: </span>
                          {e.reasoning}
                        </p>
                        <p className="font-mono text-[11px] text-ink-muted">
                          {e.modelId} · {e.rubricVersion} · {e.promptVersion} · cache {e.cacheKey.slice(0, 12)}
                        </p>
                      </CardContent>
                    </Card>
                  )
                })}
              </div>
              <div className="space-y-4">
                <IntegrityCard api={api} reportId={reportId} integrity={v.integrity} questionOrdinal={ordinal} />
                <Card>
                  <CardHeader>
                    <div>
                      <CardTitle>Skills</CardTitle>
                      <CardDescription>Weighted mean of scored questions, out of {maxScore}. Non-answers are excluded, not zero.</CardDescription>
                    </div>
                  </CardHeader>
                  <CardContent>
                    <div className="mb-4 rounded-md border border-border bg-surface-muted p-3 text-center">
                      <p className="text-xs text-ink-muted">Overall</p>
                      <p className="text-3xl font-semibold text-ink tabular-nums">{v.report.overall === null ? '—' : `${v.report.overall}%`}</p>
                      {v.report.overall !== null && <p className="text-xs text-ink-muted tabular-nums">{((v.report.overall / 100) * maxScore).toFixed(1)} / {maxScore} average</p>}
                    </div>
                    <ul className="space-y-3 text-sm" aria-label="Skill scores">
                      {v.report.competencyScores.map((c) => {
                        const pct = c.percent ?? (c.score === null ? null : Math.round((c.score / maxScore) * 1000) / 10)
                        return (
                          <li key={c.competency} className="space-y-1">
                            <div className="flex justify-between gap-3">
                              <span className="text-ink-secondary">
                                {c.competency} <span className="text-xs text-ink-muted">({c.scored}/{c.total} scored)</span>
                              </span>
                              <span className="font-medium tabular-nums">{c.score === null ? 'Not scored' : `${c.score}/${maxScore} · ${pct}%`}</span>
                            </div>
                            <div className="h-1.5 overflow-hidden rounded-full bg-surface-muted" aria-hidden>
                              <div className="h-full rounded-full bg-primary" style={{ width: `${pct ?? 0}%` }} />
                            </div>
                          </li>
                        )
                      })}
                    </ul>
                    <dl className="mt-4 space-y-1.5 border-t border-border pt-3 text-sm">
                      <div className="flex justify-between">
                        <dt className="text-ink-muted">Coverage</dt>
                        <dd className="tabular-nums">{Math.round(v.report.coverage * 100)}%</dd>
                      </div>
                      <div className="flex justify-between">
                        <dt className="text-ink-muted">Scoring policy</dt>
                        <dd className="font-mono text-xs">{v.report.scoringPolicyVersion}</dd>
                      </div>
                      <div className="flex justify-between">
                        <dt className="text-ink-muted">Generated</dt>
                        <dd className="text-xs">{formatDateTime(v.report.createdAt)}</dd>
                      </div>
                      <div className="flex justify-between">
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
          )}
        </>
        )
      }}
    </QueryState>
  )
}
