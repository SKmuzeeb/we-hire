import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { SEED } from '../../src/db/seed.ts'
import { revealsKeyPoint } from '../../src/services/followUpGraph.ts'
import { drainAll } from '../../src/services/worker.ts'
import { createTestApp, type TestApp } from '../helpers/testApp.ts'

/** A tiny valid-looking JPEG (magic bytes + padding): enough for the server's image check. */
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 7), Buffer.from([0xff, 0xd9])])

let t: TestApp
beforeAll(async () => {
  t = await createTestApp()
})
afterAll(async () => t.close())

const recruiter = () => t.auth(SEED.users.acmeRecruiter)
async function schedule(app: TestApp) {
  const r = await app.app.inject({ method: 'POST', url: '/interviews', headers: app.auth(SEED.users.acmeRecruiter), payload: { candidate: { name: 'Integrity Synthetic', email: `int-${randomUUID().slice(0, 8)}@candidate.example.test` }, jobDescriptionId: SEED.jd.acme, sendInvite: false } })
  expect(r.statusCode, r.body).toBe(201)
  const body = r.json()
  return { id: body.interview.interviewId as string, questions: body.interview.questions as { questionId: string }[], cand: { authorization: `Bearer ${body.candidateLink.split('#token=')[1]}` } }
}
function events(id: string) {
  let seq = 0
  return (type: string, payload: Record<string, unknown> = {}) => ({ eventId: `${id}-f${++seq}`, interviewId: id, seq, type, occurredAt: new Date(Date.now() + seq).toISOString(), source: 'client', payload })
}
const send = (app: TestApp, cand: Record<string, string>, evs: unknown[]) => app.app.inject({ method: 'POST', url: '/events', headers: cand, payload: { events: evs } })
const followUp = (cand: Record<string, string>, questionId: string) => t.app.inject({ method: 'POST', url: '/candidate/followup', headers: cand, payload: { questionId } })

describe('live follow-up questions (LangGraph, state checkpointed per question)', () => {
  const seg = (ev: ReturnType<typeof events>, questionId: string, transcript: string, kind: 'answer' | 'follow_up' = 'answer') => ev('answer.segment', { questionId, transcript, final: true, kind, language: 'en' })

  it('asks a follow-up only when the answer needs one, finishes when the follow-up answer completes it, and the report shows every round', async () => {
    const { id, questions, cand } = await schedule(t)
    const ev = events(id)
    const [q1, q2, q3, ...rest] = questions
    expect(q3).toBeDefined()
    await send(t, cand, [ev('interview.started'), ev('question.asked', { questionId: q1!.questionId }), seg(ev, q1!.questionId, 'I would use a queue and retry the failed jobs later on.')])

    // Round 0: partial → askFollowUp.
    const a = await followUp(cand, q1!.questionId)
    expect(a.statusCode, a.body).toBe(200)
    expect(a.json().ask).toBe(true)
    expect(a.json().say).toMatch(/queue/i)
    expect(a.json().say.match(/\?/g)).toHaveLength(1)
    // The candidate never sees the assessment; a retry with nothing new asks the same pending question (state kept).
    expect(a.body).not.toContain('partial')
    expect((await followUp(cand, q1!.questionId)).json()).toEqual(a.json())

    // Round 1: the follow-up answer completes it → finish, no second follow-up; the next question comes back too.
    await send(t, cand, [ev('followup.asked', { questionId: q1!.questionId }), seg(ev, q1!.questionId, 'At my last job our payment emails failed during an outage, so I added a retry queue with backoff.', 'follow_up')])
    expect((await followUp(cand, q1!.questionId)).json()).toMatchObject({ ask: false, say: null, next: { kind: 'present_question', questionId: q2!.questionId, say: expect.any(String) } })
    await send(t, cand, [ev('answer.completed', { questionId: q1!.questionId })])
    // Completed answers are never re-opened.
    expect((await followUp(cand, q1!.questionId)).json()).toMatchObject({ ask: false, say: null })

    // A complete main answer: no follow-up at all.
    const long = 'I would first reproduce the issue with logs and metrics, then isolate the failing service, add a failing test, fix the root cause, and finally add monitoring so the same problem is caught early next time.'
    await send(t, cand, [ev('question.asked', { questionId: q2!.questionId }), seg(ev, q2!.questionId, long)])
    expect((await followUp(cand, q2!.questionId)).json()).toMatchObject({ ask: false, say: null })
    await send(t, cand, [ev('answer.completed', { questionId: q2!.questionId })])

    // A non-answer: never probed.
    await send(t, cand, [ev('question.asked', { questionId: q3!.questionId }), seg(ev, q3!.questionId, "I don't know")])
    expect((await followUp(cand, q3!.questionId)).json()).toMatchObject({ ask: false, say: null })
    await send(t, cand, [ev('answer.completed', { questionId: q3!.questionId })])
    for (const q of rest) await send(t, cand, [ev('question.asked', { questionId: q.questionId }), seg(ev, q.questionId, long), ev('answer.completed', { questionId: q.questionId })])
    await drainAll(t.ctx)

    const iv = await t.ctx.cols.interviews.findOne({ interviewId: id })
    expect(iv!.progress.find((p) => p.questionId === q1!.questionId)!.followUps).toBe(1)
    const report = (await t.app.inject({ method: 'GET', url: `/reports/${id}`, headers: recruiter() })).json()
    const byQ = (qid: string) => report.followUps.find((f: { questionId: string }) => f.questionId === qid)
    expect(byQ(q1!.questionId)).toMatchObject({ assessment: 'complete', done: true })
    expect(byQ(q1!.questionId).rounds).toMatchObject([
      { round: 0, assessment: 'partial', progress: 'first', gaps: ['no concrete example'], question: expect.stringContaining('queue'), stop: null, answer: expect.stringContaining('queue') },
      { round: 1, assessment: 'complete', progress: 'improved', question: null, stop: 'complete', answer: expect.stringContaining('backoff') },
    ])
    expect(byQ(q1!.questionId).rounds[0].question.match(/\?/g)).toHaveLength(1)
    expect(byQ(q2!.questionId).rounds).toMatchObject([{ round: 0, assessment: 'complete', stop: 'complete', question: null }])
    expect(byQ(q3!.questionId).rounds).toMatchObject([{ round: 0, assessment: 'non_answer', stop: 'non_answer', question: null }])
    // The follow-up answer is scored together with the main answer.
    const e1 = report.evaluations.find((e: { questionId: string }) => e.questionId === q1!.questionId)
    expect(e1.segmentIds).toHaveLength(2)
    // The conversation state is checkpointed by LangGraph in MongoDB, one thread per question.
    expect(await t.ctx.database.db.collection('langgraph_checkpoints').countDocuments({ thread_id: `fu:${id}:${q1!.questionId}` })).toBeGreaterThan(0)
  })

  it('stops after a follow-up answer that adds nothing new, and never asks more than two follow-ups', async () => {
    const { id, questions, cand } = await schedule(t)
    const ev = events(id)
    const [q1, q2] = questions
    // No progress: partial → follow-up → a short answer that adds nothing → finish.
    await send(t, cand, [ev('interview.started'), ev('question.asked', { questionId: q1!.questionId }), seg(ev, q1!.questionId, 'I would retry the failed jobs later.')])
    expect((await followUp(cand, q1!.questionId)).json().ask).toBe(true)
    await send(t, cand, [ev('followup.asked', { questionId: q1!.questionId }), seg(ev, q1!.questionId, 'It depends on the case.', 'follow_up')])
    expect((await followUp(cand, q1!.questionId)).json()).toMatchObject({ ask: false, say: null })
    const fu1 = await t.ctx.cols.followUps.findOne({ interviewId: id, questionId: q1!.questionId })
    expect(fu1!.rounds!.at(-1)).toMatchObject({ round: 1, progress: 'no_change', stop: 'no_progress' })
    await send(t, cand, [ev('answer.completed', { questionId: q1!.questionId })])

    // Limit: partial → follow-up → better but still partial → a second, different follow-up → still partial → finish.
    await send(t, cand, [ev('question.asked', { questionId: q2!.questionId }), seg(ev, q2!.questionId, 'I would retry failed jobs.')])
    const first = (await followUp(cand, q2!.questionId)).json()
    expect(first.ask).toBe(true)
    await send(t, cand, [ev('followup.asked', { questionId: q2!.questionId }), seg(ev, q2!.questionId, 'We had a queue that kept failing payment emails overnight.', 'follow_up')])
    const second = (await followUp(cand, q2!.questionId)).json()
    expect(second.ask).toBe(true)
    expect(second.say).not.toBe(first.say)
    await send(t, cand, [ev('followup.asked', { questionId: q2!.questionId }), seg(ev, q2!.questionId, 'Next time I would alert earlier and add tests.', 'follow_up')])
    expect((await followUp(cand, q2!.questionId)).json()).toMatchObject({ ask: false, say: null })
    const fu2 = await t.ctx.cols.followUps.findOne({ interviewId: id, questionId: q2!.questionId })
    expect(fu2!.rounds!.map((r) => [r.round, r.stop])).toEqual([
      [0, null],
      [1, null],
      [2, 'limit'],
    ])
  })

  it('returns an error when assessment fails so the answer is not falsely completed', async () => {
    const { id, questions, cand } = await schedule(t)
    const ev = events(id)
    const q = questions[0]!
    await send(t, cand, [ev('interview.started'), ev('question.asked', { questionId: q.questionId }), seg(ev, q.questionId, 'I would use a queue and retry failed jobs safely.')])

    const assessment = vi.spyOn(t.ctx.llm, 'followUp').mockRejectedValueOnce(new Error('provider unavailable'))
    try {
      const failed = await followUp(cand, q.questionId)
      expect(failed.statusCode).toBeGreaterThanOrEqual(500)
      expect((await t.ctx.cols.interviews.findOne({ interviewId: id }))!.progress.find((p) => p.questionId === q.questionId)!.status).not.toBe('answered')

      const retry = await followUp(cand, q.questionId)
      expect(retry.statusCode, retry.body).toBe(200)
      expect(retry.json().ask).toBe(true)
      expect(assessment).toHaveBeenCalledTimes(2)
    } finally {
      assessment.mockRestore()
    }
  })

  it('never puts a key point of the question into the follow-up', () => {
    const question = 'How would you make a payment API safe to retry?'
    expect(revealsKeyPoint('How would you use an idempotency key here?', ['idempotency key'], question)).toBe(true)
    expect(revealsKeyPoint('Would the client get the same response again?', ['same response on retry'], question)).toBe(true)
    expect(revealsKeyPoint('What would you do to avoid charging twice?', ['idempotency key', 'same response on retry'], question)).toBe(false)
    expect(revealsKeyPoint('You mentioned an idempotency key; how did you decide when to retry?', ['idempotency key'], question, ['I used an idempotency key.'])).toBe(false)
  })

  it('replaces an unrelated model follow-up with a connected question based on the candidate answer', async () => {
    const { id, questions, cand } = await schedule(t)
    const ev = events(id)
    const q = questions[0]!
    const answer = 'I would use a queue to retry failed payment notifications after a temporary outage.'
    await send(t, cand, [ev('interview.started'), ev('question.asked', { questionId: q.questionId }), seg(ev, q.questionId, answer)])

    const assessment = vi.spyOn(t.ctx.llm, 'followUp').mockResolvedValueOnce({
      value: { assessment: 'partial', progress: 'first', gaps: ['needs an example'], followUp: 'What kind of music do you listen to?', reason: 'The answer is incomplete.' },
      modelId: 'test',
      usage: { inputTokens: 1, outputTokens: 1, audioSeconds: 0, estimated: true },
      latencyMs: 1,
    })
    try {
      const result = await followUp(cand, q.questionId)

      expect(result.statusCode, result.body).toBe(200)
      expect(result.json().say).toMatch(/queue|retry/i)
      expect(result.json().say).not.toMatch(/music/i)
      expect(result.json().say.match(/\?/g)).toHaveLength(1)
    } finally {
      assessment.mockRestore()
    }
  })

  it('only the candidate of the interview can ask, and only for its configured questions', async () => {
    const { questions, cand } = await schedule(t)
    expect((await t.app.inject({ method: 'POST', url: '/candidate/followup', headers: recruiter(), payload: { questionId: questions[0]!.questionId } })).statusCode).toBe(403)
    expect((await followUp(cand, 'not_a_question')).statusCode).toBe(400)
  })
})

describe('integrity signals and snapshots', () => {
  it('records leaving the interview with a camera snapshot, flags likely cheating, and serves the image to reviewers only', async () => {
    const { id, questions, cand } = await schedule(t)
    const away = await t.app.inject({ method: 'POST', url: '/candidate/integrity', headers: cand, payload: { kind: 'tab_hidden', questionId: questions[0]!.questionId, awayMs: 75_000 } })
    expect(away.statusCode, away.body).toBe(201)
    expect(away.json().snapshot).toBe(true)
    const put = await t.app.inject({ method: 'PUT', url: `/candidate/integrity/${away.json().integrityId}/snapshot`, headers: { ...cand, 'content-type': 'image/jpeg' }, payload: JPEG })
    expect(put.statusCode, put.body).toBe(201)
    expect(put.json()).toMatchObject({ storage: 'mongo' })

    const paste = (await t.app.inject({ method: 'POST', url: '/candidate/integrity', headers: cand, payload: { kind: 'answer_pasted', chars: 640 } })).json()
    expect(paste.snapshot).toBe(true)
    // Camera loss is logged, but there is nothing to photograph.
    expect((await t.app.inject({ method: 'POST', url: '/candidate/integrity', headers: cand, payload: { kind: 'device_lost', detail: 'Camera track ended' } })).json().snapshot).toBe(false)
    // Only real images are accepted.
    expect((await t.app.inject({ method: 'PUT', url: `/candidate/integrity/${paste.integrityId}/snapshot`, headers: { ...cand, 'content-type': 'image/jpeg' }, payload: Buffer.from('not an image at all') })).statusCode).toBe(400)

    const report = (await t.app.inject({ method: 'GET', url: `/reports/${id}`, headers: recruiter() })).json()
    expect(report.integrity.verdict).toBe('likely_cheating')
    expect(report.integrity.reasons.join(' ')).toMatch(/Pasted 640 characters.*Left the interview 1 time for 75 s/)
    const withSnap = report.integrity.events.find((e: { snapshot: unknown }) => e.snapshot)
    expect(withSnap).toMatchObject({ kind: 'tab_hidden', awayMs: 75_000, snapshot: { storage: 'mongo' } })
    expect(JSON.stringify(report.integrity)).not.toContain('"url"')

    const url = `/reports/${id}/snapshots/${withSnap.snapshot.snapshotId}`
    const img = await t.app.inject({ method: 'GET', url, headers: recruiter() })
    expect(img.statusCode).toBe(200)
    expect(img.headers['content-type']).toBe('image/jpeg')
    expect(img.rawPayload.equals(JPEG)).toBe(true)
    expect((await t.app.inject({ method: 'GET', url, headers: cand })).statusCode).toBe(403)
    expect((await t.app.inject({ method: 'GET', url, headers: t.auth(SEED.users.globexAdmin) })).statusCode).toBe(404)
  })

  it('takes a photo when the camera check sees a phone, another person, or nobody, and counts a phone or a second person as possible cheating', async () => {
    const { id, cand } = await schedule(t)
    for (const [kind, detail] of [
      ['phone_detected', 'Phone visible on camera (confidence 72%)'],
      ['multiple_people', '2 people visible on camera'],
      ['candidate_absent', 'No one in front of the camera for 5 s'],
    ]) {
      const r = await t.app.inject({ method: 'POST', url: '/candidate/integrity', headers: cand, payload: { kind, detail } })
      expect(r.statusCode, r.body).toBe(201)
      expect(r.json().snapshot).toBe(true)
    }
    const report = (await t.app.inject({ method: 'GET', url: `/reports/${id}`, headers: recruiter() })).json()
    expect(report.integrity.verdict).toBe('likely_cheating')
    expect(report.integrity.reasons).toEqual(expect.arrayContaining(['A phone was visible on camera 1 time.', 'Another person appeared on camera 1 time.', 'The candidate was out of the camera view 1 time.']))
    expect(report.integrity.counts).toMatchObject({ phones: 1, otherPeople: 1, absences: 1 })
  })

  it('reports no concerns when nothing happened', async () => {
    const { id } = await schedule(t)
    const report = (await t.app.inject({ method: 'GET', url: `/reports/${id}`, headers: recruiter() })).json()
    expect(report.integrity).toMatchObject({ verdict: 'no_concerns', reasons: [], events: [] })
  })
})

describe('snapshots in Catalyst Stratus', () => {
  const stored = new Map<string, Buffer>()
  const realFetch = globalThis.fetch
  const fakeFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    if (url.startsWith('https://accounts.zoho.in/oauth/v2/token')) return new Response(JSON.stringify({ access_token: 'stratus-access', expires_in: 3600 }), { status: 200 })
    if (url.startsWith('https://snaps-development.zohostratus.in/')) {
      expect(new Headers(init?.headers).get('authorization')).toBe('Zoho-oauthtoken stratus-access')
      if (init?.method === 'PUT') {
        stored.set(url, Buffer.from(init.body as Uint8Array))
        return new Response(null, { status: 200 })
      }
      const b = stored.get(url)
      return b ? new Response(new Uint8Array(b), { status: 200, headers: { 'content-type': 'image/jpeg' } }) : new Response(null, { status: 404 })
    }
    return realFetch(input, init)
  })
  let s: TestApp
  beforeAll(async () => {
    vi.stubGlobal('fetch', fakeFetch)
    s = await createTestApp({ config: { STRATUS_BUCKET_URL: 'https://snaps-development.zohostratus.in', ZOHO_CLIENT_ID: '1000.TEST', ZOHO_CLIENT_SECRET: 'secret', ZOHO_REFRESH_TOKEN: '1000.refresh' } })
  })
  afterAll(async () => {
    vi.unstubAllGlobals()
    await s.close()
  })

  it('uploads to the bucket, stores the object URL in MongoDB, and reads it back through the API', async () => {
    const { id, cand } = await schedule(s)
    const ev = (await s.app.inject({ method: 'POST', url: '/candidate/integrity', headers: cand, payload: { kind: 'fullscreen_exited' } })).json()
    const put = await s.app.inject({ method: 'PUT', url: `/candidate/integrity/${ev.integrityId}/snapshot`, headers: { ...cand, 'content-type': 'image/jpeg' }, payload: JPEG })
    expect(put.statusCode, put.body).toBe(201)
    expect(put.json()).toMatchObject({ storage: 'stratus' })
    const doc = await s.ctx.cols.integrityEvents.findOne({ integrityId: ev.integrityId })
    expect(doc!.snapshot).toMatchObject({ storage: 'stratus', url: `https://snaps-development.zohostratus.in/integrity/${SEED.tenants.acme}/${id}/snap_${ev.integrityId}.jpg` })
    expect(await s.ctx.cols.integritySnapshots.countDocuments({})).toBe(0)
    const img = await s.app.inject({ method: 'GET', url: `/reports/${id}/snapshots/snap_${ev.integrityId}`, headers: s.auth(SEED.users.acmeRecruiter) })
    expect(img.statusCode, img.body).toBe(200)
    expect(img.rawPayload.equals(JPEG)).toBe(true)
  })
})
