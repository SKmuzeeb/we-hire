import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SEED } from '../../src/db/seed.ts'
import { classifyNonAnswer, looksLikeGibberish } from '../../src/domain/nonAnswer.ts'
import { mergedAnswer } from '../../src/services/evaluation.ts'
import { sweepSilentInterviews } from '../../src/services/presence.ts'
import { drainAll } from '../../src/services/worker.ts'
import type { AnswerSegmentDoc } from '../../src/db/types.ts'
import { createTestApp, type TestApp } from '../helpers/testApp.ts'

let t: TestApp
let now = Date.now()
beforeAll(async () => {
  t = await createTestApp()
  ;(t.ctx as { now: () => Date }).now = () => new Date(now)
})
afterAll(async () => t.close())

const recruiter = () => t.auth(SEED.users.acmeRecruiter)
async function schedule(extra: Record<string, unknown> = {}) {
  const r = await t.app.inject({ method: 'POST', url: '/interviews', headers: recruiter(), payload: { candidate: { name: 'Gap Synthetic', email: `gap-${randomUUID().slice(0, 8)}@candidate.example.test` }, jobDescriptionId: SEED.jd.acme, sendInvite: false, ...extra } })
  expect(r.statusCode, r.body).toBe(201)
  const body = r.json()
  return { id: body.interview.interviewId as string, questions: body.interview.questions as { questionId: string }[], cand: { authorization: `Bearer ${body.candidateLink.split('#token=')[1]}` } }
}
function events(id: string) {
  let seq = 0
  return (type: string, payload: Record<string, unknown> = {}, at = now) => ({ eventId: `${id}-g${++seq}`, interviewId: id, seq, type, occurredAt: new Date(at + seq).toISOString(), source: 'client', payload })
}
const send = (cand: Record<string, string>, evs: unknown[]) => t.app.inject({ method: 'POST', url: '/events', headers: cand, payload: { events: evs } })
const get = (id: string) => t.ctx.cols.interviews.findOne({ interviewId: id })

describe('G1 + G2: interview deadline when the candidate never starts', () => {
  it('expires at the deadline (no charge, no scoring, Inbox item) and the link says "expired"', async () => {
    const { id, cand } = await schedule({ deadlineHours: 1 })
    now += 2 * 3_600_000
    await drainAll(t.ctx)
    const iv = await get(id)
    expect(iv).toMatchObject({ status: 'expired', outcome: 'expired', billable: false, evaluationStatus: 'not_started' })
    expect(await t.ctx.cols.billingLedger.countDocuments({ interviewId: id })).toBe(0)
    const item = await t.ctx.cols.inbox.findOne({ interviewId: id })
    expect(item).toMatchObject({ kind: 'expiry', status: 'pending' })
    expect(item!.summary).toMatch(/before the candidate started/)
    const session = (await t.app.inject({ method: 'GET', url: '/candidate/session', headers: cand })).json()
    expect(session).toMatchObject({ linkExpired: true, status: 'expired' })
  })

  it('refuses a late start even before the expiry timer has run, and says the link expired', async () => {
    const { id, cand } = await schedule({ deadlineHours: 1 })
    now += 2 * 3_600_000
    expect((await t.app.inject({ method: 'GET', url: '/candidate/session', headers: cand })).json().linkExpired).toBe(true)
    const ev = events(id)
    await send(cand, [ev('interview.started')])
    await drainAll(t.ctx, 1) // apply the start only
    const started = await t.ctx.cols.events.findOne({ interviewId: id, type: 'interview.started' })
    expect(started).toMatchObject({ applyStatus: 'rejected' })
    expect(started!.applyNote).toMatch(/deadline passed/)
  })

  it('"Extend" on a never-started expiry schedules it again with a new deadline', async () => {
    const { id } = await schedule({ deadlineHours: 1 })
    now += 2 * 3_600_000
    await drainAll(t.ctx)
    const item = (await t.ctx.cols.inbox.findOne({ interviewId: id }))!
    const r = await t.app.inject({ method: 'POST', url: `/inbox/${item.itemId}/decision`, headers: { ...t.auth(SEED.users.acmeAdmin), 'idempotency-key': `ext-${id}` }, payload: { decision: 'extend', reason: 'Candidate asked for more time.' } })
    expect(r.statusCode, r.body).toBe(200)
    await drainAll(t.ctx)
    const iv = (await get(id))!
    expect(iv.status).toBe('scheduled')
    expect(iv.deadlineAt.getTime()).toBeGreaterThan(now)
  })
})

describe('G3: the phone channel is gone', () => {
  it('rejects scheduling a phone interview', async () => {
    const r = await t.app.inject({ method: 'POST', url: '/interviews', headers: recruiter(), payload: { candidate: { name: 'P', email: 'p@candidate.example.test' }, jobDescriptionId: SEED.jd.acme, channel: 'phone', sendInvite: false } })
    expect(r.statusCode).toBe(400)
  })
})

describe('G4: gibberish answers', () => {
  it('detects keyboard mashing but not real short or technical answers', () => {
    for (const g of ['jkqqppllwxyz', 'sdcsdcsdcsdasdassds', 'kjehdjwebuc vweuh', 'bwebdykhbwekjhb jkhwbejh', 'cnsa djcnjsdh cjkhbd jsbdchsd jhdbcjh']) expect(looksLikeGibberish(g), g).toBe(true)
    for (const ok of ['JWT', 'HTTP 429', 'O(n log n)', 'A mock provider that returns canned responses.', 'Redis caching with TTL invalidation', 'strengths', 'useState and useEffect', 'मुझे नहीं पता', 'kubernetes deployment rollouts']) expect(looksLikeGibberish(ok), ok).toBe(false)
    expect(classifyNonAnswer('jkqqppllwxyz', null)?.classification).toBe('no_real_answer')
  })

  it('the interviewer never echoes gibberish or a few words, and still asks the next question', async () => {
    const { id, questions, cand } = await schedule()
    const ev = events(id)
    const [q1, q2, q3] = questions
    await send(cand, [ev('interview.started'), ev('question.asked', { questionId: q1!.questionId }), ev('answer.segment', { questionId: q1!.questionId, transcript: 'jkqqppllwxyz', final: true }), ev('answer.completed', { questionId: q1!.questionId })])
    await drainAll(t.ctx)
    const afterJunk = (await t.app.inject({ method: 'POST', url: '/candidate/turn', headers: cand, payload: { kind: 'present_question', questionId: q2!.questionId, afterAnswer: true } })).json()
    expect(afterJunk.say).toMatch(/^Let's move on to the next one\./)
    expect(afterJunk.say).not.toMatch(/jkqq/i)
    await send(cand, [ev('question.asked', { questionId: q2!.questionId }), ev('answer.segment', { questionId: q2!.questionId, transcript: 'A mock provider.', final: true }), ev('answer.completed', { questionId: q2!.questionId })])
    await drainAll(t.ctx)
    const afterBrief = (await t.app.inject({ method: 'POST', url: '/candidate/turn', headers: cand, payload: { kind: 'present_question', questionId: q3!.questionId, afterAnswer: true } })).json()
    expect(afterBrief.say).toMatch(/^Thanks\. Let's move on to the next one\./)
    expect(afterBrief.questionId).toBe(q3!.questionId)
  })
})

describe('G5: a browser that silently disappears', () => {
  it('is interrupted once heartbeats stop, gets an expiry timer, and continues when the candidate returns', async () => {
    const { id, questions, cand } = await schedule()
    const ev = events(id)
    await send(cand, [ev('interview.started'), ev('question.asked', { questionId: questions[0]!.questionId })])
    await drainAll(t.ctx)
    expect((await t.app.inject({ method: 'POST', url: '/candidate/heartbeat', headers: cand })).json()).toEqual({ ok: true, live: true })
    const seenAt = now
    // 60 s of silence is not enough; 3 minutes is.
    now += 60_000
    expect(await sweepSilentInterviews(t.ctx)).toBe(0)
    now += 120_000
    expect(await sweepSilentInterviews(t.ctx)).toBe(1)
    const iv = (await get(id))!
    expect(iv).toMatchObject({ status: 'interrupted', interruptionCount: 1, dropReason: 'browser_gone' })
    expect(iv.interruptedAt!.getTime()).toBe(seenAt + 30_000)
    expect(await t.ctx.cols.jobs.countDocuments({ interviewId: id, kind: 'expiry', status: 'pending' })).toBeGreaterThan(0)
    // The candidate reopens the link: the interview continues where it stopped.
    await send(cand, [ev('interview.started')])
    await drainAll(t.ctx)
    expect(await get(id)).toMatchObject({ status: 'in_progress', continuationCount: 1 })
  })
})

describe('G7: continuation limit reached in the live room', () => {
  it('the candidate is told to wait for review; rejecting closes the interview and still evaluates the answers', async () => {
    const { id, questions, cand } = await schedule()
    const ev = events(id)
    const q1 = questions[0]!.questionId
    await send(cand, [ev('interview.started'), ev('question.asked', { questionId: q1 }), ev('answer.segment', { questionId: q1, transcript: 'I would cache reads in Redis and invalidate the key on every write.', final: true }), ev('answer.completed', { questionId: q1 })])
    // Four device drops with three allowed continuations in between; the fourth return is refused.
    for (let i = 0; i < 3; i++) await send(cand, [ev('connection.dropped', { reason: 'device_off' }), ev('interview.started')])
    await send(cand, [ev('connection.dropped', { reason: 'device_off' }), ev('interview.started')])
    await drainAll(t.ctx)
    expect(await get(id)).toMatchObject({ status: 'interrupted', interruptionCount: 4 })
    const session = (await t.app.inject({ method: 'GET', url: '/candidate/session', headers: cand })).json()
    expect(session).toMatchObject({ awaitingReview: true, finalised: false })
    expect((await t.app.inject({ method: 'POST', url: '/candidate/heartbeat', headers: cand })).json()).toEqual({ ok: true, live: false })

    const item = (await t.ctx.cols.inbox.findOne({ interviewId: id, kind: 'continuation_limit' }))!
    const r = await t.app.inject({ method: 'POST', url: `/inbox/${item.itemId}/decision`, headers: { ...t.auth(SEED.users.acmeAdmin), 'idempotency-key': `rej-${id}` }, payload: { decision: 'reject', reason: 'Too many interruptions to assess fairly.' } })
    expect(r.statusCode, r.body).toBe(200)
    await drainAll(t.ctx)
    const iv = (await get(id))!
    expect(iv).toMatchObject({ status: 'decided', decision: 'reject', billable: false, evaluationStatus: 'completed' })
    expect(iv.finalisedAt).not.toBeNull()
    expect(await t.ctx.cols.reports.countDocuments({ interviewId: id })).toBe(1)
    expect(await t.ctx.cols.billingLedger.countDocuments({ interviewId: id })).toBe(0)
    const after = (await t.app.inject({ method: 'GET', url: '/candidate/session', headers: cand })).json()
    expect(after).toMatchObject({ status: 'decided', finalised: true })
  })
})

describe('G6: unclear audio uses the recogniser confidence, weighted by length', () => {
  const seg = (transcript: string, asrConfidence: number | null, seq: number) => ({ segmentId: `s${seq}`, questionId: 'q', seq, transcript, asrConfidence, excludedReason: null, language: 'en' }) as unknown as AnswerSegmentDoc
  it('one mumbled phrase does not make a long clear answer unintelligible; a mostly unclear one is', () => {
    const clear = mergedAnswer([seg('I would put a cache in front of the database and invalidate it on writes', 0.92, 1), seg('uh the', 0.2, 2)], 'q')
    expect(classifyNonAnswer(clear.text, clear.asrConfidence)).toBeNull()
    const unclear = mergedAnswer([seg('the thing with the um', 0.25, 1), seg('and', 0.3, 2)], 'q')
    expect(classifyNonAnswer(unclear.text, unclear.asrConfidence)?.classification).toBe('unintelligible')
  })
})
