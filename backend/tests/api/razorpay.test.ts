import { createHmac } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { SEED } from '../../src/db/seed.ts'
import { createTestApp, type TestApp } from '../helpers/testApp.ts'

const KEY_SECRET = 'rzp-test-secret-'.padEnd(32, 'k')
const WEBHOOK_SECRET = 'rzp-webhook-secret-'.padEnd(32, 'w')

/** A fake Razorpay API: orders get ids; payments are whatever the test puts in `payments`. */
const orders: { id: string; amount: number }[] = []
const payments = new Map<string, { id: string; order_id: string; amount: number; currency: string; status: string; method: string }>()
const captured: string[] = []
const realFetch = globalThis.fetch
const fakeFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input)
  if (!url.startsWith('https://api.razorpay.com/v1')) return realFetch(input, init)
  const path = url.slice('https://api.razorpay.com/v1'.length)
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  if (path === '/orders' && init?.method === 'POST') {
    const body = JSON.parse(String(init.body)) as { amount: number }
    const order = { id: `order_${orders.length + 1}AAAAAA`, amount: body.amount }
    orders.push(order)
    return json(200, { ...order, currency: 'INR', status: 'created' })
  }
  const capture = path.match(/^\/payments\/(pay_\w+)\/capture$/)
  if (capture) {
    const pmt = payments.get(capture[1]!)!
    pmt.status = 'captured'
    captured.push(pmt.id)
    return json(200, pmt)
  }
  const get = path.match(/^\/payments\/(pay_\w+)$/)
  if (get) return payments.has(get[1]!) ? json(200, payments.get(get[1]!)) : json(400, { error: { description: 'not found' } })
  return json(404, { error: { description: 'unknown' } })
})

let t: TestApp
beforeAll(async () => {
  vi.stubGlobal('fetch', fakeFetch)
  t = await createTestApp({ config: { CREDITS_REQUIRED: true, RAZORPAY_KEY_ID: 'rzp_test_abc123', RAZORPAY_KEY_SECRET: KEY_SECRET, RAZORPAY_WEBHOOK_SECRET: WEBHOOK_SECRET } })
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
const sign = (orderId: string, paymentId: string) => createHmac('sha256', KEY_SECRET).update(`${orderId}|${paymentId}`).digest('hex')
const credits = async () => (await req('GET', '/billing', admin())).json().credits as number

describe('Razorpay checkout (UPI QR, cards) with automatic credits', () => {
  it('opens a Razorpay order instead of the manual UPI QR', async () => {
    const b = (await req('GET', '/billing', admin())).json()
    expect(b).toMatchObject({ paymentMode: 'razorpay', paymentsEnabled: true })
    const r = await req('POST', '/billing/purchases', admin(), { planId: 'growth' })
    expect(r.statusCode, r.body).toBe(201)
    expect(r.json()).toMatchObject({ method: 'razorpay', upiLink: null, checkout: { keyId: 'rzp_test_abc123', amountPaise: 100000, currency: 'INR', name: 'HIRENZO' } })
    expect(r.json().checkout.orderId).toMatch(/^order_/)
    expect(JSON.stringify(r.json())).not.toContain(KEY_SECRET)
  })

  it('adds credits once the signed payment is verified at Razorpay, exactly once', async () => {
    const p = (await req('POST', '/billing/purchases', admin(), { planId: 'growth' })).json()
    const orderId = p.checkout.orderId as string
    payments.set('pay_good000001', { id: 'pay_good000001', order_id: orderId, amount: 100000, currency: 'INR', status: 'captured', method: 'upi' })

    const forged = await req('POST', `/billing/purchases/${p.purchaseId}/razorpay`, admin(), { razorpay_payment_id: 'pay_good000001', razorpay_signature: 'f'.repeat(64) })
    expect(forged.statusCode).toBe(400)
    expect(await credits()).toBe(0)

    const ok = await req('POST', `/billing/purchases/${p.purchaseId}/razorpay`, admin(), { razorpay_payment_id: 'pay_good000001', razorpay_order_id: orderId, razorpay_signature: sign(orderId, 'pay_good000001') })
    expect(ok.statusCode, ok.body).toBe(200)
    expect(ok.json().status).toBe('approved')
    expect(await credits()).toBe(30)

    // Replays (double click, webhook arriving too) never add twice.
    await req('POST', `/billing/purchases/${p.purchaseId}/razorpay`, admin(), { razorpay_payment_id: 'pay_good000001', razorpay_signature: sign(orderId, 'pay_good000001') })
    expect(await credits()).toBe(30)

    // The manual transaction-number path is closed for gateway purchases.
    expect((await req('POST', `/billing/purchases/${p.purchaseId}/submit`, admin(), { utr: '412345678901' })).statusCode).toBe(409)
  })

  it('refuses a payment for the wrong amount or another order', async () => {
    const p = (await req('POST', '/billing/purchases', admin(), { planId: 'basic' })).json()
    const orderId = p.checkout.orderId as string
    payments.set('pay_short00001', { id: 'pay_short00001', order_id: orderId, amount: 100, currency: 'INR', status: 'captured', method: 'upi' })
    const r = await req('POST', `/billing/purchases/${p.purchaseId}/razorpay`, admin(), { razorpay_payment_id: 'pay_short00001', razorpay_signature: sign(orderId, 'pay_short00001') })
    expect(r.statusCode).toBe(400)
    expect(r.json().code).toBe('payment_mismatch')
    expect(await credits()).toBe(30)
  })

  it('the webhook settles a payment when the buyer closed the tab (signed only, captured if authorized)', async () => {
    const p = (await req('POST', '/billing/purchases', admin(), { planId: 'scale' })).json()
    const orderId = p.checkout.orderId as string
    payments.set('pay_hook000001', { id: 'pay_hook000001', order_id: orderId, amount: 350000, currency: 'INR', status: 'authorized', method: 'card' })
    const body = JSON.stringify({ event: 'order.paid', payload: { payment: { entity: { id: 'pay_hook000001', order_id: orderId } }, order: { entity: { id: orderId } } } })
    const hook = (sig: string) => req('POST', '/billing/razorpay/webhook', { 'content-type': 'application/json', 'x-razorpay-signature': sig }, body)

    expect((await hook('0'.repeat(64))).statusCode).toBe(400)
    expect(await credits()).toBe(30)

    const sig = createHmac('sha256', WEBHOOK_SECRET).update(body).digest('hex')
    const r = await hook(sig)
    expect(r.statusCode, r.body).toBe(200)
    expect(captured).toContain('pay_hook000001')
    expect(await credits()).toBe(130)
    await hook(sig)
    expect(await credits()).toBe(130)
  })
})
