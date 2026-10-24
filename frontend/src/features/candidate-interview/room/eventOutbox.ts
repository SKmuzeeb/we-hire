import { ApiError, type ApiClient } from '@/api/client'

export interface ClientEvent {
  eventId: string
  interviewId: string
  type: string
  seq: number
  occurredAt: string
  source: 'client'
  payload: Record<string, unknown>
}

type Listener = (s: { pending: number; failing: boolean; lastError: string | null }) => void

/**
 * Client-side outbox for candidate events. Every event gets a deterministic
 * id (`<interview>-c<seq>`) and a monotonic seq, is kept in sessionStorage
 * until the server acknowledges it, and is retried with back-off — so a
 * network drop or a reload never loses a captured answer, and a retry can
 * never create a duplicate (the server dedupes by eventId).
 */
export class EventOutbox {
  private queue: ClientEvent[] = []
  private seq: number
  private flushing = false
  private failing = false
  private lastError: string | null = null
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private attempt = 0
  private waiters = new Map<string, { resolve: () => void; reject: (e: Error) => void }>()
  private listeners = new Set<Listener>()
  private readonly storageKey: string

  constructor(
    private readonly api: ApiClient,
    private readonly interviewId: string,
    serverLastSeq: number,
  ) {
    this.storageKey = `exterview.outbox.${interviewId}`
    try {
      this.queue = JSON.parse(sessionStorage.getItem(this.storageKey) ?? '[]') as ClientEvent[]
    } catch {
      this.queue = []
    }
    this.seq = Math.max(serverLastSeq, ...this.queue.map((e) => e.seq), 0)
    if (this.queue.length) void this.flush()
  }

  onChange(l: Listener) {
    this.listeners.add(l)
    return () => void this.listeners.delete(l)
  }

  private emit() {
    for (const l of this.listeners) l({ pending: this.queue.length, failing: this.failing, lastError: this.lastError })
  }

  private persist() {
    try {
      sessionStorage.setItem(this.storageKey, JSON.stringify(this.queue))
    } catch {
      /* storage unavailable: the in-memory queue still retries */
    }
  }

  /** Queue events; resolves once ALL of them are durably stored on the server. */
  send(items: { type: string; payload?: Record<string, unknown>; occurredAt?: Date }[]): Promise<void> {
    const events = items.map((it) => {
      const seq = ++this.seq
      return { eventId: `${this.interviewId}-c${seq}`, interviewId: this.interviewId, type: it.type, seq, occurredAt: (it.occurredAt ?? new Date()).toISOString(), source: 'client' as const, payload: it.payload ?? {} }
    })
    this.queue.push(...events)
    this.persist()
    const last = events.at(-1)!
    const p = new Promise<void>((resolve, reject) => this.waiters.set(last.eventId, { resolve, reject }))
    this.emit()
    void this.flush()
    return p
  }

  retryNow() {
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.retryTimer = null
    void this.flush()
  }

  private async flush() {
    if (this.flushing) return
    this.flushing = true
    try {
      while (this.queue.length) {
        const batch = this.queue.slice(0, 20)
        try {
          const { results } = await this.api.sendEvents(batch)
          // stored / duplicate = durable on the server. conflict / rejected are dropped (they can never succeed).
          const done = new Set(results.map((r) => r.eventId))
          this.queue = this.queue.filter((e) => !done.has(e.eventId))
          this.persist()
          this.failing = false
          this.lastError = null
          this.attempt = 0
          for (const r of results) {
            const w = this.waiters.get(r.eventId)
            if (!w) continue
            this.waiters.delete(r.eventId)
            if (r.status === 'stored' || r.status === 'duplicate') w.resolve()
            else w.reject(new Error(r.reason ?? r.status))
          }
          this.emit()
        } catch (err) {
          const permanent = err instanceof ApiError && err.status >= 400 && err.status < 500 && err.status !== 408 && err.status !== 429
          if (permanent) {
            // Validation/auth errors will not fix themselves: surface and drop the batch.
            this.queue = this.queue.filter((e) => !batch.includes(e))
            this.persist()
            for (const e of batch) {
              const w = this.waiters.get(e.eventId)
              if (w) {
                this.waiters.delete(e.eventId)
                w.reject(err as Error)
              }
            }
          } else {
            this.failing = true
            this.lastError = err instanceof Error ? err.message : 'Network error'
            this.emit()
            const delay = Math.min(15_000, 1000 * 2 ** this.attempt++)
            this.retryTimer = setTimeout(() => {
              this.retryTimer = null
              void this.flush()
            }, delay)
            return
          }
        }
      }
    } finally {
      this.flushing = false
    }
  }

  dispose() {
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.listeners.clear()
  }
}
