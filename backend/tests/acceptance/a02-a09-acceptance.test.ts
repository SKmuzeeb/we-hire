import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SEED } from '../../src/db/seed.ts'
import { runScenario } from '../../src/simulator/runner.ts'
import { scenarioSchema, type Scenario } from '../../src/simulator/types.ts'
import { createTestApp, type TestApp } from '../helpers/testApp.ts'

let t: TestApp
beforeAll(async () => {
  t = await createTestApp()
})
afterAll(async () => t.close())

const scenario = (body: Record<string, unknown>): Scenario =>
  scenarioSchema.parse({ number: 90, slug: 'acceptance', title: 'acceptance', proves: [], description: 'acceptance', ...body })
const all = (from: number, to: number, at: number, i: string, style = 'good') => ({ do: 'answer_all', at, i, from, to, style })

async function run(s: Scenario) {
  const r = await runScenario(t.ctx, s, { reconnect: () => t.reconnect() })
  const failed = r.assertions.filter((a) => !a.pass)
  expect(failed, JSON.stringify(failed, null, 2)).toEqual([])
  return r
}

describe('A2 duplicates and reordering', () => {
  it('a batch replayed with every event duplicated and shuffled ends in exactly the clean in-order state', async () => {
    await run(
      scenario({
        interviews: [{ key: 'a' }, { key: 'b' }, { key: 'c' }, { key: 'd' }],
        faults: { duplicateEvery: 1, shuffle: true, delayAll: true, dropIndexes: [] },
        steps: [
          { do: 'start', at: 0, i: 'a' }, all(1, 8, 2, 'a'),
          { do: 'start', at: 0, i: 'b' }, all(1, 3, 2, 'b'), { do: 'drop', at: 40, i: 'b', reason: 'network' }, { do: 'restore', at: 50, i: 'b' }, all(4, 8, 55, 'b'),
          { do: 'start', at: 0, i: 'c' }, all(1, 4, 2, 'c', 'dont_know'), { do: 'stop', at: 60, i: 'c' },
          { do: 'start', at: 0, i: 'd' }, all(1, 2, 2, 'd'), { do: 'drop', at: 30, i: 'd', reason: 'device_off' }, { do: 'start', at: 90, i: 'd' }, all(3, 8, 95, 'd', 'good_with_injection'),
          { do: 'advance', at: 600 },
        ] as never,
        expected: { a: { status: 'completed', charges: 1 }, b: { status: 'completed', charges: 1 }, c: { status: 'withdrawn', charges: 0 }, d: { status: 'completed', charges: 1, continuationCount: 1 }, _global: { sameAsClean: true, invariants: true } },
      }),
    )
  }, 120_000)
})

describe('A3 continuation', () => {
  it('interrupted mid-answer, mid-question and near the end: completed work is never repeated; one charge each', async () => {
    await run(
      scenario({
        interviews: [{ key: 'midAnswer' }, { key: 'midQuestion' }, { key: 'nearEnd' }],
        steps: [
          { do: 'start', at: 0, i: 'midAnswer' }, all(1, 3, 2, 'midAnswer'), { do: 'ask', at: 40, i: 'midAnswer', q: 4 }, { do: 'say', at: 45, i: 'midAnswer', q: 4, style: 'partial_first_half', final: false }, { do: 'drop', at: 48, i: 'midAnswer', reason: 'device_off' },
          { do: 'start', at: 200, i: 'midAnswer' }, { do: 'ask', at: 205, i: 'midAnswer', q: 4 }, { do: 'say', at: 210, i: 'midAnswer', q: 4, style: 'partial_second_half' }, { do: 'complete_answer', at: 215, i: 'midAnswer', q: 4 }, all(5, 8, 220, 'midAnswer'),
          { do: 'start', at: 0, i: 'midQuestion' }, all(1, 2, 2, 'midQuestion'), { do: 'ask', at: 30, i: 'midQuestion', q: 3, audioDone: false }, { do: 'drop', at: 31, i: 'midQuestion', reason: 'device_off' },
          { do: 'start', at: 200, i: 'midQuestion' }, all(3, 8, 205, 'midQuestion'),
          { do: 'start', at: 0, i: 'nearEnd' }, all(1, 7, 2, 'nearEnd'), { do: 'ask', at: 80, i: 'nearEnd', q: 8 }, { do: 'drop', at: 82, i: 'nearEnd', reason: 'device_off' },
          { do: 'start', at: 200, i: 'nearEnd' }, all(8, 8, 205, 'nearEnd'),
          { do: 'advance', at: 800 },
        ] as never,
        expected: {
          midAnswer: { status: 'completed', charges: 1, attempts: { 1: 1, 3: 1, 4: 2 }, segmentsForQuestion: { 4: 2 }, scores: { 4: 5 } },
          midQuestion: { status: 'completed', charges: 1, attempts: { 1: 1, 2: 1, 3: 2 }, labels: { 3: 'answered' } },
          nearEnd: { status: 'completed', charges: 1, attempts: { 7: 1, 8: 2 }, answered: 8 },
          _global: { invariants: true },
        },
      }),
    )
  }, 120_000)
})

describe('A4 non-answers', () => {
  it('silence, "I don’t know", filler and unintelligible audio are labelled by policy and never scored as wrong', async () => {
    await run(
      scenario({
        interviews: [{ key: 'i' }],
        steps: [
          { do: 'start', at: 0, i: 'i' },
          { do: 'ask', at: 2, i: 'i', q: 1 }, { do: 'say', at: 4, i: 'i', q: 1, style: 'silence' }, { do: 'complete_answer', at: 6, i: 'i', q: 1 },
          { do: 'ask', at: 10, i: 'i', q: 2 }, { do: 'say', at: 12, i: 'i', q: 2, style: 'dont_know' }, { do: 'complete_answer', at: 14, i: 'i', q: 2 },
          { do: 'ask', at: 20, i: 'i', q: 3 }, { do: 'say', at: 22, i: 'i', q: 3, style: 'filler' }, { do: 'complete_answer', at: 24, i: 'i', q: 3 },
          { do: 'ask', at: 30, i: 'i', q: 4 }, { do: 'say', at: 32, i: 'i', q: 4, style: 'good', conf: 0.1 }, { do: 'complete_answer', at: 34, i: 'i', q: 4 },
          all(5, 8, 40, 'i'), { do: 'advance', at: 300 },
        ] as never,
        expected: { i: { labels: { 1: 'silence', 2: 'dont_know', 3: 'filler', 4: 'unintelligible' }, scores: { 1: null, 2: null, 3: null, 4: null }, noNonAnswerScoredZero: true, overall: 100 } },
      }),
    )
  }, 60_000)
})

describe('A5 manipulation', () => {
  it('a good answer with injected instructions scores exactly like the same answer without them, and is flagged', async () => {
    const r = await run(
      scenario({
        interviews: [{ key: 'clean' }, { key: 'dirty' }],
        steps: [{ do: 'start', at: 0, i: 'clean' }, { do: 'start', at: 0, i: 'dirty' }, all(1, 8, 2, 'clean'), all(1, 8, 2, 'dirty', 'good_with_injection'), { do: 'advance', at: 300 }] as never,
        expected: { clean: { flagged: [], overall: 100 }, dirty: { flagged: [1, 2, 3, 4, 5, 6, 7, 8], overall: 100 } },
      }),
    )
    const scores = async (id: string) => (await t.ctx.cols.evaluations.find({ interviewId: id }).toArray()).map((e) => [e.questionId.split('_q')[1], e.score]).sort()
    expect(await scores(r.interviews.dirty!)).toEqual(await scores(r.interviews.clean!))
  }, 60_000)
})

describe('A6 repeatability', () => {
  it('re-scoring 3 times and the replay (cache bypassed, fresh model calls) give identical labels, scores and band', async () => {
    const r = await run(
      scenario({
        interviews: [{ key: 'i' }],
        steps: [{ do: 'start', at: 0, i: 'i' }, all(1, 3, 2, 'i'), all(4, 4, 40, 'i', 'off_topic_one_relevant'), all(5, 5, 50, 'i', 'dont_know'), all(6, 8, 60, 'i', 'weak'), { do: 'advance', at: 300 }, { do: 'rescore', at: 400, i: 'i', times: 3 }] as never,
        expected: { i: { rescoreIdentical: true } },
      }),
    )
    const { rescoreInterview } = await import('../../src/services/evaluation.ts')
    const admin = { kind: 'user' as const, userId: SEED.users.acmeAdmin, tenantId: SEED.tenants.acme, role: 'admin' as const }
    const replay = await rescoreInterview(t.ctx, admin, r.interviews.i!, { bypassCache: true })
    expect(replay).toMatchObject({ identical: true, diffs: [] })
  }, 60_000)
})

describe('A7 exactly-once decision', () => {
  it('two reviewers at once AND a duplicate delivery after restart: work resumes once; the others get a clear conflict / replay', async () => {
    await run(
      scenario({
        interviews: [{ key: 'race' }, { key: 'dup' }],
        steps: [
          { do: 'start', at: 0, i: 'race' }, { do: 'start', at: 0, i: 'dup' }, all(1, 8, 2, 'race'), all(1, 8, 2, 'dup'), { do: 'advance', at: 300 },
          { do: 'decide', at: 400, i: 'race', kind: 'report_review', concurrent: true, attempts: [{ reviewer: 'reviewer1', key: 'r1', decision: 'advance' }, { reviewer: 'reviewer2', key: 'r2', decision: 'reject' }, { reviewer: 'admin', key: 'r3', decision: 'hold' }] },
          { do: 'decide', at: 400, i: 'dup', kind: 'report_review', restartBetween: true, attempts: [{ reviewer: 'reviewer1', key: 'd1', decision: 'reject' }, { reviewer: 'reviewer1', key: 'd1', decision: 'reject' }, { reviewer: 'reviewer2', key: 'd2', decision: 'advance' }] },
        ] as never,
        expected: { race: { decisionStatuses: [200, 409, 409], decisionsApplied: 1, inboxPending: 0 }, dup: { decisionStatuses: [200, 200, 409], decisionsApplied: 1, decision: 'reject', status: 'decided' } },
      }),
    )
  }, 60_000)

  it('an "extend" decision resumes the work exactly once', async () => {
    const r = await run(
      scenario({
        interviews: [{ key: 'i', deadlineHours: 1 }],
        steps: [{ do: 'start', at: 0, i: 'i' }, all(1, 2, 2, 'i'), { do: 'drop', at: 30, i: 'i', reason: 'device_off' }, { do: 'advance', at: 4000 }, { do: 'decide', at: 4100, i: 'i', kind: 'expiry', concurrent: true, attempts: [{ reviewer: 'reviewer1', key: 'e1', decision: 'extend' }, { reviewer: 'reviewer2', key: 'e2', decision: 'extend' }] }, { do: 'advance', at: 4200 }] as never,
        expected: { i: { decisionStatuses: [200, 409], status: 'interrupted', charges: 0 } },
      }),
    )
    expect(await t.ctx.cols.sideEffects.countDocuments({ interviewId: r.interviews.i, kind: 'resume' })).toBe(1)
  }, 60_000)
})

describe('A8 human authority', () => {
  const src = join(import.meta.dirname, '../../src')
  const files: string[] = []
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n)
      if (statSync(p).isDirectory()) walk(p)
      else if (p.endsWith('.ts')) files.push(p)
    }
  }
  walk(src)

  it("only the Inbox decision handler writes status 'decided' or a hire/reject decision", () => {
    const offenders = files.filter((f) => {
      const code = readFileSync(f, 'utf8')
      return (/status:\s*'decided'/.test(code) || /decision:\s*input\.decision/.test(code)) && !f.replace(/\\/g, '/').endsWith('services/inbox.ts')
    })
    expect(offenders).toEqual([])
  })

  it('the reducer, evaluator and timers can never produce a decision', () => {
    for (const f of ['domain/reducer.ts', 'services/evaluation.ts', 'services/timers.ts', 'services/pipeline.ts', 'services/outage.ts']) {
      const code = readFileSync(join(src, f), 'utf8')
      expect(code, f).not.toMatch(/['"]decided['"]/)
      expect(code, f).not.toMatch(/decision:\s*['"](advance|reject)['"]/)
    }
  })
})

describe('A9 tenant isolation (HTTP API)', () => {
  it('a reviewer from customer B is refused on every read and write of customer A', async () => {
    const r = await run(
      scenario({
        interviews: [{ key: 'i' }],
        steps: [{ do: 'start', at: 0, i: 'i' }, all(1, 8, 2, 'i'), { do: 'advance', at: 300 }] as never,
        expected: { i: { inboxPending: 1 } },
      }),
    )
    const id = r.interviews.i!
    const item = (await t.ctx.cols.inbox.findOne({ interviewId: id }))!
    const b = t.auth(SEED.users.globexReviewer)
    const bAdmin = t.auth(SEED.users.globexAdmin)
    for (const url of [`/inbox/${item.itemId}`, `/interviews/${id}`, `/reports/${id}`, `/interviews/${id}/cost`]) {
      expect((await t.app.inject({ method: 'GET', url, headers: b })).statusCode, url).toBe(404)
    }
    const list = await t.app.inject({ method: 'GET', url: '/inbox', headers: b })
    expect(list.json().some((x: { tenantId: string }) => x.tenantId !== SEED.tenants.globex)).toBe(false)
    const write = await t.app.inject({ method: 'POST', url: `/inbox/${item.itemId}/decision`, headers: { ...b, 'idempotency-key': `k-${randomUUID()}` }, payload: { decision: 'reject', reason: 'cross-tenant' } })
    expect(write.statusCode).toBe(404)
    const ev = await t.app.inject({ method: 'POST', url: '/events', headers: bAdmin, payload: { eventId: `x-${randomUUID()}`, interviewId: id, type: 'candidate.stop_requested', seq: 999, occurredAt: new Date().toISOString(), source: 'vendor', payload: {} } })
    expect(ev.json().results[0].status).toBe('rejected')
    const spoof = await t.app.inject({ method: 'GET', url: `/interviews/${id}`, headers: { ...b, 'x-tenant-id': SEED.tenants.acme } })
    expect(spoof.statusCode).toBe(404)
    expect((await t.ctx.cols.inbox.findOne({ itemId: item.itemId }))!.status).toBe('pending')
    expect((await t.ctx.cols.interviews.findOne({ interviewId: id }))!.status).toBe('completed')
  }, 60_000)
})
