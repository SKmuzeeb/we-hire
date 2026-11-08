import { Annotation, END, START, StateGraph, type LangGraphRunnableConfig } from '@langchain/langgraph'
import type { AppContext, Principal } from '../app/context.ts'
import { badRequest, notFound } from '../app/errors.ts'
import { requireInterviewAccess } from '../auth/auth.ts'
import type { ConfiguredQuestion, FollowUpDoc, InterviewDoc } from '../db/types.ts'
import { detectInjection } from '../domain/injection.ts'
import { classifyNonAnswer } from '../domain/nonAnswer.ts'
import { FOLLOWUP_PROMPT_VERSION, followUpSchema, type FollowUpOutput } from '../llm/types.ts'
import { graphCallbacks } from '../observability/langfuse.ts'
import { JUDGING } from './ai.ts'
import { recordLlmCall } from './costs.ts'

/**
 * Live follow-up questions. After the candidate answers, before the answer is marked complete, this graph
 * decides whether to ask ONE probing question: a partial, wrong or off-topic answer gets one; a complete
 * answer or a non-answer ("I don't know", silence, gibberish) does not. The decision is stored for the
 * report (follow_ups) and the follow-up answer is scored together with the main answer.
 *
 * The candidate is only told the follow-up question, never the assessment.
 */
interface Deps {
  ctx: AppContext
  iv: Pick<InterviewDoc, 'tenantId' | 'interviewId' | 'title' | 'questions'>
  q: ConfiguredQuestion
  language: 'en' | 'hi' | 'te'
}

const last = <T>(initial: T) => Annotation<T>({ reducer: (_a, b) => b, default: () => initial })

const State = Annotation.Root({
  /** Set by whichever node decides; the graph ends as soon as it is set. */
  decision: last<FollowUpDoc | null>(null),
  /** Set when no decision can be made (provider down): no follow-up, nothing stored. */
  skipped: last(''),
  answer: last(''),
  out: last<FollowUpOutput | null>(null),
  modelId: last(''),
})
type S = typeof State.State

const deps = (config: LangGraphRunnableConfig) => config.configurable!.deps as Deps
const followUpId = (d: Deps) => `fu:${d.iv.interviewId}:${d.q.questionId}`

function doc(d: Deps, v: Pick<FollowUpDoc, 'assessment' | 'gaps' | 'question' | 'reason' | 'modelId'>): FollowUpDoc {
  return { followUpId: followUpId(d), tenantId: d.iv.tenantId, interviewId: d.iv.interviewId, questionId: d.q.questionId, promptVersion: FOLLOWUP_PROMPT_VERSION, createdAt: d.ctx.now(), ...v }
}

/** Asking twice (retry, reload) returns the first decision: one follow-up per question at most. */
async function reuseDecision(_s: S, config: LangGraphRunnableConfig): Promise<Partial<S>> {
  const d = deps(config)
  const existing = await d.ctx.cols.followUps.findOne({ tenantId: d.iv.tenantId, followUpId: followUpId(d) }, { projection: { _id: 0 } })
  return existing ? { decision: existing } : {}
}

/** The main answer only (not an earlier follow-up answer), from stored segments; non-answers get no follow-up. */
async function loadAnswer(_s: S, config: LangGraphRunnableConfig): Promise<Partial<S>> {
  const d = deps(config)
  const segs = await d.ctx.cols.segments.find({ tenantId: d.iv.tenantId, interviewId: d.iv.interviewId, questionId: d.q.questionId, kind: 'answer', excludedReason: null }, { projection: { transcript: 1 } }).sort({ seq: 1 }).toArray()
  const text = segs.map((s) => s.transcript).join(' ').trim()
  const rule = classifyNonAnswer(text, null)
  if (rule) return { decision: doc(d, { assessment: 'non_answer', gaps: [], question: null, reason: `No follow-up: ${rule.reason}`, modelId: 'rules@1' }) }
  const clean = detectInjection(text).sanitized.trim()
  if ((clean.match(/[\p{L}\p{N}]+/gu) ?? []).length < 5) return { decision: doc(d, { assessment: 'non_answer', gaps: [], question: null, reason: 'No follow-up: the answer is only a few words.', modelId: 'rules@1' }) }
  return { answer: clean.slice(0, 3000) }
}

async function judgeWithModel(s: S, config: LangGraphRunnableConfig): Promise<Partial<S>> {
  const d = deps(config)
  try {
    const r = await d.ctx.llm.followUp({ title: d.iv.title, question: { text: d.q.text, competency: d.q.competency }, answer: s.answer, language: d.language, jobSkills: [...new Set(d.iv.questions.map((x) => x.competency))] })
    await recordLlmCall(d.ctx, { tenantId: d.iv.tenantId, interviewId: d.iv.interviewId, purpose: 'follow_up', pricedModel: d.ctx.llm.chatModel }, r)
    const out = followUpSchema.safeParse(r.value)
    return out.success ? { out: out.data, modelId: r.modelId } : { skipped: 'invalid_output' }
  } catch {
    return { skipped: 'provider_error' }
  }
}

const FALLBACK: Record<'partial' | 'wrong' | 'off_topic', string> = {
  partial: 'Could you go a little deeper on that, for example with a specific situation from your own work?',
  wrong: 'Could you walk me through your reasoning on that once more, step by step?',
  off_topic: 'Let me ask that again in a different way: how would you approach the question I asked?',
}

/** The follow-up must be one neutral, short question; anything else is replaced by a fixed wording. */
function guardQuestion(s: S, config: LangGraphRunnableConfig): Partial<S> {
  const d = deps(config)
  const out = s.out!
  if (out.assessment === 'complete') return { decision: doc(d, { assessment: 'complete', gaps: [], question: null, reason: out.reason, modelId: s.modelId }) }
  const q = out.followUp?.trim() ?? ''
  const ok = q.length >= 10 && q.length <= 300 && q.includes('?') && (d.language !== 'en' || !JUDGING.test(q))
  return { decision: doc(d, { assessment: out.assessment, gaps: out.gaps, question: ok ? q : FALLBACK[out.assessment], reason: out.reason, modelId: s.modelId }) }
}

// ---- edges
const doneOr = (next: string) => (s: S) => (s.decision ? END : next)
const afterJudge = (s: S) => (s.out ? 'guardQuestion' : END)

/**
 *  START → reuseDecision → loadAnswer → judgeWithModel → guardQuestion → END
 *              │               │              └─► END (provider down: no follow-up)
 *              └───────────────┴─► END (already decided / non-answer)
 */
export const followUpGraph = new StateGraph(State)
  .addNode('reuseDecision', reuseDecision)
  .addNode('loadAnswer', loadAnswer)
  .addNode('judgeWithModel', judgeWithModel)
  .addNode('guardQuestion', guardQuestion)
  .addEdge(START, 'reuseDecision')
  .addConditionalEdges('reuseDecision', doneOr('loadAnswer'), ['loadAnswer', END])
  .addConditionalEdges('loadAnswer', doneOr('judgeWithModel'), ['judgeWithModel', END])
  .addConditionalEdges('judgeWithModel', afterJudge, ['guardQuestion', END])
  .addEdge('guardQuestion', END)
  .compile({ name: 'follow-up' })

/**
 * Called by the candidate room after an answer is saved and before it is completed. Returns only what the
 * candidate may see: whether to ask, and the question.
 */
export async function decideFollowUp(ctx: AppContext, p: Principal, interviewId: string, input: { questionId: string; language: 'en' | 'hi' | 'te' }): Promise<{ ask: boolean; say: string | null }> {
  requireInterviewAccess(p, interviewId)
  const iv = await ctx.cols.interviews.findOne({ tenantId: p.tenantId, interviewId }, { projection: { _id: 0, tenantId: 1, interviewId: 1, title: 1, questions: 1, status: 1, progress: 1 } })
  if (!iv) throw notFound('Interview')
  const q = iv.questions.find((x) => x.questionId === input.questionId)
  if (!q) throw badRequest('questionId must be a configured question of this interview')
  // An answer already completed is never re-opened (N2).
  if (iv.status !== 'in_progress' || iv.progress.find((x) => x.questionId === q.questionId)?.status === 'answered') return { ask: false, say: null }
  const d: Deps = { ctx, iv, q, language: input.language }
  const final = await followUpGraph.invoke({}, { configurable: { deps: d }, callbacks: graphCallbacks({ sessionId: interviewId, userId: iv.tenantId }), runName: `follow-up:${q.ordinal}` })
  if (!final.decision) return { ask: false, say: null }
  await ctx.cols.followUps.updateOne({ tenantId: iv.tenantId, followUpId: final.decision.followUpId }, { $setOnInsert: final.decision }, { upsert: true })
  return final.decision.question ? { ask: true, say: final.decision.question } : { ask: false, say: null }
}
