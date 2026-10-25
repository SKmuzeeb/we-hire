import type { AnswerLabel as AnswerClassification } from '../db/types.ts'

/**
 * Rule-based non-answer detection, run BEFORE any model call. Non-answers are
 * labelled and never scored (score = null), so they can never count as a
 * wrong answer. Languages: English, Hindi (Devanagari + romanised), Telugu.
 */

const DONT_KNOW = [
  /\bi\s*(do\s*not|don'?t|dont)\s*know\b/i,
  /\bno\s*idea\b/i,
  /\bi('?m| am)\s*not\s*sure\b/i,
  /\bi\s*can'?t\s*answer\b/i,
  /\bpata\s*nahi\b/i,
  /मुझे\s*(नहीं|नही)\s*पता|पता\s*(नहीं|नही)/,
  /నాకు\s*తెలియదు|తెలియదు/,
]

const FILLER_WORDS = new Set(['um', 'umm', 'uh', 'uhh', 'hmm', 'hm', 'er', 'erm', 'ah', 'like', 'yeah', 'yes', 'no', 'ok', 'okay', 'so', 'well', 'right', 'haan', 'achha', 'accha'])

export const UNINTELLIGIBLE_CONFIDENCE = 0.4

export interface NonAnswerResult {
  classification: Extract<AnswerClassification, 'silence' | 'dont_know' | 'filler' | 'unintelligible' | 'no_real_answer'>
  reason: string
}

// Very common English words: a genuine answer (even a short one) almost always contains one.
const COMMON = new Set(
  'a an the i we you he she it they is are was were be been am do does did to of in on at for with and or but if so as by from that this these those my our your use used using would will can could should have has had not no yes my me us how what why when which because then than also just more most very about into over'.split(' '),
)

/** Does a single Latin token look like a word? Acronyms (all caps) and tokens with digits always do. */
function wordlike(raw: string): boolean {
  if (/\d/.test(raw) || (raw.length <= 6 && raw === raw.toUpperCase() && /[A-Z]/.test(raw))) return true
  const w = raw.toLowerCase()
  if (w.length <= 2) return true
  // Common English letter pairs count as one sound, so "strengths" (s·tr·e·ng·th·s) is not mistaken
  // for mashing; real mashing ("kjhb", "wxyz", "sdcsdc") still has few vowels and long consonant runs.
  const skeleton = w.replace(/ng|th|ch|sh|gh|ck|ph|wh|st|tr|nd|nt|rd|rt|ld|lt|rk|ts|ls|ms|ns|rs|pl|pr|cr|br|gr|fr|dr|bl|cl|fl|gl|sl|sp|sc|sk|sm|sn|sw|tw|wr|mp|nk|lk|ft|pt|ct/g, 'a')
  const vowels = (skeleton.match(/[aeiouy]/g) ?? []).length
  if (vowels / skeleton.length < 0.15) return false
  if (/[^aeiouy]{4,}/.test(skeleton)) return false
  if (/(.)\1\1/.test(w)) return false // "aaaa", "qqq"
  return true
}

/**
 * Keyboard mashing such as "jkqqppllwxyz" or "sdcsdcsdcs dasd" (G4). Only Latin-script text is judged;
 * Hindi/Telugu script is left to the scorer. Requires: no common English word, at least 8 letters,
 * and most letters in tokens that do not look like words.
 */
export function looksLikeGibberish(text: string): boolean {
  if (/[ऀ-ॿఀ-౿]/.test(text)) return false
  const tokens = text.match(/[A-Za-z0-9]+/g) ?? []
  const letters = tokens.join('').replace(/\d/g, '').length
  if (tokens.length === 0 || letters < 8) return false
  if (tokens.some((t) => COMMON.has(t.toLowerCase()))) return false
  const junk = tokens.filter((t) => !wordlike(t)).reduce((n, t) => n + t.length, 0)
  return junk / letters >= 0.5
}

export function classifyNonAnswer(transcript: string, asrConfidence: number | null): NonAnswerResult | null {
  const text = transcript.trim()
  if (text.length === 0 || /^\[(silence|no speech)[^\]]*\]$/i.test(text)) return { classification: 'silence', reason: 'No speech or text was captured.' }
  if (asrConfidence !== null && asrConfidence < UNINTELLIGIBLE_CONFIDENCE) {
    return { classification: 'unintelligible', reason: `Speech recognition confidence ${asrConfidence} is below ${UNINTELLIGIBLE_CONFIDENCE}.` }
  }
  if ((text.match(/\[inaudible\]/gi)?.length ?? 0) >= 2 && text.replace(/\[inaudible\]/gi, '').trim().split(/\s+/).length < 6) {
    return { classification: 'unintelligible', reason: 'Transcript is mostly inaudible markers.' }
  }
  if (text.length < 120 && DONT_KNOW.some((p) => p.test(text))) return { classification: 'dont_know', reason: 'Candidate stated they do not know.' }
  const words = text.toLowerCase().replace(/[^\p{L}\s']/gu, ' ').split(/\s+/).filter(Boolean)
  if (words.length > 0 && words.length <= 6 && words.every((w) => FILLER_WORDS.has(w))) return { classification: 'filler', reason: 'Only filler words were captured.' }
  if (looksLikeGibberish(text)) return { classification: 'no_real_answer', reason: 'No real words were found (random characters).' }
  return null
}
