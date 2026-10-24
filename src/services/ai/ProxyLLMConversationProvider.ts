import { errorFromStatus, ProviderError, toProviderError } from './errors'
import { buildMessages, parseTurn } from './prompt'
import type { AIConversationProvider, InterviewerTurn, InterviewerTurnRequest, ProviderHealth } from './types'

export interface ProxyHealth {
  ok: boolean
  llm: { provider: string; model: string; configured: boolean }
  transcription: { configured: boolean; model: string }
}

/**
 * Calls the local dev proxy (proxy/server.mjs), which holds the provider API
 * key server-side and forwards to Groq or Gemini's OpenAI-compatible API.
 * The browser never sees the key.
 */
export class ProxyLLMConversationProvider implements AIConversationProvider {
  readonly id = 'proxy' as const
  readonly label = 'Hosted LLM via local proxy'
  readonly generative = true

  constructor(private readonly proxyUrl: string) {}

  async fetchHealth(signal?: AbortSignal): Promise<ProxyHealth> {
    const res = await fetch(`${this.proxyUrl}/api/health`, { signal })
    if (!res.ok) throw errorFromStatus(this.id, res.status)
    return (await res.json()) as ProxyHealth
  }

  async healthCheck(signal?: AbortSignal): Promise<ProviderHealth> {
    const started = performance.now()
    try {
      const h = await this.fetchHealth(signal)
      if (!h.llm.configured) {
        return { providerId: this.id, status: 'misconfigured', detail: 'Proxy is running but has no LLM API key. Set GROQ_API_KEY or GEMINI_API_KEY in proxy/.env' }
      }
      return { providerId: this.id, status: 'ok', detail: `${h.llm.provider} · ${h.llm.model}`, latencyMs: Math.round(performance.now() - started) }
    } catch (err) {
      const e = toProviderError(this.id, err)
      return { providerId: this.id, status: 'unavailable', detail: `Proxy not reachable at ${this.proxyUrl} (${e.message}). Run: npm run proxy` }
    }
  }

  async generateTurn(req: InterviewerTurnRequest, signal?: AbortSignal): Promise<InterviewerTurn> {
    let res: Response
    try {
      res = await fetch(`${this.proxyUrl}/api/ai/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Tenant-Id': req.config.tenantId },
        body: JSON.stringify({ messages: buildMessages(req) }),
        signal,
      })
    } catch (err) {
      throw toProviderError(this.id, err)
    }
    if (!res.ok) throw errorFromStatus(this.id, res.status)
    const data = (await res.json()) as { content?: string }
    if (!data.content) throw new ProviderError(this.id, 'bad_response', 'Empty reply from proxy')
    return parseTurn(this.id, data.content)
  }
}
