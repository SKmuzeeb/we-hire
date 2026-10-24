import { z } from 'zod'
import type { JobDescriptionDoc } from '../db/types.ts'

export const QUESTION_PROMPT_VERSION = 'qgen@1.0.0'
export const EVAL_PROMPT_VERSION = 'eval@1.0.0'
export const RUBRIC_VERSION = 'rubric-competency@1.0.0'
export const MAX_SCORE = 4

export interface QuestionContext {
  jd: Pick<JobDescriptionDoc, 'title' | 'description' | 'requiredSkills' | 'seniority'>
  competency: string
  sequenceNumber: number
  maxQuestions: number
  /** Earlier turns. Answer excerpts are UNTRUSTED candidate input. */
  previous: { competency: string; questionText: string; answerExcerpt: string | null; nonAnswer: boolean }[]
}

export const generatedQuestionSchema = z.object({
  questionText: z.string().min(10).max(600),
  competency: z.string().min(1).max(80),
  questionPurpose: z.string().min(3).max(300),
})
export type GeneratedQuestion = z.infer<typeof generatedQuestionSchema>

export interface EvaluationContext {
  questionText: string
  competency: string
  /** Answer text with instruction-like sentences already removed. */
  answerText: string
}

export const evaluationOutputSchema = z.object({
  classification: z.enum(['answered', 'partial', 'off_topic']),
  score: z.number().int().min(0).max(MAX_SCORE),
  reasoning: z.string().min(3).max(1500),
  confidence: z.number().min(0).max(1),
  evidence: z
    .array(z.object({ quote: z.string().min(3).max(500), type: z.enum(['supporting', 'gap']) }))
    .min(1)
    .max(5),
})
export type EvaluationOutput = z.infer<typeof evaluationOutputSchema>

export interface LLMResult<T> {
  value: T
  modelId: string
}

export class LLMError extends Error {
  constructor(
    readonly code: 'timeout' | 'unavailable' | 'rate_limited' | 'unauthorized' | 'invalid_output',
    message: string,
  ) {
    super(message)
    this.name = 'LLMError'
  }
}

/** Backend-only LLM interface. Never makes hire/reject decisions. */
export interface LLMProvider {
  readonly id: 'stub' | 'groq'
  generateQuestion(ctx: QuestionContext): Promise<LLMResult<GeneratedQuestion>>
  /** Returns raw model output; callers validate it (including evidence spans) before persisting. */
  evaluateAnswer(ctx: EvaluationContext): Promise<LLMResult<unknown>>
  health(): Promise<{ ok: boolean; detail: string }>
}
