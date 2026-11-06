import { traceGeneration } from '../observability/langfuse.ts'
import type { EvaluationContext, LLMProvider, PlanContext, TurnContext } from './types.ts'

/**
 * Wraps any provider so each call is recorded in Langfuse as a generation.
 * Behaviour is unchanged: same results, same errors.
 */
export class TracedProvider implements LLMProvider {
  readonly id: LLMProvider['id']
  readonly chatModel: string
  readonly evalModel: string

  constructor(private readonly inner: LLMProvider) {
    this.id = inner.id
    this.chatModel = inner.chatModel
    this.evalModel = inner.evalModel
  }

  generatePlan(ctx: PlanContext) {
    const input = { title: ctx.jd.title, seniority: ctx.jd.seniority, skills: ctx.jd.requiredSkills, count: ctx.count }
    return traceGeneration('generate-question-plan', this.chatModel, input, () => this.inner.generatePlan(ctx))
  }

  evaluateAnswer(ctx: EvaluationContext) {
    return traceGeneration('score-answer', this.evalModel, ctx, () => this.inner.evaluateAnswer(ctx))
  }

  interviewerTurn(ctx: TurnContext) {
    return traceGeneration('interviewer-turn', this.chatModel, { kind: ctx.kind, question: ctx.question?.text, language: ctx.language }, () => this.inner.interviewerTurn(ctx))
  }

  transcribe(audio: Buffer, mimeType: string, language: 'en' | 'hi' | 'te') {
    return traceGeneration('transcribe-audio', 'whisper', { bytes: audio.length, mimeType, language }, () => this.inner.transcribe(audio, mimeType, language))
  }

  health() {
    return this.inner.health()
  }
}
