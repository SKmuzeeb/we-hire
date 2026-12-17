import { useEffect, useState } from 'react'
import { CheckCircle2, ChevronDown, Code2, Loader2, MinusCircle, XCircle } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { useServices } from '@/app/providers/ServicesContext'
import { useAsync } from '@/hooks/useAsync'
import type { CodeLanguage, CodingResult } from '@/api/types'
import { cn } from '@/utils/cn'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/input'
import { toast } from 'sonner'
import { ApiError } from '@/api/client'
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
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [tests, setTests] = useState<CodingResult['questions']>([])
  useEffect(() => {
    if (c && !editing) setTests(c.questions.map((q) => ({ ...q, tests: (q.tests ?? []).map((test) => ({ ...test })) })))
  }, [c, editing])
  if (!c) return null
  const done = c.status === 'completed'
  const canEdit = c.status === 'ready' && !c.startedAt
  const changeTest = (questionId: string, index: number, patch: Partial<CodingResult['questions'][number]['tests'][number]>) =>
    setTests((current) => current.map((q) => q.questionId === questionId ? { ...q, tests: q.tests.map((test, i) => i === index ? { ...test, ...patch } : test) } : q))
  const saveTests = async () => {
    setSaving(true)
    try {
      await api.updateCodingTests(interviewId, tests.map((q) => ({ questionId: q.questionId, tests: q.tests })))
      await state.reload()
      setEditing(false)
      toast.success('Coding test cases saved')
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Could not save coding test cases')
    } finally {
      setSaving(false)
    }
  }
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
        {canEdit && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-surface-muted/40 p-3">
            <p className="text-xs text-ink-secondary">Review visible and hidden tests before the candidate starts. Hidden cases stay private from the candidate.</p>
            {editing ? (
              <div className="flex gap-2">
                <Button size="sm" variant="ghost" disabled={saving} onClick={() => { setTests(c.questions.map((q) => ({ ...q, tests: (q.tests ?? []).map((test) => ({ ...test })) }))); setEditing(false) }}>Cancel</Button>
                <Button size="sm" disabled={saving} onClick={() => void saveTests()}>{saving ? 'Saving…' : 'Save test cases'}</Button>
              </div>
            ) : (
              <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>Edit test cases</Button>
            )}
          </div>
        )}
        {done && c.score !== null && <FitProgress value={c.score} label="Coding score progress" />}
        {done && !c.review && (
          <p className="flex items-center gap-2 text-xs text-ink-muted" role="status">
            <Loader2 aria-hidden className="size-3.5 animate-spin" /> The AI is reviewing the code…
          </p>
        )}
        {c.review?.summary && <p className="text-sm leading-relaxed text-ink-secondary">{c.review.summary}</p>}
        <ul className="space-y-2">
          {c.questions.map((q) => (
            <Problem
              key={q.questionId}
              q={q}
              review={c.review?.problems.find((p) => p.title === q.title) ?? c.review?.problems[q.position - 1]}
              tests={tests.find((x) => x.questionId === q.questionId)?.tests ?? q.tests ?? []}
              editing={editing}
              canEdit={canEdit}
              onChange={(index, patch) => changeTest(q.questionId, index, patch)}
              onAdd={() => setTests((current) => current.map((item) => item.questionId === q.questionId ? { ...item, tests: [...item.tests, { input: '', expected: '', visible: false, explanation: '' }] } : item))}
              onRemove={(index) => setTests((current) => current.map((item) => item.questionId === q.questionId ? { ...item, tests: item.tests.filter((_, i) => i !== index) } : item))}
            />
          ))}
        </ul>
        <p className="text-[11px] text-ink-muted">The candidate sees visible cases only. All hidden cases are executed on submit; the score counts tests passed, and a person weighs the code and review.</p>
      </CardContent>
    </Card>
  )
}

function Problem({
  q,
  review,
  tests,
  editing,
  canEdit,
  onChange,
  onAdd,
  onRemove,
}: {
  q: CodingResult['questions'][number]
  review?: NonNullable<CodingResult['review']>['problems'][number]
  tests: CodingResult['questions'][number]['tests']
  editing: boolean
  canEdit: boolean
  onChange: (index: number, patch: Partial<CodingResult['questions'][number]['tests'][number]>) => void
  onAdd: () => void
  onRemove: (index: number) => void
}) {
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
          <section aria-label={`Test cases for ${q.title}`} className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-semibold text-ink">Test cases · {tests.filter((test) => test.visible).length} visible · {tests.filter((test) => !test.visible).length} hidden</h4>
              {editing && canEdit && <Button size="sm" variant="secondary" onClick={onAdd}>Add test case</Button>}
            </div>
            {tests.map((test, index) => (
              <div key={`${q.questionId}-${index}`} className="rounded-md border border-border bg-surface-muted/40 p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <Badge tone={test.visible ? 'neutral' : 'warning'}>{test.visible ? 'Visible' : 'Hidden'}</Badge>
                  {editing && canEdit ? (
                    <div className="flex items-center gap-2">
                      <label className="flex items-center gap-1.5 text-xs text-ink-secondary">
                        <input type="checkbox" className="size-4 accent-[var(--color-primary)]" checked={test.visible} onChange={(event) => onChange(index, { visible: event.target.checked })} />
                        Visible to candidate
                      </label>
                      <Button size="sm" variant="ghost" disabled={tests.length <= 2} onClick={() => onRemove(index)}>Remove</Button>
                    </div>
                  ) : null}
                </div>
                {editing && canEdit ? (
                  <div className="grid gap-2 sm:grid-cols-2">
                    <Textarea aria-label={`Test ${index + 1} input`} rows={3} maxLength={3000} value={test.input} onChange={(event) => onChange(index, { input: event.target.value })} placeholder="Input" />
                    <Textarea aria-label={`Test ${index + 1} expected output`} rows={3} maxLength={3000} value={test.expected} onChange={(event) => onChange(index, { expected: event.target.value })} placeholder="Expected output" />
                  </div>
                ) : (
                  <div className="grid gap-2 sm:grid-cols-2">
                    <pre className="overflow-auto rounded bg-surface px-2 py-1.5 text-xs text-ink-secondary">{test.input}</pre>
                    <pre className="overflow-auto rounded bg-surface px-2 py-1.5 text-xs text-ink-secondary">{test.expected}</pre>
                  </div>
                )}
              </div>
            ))}
          </section>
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
