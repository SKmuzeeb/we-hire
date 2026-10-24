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
  classification: Extract<AnswerClassification, 'silence' | 'dont_know' | 'filler' | 'unintelligible'>
  reason: string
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
  return null
}
