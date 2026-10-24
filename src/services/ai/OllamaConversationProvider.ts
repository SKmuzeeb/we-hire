import { errorFromStatus, ProviderError, toProviderError } from './errors'
import { buildMessages, parseTurn } from './prompt'
import type { AIConversationProvider, InterviewerTurn, InterviewerTurnRequest, ProviderHealth } from './types'

/**
 * Talks directly to a local Ollama server (https://ollama.com).
 * The browser origin must be allowed by Ollama: set OLLAMA_ORIGINS, e.g.
 * `OLLAMA_ORIGINS=http://localhost:5173`. See docs/AI_INTEGRATION.md.
 */
export class OllamaConversationProvider implements AIConversationProvider {
  readonly id = 'ollama' as const
  readonly label = 'Local LLM (Ollama)'
  readonly generative = true

  constructor(
    private readonly baseUrl: string,
    private readonly model: string,
  ) {}

  async healthCheck(signal?: AbortSignal): Promise<ProviderHealth> {
    const started = performance.now()
    try {
      const res = await fetch(`${this.baseUrl}/api/tags`, { signal })
      if (!res.ok) return { providerId: this.id, status: 'unavailable', detail: `Ollama responded ${res.status}` }
      const data = (await res.json()) as { models?: { name: string }[] }
      const names = data.models?.map((m) => m.name) ?? []
      const installed = names.some((n) => n === this.model || n.startsWith(`${this.model}:`))
      return installed
        ? { providerId: this.id, status: 'ok', detail: `${this.model} available`, latencyMs: Math.round(performance.now() - started) }
        : { providerId: this.id, status: 'misconfigured', detail: `Model "${this.model}" is not installed. Run: ollama pull ${this.model}` }
    } catch (err) {
      const e = toProviderError(this.id, err)
      return { providerId: this.id, status: 'unavailable', detail: `${e.message} at ${this.baseUrl}` }
    }
  }

  async generateTurn(req: InterviewerTurnRequest, signal?: AbortSignal): Promise<InterviewerTurn> {
    let res: Response
    try {
      res = await fetch(`${this.baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: this.model, messages: buildMessages(req), stream: false, format: 'json', options: { temperature: 0.3 } }),
        signal,
      })
    } catch (err) {
      throw toProviderError(this.id, err)
    }
    if (!res.ok) throw errorFromStatus(this.id, res.status)
    const data = (await res.json()) as { message?: { content?: string } }
    const content = data.message?.content
    if (!content) throw new ProviderError(this.id, 'bad_response', 'Empty reply from Ollama')
    return parseTurn(this.id, content)
  }
}
