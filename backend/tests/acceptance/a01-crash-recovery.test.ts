import { spawn, type ChildProcess } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest'
import type { Principal } from '../../src/app/context.ts'
import { SEED } from '../../src/db/seed.ts'
import { checkInvariants } from '../../src/services/invariants.ts'
import { createInterview } from '../../src/services/interviews.ts'
import { ingestEvents } from '../../src/services/pipeline.ts'
import { QUESTION_SETS, ANSWER_STYLES } from '../../src/simulator/synthetic.ts'
import { createTestApp, TEST_SECRET, type TestApp } from '../helpers/testApp.ts'

const backendDir = fileURLToPath(new URL('../..', import.meta.url))
let t: TestApp

function spawnWorker(dbName: string): ChildProcess {
  return spawn(process.execPath, ['--import', 'tsx', 'src/worker.ts'], {
    cwd: backendDir,
    env: {
      ...process.env,
      NODE_ENV: 'development',
      MONGODB_URI: inject('mongoUri'),
      MONGODB_DB_NAME: dbName,
      AUTH_SECRET: TEST_SECRET,
      LLM_PROVIDER: 'stub',
      EMAIL_PROVIDER: 'log',
      CREDITS_REQUIRED: 'false',
      CODE_RUNNER: 'local',
      WORKER_POLL_MS: '50',
      JOB_LEASE_MS: '1500',
      WORKER_CONCURRENCY: '4',
    },
    stdio: process.env.A1_DEBUG ? 'inherit' : 'ignore',
  })
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

beforeAll(async () => {
  t = await createTestApp()
})
afterAll(async () => t.close())

describe('A1 crash recovery (real kill -9 of the worker process)', () => {
  it('kills the worker 3 times mid-batch: 0 lost answers, 0 duplicate charges, 0 duplicate Inbox items, 0 side effects twice', async () => {
    const recruiter: Principal = { kind: 'user', userId: SEED.users.acmeRecruiter, tenantId: SEED.tenants.acme, role: 'recruiter' }
    const vendor: Principal = { kind: 'system', actorId: 'vendor:a1', tenantId: SEED.tenants.acme }
    const N = 24
    const ids: string[] = []
    for (let i = 0; i < N; i++) {
      const r = await createInterview(t.ctx, recruiter, 'a1', {
        candidate: { name: `A1 synthetic ${i}`, email: `a1-${i}@candidate.example.test` },
        jobDescriptionId: SEED.jd.acme,
        channel: 'voice',
        timezone: 'Asia/Kolkata',
        plannedDurationMin: 10,
        deadlineHours: 72,
        questionCount: 8,
        questions: QUESTION_SETS.backend_core,
      })
      ids.push(r.interview.interviewId)
    }
    // Full event streams; one third of interviews also drop and continue mid-way.
    const t0 = Date.now()
    const streams = ids.map((id, n) => {
      let seq = 0
      const ev = (type: string, payload: Record<string, unknown> = {}) => ({ eventId: `a1-${id}-${++seq}`, interviewId: id, type, seq, occurredAt: new Date(t0 + seq * 1000).toISOString(), source: 'simulator', payload })
      const out = [ev('interview.started')]
      for (let q = 1; q <= 8; q++) {
        const questionId = `${id}_q${q}`
        out.push(ev('question.asked', { questionId }), ev('question.audio_completed', { questionId }), ev('answer.segment', { questionId, transcript: ANSWER_STYLES.good(q - 1) }), ev('answer.completed', { questionId }))
        if (n % 3 === 0 && q === 4) out.push(ev('connection.dropped', { reason: 'device_off' }), ev('interview.started'))
      }
      return out
    })
    const all = streams.flat()
    const half = Math.floor(all.length / 2)

    const log = (m: string) => process.env.A1_DEBUG && console.log(`[A1] ${m}`)
    let worker = spawnWorker(t.dbName)
    log(`spawned worker ${worker.pid}; ingesting ${half} of ${all.length} events`)
    await ingestEvents(t.ctx, vendor, all.slice(0, half)) // "API" stores events; the worker applies them
    log('first half stored')
    const kills: number[] = []
    for (let k = 0; k < 3; k++) {
      await sleep(250 + Math.floor(Math.random() * 500))
      const exited = worker.exitCode !== null || worker.signalCode !== null
      // The kill must hit a RUNNING worker, otherwise this test would prove nothing.
      expect(exited, 'worker exited on its own before the kill').toBe(false)
      const gone = new Promise((r) => worker.once('exit', r))
      worker.kill('SIGKILL') // kill -9: no cleanup, leases are held
      kills.push(Date.now())
      await gone
      log(`kill ${k + 1} done (worker had ${exited ? 'already exited' : 'been running'}); applied so far: ${await t.ctx.cols.events.countDocuments({ applyStatus: 'applied' })}`)
      if (k === 1) await ingestEvents(t.ctx, vendor, all.slice(half)) // more events arrive while the worker is down
      worker = spawnWorker(t.dbName)
    }
    // Let the last worker finish everything (including evaluations).
    // Wait (up to 4 min under full-suite CPU load) for the restarted worker to drain everything.
    const deadline = Date.now() + 240_000
    for (let i = 0; Date.now() < deadline; i++) {
      const open = await t.ctx.cols.jobs.countDocuments({ status: { $in: ['pending', 'processing'] }, runAt: { $lte: new Date(Date.now() + 1000) } })
      const done = await t.ctx.cols.interviews.countDocuments({ interviewId: { $in: ids }, evaluationStatus: 'completed' })
      if (open === 0 && done === N) break
      if (process.env.A1_DEBUG && i % 10 === 0) console.log(`[A1] open jobs=${open} evaluated=${done}/${N} applied=${await t.ctx.cols.events.countDocuments({ applyStatus: 'applied' })}`)
      await sleep(200)
    }
    worker.kill('SIGKILL')

    const inv = await checkInvariants(t.ctx, SEED.tenants.acme)
    expect(kills).toHaveLength(3)
    expect(inv).toMatchObject({ lostAnswers: 0, duplicateCharges: 0, chargesForNonCompleted: 0, missingCharges: 0, duplicateInboxItems: 0, duplicateSideEffects: 0, duplicateSegments: 0, machineDecisions: 0, ok: true })
    expect(await t.ctx.cols.interviews.countDocuments({ interviewId: { $in: ids }, status: 'completed' })).toBe(N)
    expect(await t.ctx.cols.billingLedger.countDocuments({ interviewId: { $in: ids } })).toBe(N)
    expect(await t.ctx.cols.inbox.countDocuments({ interviewId: { $in: ids }, kind: 'report_review' })).toBe(N)
    expect(await t.ctx.cols.segments.countDocuments({ interviewId: { $in: ids } })).toBe(N * 8)
    // Completed work never repeated: every question asked exactly once.
    const ivs = await t.ctx.cols.interviews.find({ interviewId: { $in: ids } }).toArray()
    expect(ivs.every((iv) => iv.progress.every((p) => p.attempts === 1))).toBe(true)
  }, 300_000)
})
