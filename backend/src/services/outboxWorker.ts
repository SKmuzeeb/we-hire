import type { AppContext } from '../app/context.ts'
import type { OutboxDoc } from '../db/types.ts'
import { redact } from '../observability/redact.ts'
import { evaluateAnswer } from './evaluation.ts'

export const MAX_OUTBOX_ATTEMPTS = 5

/**
 * Claim one due outbox event. Pending events whose retry time has passed, and
 * `processing` events whose lease expired (the worker crashed), are both
 * claimable — this is how work resumes after a restart. Atomic: two workers
 * can never claim the same event at the same time.
 */
export async function claimNext(ctx: AppContext): Promise<OutboxDoc | null> {
  const now = ctx.now()
  return ctx.cols.outbox.findOneAndUpdate(
    {
      attempts: { $lt: MAX_OUTBOX_ATTEMPTS },
      $or: [
        { status: 'pending', $or: [{ lockedUntil: null }, { lockedUntil: { $lte: now } }] },
        { status: 'processing', lockedUntil: { $lte: now } },
      ],
    },
    { $set: { status: 'processing', lockedUntil: new Date(now.getTime() + ctx.config.OUTBOX_LEASE_MS) }, $inc: { attempts: 1 } },
    { sort: { createdAt: 1 }, returnDocument: 'after', projection: { _id: 0 } },
  )
}

async function handle(ctx: AppContext, evt: OutboxDoc) {
  switch (evt.eventType) {
    case 'answer.persisted':
      await evaluateAnswer(ctx, { messageId: evt.eventId, tenantId: evt.tenantId, answerId: String(evt.payload.answerId) })
      return
    case 'interview.completed':
      // Reserved for notifications; nothing external is called in this prototype.
      return
  }
}

/** Process at most one event. Returns false when nothing was due. */
export async function processOne(ctx: AppContext): Promise<boolean> {
  const evt = await claimNext(ctx)
  if (!evt) return false
  try {
    await handle(ctx, evt)
    await ctx.cols.outbox.updateOne({ eventId: evt.eventId, status: 'processing' }, { $set: { status: 'done', processedAt: ctx.now(), lockedUntil: null, lastError: null } })
  } catch (err) {
    const failedForGood = evt.attempts >= MAX_OUTBOX_ATTEMPTS
    const backoffMs = Math.min(60_000, 1000 * 2 ** evt.attempts)
    await ctx.cols.outbox.updateOne(
      { eventId: evt.eventId },
      {
        $set: {
          status: failedForGood ? 'failed' : 'pending',
          lockedUntil: failedForGood ? null : new Date(ctx.now().getTime() + backoffMs),
          lastError: redact(err instanceof Error ? err.message : String(err)).slice(0, 300),
        },
      },
    )
  }
  return true
}

export async function drainOutbox(ctx: AppContext, max = 100): Promise<number> {
  let n = 0
  while (n < max && (await processOne(ctx))) n++
  return n
}

/** Polling loop inside the API process. `stop()` waits for the in-flight event to finish. */
export function startOutboxWorker(ctx: AppContext, pollMs: number, onError: (err: unknown) => void) {
  let stopped = false
  let running: Promise<void> = Promise.resolve()
  const tick = async () => {
    if (stopped) return
    try {
      await drainOutbox(ctx, 20)
    } catch (err) {
      onError(err)
    }
  }
  const timer = setInterval(() => {
    running = running.then(tick)
  }, pollMs)
  return {
    async stop() {
      stopped = true
      clearInterval(timer)
      await running
    },
  }
}
