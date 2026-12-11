import { useState } from 'react'
import { CheckCircle2, ChevronDown, Code2, Loader2, MinusCircle, XCircle } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { useServices } from '@/app/providers/ServicesContext'
import { useAsync } from '@/hooks/useAsync'
import type { CodeLanguage, CodingResult } from '@/api/types'
import { cn } from '@/utils/cn'
import { FitProgress } from './FitProgress'

const LANG: Record<CodeLanguage, string> = { python: 'Python', javascript: 'JavaScript', java: 'Java', cpp: 'C++', c: 'C' }
const STATUS: Record<CodingResult['status'], string> = { pending: 'Problems not written yet', generating: 'Writing problems…', ready: 'Waiting for the candidate', in_progress: 'Candidate is coding', completed: 'Completed', failed: 'Problems could not be written' }
const tone = (score: number) => (score >= 80 ? 'text-success' : score >= 50 ? 'text-warning' : 'text-danger')

/**
 * Round 2 result for the recruiter: the coding score (average share of tests passed by each problem's best
 * submission), every problem with the candidate's best code, and the AI's code review. Evidence for a person.
 */
export function CodingCard({ interviewId }: { interviewId: string }) {
  const { api } = useServices()
  const state = useAsync(() => api.interviewCoding(interviewId), [interviewId], { pollMs: 20_000 })
  const c = state.data?.coding
  if (!c) return null
  const done = c.status === 'completed'
  return (
    <Card data-testid="coding-card">
      <CardHeader>
        <div>
          <CardTitle className="flex items-center gap-2">
            <Code2 aria-hidden className="size-4 text-primary" /> Technical coding round
          </CardTitle>
          <CardDescription>
            {done ? `Best submission per problem · ${c.attempts} run${c.attempts === 1 ? '' : 's'} and submission${c.attempts === 1 ? '' : 's'} in total` : STATUS[c.status]}
          </CardDescription>
        </div>
        {done && c.score !== null && (
          <div className="text-right">
            <p className={cn('text-2xl font-semibold tracking-tight tabular-nums', tone(c.score))}>
              {Math.round(c.score)}
              <span className="text-sm font-normal text-ink-muted">/100</span>
            </p>
            <p className="text-[11px] text-ink-muted">tests passed</p>
          </div>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        {done && c.score !== null && <FitProgress value={c.score} label="Coding score progress" />}
        {done && !c.review && (
          <p className="flex items-center gap-2 text-xs text-ink-muted" role="status">
            <Loader2 aria-hidden className="size-3.5 animate-spin" /> The AI is reviewing the code…
          </p>
        )}
        {c.review?.summary && <p className="text-sm leading-relaxed text-ink-secondary">{c.review.summary}</p>}
        <ul className="space-y-2">
          {c.questions.map((q) => (
            <Problem key={q.questionId} q={q} review={c.review?.problems.find((p) => p.title === q.title) ?? c.review?.problems[q.position - 1]} />
          ))}
        </ul>
        <p className="text-[11px] text-ink-muted">Hidden tests check every submission. The score counts tests passed only; a person weighs the code and the review.</p>
      </CardContent>
    </Card>
  )
}

function Problem({ q, review }: { q: CodingResult['questions'][number]; review?: NonNullable<CodingResult['review']>['problems'][number] }) {
  const [open, setOpen] = useState(false)
  const b = q.best
  const Icon = b?.status === 'accepted' ? CheckCircle2 : b ? MinusCircle : XCircle
  return (
    <li className="rounded-lg border border-border">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex w-full items-center gap-3 px-3 py-2.5 text-left">
        <Icon aria-hidden className={cn('size-4 shrink-0', b?.status === 'accepted' ? 'text-success' : b ? 'text-warning' : 'text-ink-muted')} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-ink">
            {q.position}. {q.title}
          </span>
          <span className="block text-xs text-ink-muted">
            {q.topic} · {q.difficulty}
            {review ? ` · ${review.verdict}` : ''}
          </span>
        </span>
        <span className="text-xs text-ink-secondary tabular-nums">{b ? `${b.passed}/${b.total} · ${LANG[b.language]}` : 'Not submitted'}</span>
        <ChevronDown aria-hidden className={cn('size-4 text-ink-muted transition-transform', open && 'rotate-180')} />
      </button>
      {b && b.total > 0 && (
        <div className="px-3 pb-3">
          <FitProgress value={(b.passed / b.total) * 100} label={`Tests passed for ${q.title}`} />
        </div>
      )}
      {open && (
        <div className="space-y-3 border-t border-border p-3">
          <p className="text-[13px] whitespace-pre-wrap text-ink-secondary">{q.statement}</p>
          {review && (
            <div className="grid gap-2 text-[13px] sm:grid-cols-2">
              <div className="flex flex-wrap gap-1.5">
                <Badge>time {review.timeComplexity}</Badge>
                <Badge>space {review.spaceComplexity}</Badge>
              </div>
              {review.strengths.length > 0 && (
                <ul className="list-disc space-y-0.5 pl-4 text-ink-secondary sm:col-span-2">
                  {review.strengths.map((s) => (
                    <li key={s}>
                      <span className="font-medium text-success">Strength:</span> {s}
                    </li>
                  ))}
                </ul>
              )}
              {review.improvements.length > 0 && (
                <ul className="list-disc space-y-0.5 pl-4 text-ink-secondary sm:col-span-2">
                  {review.improvements.map((s) => (
                    <li key={s}>
                      <span className="font-medium text-warning">Improve:</span> {s}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {b ? (
            <pre className="max-h-80 overflow-auto rounded-md bg-navy-deep p-3 font-mono text-[12px] leading-relaxed text-white" aria-label={`Code for ${q.title}`}>
              {b.code}
            </pre>
          ) : (
            <p className="text-xs text-ink-muted">The candidate did not submit code for this problem.</p>
          )}
        </div>
      )}
    </li>
  )
}
