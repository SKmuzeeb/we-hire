import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildServer } from '../../src/api/server.ts'
import { createContext } from '../../src/app/createContext.ts'
import { SEED } from '../../src/db/seed.ts'
import { StubProvider } from '../../src/llm/StubProvider.ts'
import { claimNext, drainOutbox, processOne } from '../../src/services/outboxWorker.ts'
import { answerPayload, connectTestDb, createTestApp, runToCompletion, startFreshInterview, testConfig, type TestApp } from '../helpers/testApp.ts'

let t: TestApp
beforeAll(async () => {
  t = await createTestApp()
})
afterAll(async () => t.close())

describe('backend restart and recovery', () => {
  it('reconstructs interview progress from the database after a restart', async () => {
    const s = await startFreshInterview(t, 3)
    await t.app.inject({ method: 'POST', url: `/interviews/${s.interviewId}/answers`, headers: s.candidate, payload: answerPayload(s.question.questionId, 'Answer before the crash.') })

    // "Restart": a brand-new connection, context and server. Nothing carried over in memory.
    const { database } = await connectTestDb(t.dbName)
    const ctx2 = createContext(testConfig, database, new StubProvider())
    const app2 = await buildServer(ctx2, { corsOrigin: testConfig.CORS_ORIGIN, logger: false })
    try {
      const p = (await app2.inject({ method: 'GET', url: `/interviews/${s.interviewId}/progress`, headers: s.candidate })).json()
      expect(p.interview).toMatchObject({ status: 'in_progress', currentStage: 'awaiting_question', answerCount: 1 })
      expect(p.nextAction).toBe('generate_question')
      expect(p.answers).toHaveLength(1)
      const next = await app2.inject({ method: 'POST', url: `/interviews/${s.interviewId}/questions/next`, headers: s.candidate })
      expect(next.json().question.sequenceNumber).toBe(2)
    } finally {
      await app2.close()
      await database.close()
    }
  })

  it('reclaims an outbox event whose worker crashed mid-processing, and evaluates exactly once', async () => {
    const s = await startFreshInterview(t)
    const p = answerPayload(s.question.questionId, 'Use exponential backoff with jitter and an idempotency key for every retried write so duplicates are ignored.')
    await t.app.inject({ method: 'POST', url: `/interviews/${s.interviewId}/answers`, headers: s.candidate, payload: p })
    await drainOutbox(t.ctx) // clear unrelated events first

    // Simulate a crash: a worker claims the event and dies without finishing.
    await t.ctx.cols.outbox.updateOne({ aggregateId: p.answerId }, { $set: { status: 'pending', processedAt: null, lockedUntil: null } })
    await t.ctx.cols.processedMessages.deleteMany({})
    await t.ctx.cols.evaluations.deleteMany({ answerId: p.answerId })
    await t.ctx.cols.evidence.deleteMany({ answerId: p.answerId })
    const claimed = await claimNext(t.ctx)
    expect(claimed?.aggregateId).toBe(p.answerId)
    expect(await claimNext(t.ctx)).toBeNull() // leased: nobody else can take it

    // After the lease expires a restarted worker picks it up.
    const realNow = t.ctx.now
    t.ctx.now = () => new Date(Date.now() + testConfig.OUTBOX_LEASE_MS + 1000)
    try {
      expect(await processOne(t.ctx)).toBe(true)
    } finally {
      t.ctx.now = realNow
    }
    expect(await t.ctx.cols.evaluations.countDocuments({ answerId: p.answerId })).toBe(1)
    expect((await t.ctx.cols.outbox.findOne({ aggregateId: p.answerId }))!.status).toBe('done')
  })

  it('re-delivering an already-processed message does not evaluate twice', async () => {
    const s = await startFreshInterview(t)
    const p = answerPayload(s.question.questionId, 'A detailed answer about transactions and unique indexes guaranteeing a single decision.')
    await t.app.inject({ method: 'POST', url: `/interviews/${s.interviewId}/answers`, headers: s.candidate, payload: p })
    await drainOutbox(t.ctx)
    // Lost acknowledgement: the event looks pending again.
    await t.ctx.cols.outbox.updateOne({ aggregateId: p.answerId }, { $set: { status: 'pending', lockedUntil: null } })
    await drainOutbox(t.ctx)
    expect(await t.ctx.cols.evaluations.countDocuments({ answerId: p.answerId })).toBe(1)
  })
})

describe('database write failures', () => {
  it('returns 503 and never claims the answer was saved; a retry with the same key then succeeds', async () => {
    const s = await startFreshInterview(t)
    const p = answerPayload(s.question.questionId, 'Answer during a database outage.')
    const admin = t.database.client.db('admin')
    // Non-retryable server error on the answer insert (a retryable one would be retried transparently by the driver).
    await admin.command({ configureFailPoint: 'failCommand', mode: { times: 1 }, data: { failCommands: ['insert'], errorCode: 2, namespace: `${t.dbName}.answers` } as Record<string, unknown> })
    try {
      const r = await t.app.inject({ method: 'POST', url: `/interviews/${s.interviewId}/answers`, headers: s.candidate, payload: p })
      expect(r.statusCode).toBe(503)
      expect(r.headers['content-type']).toContain('application/problem+json')
      expect(r.json().title).toMatch(/Nothing was saved/)
      expect(await t.ctx.cols.answers.countDocuments({ answerId: p.answerId })).toBe(0)
      expect((await t.ctx.cols.interviews.findOne({ interviewId: s.interviewId }))!.answerCount).toBe(0)
      expect(await t.ctx.cols.outbox.countDocuments({ aggregateId: p.answerId })).toBe(0)
    } finally {
      await admin.command({ configureFailPoint: 'failCommand', mode: 'off' })
    }
    const retry = await t.app.inject({ method: 'POST', url: `/interviews/${s.interviewId}/answers`, headers: s.candidate, payload: p })
    expect(retry.statusCode).toBe(201)
  })
})

describe('billing: one logical charge per interview', () => {
  it('repeated and concurrent completion create exactly one ledger entry', async () => {
    const s = await startFreshInterview(t, 2)
    const first = await runToCompletion(t, s)
    expect(first.statusCode).toBe(201)
    const again = await Promise.all(Array.from({ length: 3 }, () => t.app.inject({ method: 'POST', url: `/interviews/${s.interviewId}/complete`, headers: s.candidate })))
    expect(again.every((r) => r.statusCode === 200 && r.json().alreadyCompleted)).toBe(true)
    expect(await t.ctx.cols.billingLedger.countDocuments({ interviewId: s.interviewId })).toBe(1)
    expect(await t.ctx.cols.reviewInbox.countDocuments({ interviewId: s.interviewId })).toBe(1)
  })

  it('concurrent first completions still produce one charge', async () => {
    const s = await startFreshInterview(t, 1)
    await t.app.inject({ method: 'POST', url: `/interviews/${s.interviewId}/answers`, headers: s.candidate, payload: answerPayload(s.question.questionId, 'Only answer.') })
    const rs = await Promise.all(Array.from({ length: 4 }, () => t.app.inject({ method: 'POST', url: `/interviews/${s.interviewId}/complete`, headers: s.candidate })))
    expect(rs.filter((r) => r.statusCode === 201)).toHaveLength(1)
    expect(await t.ctx.cols.billingLedger.countDocuments({ interviewId: s.interviewId })).toBe(1)
  })

  it('the database itself rejects a second charge for the same interview', async () => {
    const entry = { ledgerEntryId: 'led_dup_test', tenantId: SEED.tenants.acme, interviewId: SEED.interviews.acmeCompleted, idempotencyKey: 'charge:other-key', entryType: 'interview_charge' as const, amount: 100, currency: 'USD', status: 'recorded' as const, createdAt: new Date() }
    await expect(t.ctx.cols.billingLedger.insertOne(entry)).rejects.toMatchObject({ code: 11000 })
  })

  it('a platform failure creates no charge and cannot later be completed', async () => {
    const s = await startFreshInterview(t, 2)
    await t.app.inject({ method: 'POST', url: `/interviews/${s.interviewId}/answers`, headers: s.candidate, payload: answerPayload(s.question.questionId, 'Answer before the outage.') })
    const fail = await t.app.inject({ method: 'POST', url: `/interviews/${s.interviewId}/platform-failure`, headers: t.auth(SEED.users.acmeAdmin), payload: { reason: 'speech vendor outage' } })
    expect(fail.json().status).toBe('platform_failed')
    const complete = await t.app.inject({ method: 'POST', url: `/interviews/${s.interviewId}/complete`, headers: s.candidate })
    expect(complete.statusCode).toBe(409)
    expect(await t.ctx.cols.billingLedger.countDocuments({ interviewId: s.interviewId })).toBe(0)
    // The answer captured before the failure is still there.
    expect(await t.ctx.cols.answers.countDocuments({ interviewId: s.interviewId })).toBe(1)
  })

  it('only admins can mark a platform failure', async () => {
    const s = await startFreshInterview(t)
    const r = await t.app.inject({ method: 'POST', url: `/interviews/${s.interviewId}/platform-failure`, headers: s.candidate, payload: { reason: 'x' } })
    expect(r.statusCode).toBe(403)
  })
})
