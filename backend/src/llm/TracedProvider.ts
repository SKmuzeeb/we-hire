import { traceGeneration } from '../observability/langfuse.ts'
import type { CodingTask } from './coding.ts'
import type { EvaluationContext, FollowUpContext, JdDraftContext, LLMProvider, PersonalityContext, PlanContext, SalesTask, ScreenContext, TurnContext } from './types.ts'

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

  followUp(ctx: FollowUpContext) {
    // Answers are candidate data: only the question, the round and the conversation length go to Langfuse.
    return traceGeneration('follow-up-decision', this.evalModel, { question: ctx.question.text, round: ctx.round, turns: ctx.transcript.length, language: ctx.language }, () => this.inner.followUp(ctx))
  }

  personality(ctx: PersonalityContext) {
    // Candidate answers stay out of Langfuse: only how many answers and follow-ups were assessed.
    return traceGeneration('personality-report', this.evalModel, { title: ctx.title, answers: ctx.answers.length, followUps: ctx.answers.reduce((n, a) => n + a.followUps.length, 0) }, () => this.inner.personality(ctx))
  }

  draftJobDescription(ctx: JdDraftContext) {
    return traceGeneration('draft-job-description', this.inner.chatModel, { title: ctx.title, seniority: ctx.seniority, skills: ctx.requiredSkills, angle: ctx.angle }, () => this.inner.draftJobDescription(ctx))
  }

  screenResume(ctx: ScreenContext) {
    // Resume text is personal data: only the job and the skill match go to Langfuse.
    return traceGeneration('screen-resume', this.evalModel, { job: ctx.jd?.title ?? null, matched: ctx.matchedSkills, missing: ctx.missingSkills, chars: ctx.resumeText.length }, () => this.inner.screenResume(ctx))
  }

  sales(task: SalesTask) {
    // Business contacts' words stay out of Langfuse: only the task and conversation length.
    const size = 'transcript' in task ? task.transcript.length : 0
    return traceGeneration(`sales-${task.kind.replace('_', '-')}`, task.kind === 'call_feedback' || task.kind === 'practice_score' ? this.evalModel : this.chatModel, { kind: task.kind, lines: size }, () => this.inner.sales(task))
  }

  coding(task: CodingTask) {
    // Candidate code stays out of Langfuse: only the job and the counts.
    const input = task.kind === 'problems' ? { kind: task.kind, title: task.title, count: task.count, tests: task.testsPerProblem } : { kind: task.kind, problems: task.work.length }
    return traceGeneration(`coding-${task.kind}`, this.evalModel, input, () => this.inner.coding(task))
  }

  transcribe(audio: Buffer, mimeType: string, language: 'en' | 'hi' | 'te') {
    return traceGeneration('transcribe-audio', 'whisper', { bytes: audio.length, mimeType, language }, () => this.inner.transcribe(audio, mimeType, language))
  }

  health() {
    return this.inner.health()
  }
}
