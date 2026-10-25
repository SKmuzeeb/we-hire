import type { AppContext } from '../app/context.ts'
import { claimJob, drainJobs, runClaimed } from './jobs.ts'
import { sweepSilentInterviews } from './presence.ts'
import { jobHandlers } from './timers.ts'

/** Run every due job once (tests and the simulator use this with a virtual clock). */
export const drainAll = (ctx: AppContext, max = 100_000) => drainJobs(ctx, jobHandlers, max)

/**
 * Worker loop. Runs inside the API process (RUN_WORKER=true) or alone
 * (`npm run worker`). Any number of workers can run: jobs are claimed with an
 * atomic lease, and a worker killed with kill -9 simply loses its lease.
 */
export function startWorker(ctx: AppContext, opts: { pollMs: number; concurrency: number; onError: (err: unknown) => void }) {
  let stopped = false
  const loops: Promise<void>[] = []
  const loop = async () => {
    while (!stopped) {
      try {
        const job = await claimJob(ctx)
        if (job) {
          await runClaimed(ctx, job, jobHandlers)
          continue
        }
      } catch (err) {
        opts.onError(err)
      }
      await new Promise((r) => setTimeout(r, opts.pollMs))
    }
  }
  for (let i = 0; i < opts.concurrency; i++) loops.push(loop())
  // G5: every 15 s, interrupt live interviews whose browser stopped sending heartbeats.
  const sweep = setInterval(() => void sweepSilentInterviews(ctx).catch(opts.onError), 15_000)
  return {
    async stop() {
      stopped = true
      clearInterval(sweep)
      await Promise.all(loops)
    },
  }
}
