import { evaluationPrompt, questionPrompt, type ChatMessage } from './prompts.ts'
import { generatedQuestionSchema, LLMError, type EvaluationContext, type GeneratedQuestion, type LLMProvider, type LLMResult, type QuestionContext } from './types.ts'

export interface GroqConfig {
  apiKey: string
  baseUrl: string
  chatModel: string
  evalModel: string
  timeoutMs: number
  fetchImpl?: typeof fetch
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * Groq's OpenAI-compatible chat API. The key is only ever placed in the
 * Authorization header — it is never logged or returned. Prompts and answers
 * are not logged either.
 */
export class GroqProvider implements LLMProvider {
  readonly id = 'groq' as const
  private readonly fetch: typeof fetch

  constructor(private readonly cfg: GroqConfig) {
    this.fetch = cfg.fetchImpl ?? fetch
  }

  private async chat(model: string, messages: ChatMessage[], temperature: number): Promise<string> {
    let lastError: LLMError | null = null
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) await sleep(500 * 2 ** (attempt - 1) + Math.floor(Math.random() * 200))
      let res: Response
      try {
        res = await this.fetch(`${this.cfg.baseUrl}/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.cfg.apiKey}` },
          body: JSON.stringify({
            model,
            messages,
            temperature,
            seed: 7,
            max_tokens: 1200,
            response_format: { type: 'json_object' },
            ...(model.startsWith('openai/gpt-oss') ? { reasoning_effort: 'low' } : {}),
          }),
          signal: AbortSignal.timeout(this.cfg.timeoutMs),
        })
      } catch (err) {
        lastError = new LLMError((err as Error).name === 'TimeoutError' ? 'timeout' : 'unavailable', 'Groq request failed')
        continue
      }
      if (res.status === 401 || res.status === 403) throw new LLMError('unauthorized', `Groq rejected the API key (${res.status})`)
      if (res.status === 429 || res.status >= 500) {
        lastError = new LLMError(res.status === 429 ? 'rate_limited' : 'unavailable', `Groq responded ${res.status}`)
        continue
      }
      if (!res.ok) throw new LLMError('invalid_output', `Groq responded ${res.status}`)
      const data = (await res.json()) as { choices?: { message?: { content?: string } }[] }
      const content = data.choices?.[0]?.message?.content
      if (!content) throw new LLMError('invalid_output', 'Groq returned an empty message')
      return content
    }
    throw lastError ?? new LLMError('unavailable', 'Groq request failed')
  }

  private parseJson(text: string): unknown {
    try {
      return JSON.parse(text)
    } catch {
      throw new LLMError('invalid_output', 'Model output was not valid JSON')
    }
  }

  async generateQuestion(ctx: QuestionContext): Promise<LLMResult<GeneratedQuestion>> {
    const raw = await this.chat(this.cfg.chatModel, questionPrompt(ctx), 0.4)
    const parsed = generatedQuestionSchema.safeParse(this.parseJson(raw))
    if (!parsed.success) throw new LLMError('invalid_output', 'Generated question failed validation')
    return { value: parsed.data, modelId: `groq:${this.cfg.chatModel}` }
  }

  async evaluateAnswer(ctx: EvaluationContext): Promise<LLMResult<unknown>> {
    // Temperature 0 + fixed seed for repeatability; output is validated by the caller.
    const raw = await this.chat(this.cfg.evalModel, evaluationPrompt(ctx), 0)
    return { value: this.parseJson(raw), modelId: `groq:${this.cfg.evalModel}` }
  }

  async health() {
    try {
      const res = await this.fetch(`${this.cfg.baseUrl}/models`, {
        headers: { Authorization: `Bearer ${this.cfg.apiKey}` },
        signal: AbortSignal.timeout(5000),
      })
      if (!res.ok) return { ok: false, detail: `Groq responded ${res.status}` }
      const data = (await res.json()) as { data?: { id: string }[] }
      const ids = new Set(data.data?.map((m) => m.id))
      const missing = [this.cfg.chatModel, this.cfg.evalModel].filter((m) => !ids.has(m))
      return missing.length ? { ok: false, detail: `Model(s) not available to this key: ${missing.join(', ')}` } : { ok: true, detail: `${this.cfg.chatModel}, ${this.cfg.evalModel}` }
    } catch {
      return { ok: false, detail: 'Groq not reachable' }
    }
  }
}
