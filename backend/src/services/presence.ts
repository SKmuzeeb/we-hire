import type { AppContext, Principal } from '../app/context.ts'
import { AppError } from '../app/errors.ts'
import { withTransaction } from '../db/collections.ts'
import { POLICY } from '../domain/policies.ts'
import { interrupt } from '../domain/reducer.ts'
import { audit } from './audit.ts'
import { executeEffects, saveInterview } from './effects.ts'
import { checkOutage } from './outage.ts'

/**
 * Silent-disappearance detection (G5).
 *
 * A browser that is offline reports the drop itself when it reconnects ("offline from X to Y").
 * A browser that is simply GONE — tab closed, laptop dead — never reports anything, so the open
 * interview room sends a heartbeat every ~15 s, and a periodic sweep interrupts any in-progress
 * interview whose last heartbeat is older than POLICY.presenceTimeoutS. From there the normal
 * rules apply: the expiry timer, the Inbox, and continuation when the candidate reopens the link.
 */
export async function heartbeat(ctx: AppContext, principal: Principal) {
  if (principal.kind !== 'candidate') throw new AppError(403, 'forbidden', 'Candidate access only')
  const r = await ctx.cols.interviews.updateOne(
    { tenantId: principal.tenantId, interviewId: principal.interviewId, status: { $in: ['in_progress', 'paused'] } },
    { $set: { lastSeenAt: ctx.now() } },
  )
  return { ok: true, live: r.matchedCount === 1 }
}

/** Interrupt live interviews whose browser stopped sending heartbeats. Returns how many were interrupted. */
export async function sweepSilentInterviews(ctx: AppContext, limit = 100): Promise<number> {
  const now = ctx.now()
  const staleBefore = new Date(now.getTime() - POLICY.presenceTimeoutS * 1000)
  const stale = await ctx.cols.interviews
    .find({ status: { $in: ['in_progress', 'paused'] }, lastSeenAt: { $ne: null, $lt: staleBefore } }, { projection: { _id: 0, tenantId: 1, interviewId: 1 } })
    .limit(limit)
    .toArray()
  let n = 0
  for (const s of stale) {
    let outageAt: Date | null = null
    await withTransaction(ctx.database.client, async (session) => {
      const iv = await ctx.cols.interviews.findOne({ tenantId: s.tenantId, interviewId: s.interviewId }, { projection: { _id: 0 }, session })
      // Re-check inside the transaction: a heartbeat or event may have arrived since the query.
      if (!iv || !['in_progress', 'paused'].includes(iv.status) || !iv.lastSeenAt || iv.lastSeenAt >= staleBefore) return
      const next = { ...iv, progress: iv.progress.map((p) => ({ ...p })) }
      // Same rule as a reported drop: it became an interruption once the pause threshold passed.
      const at = new Date(Math.max(iv.lastSeenAt.getTime(), iv.droppedAt?.getTime() ?? 0) + POLICY.pauseThresholdS * 1000)
      const effects = interrupt(next, at, 'candidate', 'browser_gone')
      next.lastSeenAt = null
      await saveInterview(ctx, session, iv, next)
      if (await executeEffects(ctx, session, next, effects)) outageAt = at
      await audit(ctx, { kind: 'system', actorId: 'system:presence', tenantId: iv.tenantId }, `presence:${iv.interviewId}:${iv.lastSeenAt.getTime()}`, { action: 'interview.interrupted', resourceType: 'interview', resourceId: iv.interviewId, interviewId: iv.interviewId, metadata: { reason: 'no_heartbeat' } }, session)
      n++
    })
    if (outageAt) await checkOutage(ctx, outageAt)
  }
  return n
}
