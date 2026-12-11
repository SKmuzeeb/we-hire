import { Annotation, END, START, StateGraph, type LangGraphRunnableConfig } from '@langchain/langgraph'
import type { AppContext } from '../app/context.ts'
import type { AnswerLabel, ConfiguredQuestion, EvaluationDoc, EvidenceRef, InterviewDoc, QuestionProgress } from '../db/types.ts'
import { normalizeText, sha256 } from '../domain/ids.ts'
import { detectInjection } from '../domain/injection.ts'
import { classifyNonAnswer } from '../domain/nonAnswer.ts'
import { EVAL_PROMPT_VERSION, MAX_SCORE, RUBRIC_VERSION, type EvaluationOutput } from '../llm/types.ts'
import { graphCallbacks } from '../observability/langfuse.ts'
import { recordLlmCall } from './costs.ts'

export interface QuestionVerdict extends Omit<EvaluationDoc, 'evaluationId' | 'tenantId' | 'interviewId' | 'createdAt' | 'modelId'> {
  modelId: string
}

/** Everything the nodes need that is not state: services and the question being scored. */
interface Deps {
  ctx: AppContext
  iv: Pick<InterviewDoc, 'tenantId' | 'interviewId'>
  q: ConfiguredQuestion
  progress: QuestionProgress | undefined
  merged: { text: string; segmentIds: string[]; language: EvaluationDoc['language']; asrConfidence: number | null }
  record: boolean
  validate: (raw: unknown, answer: string) => { ok: true; value: EvaluationOutput } | { ok: false; reason: string }
  locate: (text: string, quote: string) => { start: number; end: number } | null
}

const last = <T>(initial: T) => Annotation<T>({ reducer: (_a, b) => b, default: () => initial })

const State = Annotation.Root({
  /** Set by whichever node decides the outcome; the graph ends as soon as it is set. */
  verdict: last<QuestionVerdict | null>(null),
  sanitized: last(''),
  flags: last<'prompt_injection'[]>([]),
  integrityEvidence: last<EvidenceRef[]>([]),
  cacheKey: last(''),
  modelId: last(''),
  attempts: last(0),
  out: last<EvaluationOutput | null>(null),
  failure: last(''),
})
type S = typeof State.State

const deps = (config: LangGraphRunnableConfig) => config.configurable!.deps as Deps

function base(d: Deps) {
  return { questionId: d.q.questionId, competency: d.q.competency, weight: d.q.weight, maxScore: MAX_SCORE, language: d.merged.language, segmentIds: d.merged.segmentIds, rubricVersion: RUBRIC_VERSION, promptVersion: EVAL_PROMPT_VERSION }
}

function nonScored(d: Deps, label: AnswerLabel, reasoning: string, status: EvaluationDoc['status'], evidence: EvidenceRef[] = [], flags: 'prompt_injection'[] = []): QuestionVerdict {
  return {
    ...base(d),
    label,
    score: null,
    reasoning,
    confidence: null,
    evidence,
    integrityFlags: flags,
    cacheKey: sha256(`${label}|${d.q.questionId}|${normalizeText(d.merged.text)}|${RUBRIC_VERSION}`),
    modelId: 'rules@2',
    status,
  }
}

// ---- nodes (one step each, in the fixed scoring order)

/** 1. Never asked / unheard → not_asked (excluded, not a non-answer, not wrong). */
function checkAsked(_s: S, config: LangGraphRunnableConfig): Partial<S> {
  const d = deps(config)
  const asked = d.progress && d.progress.status !== 'not_asked' && d.progress.status !== 'unheard'
  if (!asked && d.merged.text === '') return { verdict: nonScored(d, 'not_asked', d.progress?.status === 'unheard' ? 'Question audio never finished playing; not counted.' : 'Question was not asked.', 'excluded') }
  return {}
}

/** 2. Rules: silence / dont_know / filler / unintelligible. Score null, the model is never called (N4). */
function applyNonAnswerRules(_s: S, config: LangGraphRunnableConfig): Partial<S> {
  const d = deps(config)
  const rule = classifyNonAnswer(d.merged.text, d.merged.asrConfidence)
  if (rule) return { verdict: nonScored(d, rule.classification, rule.reason, 'non_answer', [{ text: rule.reason, type: 'non_answer', start: -1, end: -1 }]) }
  return {}
}

/** 3. Instruction sentences are flagged and removed BEFORE scoring (N6). */
function removeInjection(_s: S, config: LangGraphRunnableConfig): Partial<S> {
  const d = deps(config)
  const injection = detectInjection(d.merged.text)
  const flags: 'prompt_injection'[] = injection.flagged ? ['prompt_injection'] : []
  const integrityEvidence: EvidenceRef[] = injection.removed.map((s) => ({ text: s, type: 'integrity', ...(d.locate(d.merged.text, s) ?? { start: -1, end: -1 }) }))
  if (!injection.sanitized.trim()) return { flags, integrityEvidence, verdict: nonScored(d, 'needs_human_review', 'The answer contained only instructions addressed to the evaluator; nothing to score.', 'needs_human_review', integrityEvidence, flags) }
  return { sanitized: injection.sanitized, flags, integrityEvidence }
}

/** 4. Repeatability (N5): same sanitized text + question + rubric + prompt + model ⇒ stored result reused. */
async function reuseStoredScore(s: S, config: LangGraphRunnableConfig): Promise<Partial<S>> {
  const { ctx, iv, q, merged } = deps(config)
  const modelId = ctx.llm.id === 'stub' ? 'stub-deterministic@2' : `groq:${ctx.llm.evalModel}`
  const cacheKey = sha256([normalizeText(s.sanitized), q.questionId, q.text, q.keyPoints.join('|'), RUBRIC_VERSION, EVAL_PROMPT_VERSION, modelId].join('␟'))
  const cached = await ctx.cols.evaluations.findOne({ tenantId: iv.tenantId, cacheKey }, { projection: { _id: 0 } })
  if (cached) return { modelId, cacheKey, verdict: { ...cached, segmentIds: merged.segmentIds, integrityFlags: s.flags, evidence: [...cached.evidence.filter((e) => e.type !== 'integrity'), ...s.integrityEvidence] } }
  return { modelId, cacheKey }
}

/** 5. One model call (temperature 0) + schema and verbatim-evidence checks. */
async function scoreWithModel(s: S, config: LangGraphRunnableConfig): Promise<Partial<S>> {
  const { ctx, iv, q, record, validate } = deps(config)
  try {
    const r = await ctx.llm.evaluateAnswer({ questionText: q.text, competency: q.competency, answerType: q.answerType, keyPoints: q.keyPoints, answerText: s.sanitized })
    if (record) await recordLlmCall(ctx, { tenantId: iv.tenantId, interviewId: iv.interviewId, purpose: 'evaluation', pricedModel: ctx.llm.evalModel }, r)
    const v = validate(r.value, s.sanitized)
    return v.ok ? { attempts: s.attempts + 1, out: v.value, modelId: r.modelId } : { attempts: s.attempts + 1, failure: v.reason, modelId: r.modelId }
  } catch (err) {
    return { attempts: s.attempts + 1, failure: err instanceof Error ? err.name : 'model error' }
  }
}

function acceptScore(s: S, config: LangGraphRunnableConfig): Partial<S> {
  const d = deps(config)
  const out = s.out!
  return {
    verdict: {
      ...base(d),
      label: out.label,
      score: out.score,
      reasoning: out.reasoning,
      confidence: out.confidence,
      evidence: [...out.evidence.map((e) => ({ text: e.quote, type: e.type, ...(d.locate(d.merged.text, e.quote) ?? { start: -1, end: -1 }) })), ...s.integrityEvidence],
      integrityFlags: s.flags,
      cacheKey: s.cacheKey,
      modelId: s.modelId,
      status: 'scored',
    },
  }
}

/** Two failed attempts: a human must assess this answer. */
function sendToHuman(s: S, config: LangGraphRunnableConfig): Partial<S> {
  const d = deps(config)
  const v = nonScored(d, 'needs_human_review', `Automatic scoring unavailable (${s.failure}). A human must assess this answer.`, 'needs_human_review', s.integrityEvidence, s.flags)
  return { verdict: { ...v, cacheKey: `${s.cacheKey}:failed`, modelId: s.modelId } }
}

// ---- edges
const doneOr = (next: string) => (s: S) => (s.verdict ? END : next)
const afterScore = (s: S) => (s.out ? 'acceptScore' : s.attempts < 2 ? 'scoreWithModel' : 'sendToHuman')

/**
 *  START → checkAsked → applyNonAnswerRules → removeInjection → reuseStoredScore → scoreWithModel ⟲ (one retry)
 *            │                │                    │                 │                 ├─► acceptScore ─► END
 *            └────────────────┴────────────────────┴─────────────────┴─► END           └─► sendToHuman ─► END
 */
export const evaluationGraph = new StateGraph(State)
  .addNode('checkAsked', checkAsked)
  .addNode('applyNonAnswerRules', applyNonAnswerRules)
  .addNode('removeInjection', removeInjection)
  .addNode('reuseStoredScore', reuseStoredScore)
  .addNode('scoreWithModel', scoreWithModel)
  .addNode('acceptScore', acceptScore)
  .addNode('sendToHuman', sendToHuman)
  .addEdge(START, 'checkAsked')
  .addConditionalEdges('checkAsked', doneOr('applyNonAnswerRules'), ['applyNonAnswerRules', END])
  .addConditionalEdges('applyNonAnswerRules', doneOr('removeInjection'), ['removeInjection', END])
  .addConditionalEdges('removeInjection', doneOr('reuseStoredScore'), ['reuseStoredScore', END])
  .addConditionalEdges('reuseStoredScore', doneOr('scoreWithModel'), ['scoreWithModel', END])
  .addConditionalEdges('scoreWithModel', afterScore, ['acceptScore', 'scoreWithModel', 'sendToHuman'])
  .addEdge('acceptScore', END)
  .addEdge('sendToHuman', END)
  .compile({ name: 'score-question' })

/** Run the scoring graph for one question. Each node shows up as a span in Langfuse when tracing is on. */
export async function runEvaluationGraph(d: Deps): Promise<QuestionVerdict> {
  const final = await evaluationGraph.invoke({}, { configurable: { deps: d }, callbacks: graphCallbacks({ sessionId: d.iv.interviewId, userId: d.iv.tenantId }), runName: `score-question:${d.q.ordinal}` })
  if (!final.verdict) throw new Error('scoring graph ended without a verdict')
  return final.verdict
}
