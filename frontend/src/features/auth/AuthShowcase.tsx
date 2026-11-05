import { useEffect, useRef, useState } from 'react'
import { ShieldCheck, Sparkles, UserCheck, Wifi } from 'lucide-react'
import { Logo, LogoMark } from '@/components/layout/Logo'
import { cn } from '@/utils/cn'

const FEATURES = [
  { icon: Sparkles, text: 'Questions planned from your job description' },
  { icon: Wifi, text: 'Every answer saved, even if the internet drops' },
  { icon: ShieldCheck, text: 'Each score quotes the sentence it is based on' },
  { icon: UserCheck, text: 'A person always makes the final decision' },
]

/** Three soft glowing curves, like an assistant's "speaking" wave. */
const WAVES = [
  { color: '#818cf8', freq: 2.2, speed: 2.4, amp: 1, width: 2.2, opacity: 0.95 },
  { color: '#c084fc', freq: 3.1, speed: -1.8, amp: 0.75, width: 1.8, opacity: 0.8 },
  { color: '#67e8f9', freq: 1.6, speed: 1.3, amp: 0.55, width: 1.4, opacity: 0.6 },
]
const W = 240
const H = 48

/** One curve at time t: a sine wave pinched to zero at both ends. */
function wavePath(t: number, level: number, w: (typeof WAVES)[number]) {
  let d = ''
  for (let x = 0; x <= W; x += 4) {
    const u = x / W
    const pinch = Math.pow(Math.sin(Math.PI * u), 2)
    const y = H / 2 + Math.sin(u * Math.PI * 2 * w.freq + t * w.speed) * pinch * level * w.amp * (H / 2 - 3)
    d += `${x ? 'L' : 'M'}${x} ${y.toFixed(2)}`
  }
  return d
}

/** Loudness rises and falls like syllables, with short pauses between phrases. */
function speechLevel(t: number) {
  const syllables = Math.abs(Math.sin(t * 5.2) * 0.6 + Math.sin(t * 3.1 + 1) * 0.4)
  const phrase = Math.max(0, Math.sin(t * 0.9)) ** 0.5
  return 0.12 + 0.88 * syllables * phrase
}

function SpeakingWave() {
  const paths = useRef<(SVGPathElement | null)[]>([])
  useEffect(() => {
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    let frame = 0
    let level = 0.3
    const draw = (ms: number) => {
      const t = ms / 1000
      level += (speechLevel(t) - level) * 0.12 // ease so it breathes instead of jumping
      WAVES.forEach((w, n) => paths.current[n]?.setAttribute('d', wavePath(t, level, w)))
      if (!still) frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(frame)
  }, [])
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="size-full overflow-visible" style={{ mixBlendMode: 'screen' }}>
      {WAVES.map((w, n) => (
        <path
          key={n}
          ref={(el) => {
            paths.current[n] = el
          }}
          fill="none"
          stroke={w.color}
          strokeOpacity={w.opacity}
          strokeWidth={w.width}
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
          style={{ filter: `drop-shadow(0 0 6px ${w.color})` }}
        />
      ))}
    </svg>
  )
}

/**
 * Left half of the sign-in and sign-up screens: brand, one calm animated card
 * of a live viva (voice + transcript) and a single rotating product point.
 * Decorative only — hidden from screen readers except the text.
 */
export function AuthShowcase({ mode }: { mode: 'signin' | 'register' | 'other' }) {
  const [i, setI] = useState(0)
  useEffect(() => {
    const t = setInterval(() => setI((n) => (n + 1) % FEATURES.length), 4000)
    return () => clearInterval(t)
  }, [])
  const f = FEATURES[i]!

  return (
    <aside className="relative hidden overflow-hidden bg-[#0b0d2a] text-white lg:flex lg:w-[46%] lg:flex-col lg:justify-between lg:p-12 xl:p-16">
      {/* Two soft brand-colour orbs drifting behind everything */}
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <div className="absolute -top-40 -left-32 size-[30rem] rounded-full bg-primary/40 blur-3xl" style={{ animation: 'wh-drift 20s ease-in-out infinite' }} />
        <div className="absolute -right-40 -bottom-40 size-[28rem] rounded-full bg-accent/35 blur-3xl" style={{ animation: 'wh-drift 26s ease-in-out -8s infinite' }} />
      </div>

      <Logo tone="inverse" subtitle="AI viva interviews" className="relative" />

      <div className="relative mx-auto w-full max-w-md">
        <h2 className="text-3xl leading-tight font-semibold tracking-tight xl:text-[2.5rem]" style={{ animation: 'wh-fade-up .7s both' }}>
          {mode === 'register' ? (
            <>
              Interview every candidate. <span className="bg-gradient-to-r from-indigo-300 to-violet-300 bg-clip-text text-transparent">Fairly.</span>
            </>
          ) : (
            <>
              Welcome back to <span className="bg-gradient-to-r from-indigo-300 to-violet-300 bg-clip-text text-transparent">VivaXAI.</span>
            </>
          )}
        </h2>
        <p className="mt-4 text-base leading-relaxed text-indigo-100/70" style={{ animation: 'wh-fade-up .7s .1s both' }}>
          An AI interviewer asks, listens and scores with proof. Your team makes the call.
        </p>

        {/* One mock live interview card */}
        <div aria-hidden className="mt-12 rounded-2xl border border-white/10 bg-white/[0.05] p-6 backdrop-blur-xl" style={{ animation: 'wh-fade-up .8s .2s both' }}>
          <div className="flex items-center gap-3">
            <div className="relative">
              <span className="absolute inset-0 rounded-xl bg-primary" style={{ animation: 'wh-ring 2.4s ease-out infinite' }} />
              <LogoMark animated className="relative size-10" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">AI Interviewer</p>
              <p className="text-xs text-indigo-200/80">Question 3 of 8</p>
            </div>
            <span className="flex items-center gap-1.5 text-[11px] font-medium text-emerald-300">
              <span className="size-1.5 rounded-full bg-emerald-400" />
              Live
            </span>
          </div>

          {/* The AI "speaking": soft glowing curves that swell with each syllable */}
          <div className="mt-6 h-12">
            <SpeakingWave />
          </div>

          <p className="mt-5 text-sm leading-relaxed text-indigo-50/85" style={{ animation: 'wh-type 5s steps(48) 0.6s infinite' }}>
            “I’d make the endpoint idempotent, so a retry never charges twice.”
          </p>
        </div>
      </div>

      {/* One rotating product point */}
      <div className="relative mx-auto flex w-full max-w-md items-center justify-between gap-4">
        <p key={i} className="flex items-center gap-2.5 text-sm text-indigo-100/80" style={{ animation: 'wh-fade-up .5s both' }}>
          <f.icon aria-hidden className="size-4 text-indigo-300" />
          {f.text}
        </p>
        <div className="flex shrink-0 gap-1.5" aria-hidden>
          {FEATURES.map((_, n) => (
            <span key={n} className={cn('h-1 rounded-full transition-all duration-500', n === i ? 'w-5 bg-white' : 'w-1.5 bg-white/30')} />
          ))}
        </div>
      </div>
    </aside>
  )
}
