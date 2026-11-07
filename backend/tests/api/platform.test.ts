import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SEED } from '../../src/db/seed.ts'
import { drainAll } from '../../src/services/worker.ts'
import { createTestApp, type TestApp } from '../helpers/testApp.ts'

let t: TestApp
beforeAll(async () => {
  t = await createTestApp()
})
afterAll(async () => t.close())

const product = () => t.auth(SEED.users.platformAdmin)

/** Schedule an interview for a company; optionally run it to completion (one charge). */
async function interview(user: string, jd: string, complete: boolean) {
  const r = await t.app.inject({ method: 'POST', url: '/interviews', headers: t.auth(user), payload: { candidate: { name: 'Platform Synthetic', email: `plat-${randomUUID().slice(0, 8)}@candidate.example.test` }, jobDescriptionId: jd, sendInvite: false } })
  expect(r.statusCode, r.body).toBe(201)
  const id = r.json().interview.interviewId as string
  if (!complete) return id
  const token = r.json().candidateLink.split('#token=')[1] as string
  const cand = { authorization: `Bearer ${token}` }
  const qs = r.json().interview.questions as { questionId: string }[]
  let seq = 0
  const ev = (type: string, payload: Record<string, unknown> = {}) => ({ eventId: `${id}-p${++seq}`, interviewId: id, seq, type, occurredAt: new Date().toISOString(), source: 'client', payload })
  const events = [ev('interview.started')]
  for (const q of qs) events.push(ev('question.asked', { questionId: q.questionId }), ev('answer.segment', { questionId: q.questionId, transcript: 'I use idempotency keys, retries with back-off and tests for each failure mode.', final: true }), ev('answer.completed', { questionId: q.questionId }))
  const s = await t.app.inject({ method: 'POST', url: '/events', headers: cand, payload: { events } })
  expect(s.statusCode, s.body).toBeLessThan(300)
  await drainAll(t.ctx)
  return id
}

describe('product admin (platform_admin)', () => {
  let acmeDone: string
  beforeAll(async () => {
    acmeDone = await interview(SEED.users.acmeRecruiter, SEED.jd.acme, true)
    await interview(SEED.users.acmeRecruiter, SEED.jd.acme, false)
    await interview(SEED.users.globexAdmin, SEED.jd.globex, false)
  })

  it('sees every company: interviews by status, model cost, billed, paid and outstanding', async () => {
    const r = await t.app.inject({ method: 'GET', url: '/platform/overview', headers: product() })
    expect(r.statusCode, r.body).toBe(200)
    const body = r.json()
    const acme = body.companies.find((c: { tenantId: string }) => c.tenantId === SEED.tenants.acme)
    const globex = body.companies.find((c: { tenantId: string }) => c.tenantId === SEED.tenants.globex)
    expect(acme.interviews).toMatchObject({ total: 2, completed: 1, scheduled: 1 })
    expect(acme).toMatchObject({ charges: 1, billed: 5, paid: 0, outstanding: 5 })
    expect(acme.modelCostUsd).toBeGreaterThan(0)
    expect(globex.interviews).toMatchObject({ total: 1, scheduled: 1 })
    expect(globex.billed).toBe(0)
    // The operator's own tenant is not listed as a company.
    expect(body.companies.some((c: { tenantId: string }) => c.tenantId === SEED.tenants.platform)).toBe(false)
    expect(body.totals).toMatchObject({ companies: 2, interviews: 3, billed: 5 })
  })

  it("lists a company's interviews without candidate identity or answers", async () => {
    const r = await t.app.inject({ method: 'GET', url: `/platform/companies/${SEED.tenants.acme}/interviews`, headers: product() })
    expect(r.statusCode, r.body).toBe(200)
    const done = r.json().items.find((i: { interviewId: string }) => i.interviewId === acmeDone)
    expect(done).toMatchObject({ status: 'completed', charged: { amount: 5 } })
    const raw = r.body
    expect(raw).not.toContain('Platform Synthetic')
    expect(raw).not.toContain('@candidate.example.test')
    expect(raw).not.toContain('idempotency keys, retries')
    const filtered = await t.app.inject({ method: 'GET', url: `/platform/companies/${SEED.tenants.acme}/interviews?status=scheduled`, headers: product() })
    expect(filtered.json().items.every((i: { status: string }) => i.status === 'scheduled')).toBe(true)
  })

  it('records a payment once per Idempotency-Key and reduces the outstanding amount', async () => {
    const send = () => t.app.inject({ method: 'POST', url: `/platform/companies/${SEED.tenants.acme}/payments`, headers: { ...product(), 'idempotency-key': 'pay-oct-0001' }, payload: { amount: 5, reference: 'NEFT 0001' } })
    expect((await send()).statusCode).toBe(201)
    const again = await send()
    expect(again.statusCode).toBe(200)
    expect(again.json().replayed).toBe(true)
    const acme = (await t.app.inject({ method: 'GET', url: '/platform/overview', headers: product() })).json().companies.find((c: { tenantId: string }) => c.tenantId === SEED.tenants.acme)
    expect(acme).toMatchObject({ billed: 5, paid: 5, outstanding: 0 })
  })

  it('shows each company contact, team, credits, revenue and a health verdict', async () => {
    const body = (await t.app.inject({ method: 'GET', url: '/platform/overview', headers: product() })).json()
    const acme = body.companies.find((c: { tenantId: string }) => c.tenantId === SEED.tenants.acme)
    expect(acme).toMatchObject({ teamSize: expect.any(Number), credits: expect.any(Number), revenue: 0, purchasesPaid: 0, freeCredits: 0, pendingPayments: 0 })
    expect(acme.owner.email).toMatch(/@/)
    expect(acme.health).toMatchObject({ level: expect.stringMatching(/^(good|warning|critical|idle)$/), label: expect.any(String), reasons: expect.any(Array) })
    expect(body.totals).toMatchObject({ payingCompanies: 0, revenue: 0, freeCredits: 0 })
  })

  it('grants free interview credits once per Idempotency-Key; the company sees them', async () => {
    const before = (await t.app.inject({ method: 'GET', url: '/billing', headers: t.auth(SEED.users.globexAdmin) })).json().credits as number
    const send = (headers = product()) => t.app.inject({ method: 'POST', url: `/platform/companies/${SEED.tenants.globex}/credits`, headers: { ...headers, 'idempotency-key': 'grant-trial-0001' }, payload: { credits: 3, note: 'Free trial' } })
    const first = await send()
    expect(first.statusCode, first.body).toBe(201)
    expect(first.json()).toMatchObject({ credits: before + 3, replayed: false, grant: { credits: 3, note: 'Free trial' } })
    const again = await send()
    expect(again.statusCode).toBe(200)
    expect(again.json()).toMatchObject({ credits: before + 3, replayed: true })

    const billing = (await t.app.inject({ method: 'GET', url: '/billing', headers: t.auth(SEED.users.globexAdmin) })).json()
    expect(billing.credits).toBe(before + 3)
    expect(billing.grants).toEqual([expect.objectContaining({ credits: 3, note: 'Free trial' })])
    const globex = (await t.app.inject({ method: 'GET', url: '/platform/overview', headers: product() })).json().companies.find((c: { tenantId: string }) => c.tenantId === SEED.tenants.globex)
    expect(globex.freeCredits).toBe(3)
    const detail = (await t.app.inject({ method: 'GET', url: `/platform/companies/${SEED.tenants.globex}/interviews`, headers: product() })).json()
    expect(detail.grants).toHaveLength(1)

    // Only the product admin can grant; bad amounts and the operator's own tenant are refused.
    expect((await send(t.auth(SEED.users.globexAdmin))).statusCode).toBe(403)
    const bad = await t.app.inject({ method: 'POST', url: `/platform/companies/${SEED.tenants.globex}/credits`, headers: { ...product(), 'idempotency-key': 'grant-bad-0001' }, payload: { credits: 0, note: 'x' } })
    expect(bad.statusCode).toBe(400)
    const own = await t.app.inject({ method: 'POST', url: `/platform/companies/${SEED.tenants.platform}/credits`, headers: { ...product(), 'idempotency-key': 'grant-own-0001' }, payload: { credits: 1, note: 'Not allowed' } })
    expect(own.statusCode).toBe(404)
  })

  it('company users cannot use platform views; the product admin cannot open company data', async () => {
    for (const user of [SEED.users.acmeAdmin, SEED.users.globexAdmin, SEED.users.acmeReviewer]) {
      expect((await t.app.inject({ method: 'GET', url: '/platform/overview', headers: t.auth(user) })).statusCode).toBe(403)
      expect((await t.app.inject({ method: 'GET', url: `/platform/companies/${SEED.tenants.globex}/interviews`, headers: t.auth(user) })).statusCode).toBe(403)
    }
    for (const url of [`/interviews/${acmeDone}`, '/interviews', '/reports', `/reports/${acmeDone}`, '/inbox', '/costs']) {
      const r = await t.app.inject({ method: 'GET', url, headers: product() })
      expect([403, 404], `${url} → ${r.statusCode}`).toContain(r.statusCode)
    }
    expect((await t.app.inject({ method: 'GET', url: `/platform/companies/${SEED.tenants.platform}/interviews`, headers: product() })).statusCode).toBe(404)
  })
})
