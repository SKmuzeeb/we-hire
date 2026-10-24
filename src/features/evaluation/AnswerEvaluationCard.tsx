import { Quote, ShieldAlert } from 'lucide-react'
import { Badge, type BadgeTone } from '@/components/ui/badge'
import { classificationLabel, competencyLabel, integrityFlagLabel } from '@/config/labels'
import type { AnswerClassification, AnswerEvaluation, InterviewQuestion } from '@/types/domain'

const classificationTone: Record<AnswerClassification, BadgeTone> = {
  substantive: 'success',
  partial: 'info',
  dont_know: 'neutral',
  silence: 'neutral',
  unintelligible: 'warning',
  off_topic: 'warning',
}

/** N4: these are labelled and never scored as wrong. */
const nonAnswers: ReadonlySet<AnswerClassification> = new Set(['dont_know', 'silence', 'unintelligible'])

export function AnswerEvaluationCard({ evaluation, question }: { evaluation: AnswerEvaluation; question?: InterviewQuestion }) {
  return (
    <article className="rounded-lg border border-border bg-surface p-4 sm:p-5">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium text-ink-muted">Q{question?.order ?? '?'}</p>
          <h3 className="mt-0.5 text-sm font-medium text-ink">{question?.prompt ?? evaluation.questionId}</h3>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {question && <Badge tone="primary">{competencyLabel[question.competency]}</Badge>}
            <Badge tone={classificationTone[evaluation.classification]}>
              {classificationLabel[evaluation.classification]}
            </Badge>
            {evaluation.integrityFlags.map((f) => (
              <Badge key={f} tone="danger">
                <ShieldAlert aria-hidden />
                {integrityFlagLabel[f]}
              </Badge>
            ))}
          </div>
        </div>
        <div className="shrink-0 rounded-md border border-border bg-surface-muted px-3 py-2 text-center sm:min-w-24">
          <p className="text-[11px] text-ink-muted">Score</p>
          {evaluation.score === null ? (
            <>
              <p className="text-sm font-medium text-ink-secondary">Not scored</p>
              {nonAnswers.has(evaluation.classification) && <p className="text-[11px] text-ink-muted">Non-answer, not a wrong answer</p>}
            </>
          ) : (
            <p className="text-lg font-semibold text-ink tabular-nums">
              {evaluation.score}
              <span className="text-sm font-normal text-ink-muted">/{evaluation.maxScore}</span>
            </p>
          )}
        </div>
      </header>

      <div className="mt-4">
        <p className="mb-1.5 text-xs font-medium text-ink-secondary">Evidence from the answer</p>
        <ul className="space-y-1.5">
          {evaluation.evidence.map((e) => (
            <li key={e} className="flex gap-2 rounded-md bg-surface-muted px-3 py-2 text-sm text-ink-secondary">
              <Quote aria-hidden className="mt-0.5 size-3.5 shrink-0 text-ink-muted" />
              {e}
            </li>
          ))}
        </ul>
      </div>
      <p className="mt-3 text-sm text-ink-secondary">
        <span className="font-medium text-ink">Rationale: </span>
        {evaluation.rationale}
      </p>
      {evaluation.integrityFlags.includes('prompt_injection') && (
        <p className="mt-2 text-xs text-ink-muted">
          Instructions inside an answer never change a score. They raise an integrity flag for the human reviewer.
        </p>
      )}
    </article>
  )
}
