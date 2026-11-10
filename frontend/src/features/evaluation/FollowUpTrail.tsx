import { CornerDownRight, GitBranch, MessageSquareQuote, Square } from 'lucide-react'
import type { FollowUp, FollowUpAssessment, FollowUpRound } from '@/api/types'
import { Badge, type BadgeTone } from '@/components/ui/badge'

const ASSESSMENT: Record<FollowUpAssessment, { label: string; tone: BadgeTone }> = {
  complete: { label: 'Complete', tone: 'success' },
  partial: { label: 'Partial', tone: 'warning' },
  wrong: { label: 'Contains a mistake', tone: 'danger' },
  off_topic: { label: 'Off topic', tone: 'warning' },
  non_answer: { label: 'No answer', tone: 'neutral' },
}
const PROGRESS: Record<FollowUpRound['progress'], string | null> = { first: null, improved: 'Improved on the previous answer', no_change: 'No progress' }
const STOP: Record<NonNullable<FollowUpRound['stop']>, string> = {
  complete: 'Stopped: the answer is complete, no further question needed.',
  non_answer: 'Stopped: no answer to probe.',
  no_progress: 'Stopped: the follow-up answer added nothing new.',
  limit: 'Stopped: two follow-ups asked (the limit per question).',
}

/** Older records hold one follow-up and no rounds: shown in the same shape. */
function roundsOf(fu: FollowUp, answer: string, followUpAnswer: string): FollowUpRound[] {
  if (fu.rounds?.length) return fu.rounds
  const base = { progress: 'first' as const, modelId: fu.modelId, at: fu.createdAt }
  const first: FollowUpRound = { ...base, round: 0, answer, assessment: fu.assessment, gaps: fu.gaps, reason: fu.reason, question: fu.question, stop: fu.question ? null : fu.assessment === 'non_answer' ? 'non_answer' : 'complete' }
  return fu.question ? [first, { ...base, round: 1, answer: followUpAnswer, assessment: fu.assessment, gaps: [], reason: 'Answer to the follow-up.', question: null, stop: null }] : [first]
}

/**
 * The live follow-up conversation on one question, round by round: what the candidate said, how the graph judged
 * it, the follow-up it chose to ask (or why it stopped).
 */
export function FollowUpTrail({ fu, ordinal, answer, followUpAnswer }: { fu: FollowUp; ordinal: number; answer: string; followUpAnswer: string }) {
  const rounds = roundsOf(fu, answer, followUpAnswer)
  const asked = rounds.filter((r) => r.question).length
  return (
    <div className="space-y-3 rounded-md border border-border bg-surface-muted p-3 text-sm" aria-label={`Follow-up for question ${ordinal}`}>
      <p className="flex flex-wrap items-center gap-1.5 text-xs font-medium text-ink-muted">
        <GitBranch aria-hidden className="size-3.5" />
        Live follow-up (LangGraph) · {asked === 0 ? 'no follow-up needed' : `${asked} follow-up${asked === 1 ? '' : 's'} asked`}
      </p>
      <ol className="space-y-3">
        {rounds.map((r) => (
          <li key={r.round} className="space-y-1.5">
            <p className="flex items-center gap-1.5 text-xs font-medium text-ink-muted">
              <MessageSquareQuote aria-hidden className="size-3.5" />
              {r.round === 0 ? 'Main answer' : `Answer to follow-up ${r.round}`}
            </p>
            <p className="whitespace-pre-wrap text-ink-secondary">{r.answer || <span className="text-ink-muted italic">No answer.</span>}</p>
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone={ASSESSMENT[r.assessment].tone}>{ASSESSMENT[r.assessment].label}</Badge>
              {PROGRESS[r.progress] && <Badge tone={r.progress === 'improved' ? 'success' : 'neutral'}>{PROGRESS[r.progress]}</Badge>}
            </div>
            <p className="text-ink-secondary">{r.reason}</p>
            {r.gaps.length > 0 && <p className="text-xs text-ink-muted">Missing or mistaken: {r.gaps.join(' · ')}</p>}
            {r.question ? (
              <div className="border-l-2 border-primary pl-3">
                <p className="flex items-center gap-1.5 text-xs font-medium text-ink-muted">
                  <CornerDownRight aria-hidden className="size-3.5" />
                  Follow-up {r.round + 1} asked
                </p>
                <p className="font-medium text-ink">{r.question}</p>
              </div>
            ) : (
              r.stop && (
                <p className="flex items-center gap-1.5 text-xs text-ink-muted">
                  <Square aria-hidden className="size-3" />
                  {STOP[r.stop]}
                </p>
              )
            )}
          </li>
        ))}
      </ol>
    </div>
  )
}
