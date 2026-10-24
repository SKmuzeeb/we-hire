/**
 * Pure session rules shared by the interview room and (later) the Node.js
 * simulator. No React, no storage.
 */
import type { InterviewQuestion } from '@/types/domain'
import type { InterviewSessionConfig, SessionSnapshot } from '@/types/session'

export function idempotencyKey(sessionId: string, questionId: string, attempt: number) {
  return `${sessionId}:${questionId}:${attempt}`
}

/** Index of the first configured question without an acknowledged answer, or -1 when all are answered. */
export function firstUnansweredIndex(snapshot: Pick<SessionSnapshot, 'config' | 'answers'>) {
  return snapshot.config.questions.findIndex((q) => !snapshot.answers[q.id])
}

export function isComplete(snapshot: Pick<SessionSnapshot, 'config' | 'answers'>) {
  return firstUnansweredIndex(snapshot) === -1
}

export function isConfiguredQuestion(config: InterviewSessionConfig, questionId: string | undefined | null) {
  return !!questionId && config.questions.some((q) => q.id === questionId)
}

export function questionById(config: InterviewSessionConfig, questionId: string): InterviewQuestion | undefined {
  return config.questions.find((q) => q.id === questionId)
}

export function newSnapshot(config: InterviewSessionConfig): SessionSnapshot {
  if (config.questions.length < 1) throw new Error('A session needs at least one configured question')
  return {
    config,
    status: 'not_started',
    answers: {},
    drafts: {},
    attempts: {},
    sequence: 0,
    events: [],
    language: 'en',
  }
}

/** Simple phrase detection for "I don't know"-style answers in the supported languages. */
const dontKnowPatterns = [
  /\bi\s*(do\s*not|don'?t|dont)\s*know\b/i,
  /\bno\s*idea\b/i,
  /\bnot\s*sure\b/i,
  /pata\s*nahi/i,
  /मुझे\s*नहीं\s*पता|पता\s*नहीं/,
  /తెలియదు/,
]

export function looksLikeDontKnow(text: string) {
  const t = text.trim()
  return t.length > 0 && t.length < 80 && dontKnowPatterns.some((p) => p.test(t))
}
