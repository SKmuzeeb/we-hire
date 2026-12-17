import { createHmac } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { SEED } from '../../src/db/seed.ts'
import { createTestApp, type TestApp } from '../helpers/testApp.ts'

const SECRET = 'cfsk_ma_test_'.padEnd(40, 's')
const API = 'https://sandbox.cashfree.com/pg'
const LIVE_API = 'https://api.cashfree.com/pg'

/** A fake Cashfree API: orders are stored as created; the test marks them paid (or underpaid). */
const orders = new Map<string, { order_id: string; order_amount: number; order_currency: string; order_status: string; payment_session_id: string }>()
const payments = new Map<string, { cf_payment_id: number; order_id: string; payment_amount: number; payment_currency: string; payment_status: string; payment_group: string }[]>()
const sentBodies: Record<string, unknown>[] = []
const realFetch = globalThis.fetch
const fakeFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input)
  const base = [API, LIVE_API].find((b) => url.startsWith(b))
  if (!base) return realFetch(input, init)
  const path = url.slice(base.length)
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  const headers = init?.headers as Record<string, string>
  if (headers['x-client-secret'] !== SECRET) return json(401, { message: 'authentication Failed' })
  if (path === '/orders' && init?.method === 'POST') {
    const body = JSON.parse(String(init.body)) as { order_id: string; order_amount: number }
    sentBodies.push({ ...body, base })
    const order = { order_id: body.order_id, order_amount: body.order_amount, order_currency: 'INR', order_status: 'ACTIVE', payment_session_id: `session_${body.order_id}` }
    orders.set(order.order_id, order)
    return json(200, { cf_order_id: 1, ...order })
  }
  const pays = path.match(/^\/orders\/([^/]+)\/payments$/)
  if (pays) return json(200, payments.get(decodeURIComponent(pays[1]!)) ?? [])
  const get = path.match(/^\/orders\/([^/]+)$/)
  if (get) return orders.has(decodeURIComponent(get[1]!)) ? json(200, orders.get(decodeURIComponent(get[1]!))) : json(404, { message: 'order not found' })
  return json(404, { message: 'unknown' })
})

const pay = (orderId: string, amount: number, id: number) => {
  orders.get(orderId)!.order_status = 'PAID'
  payments.set(orderId, [{ cf_payment_id: id, order_id: orderId, payment_amount: amount, payment_currency: 'INR', payment_status: 'SUCCESS', payment_group: 'upi' }])
}

let t: TestApp
beforeAll(async () => {
  vi.stubGlobal('fetch', fakeFetch)
  t = await createTestApp({ config: { CREDITS_REQUIRED: true, FRONTEND_URL: 'https://vivaxai.example.test', CASHFREE_APP_ID: 'TEST1234', CASHFREE_SECRET_KEY: SECRET, CASHFREE_ENV: 'sandbox' } })
})
afterAll(async () => {
  vi.unstubAllGlobals()
  await t.close()
})

const admin = () => t.auth(SEED.users.acmeAdmin)
/** Standard plans were removed: a company buys only the custom plan the product admin set. Tests set it first. */
const OLD_PLANS: Record<string, { interviews: number; amount: number }> = { basic: { interviews: 1, amount: 50 }, growth: { interviews: 30, amount: 1000 }, scale: { interviews: 100, amount: 3500 } }
async function withPlan(payload?: object | string) {
  const id = (payload as { planId?: string } | undefined)?.planId
  if (!id || !OLD_PLANS[id]) return payload && typeof payload === 'object' ? { ...payload, phone: '9876543210' } : payload
  await t.ctx.cols.tenants.updateOne({ tenantId: SEED.tenants.acme }, { $set: { customPlan: { ...OLD_PLANS[id], updatedAt: new Date(), updatedBy: 'test' } } })
  return { planId: 'custom', phone: '9876543210' }
}
const req = async (method: 'GET' | 'POST', url: string, headers: Record<string, string>, payload?: object | string) => t.app.inject({ method, url, headers, payload: url === '/billing/purchases' ? await withPlan(payload) : payload })
const credits = async () => (await req('GET', '/billing', admin())).json().credits as number

describe('Cashfree checkout (UPI QR, cards) with automatic credits', () => {
  it('opens a Cashfree order instead of the manual UPI QR, without leaking the secret', async () => {
    expect((await req('GET', '/billing', admin())).json()).toMatchObject({ paymentMode: 'cashfree', paymentsEnabled: true })
    const r = await req('POST', '/billing/purchases', admin(), { planId: 'growth' })
    expect(r.statusCode, r.body).toBe(201)
    const body = r.json()
    expect(body).toMatchObject({ method: 'cashfree', upiLink: null, checkout: { provider: 'cashfree', mode: 'sandbox', orderId: body.purchaseId, paymentSessionId: `session_${body.purchaseId}` } })
    expect(JSON.stringify(body)).not.toContain(SECRET)
    expect(sentBodies.at(-1)).toMatchObject({ order_amount: 1000, order_currency: 'INR', order_meta: { notify_url: 'https://vivaxai.example.test/api/billing/cashfree/webhook' } })
    // A second click reuses the open order.
    expect((await req('POST', '/billing/purchases', admin(), { planId: 'growth' })).json().purchaseId).toBe(body.purchaseId)
  })

  it('adds credits only after Cashfree says the order is paid, exactly once', async () => {
    const p = (await req('POST', '/billing/purchases', admin(), { planId: 'growth' })).json()
    const early = await req('POST', `/billing/purchases/${p.purchaseId}/cashfree`, admin())
    expect(early.statusCode).toBe(402)
    expect(await credits()).toBe(0)

    pay(p.purchaseId, 1000, 9001)
    const ok = await req('POST', `/billing/purchases/${p.purchaseId}/cashfree`, admin())
    expect(ok.statusCode, ok.body).toBe(200)
    expect(ok.json().status).toBe('approved')
    expect(await credits()).toBe(30)
    await req('POST', `/billing/purchases/${p.purchaseId}/cashfree`, admin())
    expect(await credits()).toBe(30)
    // The manual transaction-number path is closed for gateway purchases; other companies can't confirm it.
    expect((await req('POST', `/billing/purchases/${p.purchaseId}/submit`, admin(), { utr: '412345678901' })).statusCode).toBe(409)
    expect((await req('POST', `/billing/purchases/${p.purchaseId}/cashfree`, t.auth(SEED.users.globexAdmin))).statusCode).toBe(404)
  })

  it('does not add credits for an underpaid order', async () => {
    const p = (await req('POST', '/billing/purchases', admin(), { planId: 'basic' })).json()
    orders.get(p.purchaseId)!.order_status = 'PAID'
    payments.set(p.purchaseId, [{ cf_payment_id: 9002, order_id: p.purchaseId, payment_amount: 1, payment_currency: 'INR', payment_status: 'SUCCESS', payment_group: 'upi' }])
    expect((await req('POST', `/billing/purchases/${p.purchaseId}/cashfree`, admin())).statusCode).toBe(402)
    expect(await credits()).toBe(30)
  })

  it('the signed webhook settles a payment when the buyer closed the tab', async () => {
    const p = (await req('POST', '/billing/purchases', admin(), { planId: 'scale' })).json()
    pay(p.purchaseId, 3500, 9003)
    const body = JSON.stringify({ type: 'PAYMENT_SUCCESS_WEBHOOK', data: { order: { order_id: p.purchaseId, order_amount: 3500 }, payment: { cf_payment_id: 9003, payment_status: 'SUCCESS' } } })
    const ts = String(Date.now())
    const hook = (sig: string) => req('POST', '/billing/cashfree/webhook', { 'content-type': 'application/json', 'x-webhook-signature': sig, 'x-webhook-timestamp': ts }, body)

    expect((await hook('bm90LXZhbGlk')).statusCode).toBe(400)
    expect(await credits()).toBe(30)
    const sig = createHmac('sha256', SECRET).update(ts + body).digest('base64')
    const r = await hook(sig)
    expect(r.statusCode, r.body).toBe(200)
    expect(r.json()).toEqual({ status: 'ok' })
    expect(await credits()).toBe(130)
    await hook(sig)
    expect(await credits()).toBe(130)
    // Cashfree's dashboard "test webhook" for an order we don't know is acknowledged, not an error.
    const other = JSON.stringify({ type: 'PAYMENT_SUCCESS_WEBHOOK', data: { order: { order_id: 'order_from_dashboard_test' } } })
    const r2 = await req('POST', '/billing/cashfree/webhook', { 'content-type': 'application/json', 'x-webhook-signature': createHmac('sha256', SECRET).update(ts + other).digest('base64'), 'x-webhook-timestamp': ts }, other)
    expect(r2.json()).toEqual({ status: 'unknown_order' })
  })

  it('after switching to live keys, opens a new live order instead of reusing an unpaid test order, and settles it from the live API', async () => {
    const test = (await req('POST', '/billing/purchases', admin(), { planId: 'basic' })).json()
    expect(test.checkout.mode).toBe('sandbox')
    const config = t.ctx.config as { CASHFREE_ENV: 'sandbox' | 'production' }
    config.CASHFREE_ENV = 'production'
    try {
      const live = (await req('POST', '/billing/purchases', admin(), { planId: 'basic' })).json()
      expect(live.purchaseId).not.toBe(test.purchaseId)
      expect(live.checkout).toMatchObject({ provider: 'cashfree', mode: 'production' })
      expect(sentBodies.at(-1)).toMatchObject({ base: LIVE_API, order_id: live.purchaseId, order_amount: 50 })
      // The unpaid test order cannot be paid any more, and confirming it says why.
      const stale = await req('POST', `/billing/purchases/${test.purchaseId}/cashfree`, admin())
      expect(stale.statusCode).toBe(409)
      expect(stale.json().code).toBe('order_from_other_environment')

      const before = await credits()
      pay(live.purchaseId, 50, 9100)
      const ok = await req('POST', `/billing/purchases/${live.purchaseId}/cashfree`, admin())
      expect(ok.statusCode, ok.body).toBe(200)
      expect(await credits()).toBe(before + 1)
    } finally {
      config.CASHFREE_ENV = 'sandbox'
    }
  })
})
