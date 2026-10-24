import type {
  AnswerAck,
  AnswerSubmission,
  InterviewLanguage,
  InterviewSessionConfig,
  SessionEvent,
  SessionSnapshot,
  SessionStatus,
} from '@/types/session'

export type PersistenceKind = 'local-demo' | 'server'

/**
 * Where interview progress is stored. The UI must not claim an answer is
 * saved until `submitAnswer` resolves.
 */
export interface PersistenceAdapter {
  readonly kind: PersistenceKind
  /** Human-readable label for the save indicator. */
  readonly savedLabel: string
  /** False for the local demo adapter: browser storage can be cleared and is not crash-safe. */
  readonly durable: boolean

  loadSession(tenantId: string, sessionId: string): Promise<SessionSnapshot | null>
  createSession(config: InterviewSessionConfig, language: InterviewLanguage): Promise<SessionSnapshot>
  setStatus(tenantId: string, sessionId: string, status: SessionStatus): Promise<void>
  /** Idempotent: re-sending the same idempotency key returns `duplicate` and changes nothing. */
  submitAnswer(submission: AnswerSubmission): Promise<AnswerAck>
  saveDraft(tenantId: string, sessionId: string, questionId: string, text: string): Promise<void>
  recordAttempt(tenantId: string, sessionId: string, questionId: string, attempt: number): Promise<void>
  appendEvents(tenantId: string, sessionId: string, events: SessionEvent[]): Promise<void>
}

export class PersistenceError extends Error {
  readonly code: 'not_found' | 'conflict' | 'network' | 'storage_unavailable' | 'tenant_mismatch' | 'server'
  constructor(code: PersistenceError['code'], message: string) {
    super(message)
    this.name = 'PersistenceError'
    this.code = code
  }
}
