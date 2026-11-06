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
const req = (method: 'GET' | 'POST', url: string, headers: Record<string, string>, payload?: object) => t.app.inject({ method, url, headers, payload })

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
  it('lists the three plans and starts with no credits', async () => {
    const r = await req('GET', '/billing', admin())
    expect(r.statusCode, r.body).toBe(200)
    expect(r.json()).toMatchObject({ credits: 0, creditsRequired: true, paymentsEnabled: true })
    expect(r.json().plans.map((p: { planId: string; interviews: number; amount: number }) => [p.planId, p.interviews, p.amount])).toEqual([
      ['basic', 1, 50],
      ['growth', 30, 1000],
      ['scale', 100, 3500],
    ])
  })

  it('refuses to schedule an interview without credits (402)', async () => {
    const r = await schedule()
    expect(r.statusCode, r.body).toBe(402)
    expect(r.json().code).toBe('no_credits')
  })

  it('pay → submit UTR → product admin approves → credits added → scheduling uses one', async () => {
    const start = await req('POST', '/billing/purchases', admin(), { planId: 'growth' })
    expect(start.statusCode, start.body).toBe(201)
    const purchase = start.json()
    expect(purchase).toMatchObject({ status: 'awaiting_payment', amount: 1000, interviews: 30 })
    expect(purchase.reference).toMatch(/^VX[A-Z2-9]{6}$/)
    const link = new URL(purchase.upiLink.replace('upi://pay', 'https://upi.invalid/pay'))
    expect(Object.fromEntries(link.searchParams)).toEqual({ pa: 'payee@upi.example', pn: 'VivaXAI', am: '1000.00', cu: 'INR', tn: `VivaXAI ${purchase.reference}` })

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
