import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SEED } from '../../src/db/seed.ts'
import { checkDatabase, setupDatabase } from '../../src/db/setup.ts'
import { seedDatabase } from '../../src/db/seed.ts'
import { drainAll } from '../../src/services/worker.ts'
import { connectTestDb, createTestApp, type TestApp } from '../helpers/testApp.ts'

let t: TestApp
beforeAll(async () => {
  t = await createTestApp()
})
afterAll(async () => t.close())

const recruiter = () => t.auth(SEED.users.acmeRecruiter)
let n = 0
async function newInterview(extra: Record<string, unknown> = {}) {
  const r = await t.app.inject({ method: 'POST', url: '/interviews', headers: recruiter(), payload: { candidate: { name: 'API Synthetic', email: `api-${n++}-${randomUUID()}@candidate.example.test` }, jobDescriptionId: SEED.jd.acme, ...extra } })
  expect(r.statusCode, r.body).toBe(201)
  const body = r.json()
  const token = new URL(body.candidateLink.replace('#token=', '?token=')).searchParams.get('token')!
  return { id: body.interview.interviewId as string, interview: body.interview, cand: { authorization: `Bearer ${token}` } }
}

describe('setup and seed', () => {
  it('db:setup is repeatable and seed inserts identities only, idempotently', async () => {
    const { database } = await connectTestDb()
    try {
      const first = await setupDatabase(database.db)
      expect(first.conflicts).toEqual([])
      const again = await setupDatabase(database.db)
      expect([again.createdCollections.length, again.createdIndexes.length]).toEqual([0, 0])
      expect((await checkDatabase(database.db)).ok).toBe(true)
      const s1 = await seedDatabase(database.db)
      const s2 = await seedDatabase(database.db)
      expect(s1.inserted).toBeGreaterThan(0)
      expect(s2.inserted).toBe(0)
      for (const c of ['interviews', 'answer_segments', 'evaluations', 'billing_ledger', 'inbox_items']) expect(await database.db.collection(c).countDocuments(), c).toBe(0)
    } finally {
      await database.close()
    }
  })
})

describe('auth and health', () => {
  it('dev login lists seeded users and issues a working token', async () => {
    const users = (await t.app.inject({ method: 'GET', url: '/dev/users' })).json()
    expect(users.map((u: { userId: string }) => u.userId)).toContain(SEED.users.acmeReviewer)
    const login = await t.app.inject({ method: 'POST', url: '/dev/login', payload: { userId: SEED.users.acmeReviewer } })
    const me = await t.app.inject({ method: 'GET', url: '/me', headers: { authorization: `Bearer ${login.json().token}` } })
    expect(me.json()).toMatchObject({ userId: SEED.users.acmeReviewer, tenantId: SEED.tenants.acme, role: 'reviewer' })
  })

  it('rejects missing/forged tokens and ignores a spoofed tenant header', async () => {
    expect((await t.app.inject({ method: 'GET', url: '/me' })).statusCode).toBe(401)
    expect((await t.app.inject({ method: 'GET', url: '/me', headers: { authorization: 'Bearer abc.def' } })).statusCode).toBe(401)
    const me = await t.app.inject({ method: 'GET', url: '/me', headers: { ...t.auth(SEED.users.globexAdmin), 'x-tenant-id': SEED.tenants.acme } })
    expect(me.json().tenantId).toBe(SEED.tenants.globex)
  })

  it('health endpoints report status without secrets', async () => {
    const db = await t.app.inject({ method: 'GET', url: '/health/db' })
    expect(db.json()).toMatchObject({ status: 'ok', transactionsSupported: true, outageOpen: false })
    expect(db.body).not.toMatch(/mongodb:\/\//)
    expect((await t.app.inject({ method: 'GET', url: '/health/llm' })).json()).toMatchObject({ provider: 'stub', ok: true })
  })
})

describe('interview lifecycle over HTTP (candidate client → events)', () => {
  it('schedules 8 configured questions from the JD, runs a full interview from the candidate token, and bills once', async () => {
    const { id, interview, cand } = await newInterview()
    expect(interview.questions).toHaveLength(8)
    expect(interview.questions.every((q: { keyPoints: string[] }) => q.keyPoints.length >= 2)).toBe(true)
    const session = (await t.app.inject({ method: 'GET', url: '/candidate/session', headers: cand })).json()
    expect(session).toMatchObject({ status: 'scheduled', lastSeq: 0 })
    let seq = 0
    const e = (type: string, payload: Record<string, unknown> = {}) => ({ eventId: `c-${id}-${++seq}`, interviewId: id, type, seq, occurredAt: new Date().toISOString(), source: 'client', payload })
    const events = [e('interview.started')]
    for (const q of session.questions) events.push(e('question.asked', { questionId: q.questionId }), e('answer.segment', { questionId: q.questionId, transcript: 'I would use a unique index and retry with backoff.' }), e('answer.completed', { questionId: q.questionId }))
    const r = await t.app.inject({ method: 'POST', url: '/events', headers: cand, payload: { events } })
    expect(r.statusCode).toBe(202)
    expect(r.json().results.every((x: { status: string }) => x.status === 'stored')).toBe(true)
    // Same batch again: every event is a duplicate no-op.
    const again = await t.app.inject({ method: 'POST', url: '/events', headers: cand, payload: { events } })
    expect(again.json().results.every((x: { status: string }) => x.status === 'duplicate')).toBe(true)
    await drainAll(t.ctx)
    const detail = (await t.app.inject({ method: 'GET', url: `/interviews/${id}`, headers: recruiter() })).json()
    expect(detail.interview).toMatchObject({ status: 'completed', billable: true, evaluationStatus: 'completed' })
    expect(detail.charge).toMatchObject({ amount: 5, currency: 'USD' })
    expect(detail.segments).toHaveLength(8)
    expect(detail.cost.totalUsd).toBeGreaterThan(0)
    expect(detail.cost.byPurpose).toHaveProperty('evaluation')
    const report = (await t.app.inject({ method: 'GET', url: `/reports/${id}`, headers: t.auth(SEED.users.acmeReviewer) })).json()
    expect(report.evaluations).toHaveLength(8)
    expect(report.report.decisionStatus).toBe('pending_human_review')
    const rescore = (await t.app.inject({ method: 'POST', url: `/reports/${id}/rescore`, headers: t.auth(SEED.users.acmeReviewer) })).json()
    expect(rescore.identical).toBe(true)
  })

  it('same eventId with different content is a conflict and the original is kept', async () => {
    const { id, cand } = await newInterview()
    const base = { eventId: `x-${id}`, interviewId: id, type: 'interview.started', seq: 1, occurredAt: new Date().toISOString(), source: 'client', payload: {} }
    await t.app.inject({ method: 'POST', url: '/events', headers: cand, payload: base })
    const clash = await t.app.inject({ method: 'POST', url: '/events', headers: cand, payload: { ...base, type: 'candidate.stop_requested' } })
    expect(clash.json().results[0].status).toBe('conflict')
  })

  it('a candidate token cannot touch another interview or send vendor events', async () => {
    const a = await newInterview()
    const b = await newInterview()
    const ev = { eventId: `y-${b.id}`, interviewId: b.id, type: 'interview.started', seq: 1, occurredAt: new Date().toISOString(), source: 'client', payload: {} }
    expect((await t.app.inject({ method: 'POST', url: '/events', headers: a.cand, payload: ev })).statusCode).toBe(404)
    expect((await t.app.inject({ method: 'POST', url: '/events', headers: a.cand, payload: { ...ev, interviewId: a.id, source: 'vendor' } })).statusCode).toBe(404)
    expect((await t.app.inject({ method: 'GET', url: `/interviews/${a.id}`, headers: a.cand })).statusCode).toBe(403)
  })

  it('interviewer turns only ever present configured questions; server transcription is unavailable with the stub', async () => {
    const { cand, interview } = await newInterview()
    const q = interview.questions[0]
    const turn = await t.app.inject({ method: 'POST', url: '/candidate/turn', headers: cand, payload: { kind: 'present_question', questionId: q.questionId } })
    expect(turn.json()).toMatchObject({ questionId: q.questionId })
    expect(turn.json().say).toContain(q.text)
    const bad = await t.app.inject({ method: 'POST', url: '/candidate/turn', headers: cand, payload: { kind: 'present_question', questionId: 'invented_q' } })
    expect(bad.statusCode).toBe(400)
    const stt = await t.app.inject({ method: 'POST', url: '/candidate/transcribe?language=hi', headers: { ...cand, 'content-type': 'audio/webm' }, payload: Buffer.from('fake') })
    expect(stt.statusCode).toBe(501)
  })
})

describe('validation of malicious or invalid input', () => {
  it.each([
    ['operator object', { candidate: { name: 'x', email: 'a@b.test' }, jobDescriptionId: { $ne: null } }],
    ['operator key', { candidate: { name: 'x', email: 'a@b.test' }, jobDescriptionId: SEED.jd.acme, $where: '1' }],
    ['unknown field', { candidate: { name: 'x', email: 'a@b.test' }, jobDescriptionId: SEED.jd.acme, admin: true }],
    ['bad timezone', { candidate: { name: 'x', email: 'a@b.test' }, jobDescriptionId: SEED.jd.acme, timezone: 'Mars/Olympus' }],
    ['too few questions', { candidate: { name: 'x', email: 'a@b.test' }, jobDescriptionId: SEED.jd.acme, questionCount: 3 }],
  ])('rejects %s with 400 problem+json', async (_n, payload) => {
    const r = await t.app.inject({ method: 'POST', url: '/interviews', headers: recruiter(), payload })
    expect(r.statusCode).toBe(400)
    expect(r.headers['content-type']).toContain('application/problem+json')
  })

  it('rejects malformed events, oversized bodies, and decisions without an Idempotency-Key', async () => {
    const { id, cand } = await newInterview()
    expect((await t.app.inject({ method: 'POST', url: '/events', headers: cand, payload: { eventId: 'e1', interviewId: id, type: 'answer.segment', seq: 1, occurredAt: 'yesterday', source: 'client', payload: {} } })).statusCode).toBe(400)
    expect((await t.app.inject({ method: 'POST', url: '/events', headers: { ...cand, 'content-type': 'application/json' }, payload: JSON.stringify({ x: 'y'.repeat(1_100_000) }) })).statusCode).toBe(413)
    expect((await t.app.inject({ method: 'POST', url: '/inbox/whatever/decision', headers: t.auth(SEED.users.acmeReviewer), payload: { decision: 'advance', reason: 'x' } })).statusCode).toBe(400)
  })
})

describe('costs, reliability and simulation endpoints', () => {
  it('reports tenant costs with the price table and per-interview averages', async () => {
    const c = (await t.app.inject({ method: 'GET', url: '/costs', headers: recruiter() })).json()
    expect(c.priceTable['openai/gpt-oss-120b']).toEqual({ inputPerM: 0.15, outputPerM: 0.6, audioPerHour: 0 })
    expect(c.avgCostPerInterviewUsd).toBeGreaterThan(0)
    expect(c.estimated).toBe(true)
  })

  it('lists the 28 scenarios and runs one in the caller’s tenant', async () => {
    const list = (await t.app.inject({ method: 'GET', url: '/simulations', headers: t.auth(SEED.users.acmeAdmin) })).json()
    expect(list).toHaveLength(28)
    const run = (await t.app.inject({ method: 'POST', url: '/simulations/18/run', headers: t.auth(SEED.users.acmeAdmin) })).json()
    expect(run).toMatchObject({ number: 18, passed: true })
    expect((await t.app.inject({ method: 'POST', url: '/simulations/18/run', headers: t.auth(SEED.users.acmeReviewer) })).statusCode).toBe(403)
  }, 60_000)

  it('exposes events, jobs and invariants to admins of the tenant only', async () => {
    const ev = await t.app.inject({ method: 'GET', url: '/reliability/events?limit=5', headers: t.auth(SEED.users.acmeAdmin) })
    expect(ev.json().length).toBeGreaterThan(0)
    expect((await t.app.inject({ method: 'GET', url: '/admin/invariants', headers: t.auth(SEED.users.acmeAdmin) })).json()).toMatchObject({ ok: true })
    expect((await t.app.inject({ method: 'GET', url: '/admin/invariants', headers: recruiter() })).statusCode).toBe(403)
    const other = await t.app.inject({ method: 'GET', url: '/reliability/events', headers: t.auth(SEED.users.globexAdmin) })
    expect(other.json()).toEqual([])
  })
})
