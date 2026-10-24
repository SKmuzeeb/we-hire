import type { AppContext, Principal } from '../app/context.ts'
import { badRequest, conflict, notFound } from '../app/errors.ts'
import { requireInterviewAccess, requireUser } from '../auth/devAuth.ts'
import { isDuplicateKeyError, withTransaction } from '../db/collections.ts'
import type { InterviewDoc, InterviewStatus } from '../db/types.ts'
import { chargeIdempotencyKey, isBillable } from '../domain/billing.ts'
import { newId } from '../domain/ids.ts'
import { sourcesFor } from '../domain/interviewState.ts'
import { QUESTION_PROMPT_VERSION, RUBRIC_VERSION } from '../llm/types.ts'
import { audit } from './audit.ts'

const hide = { projection: { _id: 0 } } as const

export async function loadInterview(ctx: AppContext, tenantId: string, interviewId: string): Promise<InterviewDoc> {
  const doc = await ctx.cols.interviews.findOne({ tenantId, interviewId }, hide)
  if (!doc) throw notFound('Interview')
  return doc
}

export async function createInterview(
  ctx: AppContext,
  p: Principal,
  correlationId: string,
  input: { candidateId: string; jobDescriptionId: string; maxQuestions?: number },
): Promise<InterviewDoc> {
  requireUser(p, ['admin', 'recruiter'])
  // Both references must exist IN THIS TENANT. A foreign id simply reads as "not found".
  const [candidate, jd] = await Promise.all([
    ctx.cols.candidates.findOne({ tenantId: p.tenantId, candidateId: input.candidateId }, { projection: { _id: 0, candidateId: 1 } }),
    ctx.cols.jobDescriptions.findOne({ tenantId: p.tenantId, jobDescriptionId: input.jobDescriptionId }, hide),
  ])
  if (!candidate) throw notFound('Candidate')
  if (!jd) throw notFound('Job description')
  const competencies = [...new Set(jd.requiredSkills.map((s) => s.trim()).filter(Boolean))].slice(0, 8)
  if (competencies.length === 0) throw badRequest('The job description has no required skills to interview on')

  const now = ctx.now()
  const doc: InterviewDoc = {
    interviewId: newId('int'),
    tenantId: p.tenantId,
    candidateId: input.candidateId,
    jobDescriptionId: input.jobDescriptionId,
    status: 'scheduled',
    currentStage: 'not_started',
    currentQuestionId: null,
    questionCount: 0,
    answerCount: 0,
    interviewPlan: { competencies, maxQuestions: input.maxQuestions ?? 6, seniority: jd.seniority },
    promptVersion: QUESTION_PROMPT_VERSION,
    rubricVersion: RUBRIC_VERSION,
    stateVersion: 0,
    startedAt: null,
    completedAt: null,
    endReason: null,
    createdAt: now,
    updatedAt: now,
  }
  await ctx.cols.interviews.insertOne({ ...doc })
  await audit(ctx, p, correlationId, { action: 'interview.created', resourceType: 'interview', resourceId: doc.interviewId, interviewId: doc.interviewId })
  return doc
}

export async function getInterview(ctx: AppContext, p: Principal, interviewId: string) {
  requireInterviewAccess(p, interviewId, ['admin', 'recruiter', 'reviewer'])
  return loadInterview(ctx, p.tenantId, interviewId)
}

export type NextAction = 'start' | 'generate_question' | 'answer_question' | 'complete' | 'none'

/**
 * Reconstruct progress purely from persisted documents. This is what a client
 * calls after any crash/reload — no process memory is involved.
 */
export async function getProgress(ctx: AppContext, p: Principal, interviewId: string) {
  const interview = await getInterview(ctx, p, interviewId)
  const filter = { tenantId: p.tenantId, interviewId }
  const [questions, answers] = await Promise.all([
    ctx.cols.questions.find(filter, hide).sort({ sequenceNumber: 1 }).toArray(),
    ctx.cols.answers.find(filter, { projection: { _id: 0, answerId: 1, questionId: 1, sequenceNumber: 1, answerStatus: 1, processingStatus: 1, persistedAt: 1 } }).sort({ sequenceNumber: 1 }).toArray(),
  ])
  const answered = new Set(answers.map((a) => a.questionId))
  const currentQuestion = questions.find((q) => q.questionId === interview.currentQuestionId && !answered.has(q.questionId)) ?? null
  let nextAction: NextAction = 'none'
  if (interview.status === 'scheduled') nextAction = 'start'
  else if (interview.status === 'in_progress') {
    if (currentQuestion) nextAction = 'answer_question'
    else if (interview.questionCount < interview.interviewPlan.maxQuestions) nextAction = 'generate_question'
    else nextAction = 'complete'
  }
  return { interview, questions, answers, currentQuestion, nextAction }
}

/** Conditional status change. Returns the updated doc, or the unchanged doc when already in `to` (idempotent retry). */
async function transition(ctx: AppContext, p: Principal, correlationId: string, interviewId: string, to: InterviewStatus, extra: Partial<InterviewDoc> = {}) {
  const now = ctx.now()
  const updated = await ctx.cols.interviews.findOneAndUpdate(
    { tenantId: p.tenantId, interviewId, status: { $in: sourcesFor(to) } },
    { $set: { status: to, updatedAt: now, ...extra }, $inc: { stateVersion: 1 } },
    { returnDocument: 'after', projection: { _id: 0 } },
  )
  if (updated) {
    await audit(ctx, p, correlationId, { action: `interview.${to}`, resourceType: 'interview', resourceId: interviewId, interviewId, metadata: { stateVersion: updated.stateVersion } })
    return updated
  }
  const current = await loadInterview(ctx, p.tenantId, interviewId)
  if (current.status === to) return current
  throw conflict(`Interview cannot move from ${current.status} to ${to}`, { status: current.status })
}

export async function startInterview(ctx: AppContext, p: Principal, correlationId: string, interviewId: string) {
  requireInterviewAccess(p, interviewId)
  const current = await loadInterview(ctx, p.tenantId, interviewId)
  if (current.status === 'interrupted') return transition(ctx, p, correlationId, interviewId, 'in_progress')
  return transition(ctx, p, correlationId, interviewId, 'in_progress', current.startedAt ? {} : { startedAt: ctx.now(), currentStage: 'awaiting_question' })
}

export async function interruptInterview(ctx: AppContext, p: Principal, correlationId: string, interviewId: string) {
  requireInterviewAccess(p, interviewId)
  return transition(ctx, p, correlationId, interviewId, 'interrupted')
}

/** Mark a platform failure (staff/system only). Never creates a charge. */
export async function markPlatformFailure(ctx: AppContext, p: Principal, correlationId: string, interviewId: string, reason: string) {
  requireUser(p, ['admin'])
  return transition(ctx, p, correlationId, interviewId, 'platform_failed', { endReason: `platform_failure: ${reason}`, currentStage: 'finished' })
}

/**
 * Complete an interview. In ONE transaction: status → completed, exactly one
 * billing ledger entry, one review-inbox item, one outbox event, audit.
 * Unique indexes make every part safe under retries and concurrency.
 */
export async function completeInterview(ctx: AppContext, p: Principal, correlationId: string, interviewId: string) {
  requireInterviewAccess(p, interviewId)
  const current = await loadInterview(ctx, p.tenantId, interviewId)
  if (current.status === 'completed' || current.status === 'decided') return { interview: current, alreadyCompleted: true }
  if (current.status !== 'in_progress') throw conflict(`Interview cannot be completed from ${current.status}`, { status: current.status })
  if (current.currentStage === 'awaiting_answer') throw conflict('The current question has not been answered yet')
  if (current.answerCount < 1) throw conflict('An interview needs at least one persisted answer to complete')

  const result = await withTransaction(ctx.database.client, async (session) => {
    const now = ctx.now()
    const updated = await ctx.cols.interviews.findOneAndUpdate(
      { tenantId: p.tenantId, interviewId, status: 'in_progress', stateVersion: current.stateVersion },
      { $set: { status: 'completed', currentStage: 'finished', completedAt: now, endReason: 'completed', updatedAt: now }, $inc: { stateVersion: 1 } },
      { returnDocument: 'after', projection: { _id: 0 }, session },
    )
    if (!updated) return null // concurrent change; resolved below
    if (isBillable(updated.status)) {
      await ctx.cols.billingLedger.insertOne(
        {
          ledgerEntryId: newId('led'),
          tenantId: p.tenantId,
          interviewId,
          idempotencyKey: chargeIdempotencyKey(interviewId),
          entryType: 'interview_charge',
          amount: ctx.config.BILLING_UNIT_AMOUNT,
          currency: ctx.config.BILLING_CURRENCY,
          status: 'recorded',
          createdAt: now,
        },
        { session },
      )
    }
    await ctx.cols.reviewInbox.insertOne(
      {
        reviewItemId: newId('rev'),
        tenantId: p.tenantId,
        interviewId,
        status: 'pending',
        assignedReviewerId: null,
        decision: null,
        decisionReason: null,
        decidedBy: null,
        decidedAt: null,
        createdAt: now,
        updatedAt: now,
      },
      { session },
    )
    await ctx.cols.outbox.insertOne(
      {
        eventId: newId('evt'),
        tenantId: p.tenantId,
        aggregateType: 'interview',
        aggregateId: interviewId,
        eventType: 'interview.completed',
        payload: { interviewId },
        status: 'pending',
        attempts: 0,
        lockedUntil: null,
        lastError: null,
        createdAt: now,
        processedAt: null,
      },
      { session },
    )
    await audit(ctx, p, correlationId, { action: 'interview.completed', resourceType: 'interview', resourceId: interviewId, interviewId, metadata: { billed: true } }, session)
    return updated
  }).catch((err) => {
    // A duplicate charge/review item means another completion already committed — the transaction was rolled back.
    if (isDuplicateKeyError(err)) return null
    throw err
  })

  if (result) return { interview: result, alreadyCompleted: false }
  const after = await loadInterview(ctx, p.tenantId, interviewId)
  if (after.status === 'completed' || after.status === 'decided') return { interview: after, alreadyCompleted: true }
  throw conflict('Interview changed concurrently; reload and retry', { status: after.status })
}
