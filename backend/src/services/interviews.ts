import type { AppContext, Principal } from '../app/context.ts'
import { AppError, conflict, notFound } from '../app/errors.ts'
import { issueToken, requireInterviewAccess, requireUser } from '../auth/auth.ts'
import { isDuplicateKeyError, withTransaction } from '../db/collections.ts'
import { requireCredit, useCreditTx } from './billing.ts'
import type { CandidateDoc, Channel, ConfiguredQuestion, InterviewDoc, InterviewStatus } from '../db/types.ts'
import { newId, normalizeEmail } from '../domain/ids.ts'
import { FINAL_STATUSES, POLICY } from '../domain/policies.ts'
import { StubProvider } from '../llm/StubProvider.ts'
import { PLAN_PROMPT_VERSION, planSchema, RUBRIC_VERSION, type PlanQuestion } from '../llm/types.ts'
import { audit } from './audit.ts'
import { interviewCost, recordLlmCall } from './costs.ts'
import { enqueueJobTx } from './effects.ts'
import { codingAvailability, codingStatus, newCodingRound, prepareCodingRound } from './coding.ts'

const hide = { projection: { _id: 0 } } as const

export interface CreateInterviewInput {
  candidate: { name: string; email: string }
  jobDescriptionId: string
  channel: Channel
  timezone: string
  plannedDurationMin: number
  deadlineHours: number
  questionCount: number
  /** Questions reviewed and edited before scheduling (or from the simulator). Otherwise generated from the JD. */
  questions?: EditableQuestion[]
  /** Questions other candidates in the same batch already have: a generated plan never repeats them. */
  avoid?: string[]
  /** Round 2: a technical coding round after the voice interview. */
  coding?: { questionCount: number; visibleTests: number } | null
}

/** A question as a recruiter edits it: hand-written questions may have no key points yet. */
export type EditableQuestion = Omit<PlanQuestion, 'keyPoints'> & { keyPoints: string[] }

/**
 * Generate the configured question plan from the JD. The plan is fixed when
 * the interview is scheduled; the interviewer may phrase questions naturally
 * but only these question ids are ever asked or scored.
 */
/** Normalise harmless model variations (casing, long key points, out-of-range weights) before strict validation. */
// Lower-cased words with a plural "s" dropped, so "Database" matches "Databases".
const words = (s: string) => new Set(s.toLowerCase().split(/[^a-z0-9.+#]+/).filter((w) => w.length > 1).map((w) => (w.length > 3 ? w.replace(/s$/, '') : w)))

/**
 * Map the model's competency label onto one of the JD's required skills.
 * Models paraphrase ("Node.js" for "Node.js runtime", "REST API design" for
 * "API design"), so: exact match, then containment, then the best word overlap.
 * Anything that matches nothing is left as-is and the plan is rejected.
 */
export function matchSkill(label: string, skills: string[]): string | null {
  const l = label.trim().toLowerCase()
  if (!l) return null
  const exact = skills.find((s) => s.toLowerCase() === l)
  if (exact) return exact
  const contained = skills.filter((s) => l.includes(s.toLowerCase()) || s.toLowerCase().includes(l)).sort((a, b) => b.length - a.length)[0]
  if (contained) return contained
  const lw = words(l)
  let best: { skill: string; score: number } | null = null
  for (const s of skills) {
    const sw = words(s)
    const overlap = [...lw].filter((w) => sw.has(w)).length
    const score = overlap / Math.max(1, Math.min(lw.size, sw.size))
    if (overlap > 0 && (!best || score > best.score)) best = { skill: s, score }
  }
  return best && best.score >= 0.5 ? best.skill : null
}

function normalisePlan(raw: unknown, skills: string[], count: number): unknown {
  const qs = (raw as { questions?: Record<string, unknown>[] })?.questions
  if (!Array.isArray(qs)) return raw
  return {
    questions: qs.slice(0, count).map((q) => ({
      text: String(q.text ?? '').trim().slice(0, 600),
      competency: matchSkill(String(q.competency ?? ''), skills) ?? String(q.competency ?? ''),
      weight: Math.min(3, Math.max(1, Math.round(Number(q.weight) || 1))),
      answerType: q.answerType === 'closed' ? 'closed' : 'open',
      keyPoints: (Array.isArray(q.keyPoints) ? q.keyPoints : []).map((k) => String(k).trim().slice(0, 60)).filter((k) => k.length >= 2).slice(0, 5),
    })),
  }
}

/** Question text compared without case, punctuation or extra spaces. */
const sameText = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

async function buildPlan(ctx: AppContext, tenantId: string, interviewId: string | null, jd: { title: string; description: string; requiredSkills: string[]; seniority: 'junior' | 'mid' | 'senior' | 'staff' }, count: number, avoid: string[] = []) {
  const skills = new Set(jd.requiredSkills.map((s) => s.toLowerCase()))
  const used = new Set(avoid.map(sameText))
  let reason = 'model unavailable'
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await ctx.llm.generatePlan({ jd, count, avoid })
      await recordLlmCall(ctx, { tenantId, interviewId, purpose: 'question_plan', pricedModel: ctx.llm.chatModel }, r)
      const parsed = planSchema.safeParse(normalisePlan(r.value, jd.requiredSkills, count))
      if (!parsed.success) reason = `invalid plan: ${parsed.error.issues[0]?.path.join('.')} ${parsed.error.issues[0]?.message}`
      else if (parsed.data.questions.length !== count) reason = `expected ${count} questions, got ${parsed.data.questions.length}`
      else if (!parsed.data.questions.every((q) => skills.has(q.competency.toLowerCase()))) reason = 'competency outside the job description'
      // Every candidate gets different questions: nothing already used (or repeated inside the set) is accepted.
      else if (parsed.data.questions.some((q, i, all) => used.has(sameText(q.text)) || all.findIndex((x) => sameText(x.text) === sameText(q.text)) !== i)) reason = 'repeated a question another candidate already has'
      else {
        const provider = r.modelId.startsWith('openrouter:') ? 'openrouter' : r.modelId.startsWith('gemini:') ? 'gemini' : ctx.llm.id
        return { questions: parsed.data.questions, source: { provider, modelId: r.modelId, promptVersion: PLAN_PROMPT_VERSION } }
      }
    } catch (err) {
      reason = err instanceof Error ? err.message : 'model error'
    }
  }
  // Deterministic fallback so scheduling never fails; the reason is recorded on the interview.
  // Avoid the used questions when the offline templates still have enough new ones; otherwise accept repeats
  // rather than fail to schedule (the recruiter can still edit the questions before the candidate starts).
  const stub = new StubProvider()
  const fresh = planSchema.safeParse((await stub.generatePlan({ jd, count, avoid })).value)
  const plan = fresh.success && fresh.data.questions.length === count ? fresh.data : planSchema.parse((await stub.generatePlan({ jd, count, avoid: [] })).value)
  const note = fresh.success && fresh.data.questions.length === count ? reason : `${reason}; offline questions may repeat earlier ones`
  return { questions: plan.questions, source: { provider: 'fallback', modelId: `${stub.modelId} (${note.slice(0, 160)})`, promptVersion: PLAN_PROMPT_VERSION } }
}

/** Numbered, configured questions for an interview: ids are fixed from here on; open answers share the planned time. */
function configure(interviewId: string, list: EditableQuestion[], plannedDurationS: number): ConfiguredQuestion[] {
  return list.map((q, i) => ({
    questionId: `${interviewId}_q${i + 1}`,
    ordinal: i + 1,
    competency: q.competency.trim(),
    weight: q.weight,
    answerType: q.answerType,
    text: q.text.trim(),
    keyPoints: q.keyPoints.map((k) => k.trim()).filter(Boolean),
    expectedSeconds: q.answerType === 'closed' ? 60 : Math.round(plannedDurationS / list.length),
  }))
}

/**
 * Generate questions for review before scheduling (or to add to an interview's list): nothing is scheduled and no
 * credit is used. `avoid` holds the questions already in the list, so new ones never repeat them.
 */
export async function draftQuestions(ctx: AppContext, p: Principal, jobDescriptionId: string, input: { count: number; avoid: string[] }) {
  requireUser(p, ['admin', 'recruiter'])
  const jd = await ctx.cols.jobDescriptions.findOne({ tenantId: p.tenantId, jobDescriptionId }, hide)
  if (!jd) throw notFound('Job description')
  const plan = await buildPlan(ctx, p.tenantId, null, jd, input.count, input.avoid)
  return { questions: plan.questions, source: plan.source, skills: jd.requiredSkills }
}

/**
 * Edit, delete, add or reorder the questions of a scheduled interview. Allowed only until the candidate starts:
 * after that the questions are fixed, so every answer is scored against the question that was asked.
 */
export async function updateInterviewQuestions(ctx: AppContext, p: Principal, correlationId: string, interviewId: string, list: EditableQuestion[]) {
  requireUser(p, ['admin', 'recruiter'])
  const iv = await ctx.cols.interviews.findOne({ tenantId: p.tenantId, interviewId }, hide)
  if (!iv) throw notFound('Interview')
  const locked = () => new AppError(409, 'questions_locked', 'The candidate has already started, so the questions can no longer be changed.')
  if (iv.status !== 'scheduled' || iv.startedAt) throw locked()
  const questions = configure(interviewId, list, iv.plannedDurationS)
  const now = ctx.now()
  const r = await ctx.cols.interviews.updateOne(
    { tenantId: p.tenantId, interviewId, status: 'scheduled', startedAt: null },
    {
      $set: {
        questions,
        progress: questions.map((q) => ({ questionId: q.questionId, status: 'not_asked' as const, attempts: 0, audioCompleted: false, followUps: 0, answeredAt: null })),
        questionPlanSource: { provider: 'reviewed', modelId: 'edited after scheduling', promptVersion: PLAN_PROMPT_VERSION },
        updatedAt: now,
      },
    },
  )
  // The candidate started between the read and the write.
  if (r.matchedCount === 0) throw locked()
  await audit(ctx, p, correlationId, { action: 'interview.questions_updated', resourceType: 'interview', resourceId: interviewId, interviewId, metadata: { questions: questions.length } })
  return { ...iv, questions, updatedAt: now }
}

/** Questions of the latest interviews for the same job: new candidates never get them again. */
async function recentQuestions(ctx: AppContext, tenantId: string, jobDescriptionId: string) {
  const recent = await ctx.cols.interviews.find({ tenantId, jobDescriptionId }, { projection: { _id: 0, 'questions.text': 1 } }).sort({ createdAt: -1 }).limit(10).toArray()
  return recent.flatMap((iv) => iv.questions.map((q) => q.text))
}

export async function createInterview(ctx: AppContext, p: Principal, correlationId: string, input: CreateInterviewInput) {
  requireUser(p, ['admin', 'recruiter'])
  const jd = await ctx.cols.jobDescriptions.findOne({ tenantId: p.tenantId, jobDescriptionId: input.jobDescriptionId }, hide)
  if (!jd) throw notFound('Job description')
  const tenant = await ctx.cols.tenants.findOne({ tenantId: p.tenantId }, { projection: { _id: 0, customPlan: 1 } })
  const customPlan = tenant?.customPlan
  if (customPlan?.questionLimit && Math.max(input.questionCount, input.questions?.length ?? 0) > customPlan.questionLimit) {
    throw new AppError(403, 'plan_question_limit', `Your plan allows up to ${customPlan.questionLimit} interview questions.`)
  }
  if (input.coding && customPlan?.includeCodingRound === false) {
    throw new AppError(403, 'plan_coding_unavailable', 'Coding rounds are not included in your custom plan.')
  }
  if (input.coding && customPlan?.codingQuestionLimit && input.coding.questionCount > customPlan.codingQuestionLimit) {
    throw new AppError(403, 'plan_coding_question_limit', `Your plan allows up to ${customPlan.codingQuestionLimit} coding problem${customPlan.codingQuestionLimit === 1 ? '' : 's'} per interview.`)
  }
  // Prepaid plans: no credit, no interview (checked again atomically below).
  await requireCredit(ctx, p.tenantId)
  if (input.coding && !codingAvailability(ctx).available) throw new AppError(409, 'coding_unavailable', 'The coding round needs the code runner, which is not set up on this server.')
  const now = ctx.now()
  const emailNormalized = normalizeEmail(input.candidate.email)
  let candidate: CandidateDoc | null = await ctx.cols.candidates.findOne({ tenantId: p.tenantId, emailNormalized }, hide)
  if (!candidate) {
    const fresh: CandidateDoc = { candidateId: newId('cand'), tenantId: p.tenantId, name: input.candidate.name, email: input.candidate.email, emailNormalized, doNotContact: false, createdAt: now, updatedAt: now }
    try {
      await ctx.cols.candidates.insertOne({ ...fresh })
      candidate = fresh
    } catch (err) {
      if (!isDuplicateKeyError(err)) throw err
      candidate = await ctx.cols.candidates.findOne({ tenantId: p.tenantId, emailNormalized }, hide)
    }
  }
  if (!candidate) throw conflict('Candidate could not be created')
  // One open interview per candidate per job: re-uploading the same sheet must not double-book (or double-charge).
  const open = await ctx.cols.interviews.findOne(
    { tenantId: p.tenantId, candidateId: candidate.candidateId, jobDescriptionId: jd.jobDescriptionId, status: { $in: ['scheduled', 'in_progress', 'paused', 'interrupted'] } },
    { projection: { _id: 0, interviewId: 1 } },
  )
  if (open) throw new AppError(409, 'already_scheduled', `${input.candidate.email} already has an open interview for this job (${open.interviewId}). Resend its invite instead.`)

  const interviewId = newId('int')
  const plan = input.questions
    ? { questions: input.questions, source: { provider: 'reviewed', modelId: 'edited before scheduling', promptVersion: PLAN_PROMPT_VERSION } }
    : await buildPlan(ctx, p.tenantId, interviewId, jd, input.questionCount, [...(await recentQuestions(ctx, p.tenantId, jd.jobDescriptionId)), ...(input.avoid ?? [])])
  const questions = configure(interviewId, plan.questions, input.plannedDurationMin * 60)
  const doc: InterviewDoc = {
    interviewId,
    tenantId: p.tenantId,
    candidateId: candidate.candidateId,
    jobDescriptionId: jd.jobDescriptionId,
    title: jd.title,
    channel: input.channel,
    timezone: input.timezone,
    plannedDurationS: input.plannedDurationMin * 60,
    deadlineAt: new Date(now.getTime() + input.deadlineHours * 3_600_000),
    status: 'scheduled',
    questions,
    progress: questions.map((q) => ({ questionId: q.questionId, status: 'not_asked', attempts: 0, audioCompleted: false, followUps: 0, answeredAt: null })),
    currentQuestionId: null,
    questionPlanSource: plan.source,
    rubricVersion: RUBRIC_VERSION,
    lastAppliedSeq: 0,
    stateVersion: 0,
    startedAt: null,
    lastActiveAt: null,
    timeUsedS: 0,
    droppedAt: null,
    dropReason: null,
    interruptedAt: null,
    interruptionCause: null,
    interruptionCount: 0,
    continuationCount: 0,
    continuationAllowance: 0,
    platformFaultCount: 0,
    unconfiguredQuestionCount: 0,
    outageAffected: false,
    lastSeenAt: null,
    outcome: null,
    finalisedAt: null,
    billable: null,
    evaluationStatus: 'not_started',
    decision: null,
    decidedBy: null,
    decidedAt: null,
    createdBy: p.kind === 'user' ? p.userId : 'system',
    createdAt: now,
    updatedAt: now,
  }
  await withTransaction(ctx.database.client, async (session) => {
    await useCreditTx(ctx, session, p.tenantId)
    await ctx.cols.interviews.insertOne({ ...doc }, { session })
    if (input.coding) await ctx.cols.codingRounds.insertOne(newCodingRound(p.tenantId, interviewId, jd.jobDescriptionId, input.coding, now), { session })
    // G1: if the candidate never starts, the interview expires at its deadline (no charge, a person decides).
    await enqueueJobTx(ctx, session, { jobId: `expiry:${interviewId}:not_started`, tenantId: p.tenantId, kind: 'expiry', interviewId, runAt: doc.deadlineAt, payload: { notStarted: true } })
  })
  // The coding problems are written in the background, so they are ready long before the voice round ends.
  if (input.coding) prepareCodingRound(ctx, p.tenantId, interviewId)
  await audit(ctx, p, correlationId, { action: 'interview.scheduled', resourceType: 'interview', resourceId: interviewId, interviewId, metadata: { channel: input.channel, questions: questions.length, planSource: plan.source.provider, codingQuestions: input.coding?.questionCount ?? 0 } })
  return { interview: doc, candidateLink: candidateLink(ctx, doc) }
}

/** Candidate tokens live until a week after the deadline (continuations may run past it). */
export const candidateTokenTtl = (iv: Pick<InterviewDoc, 'deadlineAt'>) => Math.max(3600, Math.round((iv.deadlineAt.getTime() - Date.now()) / 1000) + 7 * 86_400)

export function candidateLink(ctx: AppContext, iv: Pick<InterviewDoc, 'tenantId' | 'interviewId' | 'candidateId' | 'deadlineAt'>) {
  const token = issueToken(ctx.config.AUTH_SECRET, { kind: 'candidate', sub: iv.candidateId, tid: iv.tenantId, iid: iv.interviewId }, candidateTokenTtl(iv))
  return { url: `${ctx.config.FRONTEND_URL}/interview/${iv.interviewId}#token=${token}`, token }
}

export async function issueCandidateLink(ctx: AppContext, p: Principal, interviewId: string) {
  requireUser(p, ['admin', 'recruiter'])
  const iv = await ctx.cols.interviews.findOne({ tenantId: p.tenantId, interviewId }, hide)
  if (!iv) throw notFound('Interview')
  return candidateLink(ctx, iv)
}

export async function listInterviews(ctx: AppContext, p: Principal, q: { status?: InterviewStatus; search?: string; jobDescriptionId?: string; page: number; pageSize: number }) {
  requireUser(p, ['admin', 'recruiter', 'reviewer'])
  const filter: Record<string, unknown> = { tenantId: p.tenantId }
  if (q.status) filter.status = q.status
  if (q.jobDescriptionId) {
    const jd = await ctx.cols.jobDescriptions.findOne({ tenantId: p.tenantId, jobDescriptionId: q.jobDescriptionId }, { projection: { _id: 0, jobDescriptionId: 1 } })
    if (!jd) throw notFound('Job description')
    filter.jobDescriptionId = jd.jobDescriptionId
  }
  if (q.search) {
    const rx = new RegExp(q.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')
    const cands = await ctx.cols.candidates.find({ tenantId: p.tenantId, name: rx }, { projection: { candidateId: 1 } }).limit(200).toArray()
    filter.$or = [{ interviewId: rx }, { title: rx }, { candidateId: { $in: cands.map((c) => c.candidateId) } }]
  }
  const [total, rows] = await Promise.all([
    ctx.cols.interviews.countDocuments(filter),
    ctx.cols.interviews
      .find(filter, { projection: { _id: 0, questions: 0 } })
      .sort({ updatedAt: -1 })
      .skip((q.page - 1) * q.pageSize)
      .limit(q.pageSize)
      .toArray(),
  ])
  const cands = await ctx.cols.candidates.find({ tenantId: p.tenantId, candidateId: { $in: rows.map((r) => r.candidateId) } }, { projection: { _id: 0, candidateId: 1, name: 1 } }).toArray()
  const names = new Map(cands.map((c) => [c.candidateId, c.name]))
  return {
    total,
    page: q.page,
    pageSize: q.pageSize,
    items: rows.map((r) => ({
      interviewId: r.interviewId,
      candidateId: r.candidateId,
      candidateName: names.get(r.candidateId) ?? r.candidateId,
      title: r.title,
      channel: r.channel,
      status: r.status,
      outcome: r.outcome,
      evaluationStatus: r.evaluationStatus,
      answered: r.progress.filter((x) => x.status === 'answered').length,
      total: r.progress.length,
      interruptionCount: r.interruptionCount,
      billable: r.billable,
      decision: r.decision,
      updatedAt: r.updatedAt,
    })),
  }
}

export async function interviewDetail(ctx: AppContext, p: Principal, interviewId: string) {
  requireUser(p, ['admin', 'recruiter', 'reviewer'])
  const iv = await ctx.cols.interviews.findOne({ tenantId: p.tenantId, interviewId }, hide)
  if (!iv) throw notFound('Interview')
  const f = { tenantId: p.tenantId, interviewId }
  const [candidate, segments, events, charge, inbox, cost, report, emails, ratings] = await Promise.all([
    ctx.cols.candidates.findOne({ tenantId: p.tenantId, candidateId: iv.candidateId }, { projection: { _id: 0, name: 1, email: 1, doNotContact: 1 } }),
    ctx.cols.segments.find(f, hide).sort({ seq: 1 }).toArray(),
    ctx.cols.events.find(f, { projection: { _id: 0, payload: 0, payloadHash: 0 } }).sort({ seq: 1, receivedAt: 1 }).limit(500).toArray(),
    ctx.cols.billingLedger.findOne(f, hide),
    ctx.cols.inbox.find(f, hide).toArray(),
    interviewCost(ctx, p.tenantId, interviewId),
    ctx.cols.reports.findOne(f, { projection: { _id: 0, band: 1, overall: 1, coverage: 1, rubricVersion: 1, promptVersion: 1 } }),
    ctx.cols.emails.find(f, hide).sort({ createdAt: -1 }).toArray(),
    // Per-question rating from the current report (one evaluation per question for the report's versions).
    ctx.cols.evaluations.find(f, { projection: { _id: 0, questionId: 1, score: 1, maxScore: 1, label: 1, rubricVersion: 1, promptVersion: 1, createdAt: 1 } }).sort({ createdAt: -1 }).toArray(),
  ])
  // Per-question rating from the evaluations behind the current report (newest per question).
  const latest = new Map<string, { questionId: string; score: number | null; maxScore: number; label: string }>()
  for (const r of ratings) {
    if (report && (r.rubricVersion !== report.rubricVersion || r.promptVersion !== report.promptVersion)) continue
    if (!latest.has(r.questionId)) latest.set(r.questionId, { questionId: r.questionId, score: r.score, maxScore: r.maxScore, label: r.label })
  }
  return { interview: iv, candidate, segments, events, charge, inbox, cost, report, emails, ratings: [...latest.values()], emailProvider: ctx.email.provider, remainingS: Math.max(0, iv.plannedDurationS - iv.timeUsedS) }
}

/** What the candidate's browser needs to resume: configured questions, progress and the last seq it sent. */
export async function candidateSession(ctx: AppContext, p: Principal, interviewId: string) {
  requireInterviewAccess(p, interviewId)
  const iv = await ctx.cols.interviews.findOne({ tenantId: p.tenantId, interviewId }, hide)
  if (!iv) throw notFound('Interview')
  const [last, partials, coding] = await Promise.all([
    ctx.cols.events.find({ tenantId: p.tenantId, interviewId }, { projection: { seq: 1 } }).sort({ seq: -1 }).limit(1).toArray(),
    ctx.cols.segments.find({ tenantId: p.tenantId, interviewId, excludedReason: null }, { projection: { _id: 0, questionId: 1, transcript: 1, seq: 1 } }).sort({ seq: 1 }).toArray(),
    codingStatus(ctx, p.tenantId, interviewId),
  ])
  const answered = new Set(iv.progress.filter((x) => x.status === 'answered').map((x) => x.questionId))
  const drafts: Record<string, string> = {}
  for (const s of partials) if (!answered.has(s.questionId)) drafts[s.questionId] = `${drafts[s.questionId] ?? ''} ${s.transcript}`.trim()
  return {
    interviewId: iv.interviewId,
    title: iv.title,
    channel: iv.channel,
    status: iv.status,
    deadlineAt: iv.deadlineAt,
    remainingS: Math.max(0, iv.plannedDurationS - iv.timeUsedS),
    // Interview time so far (including the stretch still running), so the room's clock continues on resume.
    timeUsedS: iv.timeUsedS + (iv.status === 'in_progress' && iv.lastActiveAt ? Math.max(0, Math.round((ctx.now().getTime() - iv.lastActiveAt.getTime()) / 1000)) : 0),
    plannedDurationS: iv.plannedDurationS,
    lastSeq: last[0]?.seq ?? 0,
    questions: iv.questions.map((q) => ({ questionId: q.questionId, ordinal: q.ordinal, competency: q.competency, answerType: q.answerType, text: q.text, expectedSeconds: q.expectedSeconds })),
    progress: iv.progress.map((x) => ({ questionId: x.questionId, status: x.status })),
    currentQuestionId: iv.currentQuestionId,
    drafts,
    // "decided" counts too: a reviewer may close an interview that never finished (no outcome).
    finalised: iv.outcome !== null || FINAL_STATUSES.has(iv.status),
    // Interrupted more times than allowed: the candidate cannot continue until a person at the company decides.
    awaitingReview: iv.status === 'interrupted' && iv.continuationCount >= POLICY.continuationLimit + iv.continuationAllowance,
    // G2: the candidate page shows "this link has expired" (with the deadline) instead of a completion message.
    linkExpired: iv.status === 'expired' || (iv.status === 'scheduled' && ctx.now().getTime() >= iv.deadlineAt.getTime()),
    // Round 2 (technical coding), when the recruiter added one: the room goes on to it after the last question.
    coding,
  }
}

export async function markPlatformFailure(ctx: AppContext, p: Principal, correlationId: string, interviewId: string, reason: string) {
  requireUser(p, ['admin'])
  const now = ctx.now()
  const r = await ctx.cols.interviews.findOneAndUpdate(
    { tenantId: p.tenantId, interviewId, status: { $in: ['scheduled', 'in_progress', 'paused', 'interrupted'] } },
    { $set: { status: 'platform_failed', outcome: 'platform_failed', billable: false, finalisedAt: now, updatedAt: now }, $inc: { stateVersion: 1 } },
    { returnDocument: 'after', projection: { _id: 0 } },
  )
  if (!r) throw conflict('Interview is already finalised')
  await audit(ctx, p, correlationId, { action: 'interview.platform_failed', resourceType: 'interview', resourceId: interviewId, interviewId, metadata: { reason } })
  return r
}
