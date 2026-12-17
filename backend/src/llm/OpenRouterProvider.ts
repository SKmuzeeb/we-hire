import { codingPrompt, type CodingTask } from './coding.ts'
import { evaluationPrompt, followUpPrompt, jdDraftPrompt, personalityPrompt, planPrompt, screenPrompt, turnPrompt, type ChatMessage } from './prompts.ts'
import { salesPrompt } from './salesPrompts.ts'
import { LLMError, type EvaluationContext, type FollowUpContext, type JdDraftContext, type LLMProvider, type LLMResult, type PersonalityContext, type PlanContext, type SalesTask, type ScreenContext, type TurnContext, type Usage } from './types.ts'

export interface OpenRouterConfig {
  apiKey: string
  appUrl: string
  fastModel: string
  smartModel: string
  timeoutMs: number
  fetchImpl?: typeof fetch
}

type OpenRouterResponse = {
  model?: string
  choices?: { message?: { content?: unknown } }[]
  usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number }
}

/** OpenRouter's OpenAI-compatible API. Candidate text and the API key are never logged. */
export class OpenRouterProvider implements LLMProvider {
  readonly id = 'openrouter' as const
  readonly chatModel: string
  readonly evalModel: string
  private readonly fetch: typeof fetch

  constructor(private readonly cfg: OpenRouterConfig) {
    this.fetch = cfg.fetchImpl ?? fetch
    this.chatModel = cfg.fastModel
    this.evalModel = cfg.smartModel
  }

  private async chat(model: string, messages: ChatMessage[], temperature: number, maxTokens = 2000): Promise<LLMResult<unknown>> {
    const started = performance.now()
    let response: Response
    try {
      response = await this.fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.cfg.apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': this.cfg.appUrl,
          'X-Title': 'HIRENZO by Hire Target',
        },
        body: JSON.stringify({
          model,
          messages,
          temperature,
          max_tokens: maxTokens,
          response_format: { type: 'json_object' },
          usage: { include: true },
        }),
        signal: AbortSignal.timeout(this.cfg.timeoutMs),
      })
    } catch (error) {
      throw new LLMError((error as Error).name === 'TimeoutError' ? 'timeout' : 'unavailable', 'OpenRouter request failed')
    }

    if (response.status === 401 || response.status === 403) throw new LLMError('unauthorized', `OpenRouter rejected the API key (${response.status})`)
    // 402 = prepaid credit used up: hand over to Groq instead of failing the call.
    if (response.status === 402) throw new LLMError('unavailable', 'OpenRouter credit exhausted (402)')
    if (response.status === 429) throw new LLMError('rate_limited', 'OpenRouter responded 429')
    if (response.status >= 500) throw new LLMError('unavailable', `OpenRouter responded ${response.status}`)
    if (!response.ok) throw new LLMError('invalid_output', `OpenRouter responded ${response.status}`)

    let data: OpenRouterResponse
    try {
      data = (await response.json()) as OpenRouterResponse
    } catch {
      throw new LLMError('invalid_output', 'OpenRouter returned an invalid response')
    }
    const content = data.choices?.[0]?.message?.content
    if (typeof content !== 'string' || !content.trim()) throw new LLMError('invalid_output', 'OpenRouter returned an empty message')

    let value: unknown
    try {
      value = JSON.parse(content)
    } catch {
      throw new LLMError('invalid_output', 'OpenRouter returned invalid JSON')
    }

    const inputTokens = data.usage?.prompt_tokens
    const outputTokens = data.usage?.completion_tokens
    const reportedCost = data.usage?.cost
    const hasReportedTokens = typeof inputTokens === 'number' && Number.isFinite(inputTokens) && inputTokens >= 0
      && typeof outputTokens === 'number' && Number.isFinite(outputTokens) && outputTokens >= 0
    const hasReportedCost = typeof reportedCost === 'number' && Number.isFinite(reportedCost) && reportedCost >= 0
    const usage: Usage = {
      inputTokens: hasReportedTokens ? inputTokens : 0,
      outputTokens: hasReportedTokens ? outputTokens : 0,
      audioSeconds: 0,
      estimated: !hasReportedTokens && !hasReportedCost,
      ...(hasReportedCost ? { costUsd: reportedCost } : {}),
    }
    return {
      value,
      modelId: `openrouter:${data.model ?? model}`,
      usage,
      latencyMs: Math.round(performance.now() - started),
    }
  }

  generatePlan(ctx: PlanContext) {
    return this.chat(this.cfg.smartModel, planPrompt(ctx), 0.3, 6000)
  }
  evaluateAnswer(ctx: EvaluationContext) {
    return this.chat(this.cfg.smartModel, evaluationPrompt(ctx), 0)
  }
  interviewerTurn(ctx: TurnContext) {
    return this.chat(this.cfg.fastModel, turnPrompt(ctx), 0.3, 1000)
  }
  followUp(ctx: FollowUpContext) {
    return this.chat(this.cfg.fastModel, followUpPrompt(ctx), 0, 1200)
  }
  personality(ctx: PersonalityContext) {
    return this.chat(this.cfg.smartModel, personalityPrompt(ctx), 0, 4000)
  }
  draftJobDescription(ctx: JdDraftContext) {
    return this.chat(this.cfg.smartModel, jdDraftPrompt(ctx), 0.9, 4000)
  }
  screenResume(ctx: ScreenContext) {
    return this.chat(this.cfg.smartModel, screenPrompt(ctx), 0, 3000)
  }
  sales(task: SalesTask) {
    const fast = task.kind === 'call_turn' || task.kind === 'practice_turn' || task.kind === 'proposal'
    return this.chat(fast ? this.cfg.fastModel : this.cfg.smartModel, salesPrompt(task), fast ? 0.6 : 0, fast ? 1500 : 3000)
  }
  coding(task: CodingTask) {
    return this.chat(this.cfg.smartModel, codingPrompt(task), task.kind === 'problems' ? 0.6 : 0.2, task.kind === 'problems' ? 9000 : 4000)
  }
  async transcribe(): Promise<LLMResult<{ text: string; confidence: number | null }>> {
    throw new LLMError('unsupported', 'OpenRouter is not used for speech-to-text')
  }
  async health() {
    return { ok: Boolean(this.cfg.apiKey), detail: `openrouter:${this.cfg.fastModel}, ${this.cfg.smartModel}` }
  }
}
