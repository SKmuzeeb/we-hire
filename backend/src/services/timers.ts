import type { AppContext } from '../app/context.ts'
import { withTransaction } from '../db/collections.ts'
import type { JobDoc, JobKind } from '../db/types.ts'
import { nextContactTime, POLICY, withinContactWindow } from '../domain/policies.ts'
import { finalise, interrupt } from '../domain/reducer.ts'
import { audit } from './audit.ts'
import { evaluateInterview } from './evaluation.ts'
import { enqueueJobTx, executeEffects, recordEffectTx, saveInterview } from './effects.ts'
import { inboxReminder, resumeWork } from './inbox.ts'
import { sendEmailJob } from './invites.ts'
import type { JobHandler } from './jobs.ts'
import { checkOutage, isOutageOpen, outageCheck } from './outage.ts'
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

/** Expiry policy (scenario 13): still interrupted at min(deadline, interruptedAt + 48 h) → expired, answers kept, no charge, human decides. */
async function expiry(ctx: AppContext, job: JobDoc) {
  await withTransaction(ctx.database.client, async (session) => {
    const iv = await ctx.cols.interviews.findOne({ tenantId: job.tenantId, interviewId: job.interviewId! }, { projection: { _id: 0 }, session })
    if (!iv || iv.status !== 'interrupted' || iv.interruptionCount !== Number(job.payload.interruptionNo)) return
    const next = { ...iv, progress: iv.progress.map((p) => ({ ...p })) }
    const effects = finalise(next, job.runAt, 'expired')
    await saveInterview(ctx, session, iv, next)
    await executeEffects(ctx, session, next, effects)
    await audit(ctx, { kind: 'system', actorId: 'system:timer', tenantId: iv.tenantId }, job.jobId, { action: 'interview.expired', resourceType: 'interview', resourceId: iv.interviewId, interviewId: iv.interviewId, metadata: {} }, session)
  })
}

/**
 * Contact policy (scenarios 11–12): place the call only inside the candidate's
 * local window, never after do-not-contact, never during an outage. The "dial"
 * is recorded once per attempt (unique side-effect key). The result arrives as
 * a `contact.attempt_result` event; voicemail content is never stored as an answer.
 */
async function contactCall(ctx: AppContext, job: JobDoc) {
  const now = ctx.now()
  const attemptNo = Number(job.payload.attemptNo)
  const iv = await ctx.cols.interviews.findOne({ tenantId: job.tenantId, interviewId: job.interviewId! }, { projection: { _id: 0 } })
  if (!iv || iv.status !== 'interrupted') return
  const cand = await ctx.cols.candidates.findOne({ tenantId: iv.tenantId, candidateId: iv.candidateId }, { projection: { doNotContact: 1 } })
  if (cand?.doNotContact) {
    await recordEffectTx(ctx, undefined, { effectKey: `call_skipped:${iv.interviewId}:${attemptNo}`, tenantId: iv.tenantId, interviewId: iv.interviewId, kind: 'notification', detail: { reason: 'do_not_contact' } })
    return
  }
  if ((await isOutageOpen(ctx)) || !withinContactWindow(now, iv.timezone)) {
    const next = nextContactTime(new Date(now.getTime() + 60_000), iv.timezone)
    await enqueueJobTx(ctx, undefined, { jobId: `${job.jobId}:deferred:${next.at.getTime()}`, tenantId: iv.tenantId, kind: 'contact_call', interviewId: iv.interviewId, runAt: next.at, payload: { attemptNo } })
    return
  }
  await withTransaction(ctx.database.client, async (session) => {
    const local = nextContactTime(now, iv.timezone).local
    await ctx.cols.contactAttempts.updateOne(
      { tenantId: iv.tenantId, interviewId: iv.interviewId, attemptNo },
      { $setOnInsert: { tenantId: iv.tenantId, interviewId: iv.interviewId, attemptNo, scheduledFor: job.runAt, localTime: local, outcome: null, createdAt: now } },
      { upsert: true, session },
    )
    await recordEffectTx(ctx, session, { effectKey: `call:${iv.interviewId}:${attemptNo}`, tenantId: iv.tenantId, interviewId: iv.interviewId, kind: 'contact_call', detail: { attemptNo, localTime: local } })
    await ctx.cols.interviews.updateOne({ tenantId: iv.tenantId, interviewId: iv.interviewId }, { $max: { contactAttempts: attemptNo }, $set: { updatedAt: now } }, { session })
  })
}

export const jobHandlers: Record<JobKind, JobHandler> = {
  apply_events: async (ctx, job) => {
    await applyPendingEvents(ctx, job.tenantId, job.interviewId!)
  },
  pause_timeout: pauseTimeout,
  expiry,
  contact_call: contactCall,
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
