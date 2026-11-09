import type { AppContext, Principal } from '../app/context.ts'
import { notFound } from '../app/errors.ts'
import { requireUser } from '../auth/auth.ts'
import { withTransaction } from '../db/collections.ts'
import type { AnswerSegmentDoc, Band, ConfiguredQuestion, InterviewDoc, QuestionProgress, ReportDoc } from '../db/types.ts'
import { newId, normalizeText, sha256 } from '../domain/ids.ts'
import { DECISIONS_BY_KIND } from '../domain/reducer.ts'
import { EVAL_PROMPT_VERSION, evaluationOutputSchema, MAX_SCORE, RUBRIC_VERSION, SCORING_POLICY_VERSION, type EvaluationOutput } from '../llm/types.ts'
import { audit } from './audit.ts'
import { createInboxItemTx } from './effects.ts'
import { runEvaluationGraph, type QuestionVerdict } from './evaluationGraph.ts'
import { summarizeIntegrity } from './integrity.ts'
import { generatePersonality } from './personality.ts'
import { withTrace } from '../observability/langfuse.ts'

const hide = { projection: { _id: 0 } } as const

/** Offsets of a verbatim quote in the text, or null if the model invented it. */
export function locateQuote(text: string, quote: string): { start: number; end: number } | null {
  const i = text.indexOf(quote)
  if (i >= 0) return { start: i, end: i + quote.length }
  const j = normalizeText(text).indexOf(normalizeText(quote))
  return j >= 0 ? { start: -1, end: -1 } : null
}

/**
 * Supporting evidence must be quoted verbatim — a fabricated supporting quote voids the result.
 * Models sometimes put a remark about what is MISSING into a "gap" item ("(no mention of
 * timeouts)") instead of a quote; that remark is dropped (the gap is already in the reasoning)
 * rather than discarding an otherwise valid score. At least one verbatim quote must remain.
 */
export function validateEvaluation(raw: unknown, answerText: string): { ok: true; value: EvaluationOutput } | { ok: false; reason: string } {
  const parsed = evaluationOutputSchema.safeParse(raw)
  if (!parsed.success) return { ok: false, reason: 'schema validation failed' }
  const evidence = []
  for (const e of parsed.data.evidence) {
    if (locateQuote(answerText, e.quote)) evidence.push(e)
    else if (e.type === 'supporting') return { ok: false, reason: 'evidence quote not found verbatim in the answer' }
  }
  if (evidence.length === 0) return { ok: false, reason: 'evidence quote not found verbatim in the answer' }
  return { ok: true, value: { ...parsed.data, evidence } }
}

/** The text that is scored for one question: all included segments, in seq order (follow-ups merge in). */
export function mergedAnswer(segments: AnswerSegmentDoc[], questionId: string) {
  const own = segments.filter((s) => s.questionId === questionId && s.excludedReason === null).sort((a, b) => a.seq - b.seq)
  return {
    text: own.map((s) => s.transcript.trim()).filter(Boolean).join(' '),
    segmentIds: own.map((s) => s.segmentId),
    language: own.find((s) => s.language !== 'en')?.language ?? 'en',
    // Length-weighted ASR confidence over spoken segments: one mumbled phrase must not make a long,
    // clear answer "unintelligible" — only an answer that is mostly unclear is.
    asrConfidence: weightedConfidence(own),
  }
}

function weightedConfidence(segs: AnswerSegmentDoc[]): number | null {
  let weight = 0
  let sum = 0
  for (const s of segs) {
    if (s.asrConfidence === null) continue
    const w = Math.max(1, s.transcript.trim().length)
    weight += w
    sum += w * s.asrConfidence
  }
  return weight ? Math.round((sum / weight) * 1000) / 1000 : null
}

/**
 * Score one question. Order matters and is fixed, and runs as a LangGraph graph (services/evaluationGraph.ts):
 *   1. never asked / unheard   → not_asked (excluded, not a non-answer, not wrong)
 *   2. rules                   → silence / dont_know / filler / unintelligible (score null, model never called) — N4
 *   3. injection removal        → instruction sentences flagged and removed BEFORE scoring — N6
 *   4. stored result            → identical input reuses the stored score — N5
 *   5. model (temp 0) + checks  → schema + verbatim evidence; one retry, then a human — N5
 */
export async function evaluateQuestion(
  ctx: AppContext,
  iv: Pick<InterviewDoc, 'tenantId' | 'interviewId'>,
  q: ConfiguredQuestion,
  progress: QuestionProgress | undefined,
  segments: AnswerSegmentDoc[],
  opts: { record: boolean },
): Promise<QuestionVerdict> {
  return runEvaluationGraph({ ctx, iv, q, progress, merged: mergedAnswer(segments, q.questionId), record: opts.record, validate: validateEvaluation, locate: locateQuote })
}

/**
 * Scoring policy (scoring@3):
 *  - each question is scored 0–5; competency score = weight-averaged question score (0–5)
 *    over SCORED questions only, also given as a percentage;
 *  - non-answers and not-asked questions are excluded from the denominator (never 0) and lower coverage;
 *  - overall = weight-averaged score as 0–100; coverage = scored weight / asked weight;
 *  - band: coverage < 0.6 → insufficient_evidence; ≥ 75 strong; ≥ 50 consider; else weak.
 * The band is advisory: a human decides every outcome.
 */
export function aggregate(verdicts: Pick<QuestionVerdict, 'competency' | 'weight' | 'score' | 'label' | 'status' | 'integrityFlags'>[]) {
  const comps = new Map<string, { sum: number; w: number; scored: number; total: number }>()
  let sum = 0
  let w = 0
  let askedW = 0
  const labelCounts: Record<string, number> = {}
  for (const v of verdicts) {
    labelCounts[v.label] = (labelCounts[v.label] ?? 0) + 1
    const c = comps.get(v.competency) ?? { sum: 0, w: 0, scored: 0, total: 0 }
    c.total++
    if (v.status !== 'excluded') askedW += v.weight
    if (v.score !== null) {
      c.sum += v.score * v.weight
      c.w += v.weight
      c.scored++
      sum += v.score * v.weight
      w += v.weight
    }
    comps.set(v.competency, c)
  }
  const overall = w ? Math.round((sum / w / MAX_SCORE) * 1000) / 10 : null
  const coverage = askedW ? Math.round((w / askedW) * 1000) / 1000 : 0
  const band: Band = overall === null || coverage < 0.6 ? 'insufficient_evidence' : overall >= 75 ? 'strong' : overall >= 50 ? 'consider' : 'weak'
  return {
    competencyScores: [...comps.entries()].map(([competency, c]) => ({
      competency,
      score: c.w ? Math.round((c.sum / c.w) * 100) / 100 : null,
      percent: c.w ? Math.round((c.sum / c.w / MAX_SCORE) * 1000) / 10 : null,
      weight: c.w,
      scored: c.scored,
      total: c.total,
    })),
    overall,
    coverage,
    band,
    labelCounts,
    integrityFlagCount: verdicts.filter((v) => v.integrityFlags.length > 0).length,
  }
}

/** Job handler: evaluate a finalised interview, write evaluations + report, and raise the report-review Inbox item. */
export async function evaluateInterview(ctx: AppContext, tenantId: string, interviewId: string) {
  const iv = await ctx.cols.interviews.findOne({ tenantId, interviewId }, hide)
  // Finalised normally (outcome set) or closed by a human decision before it finished (finalisedAt only).
  if (!iv || (!iv.outcome && !iv.finalisedAt)) return { skipped: true }
  const segments = await ctx.cols.segments.find({ tenantId, interviewId }, hide).toArray()
  const verdicts: QuestionVerdict[] = []
  // One Langfuse trace per interview evaluation; each question's scoring graph nests inside it.
  await withTrace(
    { name: 'evaluate-interview', sessionId: interviewId, userId: tenantId, input: { title: iv.title, questions: iv.questions.length } },
    async () => {
      for (const q of iv.questions) verdicts.push(await evaluateQuestion(ctx, iv, q, iv.progress.find((p) => p.questionId === q.questionId), segments, { record: true }))
    },
    () => verdicts.map((v) => ({ question: v.questionId, label: v.label, score: v.score })),
  )
  const agg = aggregate(verdicts)
  const now = ctx.now()
  const modelId = verdicts.find((v) => v.status === 'scored')?.modelId ?? 'rules@2'
  const report: ReportDoc = {
    tenantId,
    interviewId,
    ...agg,
    scoringPolicyVersion: SCORING_POLICY_VERSION,
    rubricVersion: RUBRIC_VERSION,
    promptVersion: EVAL_PROMPT_VERSION,
    modelId,
    reportHash: sha256(JSON.stringify({ v: verdicts.map((x) => [x.questionId, x.label, x.score]), b: agg.band, o: agg.overall })),
    decisionStatus: 'pending_human_review',
    createdAt: now,
  }
  await withTransaction(ctx.database.client, async (session) => {
    for (const v of verdicts) {
      const { modelId: vModel, ...rest } = v
      await ctx.cols.evaluations.updateOne(
        { tenantId, interviewId, questionId: v.questionId, rubricVersion: v.rubricVersion, promptVersion: v.promptVersion, modelId: vModel },
        { $setOnInsert: { ...rest, modelId: vModel, evaluationId: newId('eval'), tenantId, interviewId, createdAt: now } },
        { upsert: true, session },
      )
    }
    await ctx.cols.reports.updateOne({ tenantId, interviewId }, { $setOnInsert: report }, { upsert: true, session })
    await ctx.cols.interviews.updateOne({ tenantId, interviewId }, { $set: { evaluationStatus: 'completed', updatedAt: now } }, { session })
    if (iv.outcome === 'completed') {
      await createInboxItemTx(ctx, session, iv, 'report_review', `Fit report ready: band ${agg.band}, overall ${agg.overall ?? 'n/a'}, coverage ${Math.round(agg.coverage * 100)}%${agg.integrityFlagCount ? `, ${agg.integrityFlagCount} integrity flag(s)` : ''}. Review and decide.`, DECISIONS_BY_KIND.report_review)
    }
    await audit(ctx, { kind: 'system', actorId: 'system:evaluator', tenantId }, `evaluate:${interviewId}`, { action: 'report.generated', resourceType: 'report', resourceId: interviewId, interviewId, metadata: { band: agg.band, coverage: agg.coverage } }, session)
  })
  // Best effort: the fit report is complete without it, and it can be generated later from the report page.
  await generatePersonality(ctx, tenantId, interviewId).catch((err) => console.warn('[personality] not generated:', err instanceof Error ? err.message : String(err)))
  return { skipped: false, band: agg.band }
}

export async function getReport(ctx: AppContext, p: Principal, interviewId: string) {
  requireUser(p, ['admin', 'recruiter', 'reviewer'])
  const iv = await ctx.cols.interviews.findOne({ tenantId: p.tenantId, interviewId }, hide)
  if (!iv) throw notFound('Interview')
  const [report, evaluations, followUps, integrityEvents, segments, personality] = await Promise.all([
    ctx.cols.reports.findOne({ tenantId: p.tenantId, interviewId }, hide),
    ctx.cols.evaluations.find({ tenantId: p.tenantId, interviewId }, hide).toArray(),
    ctx.cols.followUps.find({ tenantId: p.tenantId, interviewId }, hide).toArray(),
    ctx.cols.integrityEvents.find({ tenantId: p.tenantId, interviewId }, hide).sort({ occurredAt: 1 }).toArray(),
    ctx.cols.segments.find({ tenantId: p.tenantId, interviewId, excludedReason: null }, { projection: { _id: 0, questionId: 1, kind: 1, transcript: 1, seq: 1 } }).sort({ seq: 1 }).toArray(),
    ctx.cols.personalityReports.findOne({ tenantId: p.tenantId, interviewId }, hide),
  ])
  const order = new Map(iv.questions.map((q) => [q.questionId, q.ordinal]))
  const join = (questionId: string, kind: 'answer' | 'follow_up') => segments.filter((s) => s.questionId === questionId && s.kind === kind).map((s) => s.transcript).join(' ').trim()
  return {
    interview: { interviewId, title: iv.title, status: iv.status, outcome: iv.outcome, decision: iv.decision },
    report,
    evaluations: evaluations.sort((a, b) => (order.get(a.questionId) ?? 0) - (order.get(b.questionId) ?? 0)),
    questions: iv.questions,
    // What the candidate said, the main answer and the answer to the follow-up kept apart.
    answers: iv.questions.map((q) => ({ questionId: q.questionId, answer: join(q.questionId, 'answer'), followUpAnswer: join(q.questionId, 'follow_up') })),
    followUps,
    // Snapshot bytes are fetched separately (GET /reports/:id/snapshots/:snapshotId); the Stratus URL stays server-side.
    integrity: { ...summarizeIntegrity(integrityEvents), events: integrityEvents.map(({ snapshot, ...e }) => ({ ...e, snapshot: snapshot && { snapshotId: snapshot.snapshotId, storage: snapshot.storage, takenAt: snapshot.takenAt } })) },
    personality,
  }
}

export async function listReports(ctx: AppContext, p: Principal) {
  requireUser(p, ['admin', 'recruiter', 'reviewer'])
  return ctx.cols.reports.find({ tenantId: p.tenantId }, hide).sort({ createdAt: -1 }).limit(200).toArray()
}

/**
 * Re-score (N5, A6). `rescore` re-runs the pipeline; because results are
 * cache-keyed, the model is not called again and the report must be identical.
 * `replay` recomputes WITHOUT the cache (fresh model calls, nothing written)
 * and diffs against what is stored, to detect model drift.
 */
export async function rescoreInterview(ctx: AppContext, p: Principal, interviewId: string, opts: { bypassCache: boolean }) {
  requireUser(p, ['admin', 'reviewer'])
  const iv = await ctx.cols.interviews.findOne({ tenantId: p.tenantId, interviewId }, hide)
  if (!iv || (!iv.outcome && !iv.finalisedAt)) throw notFound('Finalised interview')
  const stored = await ctx.cols.evaluations.find({ tenantId: p.tenantId, interviewId }, hide).toArray()
  const storedReport = await ctx.cols.reports.findOne({ tenantId: p.tenantId, interviewId }, hide)
  const segments = await ctx.cols.segments.find({ tenantId: p.tenantId, interviewId }, hide).toArray()
  const llm = ctx.llm
  const verdicts: QuestionVerdict[] = []
  for (const q of iv.questions) {
    const scratch: AppContext = opts.bypassCache
      ? { ...ctx, cols: { ...ctx.cols, evaluations: { findOne: async () => null } as unknown as AppContext['cols']['evaluations'] } }
      : ctx
    verdicts.push(await evaluateQuestion({ ...scratch, llm }, iv, q, iv.progress.find((x) => x.questionId === q.questionId), segments, { record: opts.bypassCache }))
  }
  const agg = aggregate(verdicts)
  const diffs = verdicts.flatMap((v) => {
    const s = stored.find((x) => x.questionId === v.questionId)
    return s && (s.label !== v.label || s.score !== v.score) ? [{ questionId: v.questionId, stored: { label: s.label, score: s.score }, now: { label: v.label, score: v.score } }] : []
  })
  return {
    identical: diffs.length === 0 && storedReport?.band === agg.band && storedReport?.overall === agg.overall,
    diffs,
    stored: storedReport ? { band: storedReport.band, overall: storedReport.overall, coverage: storedReport.coverage } : null,
    recomputed: { band: agg.band, overall: agg.overall, coverage: agg.coverage },
    labels: verdicts.map((v) => ({ questionId: v.questionId, label: v.label, score: v.score })),
  }
}
