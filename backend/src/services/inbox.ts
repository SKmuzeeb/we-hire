import type { AppContext, Principal } from '../app/context.ts'
import { notFound, unprocessable } from '../app/errors.ts'
import { requireUser } from '../auth/devAuth.ts'
import { isDuplicateKeyError, withTransaction } from '../db/collections.ts'
import type { DecisionAttemptDoc, HumanDecision, InboxItemDoc, InboxKind } from '../db/types.ts'
import { newId, sha256 } from '../domain/ids.ts'
import { expiryAt, POLICY } from '../domain/policies.ts'
import { audit } from './audit.ts'
import { enqueueJobTx, recordEffectTx } from './effects.ts'

const hide = { projection: { _id: 0 } } as const

export async function listInbox(ctx: AppContext, p: Principal, filter: { status?: InboxItemDoc['status']; kind?: InboxKind }) {
  requireUser(p, ['admin', 'reviewer', 'recruiter'])
  return ctx.cols.inbox.find({ tenantId: p.tenantId, ...(filter.status ? { status: filter.status } : {}), ...(filter.kind ? { kind: filter.kind } : {}) }, hide).sort({ createdAt: -1 }).limit(200).toArray()
}

export async function getInboxItem(ctx: AppContext, p: Principal, itemId: string) {
  requireUser(p, ['admin', 'reviewer', 'recruiter'])
  const item = await ctx.cols.inbox.findOne({ tenantId: p.tenantId, itemId }, hide)
  if (!item) throw notFound('Inbox item')
  const history = await ctx.cols.decisionAttempts.find({ tenantId: p.tenantId, itemId }, hide).sort({ createdAt: 1 }).toArray()
  return { ...item, history: history.map((h) => ({ at: h.createdAt, by: h.requestedBy, decision: h.requestedDecision, status: h.status })) }
}

export interface DecisionResult {
  httpStatus: 200 | 409
  body: Record<string, unknown>
  replayed: boolean
}

/**
 * Resolve an Inbox item exactly once (N8, scenarios 27–28, A7).
 *  - Same Idempotency-Key + same payload → the stored response is returned (a duplicate after a restart is a no-op).
 *  - Same key, different payload → 422.
 *  - Two reviewers at once → both transactions update the same document; MongoDB
 *    raises a write conflict, the driver retries the loser, which then finds the
 *    item resolved and gets 409 with who decided.
 *  - The work resumes exactly once: an `extend` decision enqueues ONE resume job
 *    keyed by the item id. `advance`/`reject` set the interview to `decided` —
 *    the only code path that does so (N7).
 */
export async function decide(ctx: AppContext, p: Principal, correlationId: string, itemId: string, idempotencyKey: string, input: { decision: HumanDecision; reason: string }): Promise<DecisionResult> {
  requireUser(p, ['admin', 'reviewer'])
  const requestHash = sha256(JSON.stringify({ itemId, decision: input.decision, reason: input.reason }))
  const replay = async (): Promise<DecisionResult | null> => {
    const prior = await ctx.cols.decisionAttempts.findOne({ tenantId: p.tenantId, idempotencyKey }, hide)
    if (!prior) return null
    if (prior.requestHash !== requestHash || prior.itemId !== itemId) throw unprocessable('This Idempotency-Key was already used for a different request')
    return { httpStatus: prior.result.httpStatus as 200 | 409, body: prior.result.body, replayed: true }
  }
  const prior = await replay()
  if (prior) return prior

  try {
    return await withTransaction(ctx.database.client, async (session) => {
      const now = ctx.now()
      const item = await ctx.cols.inbox.findOne({ tenantId: p.tenantId, itemId }, { ...hide, session })
      if (!item) throw notFound('Inbox item')
      if (!item.allowedDecisions.includes(input.decision)) throw unprocessable(`"${input.decision}" is not a valid decision for a ${item.kind} item`, { allowed: item.allowedDecisions })

      const won = await ctx.cols.inbox.findOneAndUpdate(
        { tenantId: p.tenantId, itemId, status: 'pending' },
        { $set: { status: 'resolved', decision: input.decision, decisionReason: input.reason, resolvedBy: p.userId, resolvedAt: now, updatedAt: now } },
        { returnDocument: 'after', projection: { _id: 0 }, session },
      )
      let result: DecisionResult
      let status: DecisionAttemptDoc['status']
      if (won) {
        status = 'applied'
        if (input.decision === 'extend') {
          await enqueueJobTx(ctx, session, { jobId: `resume:${itemId}`, tenantId: p.tenantId, kind: 'resume', interviewId: item.interviewId, runAt: now, payload: { itemId, decision: 'extend', reason: item.kind } })
        } else {
          const final = input.decision === 'advance' || input.decision === 'reject'
          const iv = await ctx.cols.interviews.findOne({ tenantId: p.tenantId, interviewId: item.interviewId }, { projection: { _id: 0, outcome: 1, finalisedAt: 1, startedAt: 1 }, session })
          // A final decision on an interview that never finished (e.g. continuation limit) closes it: not charged,
          // and the answers already given are still evaluated so the decision has a report behind it.
          const closesOpenInterview = final && iv !== null && iv.outcome === null && iv.finalisedAt === null
          const close = closesOpenInterview ? { finalisedAt: now, billable: false, currentQuestionId: null, ...(iv.startedAt ? { evaluationStatus: 'queued' as const } : {}) } : {}
          await ctx.cols.interviews.updateOne(
            { tenantId: p.tenantId, interviewId: item.interviewId },
            { $set: { decision: input.decision, decidedBy: p.userId, decidedAt: now, updatedAt: now, ...(final ? { status: 'decided' as const } : {}), ...close }, $inc: { stateVersion: 1 } },
            { session },
          )
          if (closesOpenInterview && iv.startedAt) await enqueueJobTx(ctx, session, { jobId: `evaluate:${item.interviewId}`, tenantId: p.tenantId, kind: 'evaluate', interviewId: item.interviewId, runAt: now, payload: {} })
        }
        result = { httpStatus: 200, replayed: false, body: { itemId, interviewId: item.interviewId, kind: item.kind, decision: input.decision, resolvedBy: p.userId, resolvedAt: now.toISOString() } }
      } else {
        const current = await ctx.cols.inbox.findOne({ tenantId: p.tenantId, itemId }, { ...hide, session })
        status = 'conflict'
        result = {
          httpStatus: 409,
          replayed: false,
          body: { error: 'already_resolved', itemId, decision: current?.decision ?? null, resolvedBy: current?.resolvedBy ?? null, resolvedAt: current?.resolvedAt?.toISOString() ?? null },
        }
      }
      await ctx.cols.decisionAttempts.insertOne(
        { attemptId: newId('dec'), tenantId: p.tenantId, interviewId: item.interviewId, itemId, idempotencyKey, requestHash, requestedDecision: input.decision, requestedBy: p.userId, status, result: { httpStatus: result.httpStatus, body: result.body }, createdAt: now },
        { session },
      )
      await audit(ctx, p, correlationId, { action: won ? 'inbox.resolved' : 'inbox.decision_conflict', resourceType: 'inbox_item', resourceId: itemId, interviewId: item.interviewId, metadata: { decision: input.decision, kind: item.kind } }, session)
      return result
    })
  } catch (err) {
    if (isDuplicateKeyError(err)) {
      const stored = await replay()
      if (stored) return stored
    }
    throw err
  }
}

/** Timer: past the deadline, send ONE reminder per interval. Nothing else changes (scenario 29). */
export async function inboxReminder(ctx: AppContext, tenantId: string, payload: { itemId: string; n: number }) {
  const now = ctx.now()
  await withTransaction(ctx.database.client, async (session) => {
    const item = await ctx.cols.inbox.findOne({ tenantId, itemId: payload.itemId }, { session })
    if (!item || item.status !== 'pending' || now < item.deadlineAt) return
    const sent = await recordEffectTx(ctx, session, { effectKey: `reminder:${item.itemId}:${payload.n}`, tenantId, interviewId: item.interviewId, kind: 'inbox_reminder', detail: { itemId: item.itemId, n: payload.n } })
    if (!sent) return
    await ctx.cols.inbox.updateOne({ tenantId, itemId: item.itemId }, { $set: { lastReminderAt: now, updatedAt: now }, $inc: { reminderCount: 1 } }, { session })
    await enqueueJobTx(ctx, session, { jobId: `reminder:${item.itemId}:${payload.n + 1}`, tenantId, kind: 'inbox_reminder', interviewId: item.interviewId, runAt: new Date(now.getTime() + POLICY.reminderIntervalHours * 3_600_000), payload: { itemId: item.itemId, n: payload.n + 1 } })
  })
}

/**
 * Resume work after a human "extend" decision or after an outage — exactly
 * once, guarded by a unique side-effect key.
 */
export async function resumeWork(ctx: AppContext, tenantId: string, interviewId: string, payload: { itemId: string | null; reason: string | null }, jobId: string) {
  const now = ctx.now()
  await withTransaction(ctx.database.client, async (session) => {
    // The job id is deterministic (resume:<itemId> or resume:outage:<openedAt>:<interview>), so this runs once.
    const effectKey = jobId
    const first = await recordEffectTx(ctx, session, { effectKey, tenantId, interviewId, kind: 'resume', detail: { reason: payload.reason ?? null, itemId: payload.itemId } })
    if (!first) return
    const iv = await ctx.cols.interviews.findOne({ tenantId, interviewId }, { session })
    if (!iv) return
    const set: Record<string, unknown> = { updatedAt: now }
    if (payload.reason === 'expiry') {
      // Re-open an expired interview with a fresh window. No charge was made for expiry.
      const deadlineAt = new Date(now.getTime() + POLICY.resumeWindowHours * 3_600_000)
      if (!iv.startedAt) {
        // Expired before it was ever started (G1): it is scheduled again, with a new deadline and its own expiry timer.
        Object.assign(set, { status: 'scheduled', outcome: null, finalisedAt: null, billable: null, evaluationStatus: 'not_started', deadlineAt })
        await enqueueJobTx(ctx, session, { jobId: `expiry:${interviewId}:not_started:extended:${payload.itemId}`, tenantId, kind: 'expiry', interviewId, runAt: deadlineAt, payload: { notStarted: true } })
      } else {
        Object.assign(set, { status: 'interrupted', outcome: null, finalisedAt: null, billable: null, deadlineAt, interruptedAt: now })
        await enqueueJobTx(ctx, session, { jobId: `expiry:${interviewId}:extended:${payload.itemId}`, tenantId, kind: 'expiry', interviewId, runAt: expiryAt(deadlineAt, now), payload: { interruptionNo: iv.interruptionCount } })
      }
    }
    if (payload.reason === 'continuation_limit') Object.assign(set, { continuationAllowance: iv.continuationAllowance + 1 })
    if (payload.reason === 'outage_recovered' || payload.reason === 'expiry') {
      await recordEffectTx(ctx, session, { effectKey: `notify:${effectKey}`, tenantId, interviewId, kind: 'notification', detail: { message: 'invite_to_continue' } })
    }
    await ctx.cols.interviews.updateOne({ tenantId, interviewId }, { $set: set, $inc: { stateVersion: 1 } }, { session })
    await audit(ctx, { kind: 'system', actorId: 'system:resume', tenantId }, effectKey, { action: 'interview.resumed_by_decision', resourceType: 'interview', resourceId: interviewId, interviewId, metadata: { reason: payload.reason ?? null } }, session)
  })
}
