import { codingPrompt, type CodingTask } from './coding.ts'
import { evaluationPrompt, followUpPrompt, jdDraftPrompt, personalityPrompt, planPrompt, screenPrompt, turnPrompt, type ChatMessage } from './prompts.ts'
import { salesPrompt } from './salesPrompts.ts'
import {
  LLMError,
  type EvaluationContext,
  type FollowUpContext,
  type JdDraftContext,
  type LLMProvider,
  type LLMResult,
  type PersonalityContext,
  type PlanContext,
  type SalesTask,
  type ScreenContext,
  type TurnContext,
} from './types.ts'

export interface GeminiConfig {
  apiKey: string
  model: string
  timeoutMs: number
  fetchImpl?: typeof fetch
}

/**
 * Google Gemini over REST, with the same prompts and JSON outputs as GroqProvider so either can answer any
 * task. Used as the backup when Groq is rate-limited or down (see FallbackProvider): measured at ~2.5 s per
 * call with thinking off, against ~1 s for Groq, so it is not the first choice. No speech-to-text.
 */
export class GeminiProvider implements LLMProvider {
  readonly id = 'gemini' as const
  readonly chatModel: string
  readonly evalModel: string

  constructor(private readonly cfg: GeminiConfig) {
    this.chatModel = cfg.model
    this.evalModel = cfg.model
  }

  private async chat(messages: ChatMessage[], temperature: number, maxTokens = 2000, live = false): Promise<LLMResult<unknown>> {
    const started = performance.now()
    const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n')
    const user = messages.filter((m) => m.role === 'user').map((m) => m.content).join('\n\n')
    let res: Response
    try {
      res = await (this.cfg.fetchImpl ?? fetch)(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.cfg.model)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-goog-api-key': this.cfg.apiKey },
        body: JSON.stringify({
          ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
          contents: [{ role: 'user', parts: [{ text: user }] }],
          // Thinking off: ~2.5 s instead of ~5–7 s, and the prompts already ask for a short JSON answer.
          generationConfig: { responseMimeType: 'application/json', temperature, maxOutputTokens: maxTokens, thinkingConfig: { thinkingBudget: 0 } },
        }),
        // Live calls (the candidate is waiting) give up sooner: no follow-up is better than a long silence.
        signal: AbortSignal.timeout(live ? Math.min(this.cfg.timeoutMs, 5000) : this.cfg.timeoutMs),
      })
    } catch (err) {
      throw new LLMError((err as Error).name === 'TimeoutError' ? 'timeout' : 'unavailable', 'Gemini request failed')
    }
    if (res.status === 401 || res.status === 403) throw new LLMError('unauthorized', `Gemini rejected the API key (${res.status})`)
    if (res.status === 429) throw new LLMError('rate_limited', 'Gemini responded 429')
    if (!res.ok) throw new LLMError(res.status >= 500 ? 'unavailable' : 'invalid_output', `Gemini responded ${res.status}`)
    const data = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[]; usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number } }
    const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? ''
    if (!text) throw new LLMError('invalid_output', 'Gemini returned an empty message')
    let value: unknown
    try {
      value = JSON.parse(text)
    } catch {
      throw new LLMError('invalid_output', 'Model output was not valid JSON')
    }
    return {
      value,
      modelId: `gemini:${this.cfg.model}`,
      usage: { inputTokens: data.usageMetadata?.promptTokenCount ?? 0, outputTokens: data.usageMetadata?.candidatesTokenCount ?? 0, audioSeconds: 0, estimated: false },
      latencyMs: Math.round(performance.now() - started),
    }
  }

  generatePlan(ctx: PlanContext) {
    return this.chat(planPrompt(ctx), 0.3, 6000)
  }
  evaluateAnswer(ctx: EvaluationContext) {
    return this.chat(evaluationPrompt(ctx), 0)
  }
  interviewerTurn(ctx: TurnContext) {
    return this.chat(turnPrompt(ctx), 0.3, 1000, true)
  }
  followUp(ctx: FollowUpContext) {
    return this.chat(followUpPrompt(ctx), 0, 1200, true)
  }
  personality(ctx: PersonalityContext) {
    return this.chat(personalityPrompt(ctx), 0, 4000)
  }
  draftJobDescription(ctx: JdDraftContext) {
    return this.chat(jdDraftPrompt(ctx), 0.9, 4000)
  }
  screenResume(ctx: ScreenContext) {
    return this.chat(screenPrompt(ctx), 0, 3000)
  }
  sales(task: SalesTask) {
    return this.chat(salesPrompt(task), task.kind === 'call_feedback' || task.kind === 'practice_score' ? 0 : 0.6, 3000)
  }
  coding(task: CodingTask) {
    return this.chat(codingPrompt(task), task.kind === 'problems' ? 0.6 : 0.2, task.kind === 'problems' ? 9000 : 4000)
  }
  async transcribe(): Promise<LLMResult<{ text: string; confidence: number | null }>> {
    throw new LLMError('unsupported', 'Gemini is not used for speech-to-text')
  }
  async health() {
    return { ok: Boolean(this.cfg.apiKey), detail: `gemini:${this.cfg.model}` }
  }
}
