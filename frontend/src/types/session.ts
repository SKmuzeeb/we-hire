/**
 * Candidate interview session contracts. Mirrors what the Node.js backend will
 * accept: every write carries a tenant ID, an idempotency key, and a
 * client-side monotonic sequence number so the server can dedupe and order.
 */
import type { InterviewQuestion } from './domain'

export type InterviewLanguage = 'en' | 'hi' | 'te'

export interface InterviewSessionConfig {
  sessionId: string
  tenantId: string
  candidateRef: string
  title: string
  role: string
  questionSetId: string
  questionSetVersion: string
  /** The ONLY questions that may be asked, in order. 8–10 per session. */
  questions: InterviewQuestion[]
}

/** Labelled non-answers. These are never scored as wrong answers (N4). */
export type NonAnswerKind = 'silence' | 'dont_know' | 'skipped'

export type AnswerSource = 'voice' | 'text'

export interface AnswerSubmission {
  tenantId: string
  sessionId: string
  questionId: string
  /** How many times this question has been presented. Retries of one submission reuse the same attempt. */
  attempt: number
  /** `${sessionId}:${questionId}:${attempt}` — stable across network retries. */
  idempotencyKey: string
  sequence: number
  text: string
  nonAnswer: NonAnswerKind | null
  language: InterviewLanguage
  source: AnswerSource
  submittedAt: string
}

export interface StoredAnswer extends AnswerSubmission {
  acknowledgedAt: string
}

export type AckStatus = 'accepted' | 'duplicate'

export interface AnswerAck {
  idempotencyKey: string
  status: AckStatus
  acknowledgedAt: string
}

export type SessionEventType =
  | 'session.started'
  | 'session.resumed'
  | 'session.interrupted'
  | 'session.completed'
  | 'question.presented'
  | 'answer.submitted'
  | 'answer.acknowledged'
  | 'answer.save_failed'
  | 'non_answer.silence'
  | 'fullscreen_exited'
  | 'fullscreen_entered'
  | 'tab_hidden'
  | 'tab_visible'
  | 'window_blur'
  | 'network.offline'
  | 'network.online'
  | 'media.device_lost'
  | 'media.permission_revoked'
  | 'provider.error'
  | 'provider.fallback'
  | 'unconfigured_question'

export interface SessionEvent {
  id: string
  tenantId: string
  sessionId: string
  sequence: number
  type: SessionEventType
  at: string
  questionId?: string
  detail?: string
}

export type SessionStatus = 'not_started' | 'in_progress' | 'interrupted' | 'completed'

export interface SessionSnapshot {
  config: InterviewSessionConfig
  status: SessionStatus
  /** Acknowledged answers keyed by question ID. */
  answers: Record<string, StoredAnswer>
  /** Unsubmitted partial transcripts keyed by question ID. */
  drafts: Record<string, string>
  /** Presentation count per question ID. */
  attempts: Record<string, number>
  /** Highest sequence number issued so far. */
  sequence: number
  events: SessionEvent[]
  language: InterviewLanguage
}
