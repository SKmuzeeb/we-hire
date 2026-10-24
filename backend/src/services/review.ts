import type { AppContext, Principal } from '../app/context.ts'
import { notFound, unprocessable } from '../app/errors.ts'
import { requireUser } from '../auth/devAuth.ts'
import { isDuplicateKeyError, withTransaction } from '../db/collections.ts'
import type { DecisionAttemptDoc, ReviewDecision, ReviewItemDoc } from '../db/types.ts'
import { newId, sha256 } from '../domain/ids.ts'
import { audit } from './audit.ts'

const hide = { projection: { _id: 0 } } as const

export async function listReviewItems(ctx: AppContext, p: Principal, status: ReviewItemDoc['status'] | undefined, limit = 50) {
  requireUser(p, ['admin', 'reviewer', 'recruiter'])
  const q: Partial<Pick<ReviewItemDoc, 'tenantId' | 'status'>> = { tenantId: p.tenantId }
  if (status) q.status = status
  return ctx.cols.reviewInbox.find(q, hide).sort({ createdAt: -1 }).limit(Math.min(limit, 200)).toArray()
}

export async function getReviewItem(ctx: AppContext, p: Principal, reviewItemId: string) {
  requireUser(p, ['admin', 'reviewer', 'recruiter'])
  const item = await ctx.cols.reviewInbox.findOne({ tenantId: p.tenantId, reviewItemId }, hide)
  if (!item) throw notFound('Review item')
  return item
}

export interface DecisionResult {
  httpStatus: 200 | 409
  body: Record<string, unknown>
  replayed: boolean
}

/**
 * Record a human hire/hold/reject decision exactly once per review item.
 *
 * - The same Idempotency-Key with the same payload returns the stored result.
 * - The same key with a different payload is rejected (422).
 * - Two different requests race inside transactions: the conditional update
 *   on `status: 'pending'` lets exactly one win; the other's transaction hits
 *   a write conflict, is retried by the driver, sees `decided`, and gets 409.
 * This is the ONLY code path that sets interview status `decided`.
 */
export async function recordDecision(
  ctx: AppContext,
  p: Principal,
  correlationId: string,
  reviewItemId: string,
  idempotencyKey: string,
  input: { decision: ReviewDecision; reason: string },
): Promise<DecisionResult> {
  requireUser(p, ['admin', 'reviewer'])
  const requestHash = sha256(JSON.stringify({ reviewItemId, decision: input.decision, reason: input.reason }))

  const replay = async (): Promise<DecisionResult | null> => {
    const prior = await ctx.cols.decisionAttempts.findOne({ tenantId: p.tenantId, idempotencyKey }, hide)
    if (!prior) return null
    if (prior.requestHash !== requestHash || prior.reviewItemId !== reviewItemId) {
      throw unprocessable('This Idempotency-Key was already used for a different request')
    }
    return { httpStatus: prior.result.httpStatus as 200 | 409, body: prior.result.body, replayed: true }
  }

  const prior = await replay()
  if (prior) return prior

  try {
    const result = await withTransaction(ctx.database.client, async (session) => {
      const now = ctx.now()
      const item = await ctx.cols.reviewInbox.findOne({ tenantId: p.tenantId, reviewItemId }, { ...hide, session })
      if (!item) throw notFound('Review item')

      const won = await ctx.cols.reviewInbox.findOneAndUpdate(
        { tenantId: p.tenantId, reviewItemId, status: 'pending' },
        { $set: { status: 'decided', decision: input.decision, decisionReason: input.reason, decidedBy: p.userId, decidedAt: now, updatedAt: now } },
        { returnDocument: 'after', projection: { _id: 0 }, session },
      )

      let res: DecisionResult
      let attemptStatus: DecisionAttemptDoc['status']
      if (won) {
        await ctx.cols.interviews.updateOne(
          { tenantId: p.tenantId, interviewId: item.interviewId, status: 'completed' },
          { $set: { status: 'decided', updatedAt: now }, $inc: { stateVersion: 1 } },
          { session },
        )
        attemptStatus = 'applied'
        res = { httpStatus: 200, body: { reviewItemId, interviewId: item.interviewId, decision: input.decision, decidedBy: p.userId, decidedAt: now.toISOString() }, replayed: false }
      } else {
        const current = await ctx.cols.reviewInbox.findOne({ tenantId: p.tenantId, reviewItemId }, { ...hide, session })
        attemptStatus = 'conflict'
        res = {
          httpStatus: 409,
          body: { error: 'already_decided', reviewItemId, decision: current?.decision ?? null, decidedBy: current?.decidedBy ?? null, decidedAt: current?.decidedAt?.toISOString() ?? null },
          replayed: false,
        }
      }

      await ctx.cols.decisionAttempts.insertOne(
        {
          decisionAttemptId: newId('dec'),
          tenantId: p.tenantId,
          interviewId: item.interviewId,
          reviewItemId,
          idempotencyKey,
          requestHash,
          requestedDecision: input.decision,
          requestedBy: p.userId,
          status: attemptStatus,
          result: { httpStatus: res.httpStatus, body: res.body },
          createdAt: now,
          completedAt: now,
        },
        { session },
      )
      await audit(
        ctx,
        p,
        correlationId,
        { action: won ? 'review.decided' : 'review.decision_conflict', resourceType: 'review_item', resourceId: reviewItemId, interviewId: item.interviewId, metadata: { decision: input.decision } },
        session,
      )
      return res
    })
    return result
  } catch (err) {
    // Same key submitted concurrently: the other request committed first. Return its stored result.
    if (isDuplicateKeyError(err)) {
      const stored = await replay()
      if (stored) return stored
    }
    throw err
  }
}
