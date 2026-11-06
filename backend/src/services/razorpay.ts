import { createHmac, timingSafeEqual } from 'node:crypto'
import { AppError } from '../app/errors.ts'

/**
 * Minimal Razorpay client (REST, no SDK). The key secret only ever goes in the
 * Authorization header and the HMAC checks; it is never logged or returned.
 * Docs: Orders API, Standard Checkout signature check, webhook validation.
 */
export interface RazorpayKeys {
  keyId: string
  keySecret: string
  fetchImpl?: typeof fetch
}

const API = 'https://api.razorpay.com/v1'

export interface RazorpayOrder {
  id: string
  amount: number
  currency: string
  status: string
}
export interface RazorpayPayment {
  id: string
  order_id: string | null
  amount: number
  currency: string
  status: 'created' | 'authorized' | 'captured' | 'refunded' | 'failed'
  method?: string
}

async function call<T>(keys: RazorpayKeys, method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const res = await (keys.fetchImpl ?? fetch)(`${API}${path}`, {
    method,
    headers: { Authorization: `Basic ${Buffer.from(`${keys.keyId}:${keys.keySecret}`).toString('base64')}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15_000),
  }).catch(() => {
    throw new AppError(502, 'payment_gateway_unavailable', 'The payment service is not reachable. Try again shortly.')
  })
  if (res.status === 401) throw new AppError(502, 'payment_gateway_misconfigured', 'Payments are not set up correctly on this deployment.')
  if (!res.ok) {
    const reason = await res
      .json()
      .then((b) => (b as { error?: { description?: string } }).error?.description ?? '')
      .catch(() => '')
    throw new AppError(502, 'payment_gateway_error', `The payment service refused the request${reason ? `: ${reason.slice(0, 160)}` : ''}.`)
  }
  return (await res.json()) as T
}

/** Amounts are in paise (₹50 → 5000). */
export const createOrder = (keys: RazorpayKeys, input: { amountPaise: number; receipt: string; notes: Record<string, string> }) =>
  call<RazorpayOrder>(keys, 'POST', '/orders', { amount: input.amountPaise, currency: 'INR', receipt: input.receipt, notes: input.notes })

export const fetchPayment = (keys: RazorpayKeys, paymentId: string) => call<RazorpayPayment>(keys, 'GET', `/payments/${encodeURIComponent(paymentId)}`)

/** Capture an authorized payment (only needed when auto-capture is off in the Razorpay dashboard). */
export const capturePayment = (keys: RazorpayKeys, paymentId: string, amountPaise: number) =>
  call<RazorpayPayment>(keys, 'POST', `/payments/${encodeURIComponent(paymentId)}/capture`, { amount: amountPaise, currency: 'INR' })

function sameHex(expected: string, given: string) {
  const a = Buffer.from(expected, 'utf8')
  const b = Buffer.from(given, 'utf8')
  return a.length === b.length && timingSafeEqual(a, b)
}

/** Checkout success: signature = HMAC-SHA256(<our stored order id> + "|" + payment id, key secret). */
export function checkoutSignatureValid(keySecret: string, orderId: string, paymentId: string, signature: string) {
  return sameHex(createHmac('sha256', keySecret).update(`${orderId}|${paymentId}`).digest('hex'), signature)
}

/** Webhook: X-Razorpay-Signature = HMAC-SHA256(raw request body, webhook secret). */
export function webhookSignatureValid(webhookSecret: string, rawBody: string, signature: string) {
  return sameHex(createHmac('sha256', webhookSecret).update(rawBody).digest('hex'), signature)
}
