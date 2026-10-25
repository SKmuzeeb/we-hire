import { MongoError, type ClientSession } from 'mongodb'
import type { AppContext } from '../app/context.ts'
import type { HumanDecision, InboxKind, InterviewDoc, JobKind } from '../db/types.ts'
import { newId } from '../domain/ids.ts'
import { chargeKey, POLICY } from '../domain/policies.ts'
import type { Effect } from '../domain/reducer.ts'

/**
 * Upsert-based writes: inside a transaction an insert that hits a unique
 * index would abort the whole transaction, so every "create once" write uses
 * `$setOnInsert` with an upsert keyed on the unique fields instead.
 */
export async function enqueueJobTx(ctx: AppContext, session: ClientSession | undefined, job: { jobId: string; tenantId: string; kind: JobKind; interviewId: string | null; runAt: Date; payload?: Record<string, string | number | boolean | null> }) {
  const r = await ctx.cols.jobs.updateOne(
    { jobId: job.jobId },
    { $setOnInsert: { ...job, payload: job.payload ?? {}, status: 'pending', attempts: 0, lockedUntil: null, lastError: null, createdAt: ctx.now(), doneAt: null, lane: ctx.jobLane ?? null } },
    { upsert: true, session },
  )
  return r.upsertedCount === 1
}

export async function recordEffectTx(ctx: AppContext, session: ClientSession | undefined, effect: { effectKey: string; tenantId: string; interviewId: string | null; kind: 'contact_call' | 'inbox_reminder' | 'resume' | 'notification'; detail: Record<string, string | number | boolean | null> }) {
  const r = await ctx.cols.sideEffects.updateOne({ effectKey: effect.effectKey }, { $setOnInsert: { ...effect, createdAt: ctx.now() } }, { upsert: true, session })
  return r.upsertedCount === 1
}

export async function createInboxItemTx(ctx: AppContext, session: ClientSession | undefined, iv: Pick<InterviewDoc, 'tenantId' | 'interviewId'>, kind: InboxKind, summary: string, allowed: HumanDecision[]) {
  const now = ctx.now()
  const itemId = `inb_${iv.interviewId}_${kind}`
  const deadlineAt = new Date(now.getTime() + POLICY.inboxDeadlineHours * 3_600_000)
  const r = await ctx.cols.inbox.updateOne(
    { tenantId: iv.tenantId, interviewId: iv.interviewId, kind },
    {
      $setOnInsert: {
        itemId,
        tenantId: iv.tenantId,
        interviewId: iv.interviewId,
        kind,
        summary,
        allowedDecisions: allowed,
        deadlineAt,
        status: 'pending',
        decision: null,
        decisionReason: null,
        resolvedBy: null,
        resolvedAt: null,
        reminderCount: 0,
        lastReminderAt: null,
        createdAt: now,
        updatedAt: now,
      },
    },
    { upsert: true, session },
  )
  if (r.upsertedCount === 1) {
    await enqueueJobTx(ctx, session, { jobId: `reminder:${itemId}:1`, tenantId: iv.tenantId, kind: 'inbox_reminder', interviewId: iv.interviewId, runAt: deadlineAt, payload: { itemId, n: 1 } })
  }
  return r.upsertedCount === 1
}

/** Commit the reducer's effects in the caller's transaction. Returns true if an outage signal was raised. */
export async function executeEffects(ctx: AppContext, session: ClientSession, iv: InterviewDoc, effects: Effect[]): Promise<boolean> {
  let outage = false
  for (const e of effects) {
    switch (e.kind) {
      case 'charge':
        // N3: one charge per interview — keyed upsert + unique index; can never be written twice.
        await ctx.cols.billingLedger.updateOne(
          { tenantId: iv.tenantId, interviewId: iv.interviewId, entryType: 'interview_charge' },
          {
            $setOnInsert: {
              ledgerEntryId: newId('led'),
              tenantId: iv.tenantId,
              interviewId: iv.interviewId,
              idempotencyKey: chargeKey(iv.interviewId),
              entryType: 'interview_charge',
              amount: ctx.config.BILLING_UNIT_AMOUNT,
              currency: ctx.config.BILLING_CURRENCY,
              status: 'recorded',
              createdAt: ctx.now(),
            },
          },
          { upsert: true, session },
        )
        break
      case 'inbox':
        await createInboxItemTx(ctx, session, iv, e.inboxKind, e.summary, e.allowed)
        break
      case 'job':
        await enqueueJobTx(ctx, session, { jobId: e.key, tenantId: iv.tenantId, kind: e.jobKind, interviewId: iv.interviewId, runAt: e.runAt, payload: e.payload })
        break
      case 'outage_signal':
        outage = true
        break
    }
  }
  return outage
}

/** Persist a new interview state with optimistic concurrency (stateVersion). Throws on a concurrent change. */
export async function saveInterview(ctx: AppContext, session: ClientSession, before: InterviewDoc, after: InterviewDoc) {
  const next = { ...after, stateVersion: before.stateVersion + 1, updatedAt: ctx.now() }
  const r = await ctx.cols.interviews.replaceOne({ tenantId: before.tenantId, interviewId: before.interviewId, stateVersion: before.stateVersion }, next, { session })
  if (r.matchedCount !== 1) {
    // Ask the driver to retry the whole transaction against fresh state.
    const err = new MongoError('interview state changed concurrently')
    err.addErrorLabel('TransientTransactionError')
    throw err
  }
  return next
}
