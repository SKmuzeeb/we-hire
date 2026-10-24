import { Clock } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { competencyLabel, questionTypeLabel } from '@/config/labels'
import type { InterviewQuestion } from '@/types/domain'

export function QuestionPanel({ question, total }: { question: InterviewQuestion; total: number }) {
  return (
    <section aria-labelledby="current-question" className="rounded-lg border border-border bg-surface p-5 shadow-[var(--shadow-card)] sm:p-6">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-ink-muted">
          Question {question.order} of {total}
        </span>
        <Badge tone="primary">{competencyLabel[question.competency]}</Badge>
        <Badge>{questionTypeLabel[question.type]}</Badge>
        <span className="ml-auto flex items-center gap-1 text-xs text-ink-muted">
          <Clock aria-hidden className="size-3.5" />
          ~{question.expectedMinutes} min suggested
        </span>
      </div>
      <h2 id="current-question" className="text-lg leading-relaxed font-medium text-ink">
        {question.prompt}
      </h2>
    </section>
  )
}
