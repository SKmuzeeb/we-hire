import { useEffect, useRef } from 'react'

/** Three soft glowing curves, like an assistant's "speaking" wave. `dark` for dark backgrounds, `light` for light ones. */
const PALETTES = {
  dark: [
    { color: '#818cf8', freq: 2.2, speed: 2.4, amp: 1, width: 2.2, opacity: 0.95 },
    { color: '#c084fc', freq: 3.1, speed: -1.8, amp: 0.75, width: 1.8, opacity: 0.8 },
    { color: '#67e8f9', freq: 1.6, speed: 1.3, amp: 0.55, width: 1.4, opacity: 0.6 },
  ],
  light: [
    { color: '#4f46e5', freq: 2.2, speed: 2.4, amp: 1, width: 2.6, opacity: 0.9 },
    { color: '#7c3aed', freq: 3.1, speed: -1.8, amp: 0.75, width: 2, opacity: 0.7 },
    { color: '#06b6d4', freq: 1.6, speed: 1.3, amp: 0.55, width: 1.6, opacity: 0.6 },
  ],
}
type Wave = (typeof PALETTES)['dark'][number]
const W = 240
const H = 48

/** One curve at time t: a sine wave pinched to zero at both ends. */
function wavePath(t: number, level: number, w: Wave) {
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

/**
 * The AI's voice line. While `active` the curves swell with each "syllable"; when not, they settle
 * into a calm, barely moving line (listening). Decorative: hidden from screen readers.
 */
export function SpeakingWave({ active = true, tone = 'dark', className }: { active?: boolean; tone?: 'dark' | 'light'; className?: string }) {
  const paths = useRef<(SVGPathElement | null)[]>([])
  const activeRef = useRef(active)
  activeRef.current = active
  const waves = PALETTES[tone]
  useEffect(() => {
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    let frame = 0
    let level = 0.3
    const draw = (ms: number) => {
      const t = ms / 1000
      const target = activeRef.current ? speechLevel(t) : 0.06 + 0.03 * Math.sin(t * 1.4)
      level += (target - level) * 0.12 // ease so it breathes instead of jumping
      waves.forEach((w, n) => paths.current[n]?.setAttribute('d', wavePath(t, level, w)))
      if (!still) frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(frame)
  }, [waves])
  return (
    <svg aria-hidden viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className={className ?? 'size-full overflow-visible'} style={tone === 'dark' ? { mixBlendMode: 'screen' } : undefined}>
      {waves.map((w, n) => (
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
          style={{ filter: `drop-shadow(0 0 ${tone === 'dark' ? 6 : 4}px ${w.color}${tone === 'dark' ? '' : '66'})` }}
        />
      ))}
    </svg>
  )
}
