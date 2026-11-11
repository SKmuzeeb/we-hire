import { useId } from 'react'
import { CheckCircle2, Hourglass, Keyboard, Mic, MicOff, SkipForward } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { SilencePhase } from './useSilenceTimer'

export const MAX_ANSWER_LENGTH = 6000

export function AnswerPanel(props: {
  captured: string
  draft: string
  onDraftChange: (text: string) => void
  interim: string
  typing: boolean
  micOn: boolean
  listeningWith: string | null
  voiceUnavailable: boolean
  silence: SilencePhase
  onKeepThinking: () => void
  onMoveOn: () => void
  onSkip: () => void
  error: string | null
  disabled: boolean
  /** Called with the number of characters pasted into the answer box (an integrity signal). */
  onPaste?: (chars: number) => void
  /** Set while the candidate is answering the interviewer's follow-up question. */
  followUp?: { say: string } | null
}) {
  const id = useId()
  const status = props.typing
    ? { icon: Keyboard, text: props.voiceUnavailable ? 'Voice input unavailable — type your answer' : 'Typing mode' }
    : !props.micOn
      ? { icon: MicOff, text: 'Microphone muted' }
      : { icon: Mic, text: props.listeningWith ? `Listening (${props.listeningWith})` : 'Starting microphone…' }
  const StatusIcon = status.icon

  return (
    <section aria-labelledby={`${id}-label`} className="relative flex min-h-0 flex-col gap-3 border-t border-room-border bg-white/80 p-5 backdrop-blur-xl lg:w-[420px] lg:border-t-0 lg:border-l">
      <div className="flex items-center justify-between gap-2">
        {props.typing ? (
          <label id={`${id}-label`} htmlFor={`${id}-answer`} className="text-sm font-medium text-room-ink">
            {props.followUp ? 'Your answer to the follow-up' : 'Your answer'}
          </label>
        ) : (
          <h2 id={`${id}-label`} className="text-sm font-medium text-room-ink">
            {props.followUp ? 'Your answer to the follow-up' : 'Your answer'}
          </h2>
        )}
        <span className="flex items-center gap-1.5 text-xs text-room-muted">
          <StatusIcon aria-hidden className="size-3.5" />
          {status.text}
        </span>
      </div>
      {props.typing ? (
        // Fallback only: this browser cannot record speech (or the microphone was lost).
        <>
          {props.captured && (
            <div className="rounded-xl border border-success/20 bg-success-soft p-3 text-sm text-room-ink" aria-label="Already captured and saved">
              <p className="mb-1 flex items-center gap-1 text-[11px] font-medium text-success">
                <CheckCircle2 aria-hidden className="size-3" />
                Captured and saved — kept even if you disconnect
              </p>
              {props.captured}
            </div>
          )}
          <textarea
            id={`${id}-answer`}
            value={props.draft}
            maxLength={MAX_ANSWER_LENGTH}
            disabled={props.disabled}
            onChange={(e) => props.onDraftChange(e.target.value)}
            onPaste={(e) => props.onPaste?.(e.clipboardData.getData('text').length)}
            placeholder="Type your answer…"
            aria-invalid={props.error ? true : undefined}
            aria-describedby={`${id}-help${props.error ? ` ${id}-error` : ''}`}
            className="min-h-28 flex-1 resize-none rounded-xl border border-room-border bg-room px-3.5 py-3 text-[15px] leading-relaxed shadow-inner text-room-ink placeholder:text-room-muted focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-60"
          />
        </>
      ) : (
        // Voice: what the candidate says is recorded and shown as they speak; no typing.
        <div
          aria-label="Recorded answer"
          aria-live="polite"
          className={`min-h-28 flex-1 overflow-y-auto rounded-xl border p-3.5 text-[15px] leading-relaxed ${props.captured || props.interim ? 'border-success/25 bg-success-soft/60 text-room-ink' : 'border-dashed border-room-border bg-room text-room-muted'}`}
        >
          {props.captured || props.interim ? (
            <>
              {props.captured && (
                <p className="mb-1 flex items-center gap-1 text-[11px] font-medium text-success">
                  <CheckCircle2 aria-hidden className="size-3" />
                  Recorded and saved — kept even if you disconnect
                </p>
              )}
              <span>{props.captured}</span> {props.interim && <span className="text-room-muted italic">{props.interim}</span>}
            </>
          ) : (
            <span className="flex items-center gap-2">
              <Mic aria-hidden className="size-4 text-primary" />
              {props.micOn ? 'Start speaking — your answer is recorded and saved as you talk. Press “Submit answer” when you are done.' : 'Your microphone is muted. Unmute it to answer.'}
            </span>
          )}
        </div>
      )}
      {props.typing && props.interim && <p className="text-sm text-room-muted italic">{props.interim}</p>}
      {props.error && (
        <p id={`${id}-error`} role="alert" className="text-sm text-danger">
          {props.error}
        </p>
      )}
      {props.silence !== 'none' && (
        <div role="status" className="rounded-xl border border-room-border bg-room-raised p-3 text-sm text-room-ink">
          <p className="flex items-center gap-2 font-medium">
            <Hourglass aria-hidden className="size-4 text-primary" />
            Take your time.
          </p>
          <p className="mt-1 text-room-muted">{props.silence === 'recorded' ? 'No answer yet. Moving on records “no answer” — never a wrong answer.' : 'Think it through, then answer when you’re ready.'}</p>
          {props.silence === 'recorded' && (
            <div className="mt-2 flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" onClick={props.onKeepThinking}>
                Keep thinking
              </Button>
              <Button size="sm" variant="ghost" className="text-room-ink hover:bg-room-raised hover:text-room-ink" onClick={props.onMoveOn}>
                Move on without answering
              </Button>
            </div>
          )}
        </div>
      )}
      <div className="flex items-center justify-between gap-2">
        <p id={`${id}-help`} className="text-xs text-room-muted">
          {props.typing && (
            <>
              <span className="tabular-nums">{props.draft.length}</span>/{MAX_ANSWER_LENGTH} ·{' '}
            </>
          )}
          “I don’t know” is fine.
        </p>
        <button type="button" onClick={props.onSkip} disabled={props.disabled} className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-room-muted hover:bg-room-raised hover:text-room-ink disabled:opacity-50">
          <SkipForward aria-hidden className="size-3.5" />
          Skip question
        </button>
      </div>
    </section>
  )
}
