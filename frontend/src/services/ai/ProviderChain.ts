import { ProviderError, toProviderError } from './errors'
import { guardTurn } from './prompt'
import { withRetry, withTimeout } from './resilience'
import type { AIConversationProvider, ConversationProviderId, InterviewerTurn, InterviewerTurnRequest } from './types'

export type ChainEvent =
  | { type: 'provider.error'; providerId: ConversationProviderId; error: ProviderError }
  | { type: 'provider.fallback'; from: ConversationProviderId; to: ConversationProviderId; reason: string }
  | { type: 'unconfigured_question'; providerId: ConversationProviderId; detail: string }

export interface ChainOptions {
  timeoutMs: number
  retries: number
  baseDelayMs: number
  /** How long to skip a provider after a non-transient failure. */
  cooldownMs: number
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}

/**
 * Tries providers in order. Each gets a timeout and retries with back-off;
 * on failure (or an unconfigured question) the chain falls through to the
 * next provider. The last provider should be the mock, which cannot fail
 * for network reasons.
 */
export class ProviderChain {
  private readonly cooldownUntil = new Map<ConversationProviderId, number>()
  private readonly listeners = new Set<(e: ChainEvent) => void>()
  private readonly now: () => number

  constructor(
    readonly providers: AIConversationProvider[],
    private readonly opts: ChainOptions,
  ) {
    if (providers.length === 0) throw new Error('ProviderChain needs at least one provider')
    this.now = opts.now ?? Date.now
  }

  onEvent(listener: (e: ChainEvent) => void) {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  private emit(e: ChainEvent) {
    this.listeners.forEach((l) => l(e))
  }

  private available(p: AIConversationProvider) {
    return (this.cooldownUntil.get(p.id) ?? 0) <= this.now()
  }

  async generateTurn(req: InterviewerTurnRequest, signal?: AbortSignal): Promise<InterviewerTurn> {
    const candidates = this.providers.filter((p, i) => i === this.providers.length - 1 || this.available(p))
    let lastError: ProviderError | null = null

    for (let i = 0; i < candidates.length; i++) {
      const provider = candidates[i]!
      try {
        const turn = await withRetry(
          () => withTimeout(provider.id, this.opts.timeoutMs, (s) => provider.generateTurn(req, s), signal),
          { retries: this.opts.retries, baseDelayMs: this.opts.baseDelayMs, signal, sleep: this.opts.sleep },
        )
        return guardTurn(turn, req)
      } catch (err) {
        const error = toProviderError(provider.id, err)
        if (error.code === 'aborted') throw error
        lastError = error
        if (error.code === 'unconfigured_question') {
          this.emit({ type: 'unconfigured_question', providerId: provider.id, detail: error.message })
        } else {
          this.emit({ type: 'provider.error', providerId: provider.id, error })
        }
        if (error.code === 'unavailable' || error.code === 'unauthorized') {
          this.cooldownUntil.set(provider.id, this.now() + this.opts.cooldownMs)
        }
        const next = candidates[i + 1]
        if (next) this.emit({ type: 'provider.fallback', from: provider.id, to: next.id, reason: error.message })
      }
    }
    throw lastError ?? new ProviderError('mock', 'unavailable', 'No provider available')
  }
}
