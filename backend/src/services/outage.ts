import type { ClientSession } from 'mongodb'
import type { AppContext } from '../app/context.ts'
import { POLICY } from '../domain/policies.ts'
import { enqueueJobTx } from './effects.ts'

/**
 * Outage policy (scenario 17). Platform/vendor-caused interruptions are
 * counted in a sliding window across the platform. At the threshold the
 * circuit breaker opens:
 *   - no new interviews start (start events are rejected and must be retried),
 *   - no outbound contact calls are made,
 *   - affected interviews are flagged `outageAffected` and are never charged
 *     for the failure (only a later, genuinely completed interview is charged once).
 * It closes after a quiet period; affected interviews are then invited to
 * continue, staggered to avoid a thundering herd.
 */
export async function isOutageOpen(ctx: AppContext, session?: ClientSession): Promise<boolean> {
  const s = await ctx.cols.systemState.findOne({ key: 'outage' }, { session })
  return s?.status === 'open'
}

export async function checkOutage(ctx: AppContext, at: Date) {
  const since = new Date(at.getTime() - POLICY.outageWindowS * 1000)
  const recent = await ctx.cols.interviews.countDocuments({ interruptionCause: { $in: ['platform', 'vendor'] }, interruptedAt: { $gte: since, $lte: at } })
  if (recent < POLICY.outageThreshold) return { opened: false, recent }
  const r = await ctx.cols.systemState.findOneAndUpdate(
    { key: 'outage', status: { $ne: 'open' } },
    { $set: { key: 'outage', status: 'open', openedAt: at, closedAt: null, triggerCount: recent, updatedAt: ctx.now() } },
    { upsert: true, returnDocument: 'after' },
  ).catch(() => null) // a concurrent opener won the upsert race
  await ctx.cols.interviews.updateMany(
    { interruptionCause: { $in: ['platform', 'vendor'] }, interruptedAt: { $gte: since }, status: 'interrupted' },
    { $set: { outageAffected: true } },
  )
  if (r) await enqueueJobTx(ctx, undefined, { jobId: `outage_check:${at.getTime()}:1`, tenantId: 'system', kind: 'outage_check', interviewId: null, runAt: new Date(at.getTime() + 60_000), payload: { n: 1, openedAtMs: at.getTime() } })
  return { opened: Boolean(r), recent }
}

/** Timer: close the breaker after a quiet period and invite affected interviews back, staggered. */
export async function outageCheck(ctx: AppContext, payload: { n: number; openedAtMs: number }) {
  const now = ctx.now()
  const quietSince = new Date(now.getTime() - POLICY.outageQuietS * 1000)
  const stillFailing = await ctx.cols.interviews.countDocuments({ interruptionCause: { $in: ['platform', 'vendor'] }, interruptedAt: { $gte: quietSince } })
  if (stillFailing > 0) {
    await enqueueJobTx(ctx, undefined, { jobId: `outage_check:${payload.openedAtMs}:${payload.n + 1}`, tenantId: 'system', kind: 'outage_check', interviewId: null, runAt: new Date(now.getTime() + 60_000), payload: { n: payload.n + 1, openedAtMs: payload.openedAtMs } })
    return { closed: false }
  }
  const closed = await ctx.cols.systemState.updateOne({ key: 'outage', status: 'open' }, { $set: { status: 'closed', closedAt: now, updatedAt: now } })
  if (closed.modifiedCount === 0) return { closed: false }
  const affected = await ctx.cols.interviews
    .find({ outageAffected: true, status: 'interrupted' }, { projection: { _id: 0, tenantId: 1, interviewId: 1 } })
    .sort({ interruptedAt: 1 })
    .toArray()
  let i = 0
  for (const a of affected) {
    await enqueueJobTx(ctx, undefined, {
      jobId: `resume:outage:${payload.openedAtMs}:${a.interviewId}`,
      tenantId: a.tenantId,
      kind: 'resume',
      interviewId: a.interviewId,
      runAt: new Date(now.getTime() + i++ * POLICY.outageStaggerS * 1000),
      payload: { reason: 'outage_recovered', itemId: null, decision: null },
    })
  }
  return { closed: true, invited: affected.length }
}
