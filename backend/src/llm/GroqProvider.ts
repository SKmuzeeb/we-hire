import { codingPrompt, type CodingTask } from './coding.ts'
import { evaluationPrompt, followUpPrompt, jdDraftPrompt, personalityPrompt, planPrompt, screenPrompt, turnPrompt, type ChatMessage } from './prompts.ts'
import { salesPrompt } from './salesPrompts.ts'
import { LLMError, type EvaluationContext, type FollowUpContext, type JdDraftContext, type LLMProvider, type LLMResult, type PersonalityContext, type PlanContext, type SalesTask, type ScreenContext, type TurnContext, type Usage } from './types.ts'

export interface GroqConfig {
  apiKey: string
  baseUrl: string
  chatModel: string
  evalModel: string
  sttModel: string
  timeoutMs: number
  /** A backup provider takes over when Groq is rate-limited, so live calls hand over instead of retrying. */
  hasBackup?: boolean
  fetchImpl?: typeof fetch
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * One 0–1 confidence for a Whisper transcription (G6): duration-weighted mean of exp(avg_logprob),
 * reduced by the no-speech probability. Null when Whisper returns no segments.
 */
export function whisperConfidence(segments?: { avg_logprob?: number; no_speech_prob?: number; start?: number; end?: number }[]): number | null {
  if (!segments?.length) return null
  let weight = 0
  let sum = 0
  for (const s of segments) {
    if (typeof s.avg_logprob !== 'number') continue
    const w = Math.max(0.1, (s.end ?? 0) - (s.start ?? 0))
    const c = Math.exp(Math.min(0, s.avg_logprob)) * (1 - Math.min(1, Math.max(0, s.no_speech_prob ?? 0)))
    weight += w
    sum += w * c
  }
  return weight ? Math.round((sum / weight) * 1000) / 1000 : null
}

/**
 * Groq's OpenAI-compatible API. The key only ever goes in the Authorization
 * header; it is never logged or returned. Prompts and answers are not logged.
 * Token usage is taken from the provider's `usage` field for exact costing.
 */
export class GroqProvider implements LLMProvider {
  readonly id = 'groq' as const
  readonly chatModel: string
  readonly evalModel: string
  private readonly fetch: typeof fetch

  constructor(private readonly cfg: GroqConfig) {
    this.fetch = cfg.fetchImpl ?? fetch
    this.chatModel = cfg.chatModel
    this.evalModel = cfg.evalModel
  }

  /**
   * Retries: network errors, 5xx, 429 (waiting as long as Groq's retry-after asks — the free tier is
   * 8,000 tokens/minute, so a plan right after scoring often has to wait a few seconds) and 400
   * json_validate_failed (the model occasionally emits malformed JSON; a retry usually succeeds).
   * Groq's error code is kept in the message so a fallback records the real reason.
   */
  private async request(path: string, init: RequestInit, live = false): Promise<Response> {
    let last: LLMError | null = null
    let waitMs = 0
    // Live calls (the candidate is waiting): no long waits. With a backup provider a rate limit hands over at once;
    // without one, a single short retry.
    const attempts = live ? (this.cfg.hasBackup ? 1 : 2) : 4
    for (let attempt = 0; attempt < attempts; attempt++) {
      if (attempt > 0) await sleep(live ? Math.min(waitMs || 800, 1500) : Math.max(waitMs, 500 * 2 ** (attempt - 1)) + Math.floor(Math.random() * 250))
      waitMs = 0
      let res: Response
      try {
        res = await this.fetch(`${this.cfg.baseUrl}${path}`, {
          ...init,
          headers: { Authorization: `Bearer ${this.cfg.apiKey}`, ...init.headers },
          signal: AbortSignal.timeout(this.cfg.timeoutMs),
        })
      } catch (err) {
        last = new LLMError((err as Error).name === 'TimeoutError' ? 'timeout' : 'unavailable', 'Groq request failed')
        continue
      }
      if (res.status === 401 || res.status === 403) throw new LLMError('unauthorized', `Groq rejected the API key (${res.status})`)
      if (res.status === 429 || res.status >= 500) {
        // retry-after is in seconds; cap the wait so a request never hangs for long.
        if (res.status === 429) waitMs = Math.min(20_000, Math.ceil(Number(res.headers.get('retry-after') ?? '0') * 1000) || 3000)
        last = new LLMError(res.status === 429 ? 'rate_limited' : 'unavailable', `Groq responded ${res.status}`)
        continue
      }
      if (!res.ok) {
        const code = await res
          .json()
          .then((b) => (b as { error?: { code?: string } })?.error?.code ?? '')
          .catch(() => '')
        last = new LLMError('invalid_output', `Groq responded ${res.status}${code ? ` (${code})` : ''}`)
        if (code === 'json_validate_failed') continue
        throw last
      }
      return res
    }
    throw last ?? new LLMError('unavailable', 'Groq request failed')
  }

  /**
   * `maxTokens` covers the model's reasoning AND the JSON answer (gpt-oss reasons before answering);
   * too small a budget truncates the JSON and Groq rejects the response with HTTP 400.
   */
  private async chat(model: string, messages: ChatMessage[], temperature: number, maxTokens = 2000, seed = 7, live = false): Promise<LLMResult<unknown>> {
    const started = performance.now()
    const res = await this.request('/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        messages,
        temperature,
        seed,
        max_tokens: maxTokens,
        response_format: { type: 'json_object' },
        ...(model.startsWith('openai/gpt-oss') ? { reasoning_effort: 'low' } : {}),
      }),
    }, live)
    const data = (await res.json()) as { choices?: { message?: { content?: string } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } }
    const content = data.choices?.[0]?.message?.content
    if (!content) throw new LLMError('invalid_output', 'Groq returned an empty message')
    let value: unknown
    try {
      value = JSON.parse(content)
    } catch {
      throw new LLMError('invalid_output', 'Model output was not valid JSON')
    }
    const usage: Usage = { inputTokens: data.usage?.prompt_tokens ?? 0, outputTokens: data.usage?.completion_tokens ?? 0, audioSeconds: 0, estimated: false }
    return { value, modelId: `groq:${model}`, usage, latencyMs: Math.round(performance.now() - started) }
  }

  generatePlan(ctx: PlanContext) {
    // 8–10 detailed questions with key points, grounded in a long JD: needs a larger budget than a single score.
    return this.chat(this.cfg.chatModel, planPrompt(ctx), 0.3, 6000)
  }

  evaluateAnswer(ctx: EvaluationContext) {
    // Temperature 0 + fixed seed; results are cached by content hash so re-scoring never calls the model again.
    return this.chat(this.cfg.evalModel, evaluationPrompt(ctx), 0)
  }

  /**
   * Live call on `model`; when that model's per-minute quota is used up, the other Groq model (its own quota,
   * still ~1 s) answers before anything slower is tried.
   */
  private async live(model: string, other: string, messages: ChatMessage[], temperature: number, maxTokens: number) {
    try {
      return await this.chat(model, messages, temperature, maxTokens, 7, true)
    } catch (err) {
      if (!(err instanceof LLMError) || err.code !== 'rate_limited' || other === model) throw err
      return this.chat(other, messages, temperature, maxTokens, 7, true)
    }
  }

  interviewerTurn(ctx: TurnContext) {
    // Live: a smaller budget (also counts less against the free 8,000 tokens/minute) and no long retries.
    return this.live(this.cfg.chatModel, this.cfg.evalModel, turnPrompt(ctx), 0.3, 1000)
  }

  followUp(ctx: FollowUpContext) {
    // The scoring model: judging an answer against its key points across rounds needs its accuracy (the fast
    // chat model missed corrections). Temperature 0 so the same answers lead to the same decision.
    // Live: the candidate waits for this, so a smaller budget and no long retries.
    return this.live(this.cfg.evalModel, this.cfg.chatModel, followUpPrompt(ctx), 0, 1200)
  }

  personality(ctx: PersonalityContext) {
    // Like scoring: the eval model, temperature 0, so the same answers give the same report.
    return this.chat(this.cfg.evalModel, personalityPrompt(ctx), 0, 4000)
  }

  draftJobDescription(ctx: JdDraftContext) {
    // High temperature and a fresh seed on every press: "Try another" must not return the same text.
    return this.chat(this.cfg.chatModel, jdDraftPrompt(ctx), 0.9, 4000, Math.floor(Math.random() * 1_000_000))
  }

  screenResume(ctx: ScreenContext) {
    // Deterministic like answer scoring: the same resume and job get the same verdict.
    return this.chat(this.cfg.evalModel, screenPrompt(ctx), 0, 3000)
  }

  sales(task: SalesTask) {
    // Live phone turns and the practice buyer use the fast chat model; feedback and scoring use the eval model.
    const seed = Math.floor(Math.random() * 1_000_000)
    switch (task.kind) {
      case 'call_turn':
        return this.chat(this.cfg.chatModel, salesPrompt(task), 0.5, 1200, seed)
      case 'practice_turn':
        return this.chat(this.cfg.chatModel, salesPrompt(task), 0.8, 1500, seed)
      case 'proposal':
        return this.chat(this.cfg.chatModel, salesPrompt(task), 0.8, 3000, seed)
      default:
        return this.chat(this.cfg.evalModel, salesPrompt(task), 0, 2500)
    }
  }

  coding(task: CodingTask) {
    // The large model: problems need a correct reference solution and many tests; reviews need judgement.
    return task.kind === 'problems' ? this.chat(this.cfg.evalModel, codingPrompt(task), 0.6, 9000, Math.floor(Math.random() * 1_000_000)) : this.chat(this.cfg.evalModel, codingPrompt(task), 0.2, 4000)
  }

  async transcribe(audio: Buffer, mimeType: string, language: 'en' | 'hi' | 'te'): Promise<LLMResult<{ text: string; confidence: number | null }>> {
    const started = performance.now()
    const form = new FormData()
    const ext = mimeType.includes('ogg') ? 'ogg' : mimeType.includes('mp4') ? 'm4a' : mimeType.includes('wav') ? 'wav' : 'webm'
    form.append('file', new Blob([new Uint8Array(audio)], { type: mimeType }), `chunk.${ext}`)
    form.append('model', this.cfg.sttModel)
    form.append('language', language)
    form.append('response_format', 'verbose_json')
    const res = await this.request('/audio/transcriptions', { method: 'POST', body: form })
    const data = (await res.json()) as { text?: string; duration?: number; segments?: { avg_logprob?: number; no_speech_prob?: number; start?: number; end?: number }[] }
    return {
      value: { text: (data.text ?? '').trim(), confidence: whisperConfidence(data.segments) },
      modelId: `groq:${this.cfg.sttModel}`,
      usage: { inputTokens: 0, outputTokens: 0, audioSeconds: data.duration ?? 0, estimated: data.duration === undefined },
      latencyMs: Math.round(performance.now() - started),
    }
  }

  async health() {
    try {
      const res = await this.fetch(`${this.cfg.baseUrl}/models`, { headers: { Authorization: `Bearer ${this.cfg.apiKey}` }, signal: AbortSignal.timeout(5000) })
      if (!res.ok) return { ok: false, detail: `Groq responded ${res.status}` }
      const data = (await res.json()) as { data?: { id: string }[] }
      const ids = new Set(data.data?.map((m) => m.id))
      const missing = [this.cfg.chatModel, this.cfg.evalModel, this.cfg.sttModel].filter((m) => !ids.has(m))
      return missing.length ? { ok: false, detail: `Not available to this key: ${missing.join(', ')}` } : { ok: true, detail: `${this.cfg.chatModel}, ${this.cfg.evalModel}, ${this.cfg.sttModel}` }
    } catch {
      return { ok: false, detail: 'Groq not reachable' }
    }
  }
}
