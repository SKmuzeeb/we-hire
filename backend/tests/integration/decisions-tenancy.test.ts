import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { issueDevToken } from '../../src/auth/devAuth.ts'
import { SEED } from '../../src/db/seed.ts'
import { answerPayload, createTestApp, runToCompletion, startFreshInterview, TEST_SECRET, type TestApp } from '../helpers/testApp.ts'

let t: TestApp
beforeAll(async () => {
  t = await createTestApp()
})
afterAll(async () => t.close())

async function freshReviewItem() {
  const s = await startFreshInterview(t, 1)
  await runToCompletion(t, s)
  const item = await t.ctx.cols.reviewInbox.findOne({ interviewId: s.interviewId })
  return { ...s, reviewItemId: item!.reviewItemId }
}

const decide = (reviewItemId: string, userId: string, key: string, body = { decision: 'advance', reason: 'Strong evidence on idempotency.' }) =>
  t.app.inject({ method: 'POST', url: `/review-inbox/${reviewItemId}/decision`, headers: { ...t.auth(userId), 'idempotency-key': key }, payload: body })

describe('exactly-once human review decisions', () => {
  it('two reviewers deciding at the same time: exactly one wins, the other gets 409', async () => {
    const { reviewItemId, interviewId } = await freshReviewItem()
    const [a, b] = await Promise.all([
      decide(reviewItemId, SEED.users.acmeReviewer, `k-${randomUUID()}`, { decision: 'advance', reason: 'Reviewer one.' }),
      decide(reviewItemId, SEED.users.acmeReviewer2, `k-${randomUUID()}`, { decision: 'reject', reason: 'Reviewer two.' }),
    ])
    expect([a.statusCode, b.statusCode].sort()).toEqual([200, 409])
    const loser = a.statusCode === 409 ? a : b
    expect(loser.json()).toMatchObject({ error: 'already_decided' })
    expect(loser.json().decidedBy).toBeTruthy()
    expect(await t.ctx.cols.decisionAttempts.countDocuments({ reviewItemId, status: 'applied' })).toBe(1)
    const item = await t.ctx.cols.reviewInbox.findOne({ reviewItemId })
    expect((await t.ctx.cols.interviews.findOne({ interviewId }))!.status).toBe('decided')
    expect(item!.decision).toBe((a.statusCode === 200 ? a : b).json().decision)
  })

  it('many concurrent different-key attempts still produce one decision', async () => {
    const { reviewItemId } = await freshReviewItem()
    const rs = await Promise.all(Array.from({ length: 6 }, (_, i) => decide(reviewItemId, i % 2 ? SEED.users.acmeReviewer : SEED.users.acmeReviewer2, `k-${randomUUID()}`)))
    expect(rs.filter((r) => r.statusCode === 200)).toHaveLength(1)
    expect(rs.filter((r) => r.statusCode === 409)).toHaveLength(5)
  })

  it('replaying the same Idempotency-Key returns the original result without a new decision', async () => {
    const { reviewItemId } = await freshReviewItem()
    const key = `k-${randomUUID()}`
    const first = await decide(reviewItemId, SEED.users.acmeReviewer, key)
    const replay = await decide(reviewItemId, SEED.users.acmeReviewer, key)
    expect(first.statusCode).toBe(200)
    expect(replay.statusCode).toBe(200)
    expect(replay.headers['idempotent-replayed']).toBe('true')
    expect(replay.json()).toEqual(first.json())
    expect(await t.ctx.cols.decisionAttempts.countDocuments({ reviewItemId })).toBe(1)
  })

  it('concurrent duplicates of the same request all get the same single result', async () => {
    const { reviewItemId } = await freshReviewItem()
    const key = `k-${randomUUID()}`
    const rs = await Promise.all(Array.from({ length: 4 }, () => decide(reviewItemId, SEED.users.acmeReviewer, key)))
    expect(rs.every((r) => r.statusCode === 200)).toBe(true)
    expect(new Set(rs.map((r) => r.body)).size).toBe(1)
    expect(await t.ctx.cols.decisionAttempts.countDocuments({ reviewItemId })).toBe(1)
  })

  it('reusing a key for a different decision is rejected', async () => {
    const { reviewItemId } = await freshReviewItem()
    const key = `k-${randomUUID()}`
    await decide(reviewItemId, SEED.users.acmeReviewer, key, { decision: 'advance', reason: 'First.' })
    const reuse = await decide(reviewItemId, SEED.users.acmeReviewer, key, { decision: 'reject', reason: 'Changed mind.' })
    expect(reuse.statusCode).toBe(422)
  })

  it('requires an Idempotency-Key and a reviewer/admin role', async () => {
    const { reviewItemId, candidate } = await freshReviewItem()
    const noKey = await t.app.inject({ method: 'POST', url: `/review-inbox/${reviewItemId}/decision`, headers: t.auth(SEED.users.acmeReviewer), payload: { decision: 'hold', reason: 'x' } })
    expect(noKey.statusCode).toBe(400)
    const recruiter = await decide(reviewItemId, SEED.users.acmeRecruiter, `k-${randomUUID()}`)
    expect(recruiter.statusCode).toBe(403)
    const cand = await t.app.inject({ method: 'POST', url: `/review-inbox/${reviewItemId}/decision`, headers: { ...candidate, 'idempotency-key': `k-${randomUUID()}` }, payload: { decision: 'advance', reason: 'self-hire' } })
    expect(cand.statusCode).toBe(403)
  })
})

describe('tenant isolation', () => {
  const globex = () => t.auth(SEED.users.globexAdmin)

  it('a user from tenant B cannot read tenant A interviews, answers, evaluations or review items (404)', async () => {
    for (const url of [
      `/interviews/${SEED.interviews.acmeCompleted}`,
      `/interviews/${SEED.interviews.acmeCompleted}/answers`,
      `/interviews/${SEED.interviews.acmeCompleted}/questions`,
      `/interviews/${SEED.interviews.acmeCompleted}/evaluations`,
      `/interviews/${SEED.interviews.acmeCompleted}/progress`,
      `/review-inbox/${SEED.reviewItems.acme}`,
      `/job-descriptions/${SEED.jd.acme}`,
    ]) {
      const r = await t.app.inject({ method: 'GET', url, headers: globex() })
      expect(r.statusCode, url).toBe(404)
    }
  })

  it('tenant B cannot write to tenant A (answers, completion, decisions, interviews on A’s JD)', async () => {
    const s = await startFreshInterview(t)
    const ans = await t.app.inject({ method: 'POST', url: `/interviews/${s.interviewId}/answers`, headers: globex(), payload: answerPayload(s.question.questionId, 'cross-tenant write') })
    expect(ans.statusCode).toBe(404)
    const dec = await t.app.inject({ method: 'POST', url: `/review-inbox/${SEED.reviewItems.acme}/decision`, headers: { ...t.auth(SEED.users.globexReviewer), 'idempotency-key': `k-${randomUUID()}` }, payload: { decision: 'reject', reason: 'x' } })
    expect(dec.statusCode).toBe(404)
    const iv = await t.app.inject({ method: 'POST', url: '/interviews', headers: globex(), payload: { candidateId: SEED.candidates.acme, jobDescriptionId: SEED.jd.acme } })
    expect(iv.statusCode).toBe(404)
    expect(await t.ctx.cols.answers.countDocuments({ interviewId: s.interviewId })).toBe(0)
  })

  it('review inbox lists only the caller’s tenant', async () => {
    const r = await t.app.inject({ method: 'GET', url: '/review-inbox', headers: globex() })
    expect(r.json().length).toBeGreaterThan(0)
    expect(r.json().every((i: { tenantId: string }) => i.tenantId === SEED.tenants.globex)).toBe(true)
  })

  it('a spoofed X-Tenant-Id header is ignored — tenancy comes from the verified identity', async () => {
    const r = await t.app.inject({ method: 'GET', url: `/interviews/${SEED.interviews.acmeCompleted}`, headers: { ...globex(), 'x-tenant-id': SEED.tenants.acme } })
    expect(r.statusCode).toBe(404)
  })

  it('a token whose tenant claim does not match the user record is rejected', async () => {
    const forged = issueDevToken(TEST_SECRET, { kind: 'user', sub: SEED.users.globexAdmin, tid: SEED.tenants.acme })
    const r = await t.app.inject({ method: 'GET', url: `/interviews/${SEED.interviews.acmeCompleted}`, headers: { authorization: `Bearer ${forged}` } })
    expect(r.statusCode).toBe(401)
  })

  it('rejects missing, tampered and wrongly-signed tokens, and disabled users', async () => {
    expect((await t.app.inject({ method: 'GET', url: '/me' })).statusCode).toBe(401)
    const good = t.userToken(SEED.users.acmeAdmin)
    const tampered = good.slice(0, -2) + (good.endsWith('AA') ? 'BB' : 'AA')
    expect((await t.app.inject({ method: 'GET', url: '/me', headers: { authorization: `Bearer ${tampered}` } })).statusCode).toBe(401)
    const otherSecret = issueDevToken('another-secret-'.padEnd(40, 'y'), { kind: 'user', sub: SEED.users.acmeAdmin, tid: SEED.tenants.acme })
    expect((await t.app.inject({ method: 'GET', url: '/me', headers: { authorization: `Bearer ${otherSecret}` } })).statusCode).toBe(401)
    await t.ctx.cols.users.updateOne({ userId: SEED.users.acmeReviewer2 }, { $set: { status: 'disabled' } })
    expect((await t.app.inject({ method: 'GET', url: '/me', headers: t.auth(SEED.users.acmeReviewer2) })).statusCode).toBe(401)
    await t.ctx.cols.users.updateOne({ userId: SEED.users.acmeReviewer2 }, { $set: { status: 'active' } })
  })

  it('a candidate token only reaches its own interview', async () => {
    const a = await startFreshInterview(t)
    const b = await startFreshInterview(t)
    const r = await t.app.inject({ method: 'GET', url: `/interviews/${b.interviewId}/progress`, headers: a.candidate })
    expect(r.statusCode).toBe(404)
    const w = await t.app.inject({ method: 'POST', url: `/interviews/${b.interviewId}/answers`, headers: a.candidate, payload: answerPayload(b.question.questionId, 'x') })
    expect(w.statusCode).toBe(404)
  })

  it('audit history is tenant-scoped and contains no answer text', async () => {
    const s = await startFreshInterview(t)
    await t.app.inject({ method: 'POST', url: `/interviews/${s.interviewId}/answers`, headers: s.candidate, payload: answerPayload(s.question.questionId, 'SECRET-ANSWER-TEXT-123') })
    const mine = await t.app.inject({ method: 'GET', url: `/audit-logs?interviewId=${s.interviewId}`, headers: t.auth(SEED.users.acmeAdmin) })
    expect(mine.json().map((e: { action: string }) => e.action)).toContain('answer.persisted')
    expect(JSON.stringify(mine.json())).not.toContain('SECRET-ANSWER-TEXT-123')
    const theirs = await t.app.inject({ method: 'GET', url: `/audit-logs?interviewId=${s.interviewId}`, headers: globex() })
    expect(theirs.json()).toEqual([])
  })
})
