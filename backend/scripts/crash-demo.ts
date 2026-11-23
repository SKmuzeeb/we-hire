import { spawn, type ChildProcess } from 'node:child_process'
import type { Principal } from '../src/app/context.ts'
import { SEED } from '../src/db/seed.ts'
import { checkInvariants } from '../src/services/invariants.ts'
import { createInterview } from '../src/services/interviews.ts'
import { ingestEvents } from '../src/services/pipeline.ts'
import { ANSWER_STYLES, QUESTION_SETS } from '../src/simulator/synthetic.ts'
import { BACKEND_DIR, freshContext, harnessDb, writeReport } from './_harness.ts'

/**
 * Live crash demo (Loom chapter 2 / A1):
 *   npm run demo:crash [-- --interviews 60] [--use-env]
 * Starts a batch, kills the WORKER PROCESS with SIGKILL three times at random
 * moments, restarts it, and prints the invariants.
 */
const arg = (n: string, d: number) => {
  const i = process.argv.indexOf(`--${n}`)
  return i >= 0 ? Number(process.argv[i + 1]) : d
}
const N = arg('interviews', 60)
const log = (m: string) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`)
const env = await harnessDb(`crash_${Date.now()}`)
const db = await env.connect()
const ctx = await freshContext(db)
const recruiter: Principal = { kind: 'user', userId: SEED.users.acmeRecruiter, tenantId: SEED.tenants.acme, role: 'recruiter' }
const vendor: Principal = { kind: 'system', actorId: 'vendor:crash-demo', tenantId: SEED.tenants.acme }

function spawnWorker(): ChildProcess {
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/worker.ts'], {
    cwd: BACKEND_DIR,
    env: { ...process.env, NODE_ENV: 'development', MONGODB_URI: env.uri, MONGODB_DB_NAME: env.dbName, AUTH_SECRET: process.env.AUTH_SECRET ?? 'x'.repeat(40), LLM_PROVIDER: 'stub', WORKER_POLL_MS: '50', JOB_LEASE_MS: '2000', WORKER_CONCURRENCY: '4' },
    stdio: ['ignore', 'inherit', 'inherit'],
  })
  return child
}

log(`creating ${N} synthetic interviews on ${env.where}`)
const ids: string[] = []
for (let i = 0; i < N; i++) {
  const r = await createInterview(ctx, recruiter, 'crash-demo', {
    candidate: { name: `Crash demo ${i}`, email: `crash-${Date.now().toString(36)}-${i}@candidate.example.test` },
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
const t0 = Date.now()
const all = ids.flatMap((id, n) => {
  let seq = 0
  const ev = (type: string, payload: Record<string, unknown> = {}) => ({ eventId: `cd-${id}-${++seq}`, interviewId: id, type, seq, occurredAt: new Date(t0 + seq * 1000).toISOString(), source: 'simulator', payload })
  const out = [ev('interview.started')]
  for (let q = 1; q <= 8; q++) {
    const questionId = `${id}_q${q}`
    out.push(ev('question.asked', { questionId }), ev('question.audio_completed', { questionId }), ev('answer.segment', { questionId, transcript: ANSWER_STYLES.good(q - 1) }), ev('answer.completed', { questionId }))
    if (n % 4 === 0 && q === 5) out.push(ev('connection.dropped', { reason: 'device_off' }), ev('interview.started'))
  }
  return out
})

let worker = spawnWorker()
log(`worker started (pid ${worker.pid}); streaming ${all.length} events`)
const feeding = (async () => {
  for (let i = 0; i < all.length; i += 40) await ingestEvents(ctx, vendor, all.slice(i, i + 40))
})()
const kills: string[] = []
for (let k = 1; k <= 3; k++) {
  await new Promise((r) => setTimeout(r, 700 + Math.random() * 1500))
  const applied = await ctx.cols.events.countDocuments({ applyStatus: 'applied' })
  const pid = worker.pid
  const gone = new Promise((r) => worker.once('exit', r))
  worker.kill('SIGKILL')
  await gone
  kills.push(`kill ${k}: SIGKILL pid ${pid} with ${applied}/${all.length} events applied`)
  log(`💥 ${kills.at(-1)}`)
  await new Promise((r) => setTimeout(r, 500))
  worker = spawnWorker()
  log(`worker restarted (pid ${worker.pid})`)
}
await feeding
log('all events stored; waiting for the worker to finish (leases of killed workers expire after 2 s)')
for (;;) {
  const done = await ctx.cols.interviews.countDocuments({ interviewId: { $in: ids }, evaluationStatus: 'completed' })
  if (done === N) break
  await new Promise((r) => setTimeout(r, 300))
}
worker.kill('SIGKILL')
const inv = await checkInvariants(ctx, SEED.tenants.acme)
const completed = await ctx.cols.interviews.countDocuments({ interviewId: { $in: ids }, status: 'completed' })
const charges = await ctx.cols.billingLedger.countDocuments({ interviewId: { $in: ids } })
const items = await ctx.cols.inbox.countDocuments({ interviewId: { $in: ids } })
const segments = await ctx.cols.segments.countDocuments({ interviewId: { $in: ids } })
const repeated = (await ctx.cols.interviews.find({ interviewId: { $in: ids } }).toArray()).filter((iv) => iv.progress.some((p) => p.attempts !== 1)).length
console.table(inv)
const md = `# Crash demo (A1)

- Date: ${new Date().toISOString()}
- Database: ${env.where}
- Batch: ${N} interviews, ${all.length} events (every 4th interview also drops and continues)
- Worker process killed with **SIGKILL** three times while running:
${kills.map((k) => `  - ${k}`).join('\n')}

| Check | Result |
| --- | --- |
| Interviews completed | ${completed}/${N} |
| Answer segments stored | ${segments} (expected ${N * 8}) |
| Lost answers | **${inv.lostAnswers}** |
| Duplicate charges | **${inv.duplicateCharges}** (charges: ${charges}, completed: ${completed}) |
| Duplicate Inbox items | **${inv.duplicateInboxItems}** (items: ${items}) |
| Side effects executed twice | **${inv.duplicateSideEffects}** |
| Questions asked more than once | ${repeated} |
| Machine decisions | ${inv.machineDecisions} |
| **Overall** | **${inv.ok && completed === N && segments === N * 8 && repeated === 0 ? 'PASS ✅' : 'FAIL ❌'}** |
`
writeReport('crash-demo', md, { kills, invariants: inv, completed, charges, items, segments, repeated })
await db.close()
await env.stop()
process.exit(inv.ok ? 0 : 1)
