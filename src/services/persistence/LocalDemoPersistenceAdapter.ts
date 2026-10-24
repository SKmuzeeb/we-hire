import type {
  AnswerAck,
  AnswerSubmission,
  InterviewLanguage,
  InterviewSessionConfig,
  SessionEvent,
  SessionSnapshot,
  SessionStatus,
} from '@/types/session'
import { newSnapshot } from '@/services/session/sessionRules'
import { PersistenceError, type PersistenceAdapter } from './types'

/** Minimal Storage subset so tests can inject an in-memory store. */
export type KeyValueStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> & { key?(i: number): string | null; readonly length?: number }

const PREFIX = 'exterview:demo-session'
const MAX_EVENTS = 500

export function memoryStore(): KeyValueStore {
  const map = new Map<string, string>()
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
    key: (i) => [...map.keys()][i] ?? null,
    get length() {
      return map.size
    },
  }
}

function browserStore(): KeyValueStore {
  try {
    const s = window.localStorage
    const probe = `${PREFIX}:probe`
    s.setItem(probe, '1')
    s.removeItem(probe)
    return s
  } catch {
    return memoryStore()
  }
}

/**
 * Prototype persistence in browser storage. NOT durable and NOT crash-safe:
 * storage can be cleared, is per-browser, and writes are not transactional.
 * Keys are namespaced by tenant so tenants never share records.
 */
export class LocalDemoPersistenceAdapter implements PersistenceAdapter {
  readonly kind = 'local-demo' as const
  readonly savedLabel = 'Saved locally (demo, not crash-safe)'
  readonly durable = false
  private readonly store: KeyValueStore
  private readonly latencyMs: number

  constructor(options: { store?: KeyValueStore; latencyMs?: number } = {}) {
    this.store = options.store ?? browserStore()
    this.latencyMs = options.latencyMs ?? 250
  }

  private key(tenantId: string, sessionId: string) {
    if (!tenantId) throw new PersistenceError('tenant_mismatch', 'A tenant ID is required')
    return `${PREFIX}:${tenantId}:${sessionId}`
  }

  private async delay() {
    if (this.latencyMs > 0) await new Promise((r) => setTimeout(r, this.latencyMs))
  }

  private read(tenantId: string, sessionId: string): SessionSnapshot | null {
    const raw = this.store.getItem(this.key(tenantId, sessionId))
    if (!raw) return null
    try {
      const snap = JSON.parse(raw) as SessionSnapshot
      if (snap.config.tenantId !== tenantId) throw new PersistenceError('tenant_mismatch', 'Session belongs to another tenant')
      return snap
    } catch (e) {
      if (e instanceof PersistenceError) throw e
      return null
    }
  }

  private write(snap: SessionSnapshot) {
    try {
      this.store.setItem(this.key(snap.config.tenantId, snap.config.sessionId), JSON.stringify(snap))
    } catch {
      throw new PersistenceError('storage_unavailable', 'Browser storage is full or unavailable')
    }
  }

  private mustRead(tenantId: string, sessionId: string) {
    const snap = this.read(tenantId, sessionId)
    if (!snap) throw new PersistenceError('not_found', `Session ${sessionId} not found`)
    return snap
  }

  async loadSession(tenantId: string, sessionId: string) {
    await this.delay()
    return this.read(tenantId, sessionId)
  }

  async createSession(config: InterviewSessionConfig, language: InterviewLanguage) {
    await this.delay()
    const existing = this.read(config.tenantId, config.sessionId)
    if (existing) return existing
    const snap = { ...newSnapshot(config), language }
    this.write(snap)
    return snap
  }

  async setStatus(tenantId: string, sessionId: string, status: SessionStatus) {
    const snap = this.mustRead(tenantId, sessionId)
    this.write({ ...snap, status })
  }

  async submitAnswer(sub: AnswerSubmission): Promise<AnswerAck> {
    await this.delay()
    const snap = this.mustRead(sub.tenantId, sub.sessionId)
    if (!snap.config.questions.some((q) => q.id === sub.questionId)) {
      throw new PersistenceError('conflict', `Question ${sub.questionId} is not part of this session`)
    }
    const existing = Object.values(snap.answers).find((a) => a.idempotencyKey === sub.idempotencyKey)
    if (existing) return { idempotencyKey: sub.idempotencyKey, status: 'duplicate', acknowledgedAt: existing.acknowledgedAt }
    if (snap.answers[sub.questionId]) {
      // Already answered under a different attempt: keep the first accepted answer (never overwrite).
      return { idempotencyKey: sub.idempotencyKey, status: 'duplicate', acknowledgedAt: snap.answers[sub.questionId]!.acknowledgedAt }
    }
    const acknowledgedAt = new Date().toISOString()
    const drafts = { ...snap.drafts }
    delete drafts[sub.questionId]
    this.write({
      ...snap,
      answers: { ...snap.answers, [sub.questionId]: { ...sub, acknowledgedAt } },
      drafts,
      sequence: Math.max(snap.sequence, sub.sequence),
    })
    return { idempotencyKey: sub.idempotencyKey, status: 'accepted', acknowledgedAt }
  }

  async saveDraft(tenantId: string, sessionId: string, questionId: string, text: string) {
    const snap = this.mustRead(tenantId, sessionId)
    if (snap.answers[questionId]) return
    this.write({ ...snap, drafts: { ...snap.drafts, [questionId]: text } })
  }

  async recordAttempt(tenantId: string, sessionId: string, questionId: string, attempt: number) {
    const snap = this.mustRead(tenantId, sessionId)
    this.write({ ...snap, attempts: { ...snap.attempts, [questionId]: Math.max(attempt, snap.attempts[questionId] ?? 0) } })
  }

  async appendEvents(tenantId: string, sessionId: string, events: SessionEvent[]) {
    if (events.length === 0) return
    const snap = this.mustRead(tenantId, sessionId)
    const seen = new Set(snap.events.map((e) => e.id))
    const merged = [...snap.events, ...events.filter((e) => !seen.has(e.id) && e.tenantId === tenantId)]
      .sort((a, b) => a.sequence - b.sequence)
      .slice(-MAX_EVENTS)
    this.write({ ...snap, events: merged, sequence: Math.max(snap.sequence, ...events.map((e) => e.sequence)) })
  }

  /** Demo helper: sessions stored for one tenant in this browser. */
  listSessions(tenantId: string): SessionSnapshot[] {
    const out: SessionSnapshot[] = []
    const len = this.store.length ?? 0
    for (let i = 0; i < len; i++) {
      const k = this.store.key?.(i)
      if (!k?.startsWith(`${PREFIX}:${tenantId}:`)) continue
      const snap = this.read(tenantId, k.slice(`${PREFIX}:${tenantId}:`.length))
      if (snap) out.push(snap)
    }
    return out
  }

  /** Demo helper: remove one stored session. */
  deleteSession(tenantId: string, sessionId: string) {
    this.store.removeItem(this.key(tenantId, sessionId))
  }
}
