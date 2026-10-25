import type { ClientSession } from 'mongodb'
import type { AppContext } from '../app/context.ts'
import { isDuplicateKeyError } from '../db/collections.ts'
import type { JobDoc, JobKind, SideEffectDoc } from '../db/types.ts'
import { redact } from '../observability/redact.ts'

export const MAX_JOB_ATTEMPTS = 6

/**
 * Enqueue a job inside the caller's transaction. jobId is a deterministic
 * effect key, so re-running the step that produced it can never create a
 * second job. Duplicate inserts are ignored.
 */
export async function enqueueJob(
  ctx: AppContext,
  job: { jobId: string; tenantId: string; kind: JobKind; interviewId: string | null; runAt: Date; payload?: JobDoc['payload'] },
  session?: ClientSession,
) {
  try {
    await ctx.cols.jobs.insertOne(
      { ...job, payload: job.payload ?? {}, status: 'pending', attempts: 0, lockedUntil: null, lastError: null, createdAt: ctx.now(), doneAt: null, lane: ctx.jobLane ?? null },
      { session },
    )
    return true
  } catch (err) {
    if (isDuplicateKeyError(err)) return false
    throw err
  }
}

/**
 * Execute an external side effect at most once. The effect is recorded under
 * a unique effectKey in the same transaction as any state change, so a crash
 * and retry finds the record and skips it (A1: 0 side effects executed twice).
 */
export async function recordSideEffectOnce(ctx: AppContext, effect: Omit<SideEffectDoc, 'createdAt'>, session?: ClientSession): Promise<boolean> {
  try {
    await ctx.cols.sideEffects.insertOne({ ...effect, createdAt: ctx.now() }, { session })
    return true
  } catch (err) {
    if (isDuplicateKeyError(err)) return false
    throw err
  }
}

/**
 * Claim one due job. Pending jobs whose runAt has passed, and processing jobs
 * whose lease expired (their worker died — e.g. kill -9), are claimable.
 * findOneAndUpdate is atomic, so two workers never hold the same job.
 */
export async function claimJob(ctx: AppContext, kinds?: JobKind[]): Promise<JobDoc | null> {
  const now = ctx.now()
  const lane = ctx.jobLane ?? null
  return ctx.cols.jobs.findOneAndUpdate(
    {
      ...(kinds ? { kind: { $in: kinds } } : {}),
      attempts: { $lt: MAX_JOB_ATTEMPTS },
      // Only this context's lane (`lane: null` also matches jobs written before lanes existed).
      // The lane sits inside each branch so both use the (lane, status, runAt) index directly.
      $or: [
        { lane: lane, status: 'pending', runAt: { $lte: now } },
        { lane: lane, status: 'processing', lockedUntil: { $lte: now } },
      ],
    },
    { $set: { status: 'processing', lockedUntil: new Date(now.getTime() + ctx.config.JOB_LEASE_MS) }, $inc: { attempts: 1 } },
    { sort: { runAt: 1 }, returnDocument: 'after', projection: { _id: 0 } },
  )
}

export type JobHandler = (ctx: AppContext, job: JobDoc) => Promise<void>

export async function runClaimed(ctx: AppContext, job: JobDoc, handlers: Partial<Record<JobKind, JobHandler>>) {
  try {
    const handler = handlers[job.kind]
    if (!handler) throw new Error(`no handler for job kind ${job.kind}`)
    await handler(ctx, job)
    await ctx.cols.jobs.updateOne({ jobId: job.jobId, status: 'processing' }, { $set: { status: 'done', doneAt: ctx.now(), lockedUntil: null, lastError: null } })
  } catch (err) {
    const dead = job.attempts >= MAX_JOB_ATTEMPTS
    const backoffMs = Math.min(60_000, 500 * 2 ** job.attempts) + Math.floor(Math.random() * 250)
    await ctx.cols.jobs.updateOne(
      { jobId: job.jobId },
      {
        $set: {
          status: dead ? 'failed' : 'pending',
          runAt: new Date(ctx.now().getTime() + backoffMs),
          lockedUntil: null,
          lastError: redact(err instanceof Error ? err.message : String(err)).slice(0, 300),
        },
      },
    )
  }
}

/** Run due jobs until none are left (or `max` reached). Returns how many ran. */
export async function drainJobs(ctx: AppContext, handlers: Partial<Record<JobKind, JobHandler>>, max = 10_000, kinds?: JobKind[]): Promise<number> {
  let n = 0
  while (n < max) {
    const job = await claimJob(ctx, kinds)
    if (!job) break
    await runClaimed(ctx, job, handlers)
    n++
  }
  return n
}
