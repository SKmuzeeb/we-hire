import { randomUUID } from 'node:crypto'
import type { AppContext, Principal } from '../app/context.ts'
import { getCollections } from '../db/collections.ts'
import type { Database } from '../db/client.ts'
import type { InterviewDoc } from '../db/types.ts'
import type { EventType } from '../domain/events.ts'
import { DateTime } from 'luxon'
import { decide, getInboxItem, listInbox } from '../services/inbox.ts'
import { rescoreInterview } from '../services/evaluation.ts'
import { createInterview } from '../services/interviews.ts'
import { checkInvariants } from '../services/invariants.ts'
import { claimJob } from '../services/jobs.ts'
import { ingestEvents } from '../services/pipeline.ts'
import { drainAll } from '../services/worker.ts'
import { ANSWER_STYLES, QUESTION_SETS, type AnswerStyle } from './synthetic.ts'
import type { Scenario, Step } from './types.ts'

export interface Assertion {
  target: string
  check: string
  expected: unknown
  actual: unknown
  pass: boolean
}

export interface ScenarioRun {
  number: number
  slug: string
  title: string
  proves: string[]
  passed: boolean
  assertions: Assertion[]
  interviews: Record<string, string>
  eventsDelivered: number
  notes: string[]
  durationMs: number
}

interface Envelope {
  eventId: string
  interviewId: string
  type: EventType
  seq: number
  occurredAt: string
  source: 'simulator'
  payload: Record<string, unknown>
}

/** Deterministic PRNG so shuffles are reproducible. */
function rng(seed: number) {
  return () => {
    seed |= 0
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export interface RunOptions {
  /** Tenant to run in (defaults to the scenario's tenant). */
  tenantId?: string
  /** Fresh connection factory, used to emulate a process restart. */
  reconnect?: () => Promise<Database>
  /** Skip the clean comparison run (used internally). */
  skipCleanRun?: boolean
}

async function resolveUsers(ctx: AppContext, tenantId: string) {
  const users = await ctx.cols.users.find({ tenantId, status: 'active' }).sort({ userId: 1 }).toArray()
  const by = (role: string) => users.filter((u) => u.role === role)
  const admin = by('admin')[0]
  const reviewers = [...by('reviewer'), ...(admin ? [admin] : [])]
  const other = await ctx.cols.users.findOne({ tenantId: { $ne: tenantId }, status: 'active', role: { $in: ['reviewer', 'admin'] } })
  if (!admin || reviewers.length < 2) throw new Error(`Tenant ${tenantId} needs an admin and at least one reviewer (run npm run db:seed)`)
  const asPrincipal = (u: { userId: string; tenantId: string; role: 'admin' | 'recruiter' | 'reviewer' }): Principal => ({ kind: 'user', userId: u.userId, tenantId: u.tenantId, role: u.role })
  const recruiter = by('recruiter')[0] ?? admin
  const alias: Record<string, Principal> = {
    admin: asPrincipal(admin),
    recruiter: asPrincipal(recruiter),
    reviewer1: asPrincipal(reviewers[0]!),
    reviewer2: asPrincipal(reviewers[1]!),
  }
  if (other) alias.other_tenant = asPrincipal(other)
  return alias
}

export async function runScenario(baseCtx: AppContext, scenario: Scenario, opts: RunOptions = {}): Promise<ScenarioRun> {
  const started = performance.now()
  const tenantId = opts.tenantId ?? scenario.tenant
  const T0 = new Date(scenario.startAt).getTime()
  let nowMs = T0
  let ctx: AppContext = { ...baseCtx, now: () => new Date(nowMs) }
  const users = await resolveUsers(ctx, tenantId)
  const vendor: Principal = { kind: 'system', actorId: 'vendor:simulator', tenantId }
  const runId = randomUUID().slice(0, 8)
  const notes: string[] = []
  const random = rng(scenario.number * 7919)

  // ---- interviews
  const ids: Record<string, string> = {}
  for (const spec of scenario.interviews) {
    for (let n = 0; n < spec.count; n++) {
      const key = spec.count > 1 ? `${spec.key}#${n}` : spec.key
      const questions = QUESTION_SETS[spec.questionSet]
      if (!questions) throw new Error(`unknown question set ${spec.questionSet}`)
      const r = await createInterview(ctx, users.recruiter!, `sim:${runId}`, {
        candidate: { name: `Synthetic Candidate ${scenario.number}-${key} (${runId})`, email: `sim-${runId}-${scenario.number}-${key.replace(/[^a-z0-9]/gi, '')}@candidate.example.test` },
        jobDescriptionId: (await ctx.cols.jobDescriptions.findOne({ tenantId }, { sort: { createdAt: 1 } }))!.jobDescriptionId,
        channel: spec.channel,
        timezone: spec.timezone,
        plannedDurationMin: spec.plannedDurationMin,
        deadlineHours: spec.deadlineHours,
        questionCount: questions.length,
        questions,
      })
      ids[key] = r.interview.interviewId
    }
  }
  const keysFor = (k: string) => (k.endsWith('*') ? Object.keys(ids).filter((x) => x.startsWith(k.slice(0, -1))) : [k])
  const qid = (key: string, q: number) => `${ids[key]}_q${q}`

  // ---- event construction
  const seqs: Record<string, number> = {}
  const mk = (key: string, type: EventType, atS: number, payload: Record<string, unknown> = {}): Envelope => {
    const interviewId = ids[key]!
    const seq = (seqs[interviewId] = (seqs[interviewId] ?? 0) + 1)
    return { eventId: `sim-${runId}-${interviewId.slice(-12)}-${seq}`, interviewId, type, seq, occurredAt: new Date(T0 + atS * 1000).toISOString(), source: 'simulator', payload }
  }
  const styleText = (style: string, q: number) => {
    const f = ANSWER_STYLES[style as AnswerStyle]
    if (!f) throw new Error(`unknown answer style ${style}`)
    return f(q - 1)
  }
  function expand(step: Step, key: string): Envelope[] {
    const t = step.at
    switch (step.do) {
      case 'start':
        return [mk(key, 'interview.started', t)]
      case 'ask':
        return [mk(key, 'question.asked', t, { questionId: qid(key, step.q) }), ...(step.audioDone ? [mk(key, 'question.audio_completed', t + 2, { questionId: qid(key, step.q) })] : [])]
      case 'ask_unconfigured':
        return [mk(key, 'question.asked', t, { questionId: `${ids[key]}_invented` })]
      case 'say':
        return [mk(key, 'answer.segment', t, { questionId: step.unconfiguredId ? `${ids[key]}_${step.unconfiguredId}` : qid(key, step.q), transcript: styleText(step.style, step.q), final: step.final, kind: step.kind, language: step.lang, asrConfidence: step.conf })]
      case 'complete_answer':
        return [mk(key, 'answer.completed', t, { questionId: qid(key, step.q) })]
      case 'answer_all': {
        const out: Envelope[] = []
        for (let q = step.from; q <= step.to; q++) {
          const base = t + (q - step.from) * 10
          out.push(mk(key, 'question.asked', base, { questionId: qid(key, q) }), mk(key, 'question.audio_completed', base + 2, { questionId: qid(key, q) }))
          out.push(mk(key, 'answer.segment', base + 6, { questionId: qid(key, q), transcript: styleText(step.style, q), final: true }), mk(key, 'answer.completed', base + 8, { questionId: qid(key, q) }))
        }
        return out
      }
      case 'followup':
        return [mk(key, 'followup.asked', t, { questionId: qid(key, step.q) })]
      case 'drop':
        return [mk(key, 'connection.dropped', t, { reason: step.reason })]
      case 'restore':
        return [mk(key, 'connection.restored', t)]
      case 'silent':
        return [mk(key, 'interviewer.silent', t, { seconds: step.seconds })]
      case 'stop':
        return [mk(key, 'candidate.stop_requested', t)]
      case 'end':
        return [mk(key, 'interview.ended', t, { reason: step.reason })]
      case 'contact_result': {
        const out = [mk(key, 'contact.attempt_result', t, { attemptNo: step.attempt, outcome: step.outcome })]
        // A voicemail recording reaches us as audio; it must never become an answer.
        if (step.voicemailText) out.push(mk(key, 'answer.segment', t + 1, { questionId: qid(key, 1), transcript: step.voicemailText, final: true }))
        return out
      }
      case 'do_not_contact':
        return [mk(key, 'candidate.do_not_contact', t)]
      default:
        return []
    }
  }

  // ---- delivery with fault injection
  let delivered = 0
  let globalIndex = 0
  const held: Envelope[] = []
  const deliver = async (batch: Envelope[]) => {
    let out: Envelope[] = []
    for (const e of batch) {
      globalIndex++
      if (scenario.faults.dropIndexes.includes(globalIndex)) {
        notes.push(`fault: dropped event #${globalIndex} (${e.type}) — never delivered`)
        continue
      }
      out.push(e)
      if (scenario.faults.duplicateEvery && globalIndex % scenario.faults.duplicateEvery === 0) out.push({ ...e })
    }
    if (scenario.faults.shuffle) out = out.map((e) => [random(), e] as const).sort((a, b) => a[0] - b[0]).map(([, e]) => e)
    if (out.length === 0) return
    for (let i = 0; i < out.length; i += 200) await ingestEvents(ctx, vendor, out.slice(i, i + 200), { applyInline: false })
    delivered += out.length
  }

  /** Run every job due up to `targetMs`, each at its own scheduled time. */
  const advanceTo = async (targetMs: number) => {
    for (let guard = 0; guard < 100_000; guard++) {
      const next = await ctx.cols.jobs.findOne(
        { attempts: { $lt: 6 }, $or: [{ status: 'pending', runAt: { $lte: new Date(targetMs) } }, { status: 'processing', lockedUntil: { $lte: new Date(targetMs) } }] },
        { sort: { runAt: 1 } },
      )
      if (!next) break
      const due = next.status === 'processing' ? next.lockedUntil!.getTime() : next.runAt.getTime()
      nowMs = Math.max(nowMs, due)
      await drainAll(ctx, 500)
    }
    nowMs = Math.max(nowMs, targetMs)
    await drainAll(ctx)
  }

  const results: { decisions: Record<string, number[]>; rescore: Record<string, boolean[]>; probes: Record<string, boolean> } = { decisions: {}, rescore: {}, probes: {} }
  // Jobs run only when the clock moves forward, so events delivered at one instant
  // are stored first and processed afterwards — which is what lets `crash` interrupt them.
  const steps = [...scenario.steps].sort((a, b) => a.at - b.at)
  for (const step of steps) {
    const tMs = T0 + step.at * 1000
    if (tMs > nowMs) await advanceTo(tMs)
    nowMs = Math.max(nowMs, tMs)
    if (step.do === 'rescore' || step.do === 'decide' || step.do === 'cross_tenant_probe') await drainAll(ctx)
    switch (step.do) {
      case 'advance':
        break
      case 'crash': {
        // A worker claims a job and dies holding its lease; the process is replaced.
        const abandoned = await claimJob(ctx)
        notes.push(`crash: abandoned job ${abandoned?.jobId ?? '(none due)'} mid-flight; restarting with a new connection`)
        if (opts.reconnect) {
          const db = await opts.reconnect()
          ctx = { ...ctx, database: db, cols: getCollections(db.db), now: () => new Date(nowMs) }
        }
        break
      }
      case 'rescore': {
        for (const key of keysFor(step.i)) {
          const runs: boolean[] = []
          for (let n = 0; n < step.times; n++) runs.push((await rescoreInterview(ctx, users.admin!, ids[key]!, { bypassCache: false })).identical)
          results.rescore[key] = runs
        }
        break
      }
      case 'decide': {
        for (const key of keysFor(step.i)) {
          const item = await ctx.cols.inbox.findOne({ tenantId, interviewId: ids[key], kind: step.kind })
          if (!item) {
            results.decisions[key] = []
            notes.push(`decide: no ${step.kind} item for ${key}`)
            continue
          }
          const run = (a: (typeof step.attempts)[number]) =>
            decide(ctx, users[a.reviewer]!, `sim:${runId}`, item.itemId, `${runId}-${a.key}`, { decision: a.decision, reason: `simulated decision by ${a.reviewer}` })
              .then((r) => r.httpStatus as number)
              .catch((e: { status?: number }) => e.status ?? 500)
          let statuses: number[] = []
          if (step.concurrent) statuses = await Promise.all(step.attempts.map(run))
          else
            for (const [i, a] of step.attempts.entries()) {
              if (i > 0 && step.restartBetween && opts.reconnect) {
                const db = await opts.reconnect()
                ctx = { ...ctx, database: db, cols: getCollections(db.db), now: () => new Date(nowMs) }
                notes.push('restart between decision deliveries')
              }
              statuses.push(await run(a))
            }
          results.decisions[key] = statuses
        }
        await drainAll(ctx)
        break
      }
      case 'cross_tenant_probe': {
        const probe = users[step.asUser]
        let refused = true
        if (!probe) notes.push('cross_tenant_probe: no other tenant user found')
        else
          for (const key of keysFor(step.i)) {
            const item = await ctx.cols.inbox.findOne({ tenantId, interviewId: ids[key] })
            const list = await listInbox(ctx, probe, {})
            if (list.some((x) => x.tenantId === tenantId)) refused = false
            if (item) {
              const read = await getInboxItem(ctx, probe, item.itemId).then(() => false).catch((e: { status?: number }) => e.status === 404)
              const write = await decide(ctx, probe, 'probe', item.itemId, `${runId}-probe`, { decision: 'reject', reason: 'cross-tenant probe' }).then(() => false).catch((e: { status?: number }) => e.status === 404)
              refused = refused && read && write
            }
          }
        results.probes[step.i] = refused
        break
      }
      default: {
        const batch = keysFor(step.i).flatMap((k) => expand(step, k))
        if (scenario.faults.delayAll) held.push(...batch)
        else await deliver(batch)
      }
    }
  }
  if (held.length) {
    notes.push(`fault: ${held.length} events delayed and delivered in one late batch`)
    await deliver(held)
  }
  await drainAll(ctx)
  // Let the final batch settle (evaluation jobs etc.).
  await advanceTo(nowMs + 1000)

  const assertions = await assertExpectations(ctx, scenario, tenantId, ids, results)
  if (!opts.skipCleanRun && (scenario.expected as { _global?: { sameAsClean?: boolean } })._global?.sameAsClean) {
    const clean = await runScenario(baseCtx, { ...scenario, faults: { shuffle: false, delayAll: false, dropIndexes: [] } }, { ...opts, skipCleanRun: true })
    const a = await normalisedSnapshot(ctx, tenantId, ids)
    const b = await normalisedSnapshot(ctx, tenantId, clean.interviews)
    assertions.push({ target: '_global', check: 'sameAsClean', expected: true, actual: JSON.stringify(a) === JSON.stringify(b), pass: JSON.stringify(a) === JSON.stringify(b) })
  }
  return {
    number: scenario.number,
    slug: scenario.slug,
    title: scenario.title,
    proves: scenario.proves,
    passed: assertions.every((x) => x.pass),
    assertions,
    interviews: ids,
    eventsDelivered: delivered,
    notes,
    durationMs: Math.round(performance.now() - started),
  }
}

/** Canonical final state, independent of ids and timing — used for A2 / sameAsClean. */
export async function normalisedSnapshot(ctx: AppContext, tenantId: string, ids: Record<string, string>) {
  const out: Record<string, unknown> = {}
  for (const [key, interviewId] of Object.entries(ids).sort()) {
    const iv = (await ctx.cols.interviews.findOne({ tenantId, interviewId })) as InterviewDoc
    const strip = (s: string) => s.replace(interviewId, 'IV')
    const segs = await ctx.cols.segments.find({ tenantId, interviewId }).sort({ seq: 1 }).toArray()
    const evals = await ctx.cols.evaluations.find({ tenantId, interviewId }).toArray()
    const report = await ctx.cols.reports.findOne({ tenantId, interviewId })
    out[key] = {
      status: iv.status,
      outcome: iv.outcome,
      progress: iv.progress.map((p) => [strip(p.questionId), p.status, p.attempts]),
      continuationCount: iv.continuationCount,
      interruptionCount: iv.interruptionCount,
      segments: segs.map((s) => [strip(s.questionId), s.seq, s.contentHash, s.excludedReason]),
      charges: await ctx.cols.billingLedger.countDocuments({ tenantId, interviewId }),
      inbox: (await ctx.cols.inbox.find({ tenantId, interviewId }).toArray()).map((i) => i.kind).sort(),
      evaluations: evals.map((e) => [strip(e.questionId), e.label, e.score]).sort(),
      report: report ? [report.band, report.overall, report.coverage] : null,
    }
  }
  return out
}

async function assertExpectations(
  ctx: AppContext,
  scenario: Scenario,
  tenantId: string,
  ids: Record<string, string>,
  results: { decisions: Record<string, number[]>; rescore: Record<string, boolean[]>; probes: Record<string, boolean> },
): Promise<Assertion[]> {
  const out: Assertion[] = []
  const add = (target: string, check: string, expected: unknown, actual: unknown, pass = JSON.stringify(expected) === JSON.stringify(actual)) => out.push({ target, check, expected, actual, pass })

  for (const [key, expRaw] of Object.entries(scenario.expected)) {
    const exp = expRaw as Record<string, unknown>
    if (key === '_global') continue
    const interviewId = ids[key]
    if (!interviewId) {
      add(key, 'exists', true, false, false)
      continue
    }
    const iv = (await ctx.cols.interviews.findOne({ tenantId, interviewId }))!
    const f = { tenantId, interviewId }
    const [segs, events, charges, inbox, evals, report, contacts, reminders] = await Promise.all([
      ctx.cols.segments.find(f).toArray(),
      ctx.cols.events.find(f).toArray(),
      ctx.cols.billingLedger.countDocuments(f),
      ctx.cols.inbox.find(f).toArray(),
      ctx.cols.evaluations.find(f).toArray(),
      ctx.cols.reports.findOne(f),
      ctx.cols.contactAttempts.find(f).toArray(),
      ctx.cols.sideEffects.countDocuments({ ...f, kind: 'inbox_reminder' }),
    ])
    const byOrdinal = (n: string) => evals.find((e) => e.questionId === `${interviewId}_q${n}`)
    for (const [check, expected] of Object.entries(exp)) {
      switch (check) {
        case 'status':
        case 'outcome':
        case 'continuationCount':
        case 'interruptionCount':
        case 'interruptionCause':
        case 'unconfiguredQuestionCount':
        case 'decision':
        case 'outageAffected':
          add(key, check, expected, iv[check as keyof InterviewDoc])
          break
        case 'charges':
          add(key, check, expected, charges)
          break
        case 'answered':
          add(key, check, expected, iv.progress.filter((p) => p.status === 'answered').length)
          break
        case 'segments':
          add(key, check, expected, segs.length)
          break
        case 'excluded': {
          const counts: Record<string, number> = {}
          for (const s of segs) if (s.excludedReason) counts[s.excludedReason] = (counts[s.excludedReason] ?? 0) + 1
          add(key, check, expected, counts)
          break
        }
        case 'segmentsForQuestion':
          for (const [n, v] of Object.entries(expected as Record<string, number>)) add(key, `segmentsForQuestion.${n}`, v, segs.filter((s) => s.questionId === `${interviewId}_q${n}`).length)
          break
        case 'attempts':
          for (const [n, v] of Object.entries(expected as Record<string, number>)) add(key, `attempts.${n}`, v, iv.progress.find((p) => p.questionId === `${interviewId}_q${n}`)?.attempts)
          break
        case 'inbox': {
          const counts: Record<string, number> = {}
          for (const i of inbox) counts[i.kind] = (counts[i.kind] ?? 0) + 1
          add(key, check, expected, counts)
          break
        }
        case 'inboxPending':
          add(key, check, expected, inbox.filter((i) => i.status === 'pending').length)
          break
        case 'labels':
          for (const [n, v] of Object.entries(expected as Record<string, string>)) add(key, `label.q${n}`, v, byOrdinal(n)?.label)
          break
        case 'scores':
          for (const [n, v] of Object.entries(expected as Record<string, number | null>)) add(key, `score.q${n}`, v, byOrdinal(n)?.score ?? null)
          break
        case 'flagged':
          add(key, check, expected, evals.filter((e) => e.integrityFlags.length).map((e) => Number(e.questionId.split('_q').pop())).sort())
          break
        case 'evidenceContains':
          for (const [n, v] of Object.entries(expected as Record<string, string>)) {
            const ev = byOrdinal(n)?.evidence ?? []
            add(key, `evidence.q${n}`, v, ev.find((e) => e.text.toLowerCase().includes(v.toLowerCase()))?.text ?? null, ev.some((e) => e.text.toLowerCase().includes(v.toLowerCase())))
          }
          break
        case 'evaluations':
          add(key, check, expected, evals.length)
          break
        case 'band':
        case 'overall':
          add(key, check, expected, report?.[check] ?? null)
          break
        case 'noNonAnswerScoredZero':
          add(key, check, expected, !evals.some((e) => ['dont_know', 'silence', 'filler', 'unintelligible', 'not_asked'].includes(e.label) && e.score !== null))
          break
        case 'contactAttempts':
          add(key, check, expected, contacts.length)
          break
        case 'contactLocalHours': {
          const hours = contacts.map((c) => DateTime.fromJSDate(c.scheduledFor, { zone: iv.timezone }).hour)
          add(key, check, expected, hours)
          break
        }
        case 'reminders':
          add(key, check, expected, reminders)
          break
        case 'duplicatesIgnored':
          // Proven by unique (tenantId, eventId): stored events = distinct deliveries.
          add(key, check, expected, events.length)
          break
        case 'lateIgnored':
          add(key, check, expected, events.filter((e) => e.applyStatus === 'late_ignored').length)
          break
        case 'decisionStatuses':
          add(key, check, expected, [...(results.decisions[key] ?? [])].sort())
          break
        case 'decisionsApplied':
          add(key, check, expected, await ctx.cols.decisionAttempts.countDocuments({ ...f, status: 'applied' }))
          break
        case 'rescoreIdentical':
          add(key, check, expected, (results.rescore[key] ?? []).length > 0 && (results.rescore[key] ?? []).every(Boolean))
          break
        case 'crossTenantRefused':
          add(key, check, expected, results.probes[key])
          break
        default:
          add(key, check, expected, '(unknown check)', false)
      }
    }
  }

  const g = (scenario.expected as { _global?: Record<string, unknown> })._global
  if (g) {
    for (const [check, expected] of Object.entries(g)) {
      if (check === 'sameAsClean') continue
      if (check === 'invariants') {
        const inv = await checkInvariants(ctx, tenantId)
        add('_global', check, expected, inv.ok, inv.ok === expected)
      } else if (check === 'outageOpened') {
        const s = await ctx.cols.systemState.findOne({ key: 'outage' })
        add('_global', check, expected, Boolean(s?.openedAt))
      } else if (check === 'outageClosed') {
        const s = await ctx.cols.systemState.findOne({ key: 'outage' })
        add('_global', check, expected, s?.status === 'closed')
      } else if (check === 'statusCounts') {
        const counts: Record<string, number> = {}
        for (const id of Object.values(ids)) {
          const iv = await ctx.cols.interviews.findOne({ tenantId, interviewId: id }, { projection: { status: 1 } })
          counts[iv!.status] = (counts[iv!.status] ?? 0) + 1
        }
        add('_global', check, expected, counts)
      } else if (check === 'totalCharges') {
        add('_global', check, expected, await ctx.cols.billingLedger.countDocuments({ tenantId, interviewId: { $in: Object.values(ids) } }))
      } else if (check === 'resumeInvitations') {
        add('_global', check, expected, await ctx.cols.sideEffects.countDocuments({ tenantId, interviewId: { $in: Object.values(ids) }, kind: 'resume' }))
      } else add('_global', check, expected, '(unknown check)', false)
    }
  }
  return out
}
