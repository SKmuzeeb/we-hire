import { z } from 'zod'
import type { JobDescriptionDoc } from '../db/types.ts'
import type { CodingTask } from './coding.ts'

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
  /** Exact provider-reported cost when available. */
  costUsd?: number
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
/** A generated plan: the caller checks it has exactly the number of questions asked for (1–30). */
export const planSchema = z.object({ questions: z.array(planQuestionSchema).min(1).max(30) })
export type PlanQuestion = z.infer<typeof planQuestionSchema>

export interface PlanContext {
  jd: Pick<JobDescriptionDoc, 'title' | 'description' | 'requiredSkills' | 'seniority'>
  count: number
  /** Questions already in the list (when adding more or regenerating): never repeat or rephrase them. */
  avoid?: string[]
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

// ---- live follow-up (LangGraph: assess each answer, ask a targeted follow-up only when needed) ----
export const FOLLOWUP_PROMPT_VERSION = 'follow-up@2.1.0'
export interface FollowUpContext {
  title: string
  /** keyPoints are server-only: they let the model find what is missing, and must never be revealed. */
  question: { text: string; competency: string; keyPoints: string[] }
  /** The conversation on this question so far, oldest first. Candidate text is injection-stripped and untrusted. */
  transcript: { role: 'interviewer' | 'candidate'; text: string }[]
  /** 0 when judging the main answer; 1, 2 when judging an answer to a follow-up. */
  round: number
  language: 'en' | 'hi' | 'te'
  jobSkills: string[]
}
export const followUpSchema = z.object({
  assessment: z.enum(['complete', 'partial', 'wrong', 'off_topic']),
  /** Compared with the previous answers on this question (always "first" in round 0). */
  progress: z.enum(['first', 'improved', 'no_change']).catch('first'),
  // Models sometimes list more than asked for; keep the first four rather than dropping the follow-up.
  gaps: z.array(z.string().min(1).max(200)).max(12).transform((g) => g.slice(0, 4)),
  followUp: z.string().max(400).nullable(),
  reason: z.string().min(1).max(400),
})
export type FollowUpOutput = z.infer<typeof followUpSchema>

// ---- personality and work-style report (after scoring; observations, never part of the score) ----
export const PERSONALITY_PROMPT_VERSION = 'personality@1.0.0'
export interface PersonalityContext {
  title: string
  /** Injection-stripped, untrusted. A follow-up is the interviewer's one probing question and its answer. */
  answers: { ordinal: number; question: string; answer: string; followUps: { question: string; answer: string }[] }[]
}
const traitLevel = z.enum(['high', 'moderate', 'low', 'not_enough_evidence'])
const honestyLevel = z.enum(['high', 'moderate', 'low', 'unclear'])
const shortList = (max: number) => z.array(z.string().min(1).max(300)).max(12).transform((x) => x.slice(0, max))
export const personalitySchema = z.object({
  traits: z
    .array(
      // Models sometimes label the trait "name"; accept either.
      z.preprocess(
        (t) => (t && typeof t === 'object' && !('trait' in t) && 'name' in t ? { ...t, trait: (t as { name: unknown }).name } : t),
        z.object({ trait: z.enum(['communication', 'structured_thinking', 'ownership', 'collaboration', 'adaptability', 'confidence']), level: traitLevel, summary: z.string().min(1).max(400), evidence: shortList(3) }),
      ),
    )
    .min(1)
    .max(6),
  workStyle: z.string().min(1).max(800),
  strengths: shortList(4),
  watchouts: shortList(4),
  honesty: z.object({ candor: honestyLevel, reasons: shortList(4) }),
})
export type PersonalityOutput = z.infer<typeof personalitySchema>

// ---- job description draft (recruiter presses "Generate"; every press must read differently) ----
export const JD_DRAFT_PROMPT_VERSION = 'jd-draft@1.0.0'
export interface JdDraftContext {
  title: string
  seniority: JobDescriptionDoc['seniority']
  requiredSkills: string[]
  /** Openings of drafts already shown for this form, so a retry does not repeat them. */
  avoid: string[]
  /** Which angle to take this time (rotates on every retry). */
  angle: string
}
export const jdDraftSchema = z.object({ description: z.string().min(200).max(8000) })

// ---- resume screening ----
export const SCREEN_PROMPT_VERSION = 'screen@1.0.0'
export interface ScreenContext {
  /** null = general ATS review with no job to compare against. */
  jd: Pick<JobDescriptionDoc, 'title' | 'description' | 'requiredSkills' | 'seniority'> | null
  /** Resume text with instruction-like sentences removed. Untrusted. */
  resumeText: string
  matchedSkills: string[]
  missingSkills: string[]
}
export const screenOutputSchema = z.object({
  /** 0–100 fit to the job; null when there is no job. */
  fitScore: z.number().int().min(0).max(100).nullable(),
  summary: z.string().min(3).max(800),
  strengths: z.array(z.string().min(2).max(240)).max(5),
  gaps: z.array(z.string().min(2).max(240)).max(5),
  /** Concrete edits that would make the resume read better to an ATS and a recruiter. */
  improvements: z.array(z.string().min(2).max(240)).max(5),
  yearsOfExperience: z.number().min(0).max(60).nullable(),
})
export type ScreenOutput = z.infer<typeof screenOutputSchema>

/** B2B sales room (product admin only): AI phone calls to companies, proposals and pitch practice. */
export const SALES_PROMPT_VERSION = 'sales@1.0.0'
export interface SalesProspectBrief {
  company: string
  contactName: string | null
  /** The product admin's own notes: who they are, what they need, how to open the call. */
  brief: string
  region: 'india' | 'global'
}
export type SalesLine = { role: 'agent' | 'prospect'; text: string }
export type PracticeLine = { role: 'me' | 'buyer'; text: string }
export type SalesTask =
  | { kind: 'call_turn'; prospect: SalesProspectBrief; transcript: SalesLine[]; turnsLeft: number }
  | { kind: 'call_feedback'; prospect: SalesProspectBrief; transcript: SalesLine[] }
  | { kind: 'proposal'; prospect: SalesProspectBrief; lastCall: string | null; avoid: string[] }
  | { kind: 'practice_turn'; scenario: string; transcript: PracticeLine[] }
  | { kind: 'practice_score'; scenario: string; transcript: PracticeLine[] }

export const callTurnSchema = z.object({ say: z.string().trim().min(1).max(700), end: z.boolean() })
export const callFeedbackSchema = z.object({
  summary: z.string().trim().min(1).max(800),
  interest: z.enum(['hot', 'warm', 'cold', 'not_reached']),
  theySaid: z.array(z.string().max(300)).max(8),
  objections: z.array(z.string().max(300)).max(6),
  improvements: z.array(z.string().max(300)).max(6),
  nextStep: z.string().trim().max(300),
})
export const proposalSchema = z.object({ subject: z.string().trim().min(5).max(150), body: z.string().trim().min(200).max(6000) })
export const practiceTurnSchema = z.object({ reply: z.string().trim().min(1).max(900), end: z.boolean() })
export const practiceScoreSchema = z.object({
  score: z.number().int().min(0).max(100),
  verdict: z.enum(['convinced', 'interested', 'unconvinced']),
  summary: z.string().trim().min(1).max(800),
  strengths: z.array(z.string().max(300)).max(5),
  improvements: z.array(z.string().max(300)).max(5),
  betterLines: z.array(z.string().max(400)).max(4),
})
export type CallFeedback = z.infer<typeof callFeedbackSchema>
export type PracticeScore = z.infer<typeof practiceScoreSchema>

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
  readonly id: 'stub' | 'groq' | 'gemini' | 'openrouter'
  readonly chatModel: string
  readonly evalModel: string
  generatePlan(ctx: PlanContext): Promise<LLMResult<unknown>>
  /** Raw model output; the caller validates it (schema + verbatim evidence) before persisting. */
  evaluateAnswer(ctx: EvaluationContext): Promise<LLMResult<unknown>>
  interviewerTurn(ctx: TurnContext): Promise<LLMResult<unknown>>
  /** Judges one answer as complete / partial / wrong / off-topic and proposes one follow-up question. Raw JSON. */
  followUp(ctx: FollowUpContext): Promise<LLMResult<unknown>>
  /** Personality / work-style observations and candor from all answers. Raw JSON; quotes are checked by the caller. */
  personality(ctx: PersonalityContext): Promise<LLMResult<unknown>>
  /** `confidence` (0–1, null if unknown) feeds the "unintelligible" rule (G6). */
  transcribe(audio: Buffer, mimeType: string, language: 'en' | 'hi' | 'te'): Promise<LLMResult<{ text: string; confidence: number | null }>>
  draftJobDescription(ctx: JdDraftContext): Promise<LLMResult<unknown>>
  /** A shortlist aid only: fit, strengths and gaps. People decide who moves forward. */
  screenResume(ctx: ScreenContext): Promise<LLMResult<unknown>>
  /** B2B sales room: call turns, call feedback, proposal drafts, pitch practice. Raw JSON; the caller validates it. */
  sales(task: SalesTask): Promise<LLMResult<unknown>>
  /** Technical coding round: write DSA problems for a job, or review the candidate's final code. Raw JSON. */
  coding(task: CodingTask): Promise<LLMResult<unknown>>
  health(): Promise<{ ok: boolean; detail: string }>
}

/** Rough token estimate (≈4 chars/token) used for the stub and for load-run cost projections. */
export const estimateTokens = (text: string) => Math.ceil(text.length / 4)
