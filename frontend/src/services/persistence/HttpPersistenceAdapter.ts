import type {
  AnswerAck,
  AnswerSubmission,
  InterviewLanguage,
  InterviewSessionConfig,
  SessionEvent,
  SessionSnapshot,
  SessionStatus,
} from '@/types/session'
import { PersistenceError, type PersistenceAdapter } from './types'

/**
 * Adapter for the future Node.js backend. Contract only — no server exists yet,
 * so this is untested against a real API. Every request carries the tenant ID.
 */
export class HttpPersistenceAdapter implements PersistenceAdapter {
  readonly kind = 'server' as const
  readonly savedLabel = 'Saved'
  readonly durable = true

  constructor(private readonly baseUrl: string) {}

  private async request<T>(tenantId: string, path: string, init: RequestInit = {}): Promise<T> {
    let res: Response
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        ...init,
        headers: { 'Content-Type': 'application/json', 'X-Tenant-Id': tenantId, ...init.headers },
      })
    } catch {
      throw new PersistenceError('network', 'Could not reach the server')
    }
    if (res.status === 404) throw new PersistenceError('not_found', 'Not found')
    if (res.status === 409) throw new PersistenceError('conflict', 'Conflict')
    if (res.status === 403) throw new PersistenceError('tenant_mismatch', 'Forbidden for this tenant')
    if (!res.ok) throw new PersistenceError('server', `Server error ${res.status}`)
    return (res.status === 204 ? undefined : await res.json()) as T
  }

  private path(sessionId: string, suffix = '') {
    return `/interview-sessions/${encodeURIComponent(sessionId)}${suffix}`
  }

  async loadSession(tenantId: string, sessionId: string) {
    try {
      return await this.request<SessionSnapshot>(tenantId, this.path(sessionId))
    } catch (e) {
      if (e instanceof PersistenceError && e.code === 'not_found') return null
      throw e
    }
  }

  createSession(config: InterviewSessionConfig, language: InterviewLanguage) {
    return this.request<SessionSnapshot>(config.tenantId, this.path(config.sessionId), {
      method: 'PUT',
      body: JSON.stringify({ config, language }),
    })
  }

  setStatus(tenantId: string, sessionId: string, status: SessionStatus) {
    return this.request<void>(tenantId, this.path(sessionId, '/status'), { method: 'PUT', body: JSON.stringify({ status }) })
  }

  submitAnswer(sub: AnswerSubmission) {
    return this.request<AnswerAck>(sub.tenantId, this.path(sub.sessionId, '/answers'), {
      method: 'POST',
      headers: { 'Idempotency-Key': sub.idempotencyKey },
      body: JSON.stringify(sub),
    })
  }

  saveDraft(tenantId: string, sessionId: string, questionId: string, text: string) {
    return this.request<void>(tenantId, this.path(sessionId, `/drafts/${encodeURIComponent(questionId)}`), {
      method: 'PUT',
      body: JSON.stringify({ text }),
    })
  }

  recordAttempt(tenantId: string, sessionId: string, questionId: string, attempt: number) {
    return this.request<void>(tenantId, this.path(sessionId, `/attempts/${encodeURIComponent(questionId)}`), {
      method: 'PUT',
      body: JSON.stringify({ attempt }),
    })
  }

  appendEvents(tenantId: string, sessionId: string, events: SessionEvent[]) {
    return this.request<void>(tenantId, this.path(sessionId, '/events'), { method: 'POST', body: JSON.stringify({ events }) })
  }
}
