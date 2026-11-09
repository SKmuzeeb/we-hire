import { Loader2, RotateCcw } from 'lucide-react'
import type { CandidateSession, Channel, InterviewerTurn } from '@/api/types'
import { SpeakingWave } from '@/components/feedback/SpeakingWave'
import { LogoMark } from '@/components/layout/Logo'
import { cn } from '@/utils/cn'
import { Avatar3D } from './avatar3d/Avatar3D'
import type { AvatarDriver } from './avatar3d/talkingAvatar'
import { TypedCaption } from './TypedCaption'

type Question = CandidateSession['questions'][number]

export function InterviewerPanel({
  turn,
  question,
  total,
  thinking,
  speaking,
  onReplay,
  channel = 'voice',
  onAvatarDriver,
}: {
  turn: InterviewerTurn | null
  question: Question
  total: number
  thinking: boolean
  speaking: boolean
  onReplay: () => void
  /** "avatar" shows the 3D interviewer; "voice"/"phone" (and avatar on devices without WebGL) show the voice orb. */
  channel?: Channel
  /** Receives the 3D avatar's driver once loaded, so speech can move its lips. */
  onAvatarDriver?: (d: AvatarDriver | null) => void
}) {
  const state = thinking ? 'Preparing the next question…' : speaking ? 'Speaking' : 'Listening to you'
  const voiceOrb = (
    <div className="relative flex size-24 items-center justify-center">
      {speaking && <span aria-hidden className="absolute inset-2 rounded-2xl bg-primary/40" style={{ animation: 'wh-ring 2.4s ease-out infinite' }} />}
      <span className={cn('relative flex size-20 items-center justify-center rounded-3xl bg-white shadow-[0_10px_40px_-12px_rgba(79,70,229,0.55)] ring-1 transition', speaking ? 'ring-primary/40' : 'ring-room-border')}>
        <LogoMark animated={speaking || thinking} className="size-12" />
      </span>
    </div>
  )
  return (
    // Scrolls instead of overflowing; the top padding keeps content clear of the camera tile (top-right).
    // `my-auto` centres the content when it fits and lets it scroll from the top when it doesn't.
    <section aria-label="AI interviewer" className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pt-32 pb-6 sm:px-8 sm:pt-36">
      <div className="mx-auto my-auto flex w-full max-w-3xl flex-col items-center gap-6">
        {channel === 'avatar' ? <Avatar3D state={speaking ? 'speaking' : thinking ? 'thinking' : 'listening'} onDriver={onAvatarDriver ?? (() => {})} fallback={voiceOrb} /> : voiceOrb}

        <div className="flex flex-col items-center gap-1">
          <p className="text-sm font-semibold text-ink">AI Interviewer</p>
          <p className="flex items-center gap-1.5 text-xs text-ink-muted" aria-live="polite">
            <span className={cn('size-1.5 rounded-full', speaking ? 'bg-primary' : thinking ? 'bg-warning' : 'bg-success')} />
            {state}
            {thinking && <Loader2 aria-hidden className="size-3.5 motion-safe:animate-spin" />}
          </p>
        </div>

        {/* The AI's voice: flows while it speaks, settles to a calm line while it listens. */}
        <div className="h-14 w-full max-w-md">
          <SpeakingWave active={speaking} tone="light" />
        </div>

        <div className="w-full rounded-3xl border border-white/80 bg-white/75 px-6 py-6 shadow-[0_20px_60px_-30px_rgba(79,70,229,0.45)] backdrop-blur-xl sm:px-8" aria-label="Interviewer captions">
          {turn ? <TypedCaption key={turn.say} text={turn.say} speaking={speaking} question={question.text} /> : <p className="text-2xl font-medium text-ink-muted">…</p>}
        </div>

        <div className="w-full rounded-2xl border border-room-border bg-white/60 px-5 py-4 text-left backdrop-blur">
          <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
            <span className="rounded-full bg-gradient-to-r from-primary to-accent px-2.5 py-0.5 font-semibold text-white">
              Question {question.ordinal} of {total}
            </span>
            <span className="rounded-full bg-primary-soft px-2.5 py-0.5 font-medium text-primary-ink">{question.competency}</span>
            <span className="text-ink-muted">{question.answerType === 'open' ? 'Open answer' : 'Short answer'}</span>
            <button type="button" onClick={onReplay} className="ml-auto inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-medium text-primary hover:bg-primary-soft">
              <RotateCcw aria-hidden className="size-3.5" />
              Repeat question
            </button>
          </div>
          <p className="text-[15px] leading-relaxed text-ink-secondary" data-question-id={question.questionId}>
            {question.text}
          </p>
        </div>
        <p className="sr-only" aria-live="polite">
          Question {question.ordinal} of {total}: {question.text}
        </p>
      </div>
    </section>
  )
}
