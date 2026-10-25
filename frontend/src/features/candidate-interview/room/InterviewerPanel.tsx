import { Bot, Loader2, RotateCcw } from 'lucide-react'
import type { CandidateSession, Channel, InterviewerTurn } from '@/api/types'
import { cn } from '@/utils/cn'
import { Avatar3D } from './avatar3d/Avatar3D'
import type { AvatarDriver } from './avatar3d/talkingAvatar'

type Question = CandidateSession['questions'][number]

function Waveform({ active }: { active: boolean }) {
  return (
    <div aria-hidden className="flex h-8 items-end gap-1">
      {[0.5, 0.9, 0.6, 1, 0.7, 0.4, 0.8].map((h, i) => (
        <span
          key={i}
          className={cn('w-1.5 origin-bottom rounded-full bg-primary/80', active ? 'motion-safe:animate-[wave_1s_ease-in-out_infinite]' : 'opacity-30')}
          style={{ height: `${h * 100}%`, animationDelay: `${i * 0.12}s`, transform: active ? undefined : 'scaleY(0.25)' }}
        />
      ))}
    </div>
  )
}

export function InterviewerPanel({
  turn,
  question,
  total,
  thinking,
  speaking,
  onReplay,
  channel = 'voice',
  wordTick = 0,
  onAvatarDriver,
}: {
  turn: InterviewerTurn | null
  question: Question
  total: number
  thinking: boolean
  speaking: boolean
  onReplay: () => void
  /** "avatar" shows the animated interviewer face; "voice"/"phone" show the voice indicator. */
  channel?: Channel
  wordTick?: number
  /** Receives the 3D avatar's driver once loaded, so speech can move its lips. */
  onAvatarDriver?: (d: AvatarDriver | null) => void
}) {
  return (
    <section aria-label="AI interviewer" className="flex min-h-0 flex-1 flex-col items-center justify-center gap-6 px-6 py-6 text-center">
      {channel === 'avatar' ? (
        <Avatar3D state={speaking ? 'speaking' : thinking ? 'thinking' : 'listening'} wordTick={wordTick} onDriver={onAvatarDriver ?? (() => {})} />
      ) : (
        <div className="relative flex size-28 items-center justify-center">
          {speaking && <span aria-hidden className="absolute inset-0 rounded-full bg-primary/20 motion-safe:animate-ping" />}
          <span className={cn('relative flex size-24 items-center justify-center rounded-full border-2 bg-room-raised', speaking ? 'border-primary' : 'border-room-border')}>
            <Bot aria-hidden className="size-10 text-primary" />
          </span>
        </div>
      )}
      <div className="flex items-center gap-3 text-sm text-room-muted">
        <Waveform active={speaking} />
        <span aria-live="polite">{thinking ? 'Interviewer is preparing…' : speaking ? 'Interviewer is speaking' : 'Listening'}</span>
        {thinking && <Loader2 aria-hidden className="size-4 motion-safe:animate-spin" />}
      </div>
      <div className="w-full max-w-3xl rounded-lg bg-room-surface/80 px-5 py-4" aria-label="Interviewer captions">
        <p className="text-lg leading-relaxed text-room-ink">{turn?.say ?? '…'}</p>
        {turn && <p className="mt-2 text-xs text-room-muted">Voice: {turn.source === 'configured_text' ? 'configured question text' : turn.source}</p>}
      </div>
      <div className="w-full max-w-3xl rounded-lg border border-room-border bg-room-surface px-5 py-4 text-left">
        <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-room-muted">
          <span className="font-medium text-room-ink">
            Question {question.ordinal} of {total}
          </span>
          <span>·</span>
          <span>{question.competency}</span>
          <span>·</span>
          <span>{question.answerType === 'open' ? 'Open answer' : 'Short answer'}</span>
          <button type="button" onClick={onReplay} className="ml-auto inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-room-muted hover:bg-room-raised hover:text-room-ink">
            <RotateCcw aria-hidden className="size-3.5" />
            Repeat question
          </button>
        </div>
        <p className="text-base leading-relaxed text-room-ink" data-question-id={question.questionId}>
          {question.text}
        </p>
      </div>
      <p className="sr-only" aria-live="polite">
        Question {question.ordinal} of {total}: {question.text}
      </p>
    </section>
  )
}
