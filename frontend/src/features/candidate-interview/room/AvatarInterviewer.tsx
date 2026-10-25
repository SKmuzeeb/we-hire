import { useEffect, useState } from 'react'
import { cn } from '@/utils/cn'

export type AvatarState = 'speaking' | 'thinking' | 'listening'

/**
 * The AI interviewer's face for avatar-channel interviews. Drawn in SVG and
 * animated locally (no video service, no extra cost):
 *  - speaking: lips move; each spoken word (`wordTick`, from the voice's word
 *    boundaries) opens the mouth wider, with a generic talking loop as fallback;
 *  - thinking: eyes glance up while the next turn is prepared;
 *  - listening: a slow, attentive nod while the candidate answers.
 * Eyes blink and the head breathes in every state. Honors reduced motion.
 */
export function AvatarInterviewer({ state, wordTick, name = 'Aria', decorative = false }: { state: AvatarState; wordTick: number; name?: string; /** Placeholder inside the 3D frame: hidden from assistive tech, no caption. */ decorative?: boolean }) {
  // A short "accent" on every word boundary, layered over the talking loop.
  const [accent, setAccent] = useState(false)
  useEffect(() => {
    if (state !== 'speaking' || wordTick === 0) return
    setAccent(true)
    const t = setTimeout(() => setAccent(false), 140)
    return () => clearTimeout(t)
  }, [wordTick, state])

  const speaking = state === 'speaking'
  const lookUp = state === 'thinking' ? -3 : 0

  return (
    <figure
      className="flex flex-col items-center gap-3"
      {...(decorative ? { 'aria-hidden': true } : { 'aria-label': `${name}, AI interviewer — ${state}`, 'data-testid': 'avatar-interviewer', 'data-state': state, 'data-render': 'illustrated' })}
    >
      <div className={cn('relative rounded-full p-1.5 transition-shadow duration-300', speaking ? 'shadow-[0_0_0_4px_rgba(79,70,229,0.35),0_0_40px_rgba(79,70,229,0.35)]' : 'shadow-[0_0_0_2px_rgba(42,51,68,1)]')}>
        <svg viewBox="0 0 200 200" className="size-44 sm:size-56" role="img" aria-hidden>
          <defs>
            <radialGradient id="av-bg" cx="50%" cy="35%" r="75%">
              <stop offset="0%" stopColor="#2b3550" />
              <stop offset="100%" stopColor="#141a26" />
            </radialGradient>
            <linearGradient id="av-skin" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#e9b996" />
              <stop offset="100%" stopColor="#d49b76" />
            </linearGradient>
            <linearGradient id="av-hair" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#3a2a24" />
              <stop offset="100%" stopColor="#24180f" />
            </linearGradient>
            <clipPath id="av-circle">
              <circle cx="100" cy="100" r="100" />
            </clipPath>
          </defs>
          <g clipPath="url(#av-circle)">
            <rect width="200" height="200" fill="url(#av-bg)" />
            <g className="avatar-breathe motion-reduce:animate-none">
              {/* shoulders / blazer */}
              <path d="M28 200 C34 158 64 142 100 142 C136 142 166 158 172 200 Z" fill="#3b3f8f" />
              <path d="M84 146 L100 176 L116 146 Z" fill="#f1f3f9" />
              <path d="M100 176 L92 150 L100 146 L108 150 Z" fill="#4f46e5" />
              {/* neck */}
              <rect x="88" y="122" width="24" height="26" rx="10" fill="#cf9470" />
              <g className={cn(state === 'listening' && 'avatar-nod motion-reduce:animate-none')}>
                {/* hair back */}
                <path d="M52 92 C48 46 78 28 102 28 C130 28 156 46 150 96 C150 118 144 132 140 138 L60 138 C56 130 50 116 52 92 Z" fill="url(#av-hair)" />
                {/* face */}
                <ellipse cx="100" cy="88" rx="40" ry="47" fill="url(#av-skin)" />
                {/* ears */}
                <ellipse cx="60" cy="92" rx="6" ry="10" fill="#d49b76" />
                <ellipse cx="140" cy="92" rx="6" ry="10" fill="#d49b76" />
                {/* fringe */}
                <path d="M60 74 C64 44 92 36 112 40 C132 44 144 58 142 78 C128 62 108 56 86 60 C74 62 66 68 60 74 Z" fill="url(#av-hair)" />
                {/* brows lift slightly when thinking */}
                <g transform={`translate(0 ${state === 'thinking' ? -2 : 0})`} className="transition-transform duration-300">
                  <path d="M74 72 Q84 67 93 71" stroke="#2a1d15" strokeWidth="3" fill="none" strokeLinecap="round" />
                  <path d="M107 71 Q116 67 126 72" stroke="#2a1d15" strokeWidth="3" fill="none" strokeLinecap="round" />
                </g>
                {/* eyes */}
                <g className="avatar-eye motion-reduce:animate-none">
                  <ellipse cx="84" cy="84" rx="7" ry="5.5" fill="#fff" />
                  <ellipse cx="116" cy="84" rx="7" ry="5.5" fill="#fff" />
                  <g transform={`translate(0 ${lookUp})`} className="transition-transform duration-300">
                    <circle cx="84" cy="84.5" r="3.6" fill="#2d1f17" />
                    <circle cx="116" cy="84.5" r="3.6" fill="#2d1f17" />
                    <circle cx="85.2" cy="83.2" r="1.1" fill="#fff" />
                    <circle cx="117.2" cy="83.2" r="1.1" fill="#fff" />
                  </g>
                </g>
                {/* nose */}
                <path d="M100 88 Q97 100 100 103 Q103 104 105 102" stroke="#b97f5d" strokeWidth="2" fill="none" strokeLinecap="round" />
                {/* cheeks */}
                <ellipse cx="76" cy="104" rx="7" ry="4" fill="#e58f86" opacity="0.35" />
                <ellipse cx="124" cy="104" rx="7" ry="4" fill="#e58f86" opacity="0.35" />
                {/* mouth: open (talking) vs gentle closed smile */}
                {speaking ? (
                  <g className={cn(!accent && 'avatar-mouth-talk motion-reduce:animate-none')} style={accent ? { transform: 'scaleY(1.1)', transformBox: 'fill-box', transformOrigin: 'center' } : undefined}>
                    <ellipse cx="100" cy="116" rx="10" ry="6.5" fill="#7a2e2e" />
                    <path d="M91 113.5 Q100 111 109 113.5" stroke="#f5f5f5" strokeWidth="2.2" fill="none" strokeLinecap="round" />
                  </g>
                ) : (
                  <path d={state === 'listening' ? 'M89 114 Q100 122 111 114' : 'M90 115 Q100 119 110 115'} stroke="#8a3b36" strokeWidth="3" fill="none" strokeLinecap="round" />
                )}
              </g>
            </g>
          </g>
        </svg>
        <span
          aria-hidden
          className={cn('absolute right-3 bottom-3 size-4 rounded-full border-2 border-room', speaking ? 'bg-primary' : state === 'thinking' ? 'bg-warning' : 'bg-success')}
        />
      </div>
      <figcaption className={cn('text-center', decorative && 'hidden')}>
        <p className="text-sm font-semibold text-room-ink">{name}</p>
        <p className="text-xs text-room-muted">AI interviewer</p>
      </figcaption>
    </figure>
  )
}
