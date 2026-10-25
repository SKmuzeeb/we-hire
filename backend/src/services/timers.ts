import type { AppContext } from '../app/context.ts'
import { withTransaction } from '../db/collections.ts'
import type { JobDoc, JobKind } from '../db/types.ts'
import { POLICY } from '../domain/policies.ts'
import { finalise, interrupt } from '../domain/reducer.ts'
import { audit } from './audit.ts'
import { evaluateInterview } from './evaluation.ts'
import { executeEffects, saveInterview } from './effects.ts'
import { inboxReminder, resumeWork } from './inbox.ts'
import { sendEmailJob } from './invites.ts'
import type { JobHandler } from './jobs.ts'
import { checkOutage, outageCheck } from './outage.ts'
import { applyPendingEvents } from './pipeline.ts'

/** Pause → interruption when a network drop outlasts the threshold with no restore event. */
async function pauseTimeout(ctx: AppContext, job: JobDoc) {
  let outage = false
  let at: Date | null = null
  await withTransaction(ctx.database.client, async (session) => {
    const iv = await ctx.cols.interviews.findOne({ tenantId: job.tenantId, interviewId: job.interviewId! }, { projection: { _id: 0 }, session })
    if (!iv || iv.status !== 'paused' || iv.droppedAt?.getTime() !== Number(job.payload.droppedAtMs)) return
    const next = { ...iv, progress: iv.progress.map((p) => ({ ...p })) }
    at = new Date(iv.droppedAt.getTime() + POLICY.pauseThresholdS * 1000)
    const effects = interrupt(next, at, 'candidate', 'network')
    await saveInterview(ctx, session, iv, next)
    outage = await executeEffects(ctx, session, next, effects)
    await audit(ctx, { kind: 'system', actorId: 'system:timer', tenantId: iv.tenantId }, job.jobId, { action: 'interview.interrupted', resourceType: 'interview', resourceId: iv.interviewId, interviewId: iv.interviewId, metadata: { reason: 'pause_timeout' } }, session)
  })
  if (outage && at) await checkOutage(ctx, at)
}

/**
 * Expiry policy (scenario 13): still interrupted at min(deadline, interruptedAt + 48 h) → expired, answers kept,
 * no charge, human decides. G1: an interview still `scheduled` (never started) at its deadline expires the same way.
 */
async function expiry(ctx: AppContext, job: JobDoc) {
  await withTransaction(ctx.database.client, async (session) => {
    const iv = await ctx.cols.interviews.findOne({ tenantId: job.tenantId, interviewId: job.interviewId! }, { projection: { _id: 0 }, session })
    if (!iv) return
    const notStartedExpiry = job.payload.notStarted === true
    // A not-started timer only applies if it is still scheduled AND the (possibly extended) deadline has passed.
    if (notStartedExpiry && (iv.status !== 'scheduled' || iv.deadlineAt.getTime() > job.runAt.getTime())) return
    if (!notStartedExpiry && (iv.status !== 'interrupted' || iv.interruptionCount !== Number(job.payload.interruptionNo))) return
    const next = { ...iv, progress: iv.progress.map((p) => ({ ...p })) }
    const effects = finalise(next, job.runAt, 'expired')
    await saveInterview(ctx, session, iv, next)
    await executeEffects(ctx, session, next, effects)
    await audit(ctx, { kind: 'system', actorId: 'system:timer', tenantId: iv.tenantId }, job.jobId, { action: 'interview.expired', resourceType: 'interview', resourceId: iv.interviewId, interviewId: iv.interviewId, metadata: { neverStarted: notStartedExpiry } }, session)
  })
}

export const jobHandlers: Record<JobKind, JobHandler> = {
  apply_events: async (ctx, job) => {
    await applyPendingEvents(ctx, job.tenantId, job.interviewId!)
  },
  pause_timeout: pauseTimeout,
  expiry,
  evaluate: async (ctx, job) => {
    await evaluateInterview(ctx, job.tenantId, job.interviewId!)
  },
  inbox_reminder: async (ctx, job) => inboxReminder(ctx, job.tenantId, { itemId: String(job.payload.itemId), n: Number(job.payload.n) }),
  resume: async (ctx, job) =>
    resumeWork(ctx, job.tenantId, job.interviewId!, { itemId: job.payload.itemId ? String(job.payload.itemId) : null, reason: job.payload.reason ? String(job.payload.reason) : null }, job.jobId),
  outage_check: async (ctx, job) => {
    await outageCheck(ctx, { n: Number(job.payload.n), openedAtMs: Number(job.payload.openedAtMs) })
  },
  send_email: sendEmailJob,
}
