import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SEED } from '../../src/db/seed.ts'
import { createTestApp, type TestApp } from '../helpers/testApp.ts'

let t: TestApp
beforeAll(async () => {
  t = await createTestApp({ config: { CREDITS_REQUIRED: true } })
})
afterAll(async () => t.close())

const admin = () => t.auth(SEED.users.acmeAdmin)
const recruiter = () => t.auth(SEED.users.acmeRecruiter)
const product = () => t.auth(SEED.users.platformAdmin)
/** Standard plans were removed: a company buys only the custom plan the product admin set. Tests set it first. */
const OLD_PLANS: Record<string, { interviews: number; amount: number }> = { basic: { interviews: 1, amount: 50 }, growth: { interviews: 30, amount: 1000 }, scale: { interviews: 100, amount: 3500 } }
async function withPlan(payload?: object | string) {
  const id = (payload as { planId?: string } | undefined)?.planId
  if (!id || !OLD_PLANS[id]) return payload && typeof payload === 'object' ? { ...payload, phone: '9876543210' } : payload
  await t.ctx.cols.tenants.updateOne({ tenantId: SEED.tenants.acme }, { $set: { customPlan: { ...OLD_PLANS[id], updatedAt: new Date(), updatedBy: 'test' } } })
  return { planId: 'custom', phone: '9876543210' }
}
const req = async (method: 'GET' | 'POST', url: string, headers: Record<string, string>, payload?: object) => t.app.inject({ method, url, headers, payload: url === '/billing/purchases' ? await withPlan(payload) : payload })

async function schedule() {
  const jds = (await req('GET', '/job-descriptions', admin())).json() as { jobDescriptionId: string }[]
  return req('POST', '/interviews', admin(), {
    jobDescriptionId: jds[0]!.jobDescriptionId,
    candidate: { name: 'Sam Synthetic', email: `sam-${Date.now()}@candidate.example.test` },
    channel: 'voice',
    timezone: 'Asia/Kolkata',
    sendInvite: false,
  })
}

describe('prepaid plans over UPI', () => {
  it('shows no plans until the product admin sets a custom plan, then only that plan', async () => {
    const r = await req('GET', '/billing', admin())
    expect(r.statusCode, r.body).toBe(200)
    expect(r.json()).toMatchObject({ credits: 0, creditsRequired: true, paymentsEnabled: true, plans: [] })
    expect((await t.app.inject({ method: 'POST', url: '/billing/purchases', headers: admin(), payload: { planId: 'growth' } })).statusCode).toBe(400)
    await t.ctx.cols.tenants.updateOne({ tenantId: SEED.tenants.acme }, { $set: { customPlan: { interviews: 12, amount: 777, updatedAt: new Date(), updatedBy: 'test' } } })
    const plans = (await req('GET', '/billing', admin())).json().plans
    expect(plans.map((p: { planId: string; interviews: number; amount: number }) => [p.planId, p.interviews, p.amount])).toEqual([['custom', 12, 777]])
    expect(plans[0].features).toEqual({ includeCodingRound: true, codingQuestionLimit: null, questionLimit: null, includeResumeAts: true })
  })

  it('refuses to schedule an interview without credits (402)', async () => {
    const r = await schedule()
    expect(r.statusCode, r.body).toBe(402)
    expect(r.json().code).toBe('no_credits')
  })

  it('allows Dev scheduling without credits when credit enforcement is disabled', async () => {
    const free = await createTestApp({ config: { CREDITS_REQUIRED: false } })
    try {
      const created = await free.app.inject({
        method: 'POST',
        url: '/interviews',
        headers: free.auth(SEED.users.acmeRecruiter),
        payload: {
          jobDescriptionId: SEED.jd.acme,
          candidate: { name: 'Free Dev Synthetic', email: `free-${Date.now()}@candidate.example.test` },
          channel: 'voice',
          timezone: 'Asia/Kolkata',
          sendInvite: false,
        },
      })
      expect(created.statusCode, created.body).toBe(201)
      expect((await free.app.inject({ method: 'GET', url: '/billing', headers: free.auth(SEED.users.acmeAdmin) })).json()).toMatchObject({ credits: 0, creditsRequired: false })
    } finally {
      await free.close()
    }
  })

  it('pay → submit UTR → product admin approves → credits added → scheduling uses one', async () => {
    const start = await req('POST', '/billing/purchases', admin(), { planId: 'growth' })
    expect(start.statusCode, start.body).toBe(201)
    const purchase = start.json()
    expect(purchase).toMatchObject({ status: 'awaiting_payment', amount: 1000, interviews: 30 })
    expect(purchase.reference).toMatch(/^VX[A-Z2-9]{6}$/)
    const link = new URL(purchase.upiLink.replace('upi://pay', 'https://upi.invalid/pay'))
    expect(Object.fromEntries(link.searchParams)).toEqual({ pa: 'payee@upi.example', pn: 'HIRENZO', am: '1000.00', cu: 'INR', tn: `HIRENZO ${purchase.reference}` })

    // A second click on the same plan reuses the unpaid purchase.
    expect((await req('POST', '/billing/purchases', admin(), { planId: 'growth' })).json().purchaseId).toBe(purchase.purchaseId)

    expect((await req('POST', `/billing/purchases/${purchase.purchaseId}/submit`, admin(), { utr: '12345' })).statusCode).toBe(400)
    const sub = await req('POST', `/billing/purchases/${purchase.purchaseId}/submit`, admin(), { utr: '412345678901' })
    expect(sub.statusCode, sub.body).toBe(200)
    expect(sub.json()).toMatchObject({ status: 'submitted', upiLink: null })

    // Companies cannot approve their own payments.
    expect((await req('POST', `/platform/purchases/${purchase.purchaseId}/approve`, admin())).statusCode).toBe(403)

    const list = await req('GET', '/platform/purchases', product())
    expect(list.json().purchases[0]).toMatchObject({ purchaseId: purchase.purchaseId, status: 'submitted', utr: '412345678901' })

    const ok = await req('POST', `/platform/purchases/${purchase.purchaseId}/approve`, product())
    expect(ok.statusCode, ok.body).toBe(200)
    expect(ok.json().status).toBe('approved')
    // Approving twice never adds credits twice.
    await req('POST', `/platform/purchases/${purchase.purchaseId}/approve`, product())
    expect((await req('GET', '/billing', recruiter())).json().credits).toBe(30)

    const s = await schedule()
    expect(s.statusCode, s.body).toBe(201)
    expect((await req('GET', '/me', admin())).json()).toMatchObject({ credits: 29 })
  })

  it('a UPI transaction number buys once, and a rejected payment can be resubmitted', async () => {
    const a = (await req('POST', '/billing/purchases', admin(), { planId: 'basic' })).json()
    const dup = await req('POST', `/billing/purchases/${a.purchaseId}/submit`, admin(), { utr: '412345678901' })
    expect(dup.statusCode).toBe(409)

    expect((await req('POST', `/billing/purchases/${a.purchaseId}/submit`, admin(), { utr: '512345678901' })).statusCode).toBe(200)
    const rej = await req('POST', `/platform/purchases/${a.purchaseId}/reject`, product(), { reason: 'No matching credit in the bank statement' })
    expect(rej.json()).toMatchObject({ status: 'rejected', utr: null })
    expect((await req('POST', `/billing/purchases/${a.purchaseId}/submit`, admin(), { utr: '612345678901' })).json().status).toBe('submitted')
  })

  it('only company admins can buy', async () => {
    expect((await req('POST', '/billing/purchases', recruiter(), { planId: 'basic' })).statusCode).toBe(403)
  })
})
