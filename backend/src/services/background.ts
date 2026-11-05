import type { AppContext } from '../app/context.ts'
import { claimJob, runClaimed } from './jobs.ts'
import { sweepSilentInterviews } from './presence.ts'
import { jobHandlers } from './timers.ts'

/**
 * Serverless worker. On Vercel there is no long-running process, so after each
 * API response the function keeps running briefly (waitUntil) and works off due
 * jobs here; a cron call to /internal/tick does the same when nobody is online.
 * It is the same claim/lease code as the long-running worker, so any number of
 * function instances can run it at once safely.
 */
const SWEEP_EVERY_MS = 15_000
let lastSweep = 0
let running: Promise<number> | null = null

export function runBackground(ctx: AppContext, opts: { budgetMs: number; concurrency?: number; onError: (err: unknown) => void }): Promise<number> {
  // One drain per instance at a time; later requests just ride along with it.
  running ??= drain(ctx, opts).finally(() => {
    running = null
  })
  return running
}

async function drain(ctx: AppContext, opts: { budgetMs: number; concurrency?: number; onError: (err: unknown) => void }) {
  const deadline = Date.now() + opts.budgetMs
  if (Date.now() - lastSweep >= SWEEP_EVERY_MS) {
    lastSweep = Date.now()
    await sweepSilentInterviews(ctx).catch(opts.onError)
  }
  let ran = 0
  const lane = async () => {
    while (Date.now() < deadline) {
      try {
        const job = await claimJob(ctx)
        if (!job) return
        await runClaimed(ctx, job, jobHandlers)
        ran++
      } catch (err) {
        opts.onError(err)
        return
      }
    }
  }
  await Promise.all(Array.from({ length: opts.concurrency ?? 4 }, lane))
  return ran
}
