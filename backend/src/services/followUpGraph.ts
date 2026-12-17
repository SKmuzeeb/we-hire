import { Annotation, END, START, StateGraph, type LangGraphRunnableConfig } from '@langchain/langgraph'
import { MongoDBSaver } from '@langchain/langgraph-checkpoint-mongodb'
import type { MongoClient } from 'mongodb'
import type { AppContext, Principal } from '../app/context.ts'
import { badRequest, notFound } from '../app/errors.ts'
import { requireInterviewAccess } from '../auth/auth.ts'
import type { ConfiguredQuestion, FollowUpDoc, FollowUpRound, InterviewDoc } from '../db/types.ts'
import { detectInjection } from '../domain/injection.ts'
import { classifyNonAnswer } from '../domain/nonAnswer.ts'
import { FOLLOWUP_PROMPT_VERSION, followUpSchema, type FollowUpContext, type FollowUpOutput } from '../llm/types.ts'
import { graphCallbacks } from '../observability/langfuse.ts'
import { JUDGING } from './ai.ts'
import { recordLlmCall } from './costs.ts'

/**
 * Live follow-up questions as a stateful LangGraph conversation, one thread per interview question
 * (thread id fu:<interviewId>:<questionId>, state checkpointed in MongoDB). Each time the candidate finishes
 * an answer — the main answer or an answer to a follow-up — the room calls this graph:
 *
 *   START → collectAnswer ─┬─► END                          (already finished / repeat the pending question)
 *                          └─► screenAnswer ─┬─► END        (non-answer: "I don't know", silence → finish)
 *                                            └─► assessAnswer ─┬─► END   (AI unavailable: no follow-up)
 *                                                              ├─► finish       complete · no progress · limit reached
 *                                                              └─► askFollowUp  partial · wrong · off-topic
 *
 * The assessment sees the question's key points (server-only) and the whole conversation on the question, so
 * a follow-up targets what is actually missing and is asked only when it is needed: at most two per question,
 * and never again after a follow-up answer that shows no progress. The candidate only ever hears the question.
 */
export const MAX_FOLLOW_UPS = 2

interface Deps {
  ctx: AppContext
  iv: Pick<InterviewDoc, 'tenantId' | 'interviewId' | 'title' | 'questions'>
  q: ConfiguredQuestion
  language: 'en' | 'hi' | 'te'
}

const last = <T>(initial: T) => Annotation<T>({ reducer: (_a, b) => b, default: () => initial })

const State = Annotation.Root({
  // ---- kept across calls (the checkpointed conversation on this question)
  /** Every assessed answer, in order; appended to. */
  rounds: Annotation<FollowUpRound[]>({ reducer: (a, b) => [...a, ...b], default: () => [] }),
  /** Follow-up questions asked so far. */
  asked: last<string[]>([]),
  /** Answer segments up to this seq have been read. */
  consumedSeq: last(0),
  /** Highest segment seen in the current attempt; committed only after assessment succeeds. */
  latestSeq: last(0),
  /** The conversation on this question is over: no more follow-ups. */
  done: last(false),
  // ---- per call (reset by the input of every invocation)
  latest: last(''),
  out: last<FollowUpOutput | null>(null),
  modelId: last(''),
  failed: last(false),
  /** The follow-up to ask now, if any. */
  ask: last<string | null>(null),
})
type S = typeof State.State

/**
 * Services for the running call, looked up by thread id. They are deliberately NOT put in the run config:
 * the checkpointer saves the config with each checkpoint, and only the conversation state belongs there.
 */
const running = new Map<string, Deps>()
const deps = (config: LangGraphRunnableConfig) => running.get(config.configurable!.thread_id as string)!
const threadId = (interviewId: string, questionId: string) => `fu:${interviewId}:${questionId}`
/** Content words (4+ letters), roughly stemmed, for comparing answers and questions. */
const contentWords = (text: string) => (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length >= 4).map((w) => w.replace(/ies$/, 'y').replace(/(ing|ed|es|s)$/, ''))
/** Share of the latest answer's content words that were not said before on this question. */
export function novelty(latest: string, earlier: string[]) {
  const seen = new Set(earlier.flatMap(contentWords))
  const w = contentWords(latest)
  return w.length ? w.filter((x) => !seen.has(x)).length / w.length : 0
}
/**
 * A follow-up gives a key point away when it contains all of that key point's words (apart from words the
 * question itself already uses), in any order: "use an idempotency key", "return the same response".
 */
export function revealsKeyPoint(followUp: string, keyPoints: string[], questionText: string, candidateAnswers: string[] = []) {
  const inQuestion = new Set([...contentWords(questionText), ...candidateAnswers.flatMap(contentWords)])
  const asked = new Set(contentWords(followUp))
  return keyPoints.some((k) => {
    const words = contentWords(k).filter((w) => !inQuestion.has(w))
    return words.length > 0 && words.every((w) => asked.has(w))
  })
}

const FOLLOW_UP_FILLER = new Set(['about', 'again', 'could', 'first', 'from', 'have', 'more', 'next', 'question', 'specific', 'that', 'their', 'there', 'this', 'what', 'when', 'where', 'which', 'while', 'with', 'work', 'would', 'your'])

function referencesLatestAnswer(followUp: string, answer: string) {
  const answerWords = new Set(contentWords(answer).filter((word) => !FOLLOW_UP_FILLER.has(word)))
  return contentWords(followUp).some((word) => answerWords.has(word) && !FOLLOW_UP_FILLER.has(word))
}

function contextualFallback(s: S, d: Deps, kind: 'partial' | 'wrong' | 'off_topic') {
  if (kind === 'off_topic') return `I hear you. Let's come back to this interview question: ${d.q.text}`
  const anchor = s.latest
    .trim()
    .replace(/\s+/g, ' ')
    .split(/[.!?]/, 1)[0]!
    .replace(/["“”]/g, '')
    .slice(0, 72)
    .trim()
  const bridge = anchor ? `You mentioned "${anchor}". ` : ''
  return kind === 'wrong'
    ? `${bridge}How would you verify that approach before relying on it?`
    : `${bridge}What would you do next in that situation, and why?`
}

const pending = (s: S) => (s.asked.length > s.rounds.filter((r) => r.round > 0).length ? s.asked.at(-1)! : null)

function round(d: Deps, s: S, v: Omit<FollowUpRound, 'round' | 'answer' | 'at'>): FollowUpRound {
  return { round: s.rounds.length, answer: s.latest, at: d.ctx.now(), ...v }
}

/** Reads the answer parts saved since the last call (never text sent with this request). */
async function collectAnswer(s: S, config: LangGraphRunnableConfig): Promise<Partial<S>> {
  const d = deps(config)
  if (s.done) return {}
  const segs = await d.ctx.cols.segments
    .find({ tenantId: d.iv.tenantId, interviewId: d.iv.interviewId, questionId: d.q.questionId, excludedReason: null, seq: { $gt: s.consumedSeq } }, { projection: { transcript: 1, seq: 1 } })
    .sort({ seq: 1 })
    .toArray()
  const text = detectInjection(segs.map((x) => x.transcript).join(' ')).sanitized.trim()
  // Nothing new while a follow-up is waiting for its answer (a retry or a reload): ask the same question again.
  if (!text && pending(s)) return { ask: pending(s) }
  return { latest: text.slice(0, 3000), latestSeq: segs.at(-1)?.seq ?? s.consumedSeq }
}

/** "I don't know", silence, filler or a few words end the conversation on this question: no probing. */
function screenAnswer(s: S, config: LangGraphRunnableConfig): Partial<S> {
  const d = deps(config)
  const rule = classifyNonAnswer(s.latest, null)
  const words = (s.latest.match(/[\p{L}\p{N}]+/gu) ?? []).length
  if (!rule && (s.rounds.length > 0 || words >= 5)) return {}
  const reason = rule ? rule.reason : 'Only a few words.'
  const first = s.rounds.length === 0
  return {
    done: true,
    consumedSeq: s.latestSeq,
    rounds: [round(d, s, { assessment: 'non_answer', progress: first ? 'first' : 'no_change', gaps: [], reason: first ? `No follow-up: ${reason}` : `Stopped: the candidate could not add more (${reason})`, question: null, stop: 'non_answer', modelId: 'rules@1' })],
  }
}

/** The AI judges ALL answers on this question so far against its key points, and proposes the next question. */
async function assessAnswer(s: S, config: LangGraphRunnableConfig): Promise<Partial<S>> {
  const d = deps(config)
  const transcript: FollowUpContext['transcript'] = []
  s.rounds.forEach((r) => {
    transcript.push({ role: 'candidate', text: r.answer })
    if (r.question) transcript.push({ role: 'interviewer', text: r.question })
  })
  transcript.push({ role: 'candidate', text: s.latest })
  const r = await d.ctx.llm.followUp({ title: d.iv.title, question: { text: d.q.text, competency: d.q.competency, keyPoints: d.q.keyPoints }, transcript, round: s.rounds.length, language: d.language, jobSkills: [...new Set(d.iv.questions.map((x) => x.competency))] })
  await recordLlmCall(d.ctx, { tenantId: d.iv.tenantId, interviewId: d.iv.interviewId, purpose: 'follow_up', pricedModel: d.ctx.llm.evalModel }, r)
  const out = followUpSchema.safeParse(r.value)
  if (!out.success) throw new Error('Follow-up assessment returned an invalid response')
  // Progress after a follow-up: the model's view, checked against the answer itself. An answer that adds
  // almost nothing new is "no change" whatever the model says; when the model gives no usable value, the
  // share of new content decides.
  const fresh = novelty(s.latest, s.rounds.map((x) => x.answer))
  const progress = s.rounds.length === 0 ? 'first' : fresh < 0.15 ? 'no_change' : out.data.progress === 'first' ? (fresh >= 0.3 ? 'improved' : 'no_change') : out.data.progress
  return { out: { ...out.data, progress }, modelId: r.modelId, failed: false }
}

/** Conditional edge: is another question needed, and allowed? */
function nextStep(s: S): 'askFollowUp' | 'finish' | typeof END {
  if (s.failed || !s.out) throw new Error('Follow-up assessment is unavailable; the answer must remain open')
  if (s.out.assessment === 'complete') return 'finish'
  if (s.rounds.length > 0 && s.out.progress === 'no_change') return 'finish'
  if (s.asked.length >= MAX_FOLLOW_UPS) return 'finish'
  return 'askFollowUp'
}

function finish(s: S, config: LangGraphRunnableConfig): Partial<S> {
  const d = deps(config)
  const out = s.out!
  const stop: FollowUpRound['stop'] = out.assessment === 'complete' ? 'complete' : s.rounds.length > 0 && out.progress === 'no_change' ? 'no_progress' : 'limit'
  return { done: true, consumedSeq: s.latestSeq, rounds: [round(d, s, { assessment: out.assessment, progress: out.progress, gaps: out.gaps, reason: out.reason, question: null, stop, modelId: s.modelId })] }
}

/** Keep the model's follow-up connected to the answer; use a grounded fallback if its turn is generic. */
function askFollowUp(s: S, config: LangGraphRunnableConfig): Partial<S> {
  const d = deps(config)
  const out = s.out!
  const kind = out.assessment as 'partial' | 'wrong' | 'off_topic'
  const q = out.followUp?.trim() ?? ''
  const candidateAnswers = [...s.rounds.map((r) => r.answer), s.latest]
  const leaks = revealsKeyPoint(q, d.q.keyPoints, d.q.text, candidateAnswers)
  const repeats = s.asked.some((a) => a.toLowerCase() === q.toLowerCase())
  const questionCount = (q.match(/\?/g) ?? []).length
  const ok = q.length >= 10 && q.length <= 300 && questionCount === 1 && referencesLatestAnswer(q, s.latest) && !leaks && !repeats && (d.language !== 'en' || !JUDGING.test(q))
  const question = ok ? q : contextualFallback(s, d, kind)
  return { ask: question, asked: [...s.asked, question], consumedSeq: s.latestSeq, rounds: [round(d, s, { assessment: out.assessment, progress: out.progress, gaps: out.gaps, reason: out.reason, question, stop: null, modelId: s.modelId })] }
}

const builder = new StateGraph(State)
  .addNode('collectAnswer', collectAnswer)
  .addNode('screenAnswer', screenAnswer)
  .addNode('assessAnswer', assessAnswer)
  .addNode('finish', finish)
  .addNode('askFollowUp', askFollowUp)
  .addEdge(START, 'collectAnswer')
  .addConditionalEdges('collectAnswer', (s: S) => (s.done || s.ask ? END : 'screenAnswer'), ['screenAnswer', END])
  .addConditionalEdges('screenAnswer', (s: S) => (s.done ? END : 'assessAnswer'), ['assessAnswer', END])
  .addConditionalEdges('assessAnswer', nextStep, ['askFollowUp', 'finish', END])
  .addEdge('finish', END)
  .addEdge('askFollowUp', END)

/** One compiled graph per database client, with its state checkpointed in that database. */
const compiled = new WeakMap<MongoClient, ReturnType<typeof builder.compile>>()
function graphFor(ctx: AppContext) {
  let g = compiled.get(ctx.database.client)
  if (!g) {
    const checkpointer = new MongoDBSaver({ client: ctx.database.client, dbName: ctx.database.db.databaseName, checkpointCollectionName: 'langgraph_checkpoints', checkpointWritesCollectionName: 'langgraph_checkpoint_writes' })
    g = builder.compile({ checkpointer, name: 'follow-up' })
    compiled.set(ctx.database.client, g)
  }
  return g
}

/**
 * Called by the candidate room each time an answer (main or follow-up) is saved, before the question is
 * completed. Returns only what the candidate may see: whether to ask, and the question.
 */
export async function decideFollowUp(ctx: AppContext, p: Principal, interviewId: string, input: { questionId: string; language: 'en' | 'hi' | 'te' }): Promise<{ ask: boolean; say: string | null }> {
  requireInterviewAccess(p, interviewId)
  const iv = await ctx.cols.interviews.findOne({ tenantId: p.tenantId, interviewId }, { projection: { _id: 0, tenantId: 1, interviewId: 1, title: 1, questions: 1, status: 1, progress: 1 } })
  if (!iv) throw notFound('Interview')
  const q = iv.questions.find((x) => x.questionId === input.questionId)
  if (!q) throw badRequest('questionId must be a configured question of this interview')
  // An answer already completed is never re-opened (N2).
  if (iv.status !== 'in_progress' || iv.progress.find((x) => x.questionId === q.questionId)?.status === 'answered') return { ask: false, say: null }

  const thread = threadId(interviewId, q.questionId)
  const d: Deps = { ctx, iv, q, language: input.language }
  running.set(thread, d)
  let final: S
  try {
    final = (await graphFor(ctx).invoke(
      { latest: '', out: null, modelId: '', failed: false, ask: null },
      { configurable: { thread_id: thread }, callbacks: graphCallbacks({ sessionId: interviewId, userId: iv.tenantId }), runName: `follow-up:${q.ordinal}` },
    )) as S
  } finally {
    running.delete(thread)
  }

  // The readable record for the report (the checkpoint holds the same conversation for the graph).
  const latestRound = final.rounds.at(-1)
  if (latestRound) {
    const doc: FollowUpDoc = {
      followUpId: thread,
      tenantId: iv.tenantId,
      interviewId,
      questionId: q.questionId,
      assessment: latestRound.assessment,
      gaps: latestRound.gaps,
      question: final.asked.at(-1) ?? null,
      reason: latestRound.reason,
      // Checkpoints store dates as text; the record keeps real dates.
      rounds: final.rounds.map((r) => ({ ...r, at: new Date(r.at) })),
      done: final.done,
      modelId: latestRound.modelId,
      promptVersion: FOLLOWUP_PROMPT_VERSION,
      createdAt: new Date(final.rounds[0]!.at),
    }
    await ctx.cols.followUps.replaceOne({ tenantId: iv.tenantId, followUpId: thread }, doc, { upsert: true })
  }
  return final.ask ? { ask: true, say: final.ask } : { ask: false, say: null }
}
