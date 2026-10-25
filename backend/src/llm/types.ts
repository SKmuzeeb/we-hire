import { z } from 'zod'
import type { JobDescriptionDoc } from '../db/types.ts'

export const PLAN_PROMPT_VERSION = 'plan@3.0.0'
export const EVAL_PROMPT_VERSION = 'eval@3.1.0'
export const TURN_PROMPT_VERSION = 'turn@3.1.0'
export const RUBRIC_VERSION = 'rubric-keypoints@3.0.0'
/** 3.1: gibberish is a non-answer ("no real answer"); ASR confidence is length-weighted. */
export const SCORING_POLICY_VERSION = 'scoring@3.1.0'
/** Every question is scored 0–5. */
export const MAX_SCORE = 5

export interface Usage {
  inputTokens: number
  outputTokens: number
  audioSeconds: number
  /** True when token counts are estimated locally (stub) rather than reported by the provider. */
  estimated: boolean
}

export interface LLMResult<T> {
  value: T
  modelId: string
  usage: Usage
  latencyMs: number
}

// ---- question plan (configured questions, generated once at scheduling) ----
export const planQuestionSchema = z.object({
  text: z.string().min(10).max(600),
  competency: z.string().min(1).max(80),
  weight: z.number().int().min(1).max(3),
  answerType: z.enum(['open', 'closed']),
  keyPoints: z.array(z.string().min(2).max(60)).min(2).max(5),
})
export const planSchema = z.object({ questions: z.array(planQuestionSchema).min(8).max(10) })
export type PlanQuestion = z.infer<typeof planQuestionSchema>

export interface PlanContext {
  jd: Pick<JobDescriptionDoc, 'title' | 'description' | 'requiredSkills' | 'seniority'>
  count: number
}

// ---- evaluation ----
export interface EvaluationContext {
  questionText: string
  competency: string
  answerType: 'open' | 'closed'
  keyPoints: string[]
  /** Merged answer text with instruction-like sentences removed. Untrusted. */
  answerText: string
}

export const evaluationOutputSchema = z.object({
  label: z.enum(['answered', 'partial', 'off_topic']),
  score: z.number().int().min(0).max(MAX_SCORE),
  reasoning: z.string().min(3).max(1500),
  confidence: z.number().min(0).max(1),
  evidence: z.array(z.object({ quote: z.string().min(2).max(500), type: z.enum(['supporting', 'gap']) })).min(1).max(5),
})
export type EvaluationOutput = z.infer<typeof evaluationOutputSchema>

// ---- interviewer turn ----
export interface TurnContext {
  kind: 'greeting' | 'present_question' | 'acknowledge' | 'closing'
  title: string
  questionCount: number
  question?: { questionId: string; ordinal: number; text: string }
  language: 'en' | 'hi' | 'te'
  resumed: boolean
  /**
   * The candidate's previous answer (loaded on the server, injection-stripped,
   * untrusted). The interviewer reacts to it and links the next question to it;
   * a non-answer gets a reassuring "no worries, let's continue".
   */
  previous?: {
    questionText: string
    answer: string
    /** True for non-answers, gibberish and very short answers: the interviewer says `lead` and does not comment. */
    nonAnswer: boolean
    /** The fixed line used instead of a reaction, e.g. "No worries, let's continue with the next one." */
    lead?: string
  }
  /** Job context so phrasing stays on the role. */
  jobSkills?: string[]
}
/** `reaction` (optional) is the one-sentence response to the previous answer; `say` is the question itself. */
export const turnOutputSchema = z.object({ reaction: z.string().max(400).optional(), say: z.string().min(1).max(800), questionId: z.string().nullable() })
export type TurnOutput = z.infer<typeof turnOutputSchema>

export class LLMError extends Error {
  constructor(
    readonly code: 'timeout' | 'unavailable' | 'rate_limited' | 'unauthorized' | 'invalid_output' | 'unsupported',
    message: string,
  ) {
    super(message)
    this.name = 'LLMError'
  }
}

/** Backend-only LLM interface. It phrases, plans and scores; it never makes a hire/reject decision. */
export interface LLMProvider {
  readonly id: 'stub' | 'groq'
  readonly chatModel: string
  readonly evalModel: string
  generatePlan(ctx: PlanContext): Promise<LLMResult<unknown>>
  /** Raw model output; the caller validates it (schema + verbatim evidence) before persisting. */
  evaluateAnswer(ctx: EvaluationContext): Promise<LLMResult<unknown>>
  interviewerTurn(ctx: TurnContext): Promise<LLMResult<unknown>>
  /** `confidence` (0–1, null if unknown) feeds the "unintelligible" rule (G6). */
  transcribe(audio: Buffer, mimeType: string, language: 'en' | 'hi' | 'te'): Promise<LLMResult<{ text: string; confidence: number | null }>>
  health(): Promise<{ ok: boolean; detail: string }>
}

/** Rough token estimate (≈4 chars/token) used for the stub and for load-run cost projections. */
export const estimateTokens = (text: string) => Math.ceil(text.length / 4)
