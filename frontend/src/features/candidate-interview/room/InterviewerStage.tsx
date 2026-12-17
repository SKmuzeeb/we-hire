import { useEffect, useRef, type ReactNode } from 'react'
import { cn } from '@/utils/cn'

export type InterviewerState = 'speaking' | 'listening' | 'thinking' | 'idle'

/** The HIRENZO mark's waveform: bar heights in a 64-unit square, left to right. */
const BARS = [1.6, 1.6, 5, 8, 6, 11, 15, 19, 13, 24, 30, 21, 26, 17, 22, 13, 9, 11, 5, 1.6, 1.6]
const FIRST_X = 10.3
const STEP = 2.1
const BAR_W = 1.4

/**
 * The AI interviewer: the HIRENZO waveform mark on a dark studio tile.
 * While the interviewer speaks, the spikes move with each spoken word; otherwise the mark rests in its normal shape.
 * Animation runs on requestAnimationFrame and writes styles directly (no React re-render per frame).
 */
export function InterviewerStage({ state, words = 0, className, stage = false, children }: { state: InterviewerState; level?: number; words?: number; speechText?: string; className?: string; stage?: boolean; children?: ReactNode }) {
  const energy = useRef(0)
  const pulse = useRef(0)
  const lastWords = useRef(words)
  const stateRef = useRef(state)
  stateRef.current = state

  const bars = useRef<(HTMLSpanElement | null)[]>([])
  const scales = useRef(BARS.map(() => 1))
  const glow = useRef<HTMLDivElement>(null)
  const mark = useRef<HTMLDivElement>(null)
  const rings = useRef<(HTMLDivElement | null)[]>([])

  useEffect(() => {
    if (words > lastWords.current && state === 'speaking') {
      energy.current = Math.min(1, energy.current + 0.55)
      pulse.current = 1
    }
    lastWords.current = words
  }, [words, state])

  useEffect(() => {
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    let frame = 0
    const tick = (ms: number) => {
      const t = ms / 1000
      const s = stateRef.current
      if (s === 'speaking') energy.current = Math.max(0.45, energy.current * 0.96)
      else energy.current *= 0.88
      pulse.current *= 0.9
      const e = still ? 0 : energy.current

      BARS.forEach((h, i) => {
        let target = 1
        if (s === 'speaking' && !still) {
          // Each bar has its own rhythm; the middle of the mark moves most, like a voice.
          const centre = 1 - Math.abs(i - 10) / 12
          const n = Math.abs(Math.sin(t * (7 + (i % 5) * 1.7) + i * 1.3) * Math.cos(t * (3.1 + (i % 3)) + i * 0.7))
          target = 0.45 + e * (0.35 + 1.25 * n * (0.55 + centre * 0.6)) + pulse.current * 0.25 * centre
          if (h < 3) target = 1 + e * n * 3.2 // the flat ends wake up too
        } else if (s === 'thinking' && !still) {
          target = 0.78 + 0.22 * Math.sin(t * 4.2 - i * 0.45)
        }
        const prev = scales.current[i] ?? 1
        const next = prev + (target - prev) * (s === 'speaking' ? 0.32 : 0.14)
        scales.current[i] = next
        const bar = bars.current[i]
        if (bar) bar.style.transform = `translateY(-50%) scaleY(${next.toFixed(3)})`
      })

      if (glow.current) glow.current.style.opacity = (0.18 + e * 0.5).toFixed(3)
      if (mark.current) mark.current.style.transform = `translate(-50%, -50%) scale(${(1 + e * 0.025).toFixed(4)})`
      rings.current.forEach((ring, i) => {
        if (!ring) return
        const phase = (t * 0.45 + i / 3) % 1
        ring.style.transform = `translate(-50%, -50%) scale(${(1 + phase * 0.7).toFixed(3)})`
        ring.style.opacity = (s === 'speaking' && !still ? (1 - phase) * 0.22 * Math.min(1, e * 1.6) : 0).toFixed(3)
      })

      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [])

  const speaking = state === 'speaking'
  const label = speaking ? 'Speaking' : state === 'listening' ? 'Listening' : state === 'thinking' ? 'Thinking…' : 'Ready'

  return (
    <div
      className={cn('relative aspect-video w-full overflow-hidden rounded-2xl bg-[#070707] shadow-[0_24px_60px_-30px_rgb(0_0_0/0.6)]', className)}
      data-state={state}
      role={stage ? 'group' : 'img'}
      aria-label={`AI interviewer — ${label}`}
    >
      <div aria-hidden className="absolute inset-0 bg-[radial-gradient(ellipse_at_50%_46%,#2a2a2b_0%,#1c1c1d_55%,#141414_100%)]" />
      <div ref={glow} aria-hidden className="absolute top-1/2 left-1/2 aspect-square h-[70%] -translate-x-1/2 -translate-y-1/2 rounded-full bg-white/25 opacity-20 blur-3xl" />
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          ref={(el) => {
            rings.current[i] = el
          }}
          aria-hidden
          className={cn('absolute left-1/2 border border-white/40', stage ? 'top-1/2 aspect-[1.7/1] h-[30%] rounded-[22%/37%] max-sm:top-1/2 max-sm:h-auto max-sm:w-[64%]' : 'top-1/2 aspect-square h-[44%] rounded-[24%]')}
          style={{ transform: 'translate(-50%, -50%)', opacity: 0 }}
        />
      ))}

      <div ref={mark} aria-hidden className={cn('absolute left-1/2', stage ? 'top-1/2 aspect-[1.7/1] h-[30%] max-sm:top-1/2 max-sm:h-auto max-sm:w-[64%]' : 'top-1/2 aspect-square h-[44%] max-sm:h-auto max-sm:w-[62%]')} style={{ transform: 'translate(-50%, -50%)' }}>
        <div className={cn('relative size-full', stage ? 'rounded-[22%/37%]' : 'rounded-[23.5%]', 'bg-[linear-gradient(160deg,#2c2c2e_0%,#1f1f21_55%,#19191a_100%)] shadow-[0_30px_60px_-24px_rgb(0_0_0/0.9),inset_0_1px_0_rgb(255_255_255/0.09),inset_0_0_0_1px_rgb(255_255_255/0.05)]')}>
          {BARS.map((h, i) => (
            <span
              key={i}
              ref={(el) => {
                bars.current[i] = el
              }}
              className="absolute top-1/2 block rounded-full bg-white"
              style={{
                left: stage ? `${12 + (i * 76) / (BARS.length - 1)}%` : `${((FIRST_X + i * STEP) / 64) * 100}%`,
                width: stage ? '1.5%' : `${(BAR_W / 64) * 100}%`,
                height: `${(h / 64) * 100}%`,
                transform: 'translateY(-50%)',
                transformOrigin: 'center',
              }}
            />
          ))}
        </div>
      </div>

      <div className="absolute top-3 left-3 flex items-center gap-2 rounded-full bg-white/10 px-3 py-1.5 text-xs max-sm:top-2 max-sm:left-2 max-sm:px-2 max-sm:py-1 max-sm:text-[11px] font-medium text-white ring-1 ring-white/15 backdrop-blur-md" aria-live="polite">
        <span className={cn('size-2 rounded-full', speaking ? 'bg-white motion-safe:animate-pulse' : 'bg-white/50')} />
        {stage && <span className="font-medium text-white/60 max-sm:hidden">HIRENZO Interviewer ·</span>}
        {label}
      </div>
      {!stage && (
        <div className="absolute bottom-3 left-3 flex items-center gap-2 rounded-full bg-white/10 px-3 py-1.5 text-white max-sm:bottom-2 max-sm:left-2 max-sm:px-2 max-sm:py-1 ring-1 ring-white/15 backdrop-blur-md">
        <span className="text-[13px] font-medium max-sm:text-[11px]">HIRENZO<span className="max-sm:hidden"> Interviewer</span></span>
        <span className="rounded-full bg-white px-1.5 py-px text-[10px] font-bold tracking-wide text-black">AI</span>
        </div>
      )}
      {children}
    </div>
  )
}
