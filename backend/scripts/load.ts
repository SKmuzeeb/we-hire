import type { Principal } from '../src/app/context.ts'
import { SEED } from '../src/db/seed.ts'
import { costUsd, priceTable } from '../src/llm/pricing.ts'
import { estimateTokens } from '../src/llm/types.ts'
import { turnPrompt } from '../src/llm/prompts.ts'
import { tenantCosts } from '../src/services/costs.ts'
import { checkInvariants } from '../src/services/invariants.ts'
import { createInterview } from '../src/services/interviews.ts'
import { claimJob, runClaimed } from '../src/services/jobs.ts'
import { ingestEvents } from '../src/services/pipeline.ts'
import { jobHandlers } from '../src/services/timers.ts'
import { ANSWER_STYLES, QUESTION_SETS } from '../src/simulator/synthetic.ts'
import { freshContext, harnessDb, pct, writeReport } from './_harness.ts'

/**
 * A10 volume run: N interviews end to end with the LLM stubbed.
 *   npm run load -- --interviews 1000 [--concurrency 16] [--workers 8] [--use-env]
 * Measures throughput, p95 ingest and step latency, p95 end-to-end, DB
 * connections, and cost per interview (stub calls priced at Groq rates).
 */
const arg = (name: string, d: number) => {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? Number(process.argv[i + 1]) : d
}
const N = arg('interviews', 1000)
const CONC = arg('concurrency', 16)
const WORKERS = arg('workers', 8)

const env = await harnessDb(`load_${Date.now()}`)
const db = await env.connect()
const ctx = await freshContext(db)
const recruiter: Principal = { kind: 'user', userId: SEED.users.acmeRecruiter, tenantId: SEED.tenants.acme, role: 'recruiter' }
const vendor: Principal = { kind: 'system', actorId: 'vendor:load', tenantId: SEED.tenants.acme }
const qs = QUESTION_SETS.backend_core!
const styles = ['good', 'good', 'good', 'weak', 'dont_know', 'off_topic_one_relevant', 'good_with_injection', 'hindi'] as const

console.log(`Load run: ${N} interviews, ${CONC} concurrent candidates, ${WORKERS} workers — ${env.where}`)
const ingestMs: number[] = []
const stepMs: Record<string, number[]> = {}
const t0 = performance.now()

// Workers (same process; each loop is an independent claimer, like separate processes).
let stop = false
let jobsRun = 0
const workerLoops = Array.from({ length: WORKERS }, async () => {
  while (!stop) {
    const job = await claimJob(ctx)
    if (!job) {
      await new Promise((r) => setTimeout(r, 10))
      continue
    }
    const s = performance.now()
    await runClaimed(ctx, job, jobHandlers)
    ;(stepMs[job.kind] ??= []).push(performance.now() - s)
    jobsRun++
  }
})

// Candidates: create, then stream 33 events each in realistic batches (one per answer turn).
let created = 0
async function candidate(n: number) {
  const r = await createInterview(ctx, recruiter, 'load', {
    candidate: { name: `Load synthetic ${n}`, email: `load-${process.pid}-${Date.now().toString(36)}-${n}@candidate.example.test` },
    jobDescriptionId: SEED.jd.acme,
    channel: 'voice',
    timezone: 'Asia/Kolkata',
    plannedDurationMin: 10,
    deadlineHours: 72,
    questionCount: 8,
    questions: qs,
  })
  const id = r.interview.interviewId
  created++
  let seq = 0
  const now = Date.now()
  const ev = (type: string, payload: Record<string, unknown> = {}) => ({ eventId: `ld-${id}-${++seq}`, interviewId: id, type, seq, occurredAt: new Date(now + seq * 1000).toISOString(), source: 'simulator', payload })
  const send = async (batch: unknown[]) => {
    const s = performance.now()
    await ingestEvents(ctx, vendor, batch)
    ingestMs.push((performance.now() - s) / batch.length)
  }
  await send([ev('interview.started')])
  for (let q = 1; q <= 8; q++) {
    const questionId = `${id}_q${q}`
    const style = styles[(n + q) % styles.length]!
    await send([ev('question.asked', { questionId }), ev('question.audio_completed', { questionId }), ev('answer.segment', { questionId, transcript: ANSWER_STYLES[style](q - 1), language: style === 'hindi' ? 'hi' : 'en' }), ev('answer.completed', { questionId })])
  }
}
let next = 0
await Promise.all(Array.from({ length: CONC }, async () => {
  while (next < N) await candidate(next++)
}))
const ingestDone = performance.now()

// Wait for every interview to be evaluated.
for (;;) {
  const done = await ctx.cols.interviews.countDocuments({ evaluationStatus: 'completed' })
  if (done >= N) break
  await new Promise((r) => setTimeout(r, 250))
}
const allDone = performance.now()
stop = true
await Promise.all(workerLoops)
// End-to-end per interview from DB timestamps: first event received → fit report created.
const firstRecv = await ctx.cols.events.aggregate<{ _id: string; t: Date }>([{ $group: { _id: '$interviewId', t: { $min: '$receivedAt' } } }]).toArray()
const reports = new Map((await ctx.cols.reports.find({}, { projection: { interviewId: 1, createdAt: 1 } }).toArray()).map((r) => [r.interviewId, r.createdAt.getTime()]))
const e2eDb = firstRecv.map((f) => (reports.get(f._id) ?? 0) - f.t.getTime()).filter((x) => x > 0)

const inv = await checkInvariants(ctx, SEED.tenants.acme)
const costs = await tenantCosts(ctx, SEED.tenants.acme)
const serverStatus = (await db.db.admin().command({ serverStatus: 1 })) as { connections?: { current: number; available: number } }
const events = await ctx.cols.events.countDocuments()

// Projected full cost per interview with a real provider (see DECISIONS.md for assumptions).
const table = priceTable()
const turnTokens = estimateTokens(turnPrompt({ kind: 'present_question', title: 'Senior Backend Engineer', questionCount: 8, question: { questionId: 'q', ordinal: 1, text: qs[2]!.text }, language: 'en', resumed: false }).map((m) => m.content).join('\n'))
const turnCost = costUsd('openai/gpt-oss-20b', { inputTokens: turnTokens, outputTokens: 120, audioSeconds: 0 }, table) // incl. low reasoning
const turnsPerInterview = 2 + 8 * 2 // greeting, closing, present + acknowledge per question
const planCost = costUsd('openai/gpt-oss-20b', { inputTokens: 900, outputTokens: 1800, audioSeconds: 0 }, table)
const sttCost = costUsd('whisper-large-v3-turbo', { inputTokens: 0, outputTokens: 0, audioSeconds: 10 * 60 }, table)
const evalPerInterview = costs.avgCostPerInterviewUsd
const projected = evalPerInterview + turnsPerInterview * turnCost + planCost + sttCost

const wallS = (allDone - t0) / 1000
const share = Object.entries(stepMs).map(([k, v]) => [k, v.reduce((a, b) => a + b, 0)] as const).sort((a, b) => b[1] - a[1])
const totalStep = share.reduce((a, [, v]) => a + v, 0)
const result = {
  interviews: N,
  events,
  jobsRun,
  wallSeconds: Math.round(wallS * 10) / 10,
  ingestSeconds: Math.round(((ingestDone - t0) / 1000) * 10) / 10,
  throughputInterviewsPerMin: Math.round((N / wallS) * 60),
  throughputEventsPerSec: Math.round(events / wallS),
  ingestPerEventMs: { p50: Math.round(pct(ingestMs, 50) * 10) / 10, p95: Math.round(pct(ingestMs, 95) * 10) / 10 },
  stepMs: Object.fromEntries(Object.entries(stepMs).map(([k, v]) => [k, { count: v.length, p50: Math.round(pct(v, 50)), p95: Math.round(pct(v, 95)) }])),
  endToEndMs: { p50: Math.round(pct(e2eDb, 50)), p95: Math.round(pct(e2eDb, 95)), max: Math.round(Math.max(...e2eDb)) },
  dbConnections: serverStatus.connections ?? null,
  driverMaxPoolSize: 100,
  invariants: inv,
  cost: {
    measuredEvaluationUsdPerInterview: evalPerInterview,
    projectedFullUsdPerInterview: Math.round(projected * 1e6) / 1e6,
    breakdown: { evaluation: evalPerInterview, interviewerTurns: Math.round(turnsPerInterview * turnCost * 1e6) / 1e6, questionPlan: planCost, transcription10min: sttCost },
    priceTable: table,
  },
  bottleneck: share.slice(0, 3).map(([k, v]) => ({ step: k, shareOfWorkerTime: Math.round((v / totalStep) * 100) })),
}
console.log(JSON.stringify(result, null, 2))

const md = `# Load run (A10)

- Date: ${new Date().toISOString()}
- Database: ${env.where}
- LLM: **stubbed** (deterministic). Costs are the stub's token estimates priced at Groq on-demand rates.
- Shape: ${N} interviews × 8 configured questions, ${CONC} concurrent candidates, ${WORKERS} worker loops; answer styles mixed (good, weak, I-don't-know, off-topic, injection, Hindi).

## Results

| Metric | Value |
| --- | --- |
| Interviews completed and evaluated | ${N} |
| Events ingested | ${events} |
| Jobs executed | ${jobsRun} |
| Wall time | ${result.wallSeconds} s (ingest finished at ${result.ingestSeconds} s) |
| Throughput | **${result.throughputInterviewsPerMin} interviews/min**, ${result.throughputEventsPerSec} events/s |
| Ingest latency per event (store-first txn) | p50 ${result.ingestPerEventMs.p50} ms · **p95 ${result.ingestPerEventMs.p95} ms** |
| Step latency (worker job) | ${Object.entries(result.stepMs).map(([k, v]) => `${k}: p50 ${v.p50} ms / p95 **${v.p95} ms** (n=${v.count})`).join('<br>')} |
| End-to-end (first event → fit report) | p50 ${result.endToEndMs.p50} ms · **p95 ${result.endToEndMs.p95} ms** · max ${result.endToEndMs.max} ms |
| DB connections (server) | ${JSON.stringify(result.dbConnections)} (driver pool max ${result.driverMaxPoolSize}) |
| Invariants | lost answers ${inv.lostAnswers}, duplicate charges ${inv.duplicateCharges}, duplicate Inbox items ${inv.duplicateInboxItems}, duplicate side effects ${inv.duplicateSideEffects} → **${inv.ok ? 'all 0 ✅' : 'FAILED ❌'}** |

## Cost per interview (USD)

| Component | Basis | USD / interview |
| --- | --- | --- |
| Answer evaluation (measured) | 8 scoring calls on \`openai/gpt-oss-120b\` — stub token estimates × $0.15/$0.60 per 1M in/out | ${evalPerInterview.toFixed(6)} |
| Interviewer turns (projected) | ${turnsPerInterview} turns on \`openai/gpt-oss-20b\`, ~${turnTokens} in / 120 out tokens each × $0.075/$0.30 per 1M | ${(turnsPerInterview * turnCost).toFixed(6)} |
| Question plan (projected) | 1 call on \`gpt-oss-20b\`, ~900 in / 1,800 out tokens | ${planCost.toFixed(6)} |
| Transcription (projected) | 10 min audio on \`whisper-large-v3-turbo\` × $0.04/h | ${sttCost.toFixed(6)} |
| **Total model cost** | | **${projected.toFixed(6)}** |
| Infrastructure | MongoDB Atlas M0 (free) + one Node process | 0 at this scale |

Billing is ${'$'}5.00 per completed interview (configurable), so model cost is ~${((projected / 5) * 100).toFixed(2)}% of revenue per interview. Prices: Groq on-demand rates as published Oct 2026 (verify; override with \`PRICE_*\` env vars). Real Groq calls record the provider's own token counts in \`llm_calls\` (see the Groq verification in docs/TESTING.md).

## Main bottleneck

${result.bottleneck.map((b) => `- \`${b.step}\`: ${b.shareOfWorkerTime}% of worker time`).join('\n')}

Every event is applied in its **own MongoDB transaction** (read interview → reduce → replace with version check → mark event → effects). That makes per-event state durable and exactly-once, but costs several round trips per event, and events of one interview are serialised by the interview's version check. Next steps: batch consecutive in-order events of one interview into one transaction, shard workers by interview id to remove version-conflict retries, and move evaluation to a separate queue so scoring never delays event application. With a real LLM the bottleneck moves to provider rate limits (Groq free tier), which the job queue absorbs with back-off.
`
writeReport('load-run', md, result)
await db.close()
await env.stop()
process.exit(inv.ok ? 0 : 1)
