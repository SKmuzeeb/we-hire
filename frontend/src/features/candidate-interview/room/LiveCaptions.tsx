import { CheckCircle2, Hourglass, Mic, MicOff, RotateCcw, SkipForward } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/utils/cn'
import type { SilencePhase } from './useSilenceTimer'

/**
 * The candidate's answer, by voice only: what they say appears here as live captions (saved as they speak).
 * There is no text box. When no microphone can be used, it says how to fix it and offers a retry.
 */
export function LiveCaptions(props: {
  captured: string
  interim: string
  micOn: boolean
  listening: boolean
  waitingForInterviewer: boolean
  unavailable: boolean
  problem: string | null
  onRetryVoice: () => void
  silence: SilencePhase
  onKeepThinking: () => void
  onMoveOn: () => void
  onSkip: () => void
  error: string | null
  disabled: boolean
  followUp: boolean
}) {
  const hasWords = Boolean(props.captured || props.interim)
  const state = props.unavailable
    ? { icon: MicOff, text: 'Voice input is not available', tone: 'text-danger' }
    : !props.micOn
      ? { icon: MicOff, text: 'Microphone muted', tone: 'text-warning' }
      : props.waitingForInterviewer
        ? { icon: Mic, text: 'Listen to the interviewer…', tone: 'text-room-muted' }
        : { icon: Mic, text: props.listening ? 'Listening' : 'Starting microphone…', tone: 'text-success' }
  const Icon = state.icon

  return (
    <section aria-label={props.followUp ? 'Your answer to the follow-up' : 'Your answer'} className="relative z-[1] border-t border-room-border bg-white/85 px-4 py-3 backdrop-blur-xl sm:px-6">
      <div className="mx-auto flex max-w-4xl items-start gap-3">
        <span className={cn('relative mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-room-raised', state.tone)}>
          {props.listening && !props.waitingForInterviewer && props.micOn && !props.unavailable && <span aria-hidden className="absolute inset-0 rounded-full bg-success/20 motion-safe:animate-ping" />}
          <Icon aria-hidden className="relative size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-x-2 text-xs text-room-muted">
            <span className={cn('font-medium', state.tone)}>{state.text}</span>
            {props.followUp && <span>· answering the follow-up</span>}
            {props.captured && (
              <span className="flex items-center gap-1 text-success">
                <CheckCircle2 aria-hidden className="size-3" />
                saved as you speak
              </span>
            )}
          </p>
          <p aria-label="Recorded answer" aria-live="polite" className={cn('mt-1 max-h-24 overflow-y-auto text-[15px] leading-relaxed', hasWords ? 'text-room-ink' : 'text-room-muted')}>
            {props.unavailable ? (
              <>
                {props.problem ?? 'This browser could not start the microphone.'} Allow microphone access, or use Chrome or Edge, then try again.
              </>
            ) : hasWords ? (
              <>
                {props.captured} {props.interim && <span className="text-room-muted italic">{props.interim}</span>}
              </>
            ) : (
              'Speak your answer — your words appear here. Press “Submit answer” when you are done.'
            )}
          </p>
          {props.error && (
            <p role="alert" className="mt-1 text-sm text-danger">
              {props.error}
            </p>
          )}
          {props.silence !== 'none' && (
            <div role="status" className="mt-2 flex flex-wrap items-center gap-2 text-sm text-room-ink">
              <Hourglass aria-hidden className="size-4 text-primary" />
              <span>{props.silence === 'recorded' ? 'No answer yet. Moving on records “no answer” — never a wrong answer.' : 'Take your time. Think it through, then answer when you’re ready.'}</span>
              {props.silence === 'recorded' && (
                <>
                  <Button size="sm" variant="secondary" onClick={props.onKeepThinking}>
                    Keep thinking
                  </Button>
                  <Button size="sm" variant="ghost" onClick={props.onMoveOn}>
                    Move on without answering
                  </Button>
                </>
              )}
            </div>
          )}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1.5">
          {props.unavailable && (
            <Button size="sm" variant="secondary" onClick={props.onRetryVoice}>
              <RotateCcw aria-hidden />
              Retry voice
            </Button>
          )}
          <button type="button" onClick={props.onSkip} disabled={props.disabled} className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-room-muted hover:bg-room-raised hover:text-room-ink disabled:opacity-50">
            <SkipForward aria-hidden className="size-3.5" />
            Skip question
          </button>
        </div>
      </div>
    </section>
  )
}
