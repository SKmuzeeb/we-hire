import type { Language } from '@/api/types'

/**
 * Word timings for driving the 3D avatar's lips while the browser voice speaks
 * the same text. The browser voice gives us no audio buffer, so we estimate
 * when each word is said from its length and the punctuation pauses, using a
 * speaking rate that adapts to how fast this device's voice actually spoke the
 * previous lines (see `LipRate`).
 *
 * English words get their mouth shapes from TalkingHead's English lip-sync
 * rules. Hindi/Telugu (non-Latin) words get explicit visemes cycled per
 * syllable-sized chunk, so the mouth still opens and closes in rhythm.
 */
export interface LipPlan {
  words: string[]
  wtimes: number[]
  wdurations: number[]
  /** Present only when some words are non-Latin; TalkingHead then uses these instead of its text rules. */
  visemes?: string[]
  vtimes?: number[]
  vdurations?: number[]
  totalMs: number
}

const PAUSE_MS: Record<string, number> = { ',': 220, ';': 260, ':': 260, '.': 380, '!': 380, '?': 380, '।': 380 }
const CYCLE = ['aa', 'E', 'O', 'I', 'nn', 'U', 'DD', 'aa', 'kk', 'E']
const isLatin = (w: string) => /[a-z]/i.test(w)
const letters = (w: string) => w.replace(/[^\p{L}\p{N}]/gu, '')

export function planLips(text: string, msPerChar: number): LipPlan {
  const tokens = text.split(/\s+/).filter(Boolean)
  const words: string[] = []
  const wtimes: number[] = []
  const wdurations: number[] = []
  const visemes: string[] = []
  const vtimes: number[] = []
  const vdurations: number[] = []
  let t = 0
  let k = 0
  let anyNonLatin = false
  for (const tok of tokens) {
    const w = letters(tok)
    if (!w) continue
    const dur = Math.max(140, (w.length + 1) * msPerChar)
    words.push(w)
    wtimes.push(Math.round(t))
    wdurations.push(Math.round(dur))
    if (!isLatin(w)) {
      anyNonLatin = true
      // One mouth shape per ~2 characters (roughly a syllable).
      const n = Math.max(1, Math.round(w.length / 2))
      for (let j = 0; j < n; j++) {
        visemes.push(CYCLE[k++ % CYCLE.length]!)
        vtimes.push(Math.round(t + (j * dur) / n))
        vdurations.push(Math.round(dur / n))
      }
    }
    t += dur + (PAUSE_MS[tok.slice(-1)] ?? 0)
  }
  const plan: LipPlan = { words, wtimes, wdurations, totalMs: Math.round(t) }
  if (anyNonLatin) {
    // Mixed lines: add generic shapes for Latin words too, so the whole line is covered by explicit visemes.
    words.forEach((w, i) => {
      if (!isLatin(w)) return
      const n = Math.max(1, Math.round(w.length / 2))
      for (let j = 0; j < n; j++) {
        visemes.push(CYCLE[k++ % CYCLE.length]!)
        vtimes.push(Math.round(wtimes[i]! + (j * wdurations[i]!) / n))
        vdurations.push(Math.round(wdurations[i]! / n))
      }
    })
    const order = vtimes.map((_, i) => i).sort((a, b) => vtimes[a]! - vtimes[b]!)
    plan.visemes = order.map((i) => visemes[i]!)
    plan.vtimes = order.map((i) => vtimes[i]!)
    plan.vdurations = order.map((i) => vdurations[i]!)
  }
  return plan
}

/** Per-language speaking rate (ms per character), learned from how long each line actually took. */
export class LipRate {
  private ms: Record<Language, number> = { en: 62, hi: 75, te: 80 }
  get(lang: Language) {
    return this.ms[lang]
  }
  /** Update from a finished line; ignores implausible measurements (muted voice, cancelled speech). */
  learn(lang: Language, text: string, actualMs: number) {
    const chars = text.split(/\s+/).map(letters).filter(Boolean).reduce((a, w) => a + w.length + 1, 0)
    if (chars < 8 || actualMs < 600) return
    const observed = actualMs / chars
    if (observed < 25 || observed > 200) return
    this.ms[lang] = Math.round(0.65 * this.ms[lang] + 0.35 * observed)
  }
}
