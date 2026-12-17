import { useState } from 'react'
import { ArrowDown, ArrowUp, Plus, RefreshCw, Sparkles, Trash2 } from 'lucide-react'
import type { EditableQuestion } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Input, Label, Select, Textarea } from '@/components/ui/input'

export const MAX_QUESTIONS = 30

/** Key points are typed comma-separated; stored as a short list (the scoring rubric). */
const parsePoints = (s: string) =>
  s
    .split(',')
    .map((k) => k.trim())
    .filter((k) => k.length >= 2)
    .slice(0, 5)

/** Problems that would stop the list from being saved, one per question, in plain words. */
export function questionProblems(list: EditableQuestion[], maxQuestions = MAX_QUESTIONS): string[] {
  const out: string[] = []
  if (list.length === 0) out.push('Add at least one question.')
  if (list.length > maxQuestions) out.push(`Your plan allows at most ${maxQuestions} questions.`)
  list.forEach((q, i) => {
    if (q.text.trim().length < 10) out.push(`Question ${i + 1}: write at least 10 characters.`)
    if (!q.competency.trim()) out.push(`Question ${i + 1}: choose a skill.`)
  })
  return out
}

/**
 * Review and edit interview questions: change the wording, skill, weight, answer type and key points; move,
 * delete, add your own; generate N more from the job description, or regenerate the whole list.
 */
export function QuestionEditor({
  questions,
  onChange,
  skills,
  onGenerate,
  allowGenerate = true,
  busy = false,
  maxQuestions = MAX_QUESTIONS,
}: {
  questions: EditableQuestion[]
  onChange: (next: EditableQuestion[]) => void
  /** The job description's skills (the choices for "Skill"). */
  skills: string[]
  /** Generate `count` questions; "more" keeps the list and adds, "replace" starts over. */
  onGenerate: (count: number, mode: 'more' | 'replace') => void
  allowGenerate?: boolean
  busy?: boolean
  maxQuestions?: number
}) {
  // Free typing in the box; 1–20 is applied when generating.
  const [more, setMore] = useState(3)
  const count = Math.max(1, Math.min(20, Math.round(more) || 1))
  const update = (i: number, patch: Partial<EditableQuestion>) => onChange(questions.map((q, n) => (n === i ? { ...q, ...patch } : q)))
  const move = (i: number, by: -1 | 1) => {
    const next = [...questions]
    const [q] = next.splice(i, 1)
    next.splice(i + by, 0, q!)
    onChange(next)
  }
  const add = () => onChange([...questions, { text: '', competency: skills[0] ?? '', weight: 2, answerType: 'open', keyPoints: [] }])

  return (
    <div className="space-y-3">
      <ol className="space-y-3" aria-label="Interview questions">
        {questions.map((q, i) => {
          const id = `q-${i}`
          const choices = skills.includes(q.competency) || !q.competency ? skills : [q.competency, ...skills]
          return (
            <li key={i} className="space-y-3 rounded-lg border border-border bg-surface p-3" aria-label={`Question ${i + 1}`}>
              <div className="flex items-center gap-2">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary-soft text-xs font-semibold text-primary-ink">{i + 1}</span>
                <span className="flex-1 text-xs text-ink-muted">{q.keyPoints.length ? `${q.keyPoints.length} key point${q.keyPoints.length === 1 ? '' : 's'} for scoring` : 'No key points yet: scoring relies on the wording'}</span>
                <Button type="button" size="icon" variant="ghost" className="size-8" disabled={busy || i === 0} onClick={() => move(i, -1)} aria-label={`Move question ${i + 1} up`}>
                  <ArrowUp aria-hidden />
                </Button>
                <Button type="button" size="icon" variant="ghost" className="size-8" disabled={busy || i === questions.length - 1} onClick={() => move(i, 1)} aria-label={`Move question ${i + 1} down`}>
                  <ArrowDown aria-hidden />
                </Button>
                <Button type="button" size="icon" variant="ghost" className="size-8 text-danger hover:text-danger" disabled={busy} onClick={() => onChange(questions.filter((_, n) => n !== i))} aria-label={`Delete question ${i + 1}`}>
                  <Trash2 aria-hidden />
                </Button>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-text`}>Question</Label>
                <Textarea id={`${id}-text`} rows={2} maxLength={600} value={q.text} disabled={busy} onChange={(e) => update(i, { text: e.target.value })} placeholder="Write the question the interviewer will ask…" />
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor={`${id}-skill`}>Skill</Label>
                  <Select id={`${id}-skill`} value={q.competency} disabled={busy} onChange={(e) => update(i, { competency: e.target.value })}>
                    {choices.map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={`${id}-type`}>Answer</Label>
                  <Select id={`${id}-type`} value={q.answerType} disabled={busy} onChange={(e) => update(i, { answerType: e.target.value as EditableQuestion['answerType'] })}>
                    <option value="open">Open (explain)</option>
                    <option value="closed">Short answer</option>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={`${id}-weight`}>Weight</Label>
                  <Select id={`${id}-weight`} value={q.weight} disabled={busy} onChange={(e) => update(i, { weight: Number(e.target.value) })}>
                    <option value={1}>1 · low</option>
                    <option value={2}>2 · normal</option>
                    <option value={3}>3 · high</option>
                  </Select>
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-points`}>Key points a good answer mentions (comma-separated, up to 5)</Label>
                <Input
                  id={`${id}-points`}
                  defaultValue={q.keyPoints.join(', ')}
                  key={q.keyPoints.join('|')}
                  disabled={busy}
                  onBlur={(e) => update(i, { keyPoints: parsePoints(e.target.value) })}
                  placeholder="e.g. idempotency key, retries, unique index"
                />
              </div>
            </li>
          )
        })}
      </ol>
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-border-strong p-3">
        <Button type="button" variant="secondary" size="sm" disabled={busy || questions.length >= maxQuestions} onClick={add}>
          <Plus aria-hidden />
          Add question
        </Button>
        {allowGenerate && (
          <>
            <span className="mx-1 h-5 w-px bg-border" aria-hidden />
            <Label htmlFor="q-more" className="sr-only">
              How many to generate
            </Label>
            <Input id="q-more" type="number" min={1} max={20} value={more} disabled={busy} onChange={(e) => setMore(Number(e.target.value))} className="h-8 w-16" />
            <Button type="button" variant="secondary" size="sm" disabled={busy || questions.length + count > MAX_QUESTIONS} onClick={() => onGenerate(count, 'more')}>
              <Sparkles aria-hidden />
              {busy ? 'Generating…' : `Generate ${count} more`}
            </Button>
            <Button type="button" variant="ghost" size="sm" disabled={busy || questions.length === 0} onClick={() => onGenerate(Math.min(20, Math.max(1, questions.length)), 'replace')}>
              <RefreshCw aria-hidden />
              Regenerate all
            </Button>
          </>
        )}
        <span className="ml-auto text-xs text-ink-muted tabular-nums">
          {questions.length}/{maxQuestions} questions
        </span>
      </div>
    </div>
  )
}
