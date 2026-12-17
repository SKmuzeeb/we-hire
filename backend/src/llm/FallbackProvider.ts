import type { CodingTask } from './coding.ts'
import { LLMError, type EvaluationContext, type FollowUpContext, type JdDraftContext, type LLMProvider, type LLMResult, type PersonalityContext, type PlanContext, type SalesTask, type ScreenContext, type TurnContext } from './types.ts'

/** Errors where another provider can still answer: rate limits, outages, timeouts, malformed output. */
const HAND_OVER = new Set<LLMError['code']>(['rate_limited', 'unavailable', 'timeout', 'invalid_output'])

/**
 * Runs each call on the primary provider (Groq: fastest) and, when it is rate-limited or failing, on the backup
 * (Gemini) with the same prompt — instead of making the candidate wait for Groq's per-minute quota to reset.
 * A wrong API key or an unsupported call is not handed over. The result's modelId says which one answered.
 */
export class FallbackProvider implements LLMProvider {
  readonly id: LLMProvider['id']
  readonly chatModel: string
  readonly evalModel: string

  constructor(
    private readonly primary: LLMProvider,
    private readonly backup: LLMProvider,
  ) {
    this.id = primary.id
    this.chatModel = primary.chatModel
    this.evalModel = primary.evalModel
  }

  private async run<T>(task: string, first: () => Promise<LLMResult<T>>, second: () => Promise<LLMResult<T>>): Promise<LLMResult<T>> {
    try {
      return await first()
    } catch (err) {
      if (!(err instanceof LLMError) || !HAND_OVER.has(err.code)) throw err
      console.warn(`[llm] ${task}: ${this.primary.id} ${err.code}, using ${this.backup.id}`)
      return second()
    }
  }

  generatePlan(ctx: PlanContext) {
    return this.run('plan', () => this.primary.generatePlan(ctx), () => this.backup.generatePlan(ctx))
  }
  evaluateAnswer(ctx: EvaluationContext) {
    return this.run('evaluate', () => this.primary.evaluateAnswer(ctx), () => this.backup.evaluateAnswer(ctx))
  }
  interviewerTurn(ctx: TurnContext) {
    return this.run('turn', () => this.primary.interviewerTurn(ctx), () => this.backup.interviewerTurn(ctx))
  }
  followUp(ctx: FollowUpContext) {
    return this.run('follow-up', () => this.primary.followUp(ctx), () => this.backup.followUp(ctx))
  }
  personality(ctx: PersonalityContext) {
    return this.run('personality', () => this.primary.personality(ctx), () => this.backup.personality(ctx))
  }
  draftJobDescription(ctx: JdDraftContext) {
    return this.run('jd-draft', () => this.primary.draftJobDescription(ctx), () => this.backup.draftJobDescription(ctx))
  }
  screenResume(ctx: ScreenContext) {
    return this.run('screen', () => this.primary.screenResume(ctx), () => this.backup.screenResume(ctx))
  }
  sales(task: SalesTask) {
    return this.run('sales', () => this.primary.sales(task), () => this.backup.sales(task))
  }
  coding(task: CodingTask) {
    return this.run(`coding-${task.kind}`, () => this.primary.coding(task), () => this.backup.coding(task))
  }
  /** Speech-to-text runs on the first provider that has it (Groq Whisper); an `unsupported` primary hands it over. */
  async transcribe(audio: Buffer, mimeType: string, language: 'en' | 'hi' | 'te') {
    try {
      return await this.primary.transcribe(audio, mimeType, language)
    } catch (err) {
      if (!(err instanceof LLMError) || err.code !== 'unsupported') throw err
      return this.backup.transcribe(audio, mimeType, language)
    }
  }
  async health() {
    const [p, b] = await Promise.all([this.primary.health(), this.backup.health()])
    return { ok: p.ok || b.ok, detail: `${p.detail}; backup ${b.detail}${b.ok ? '' : ' (not ready)'}` }
  }
}
