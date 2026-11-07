import { createHmac, timingSafeEqual } from 'node:crypto'
import { AppError } from '../app/errors.ts'

/**
 * Minimal Cashfree Payments client (PG REST API, no SDK). The secret key only ever goes in the
 * request header and the webhook HMAC check; it is never logged or returned.
 * Docs: Create Order, Get Order, Get Payments for an Order, webhook signature.
 */
export interface CashfreeKeys {
  appId: string
  secretKey: string
  env: 'sandbox' | 'production'
  fetchImpl?: typeof fetch
}

const API_VERSION = '2025-01-01'
export const cashfreeApi = (env: CashfreeKeys['env']) => (env === 'production' ? 'https://api.cashfree.com/pg' : 'https://sandbox.cashfree.com/pg')

export interface CashfreeOrder {
  cf_order_id: string | number
  order_id: string
  order_amount: number
  order_currency: string
  order_status: 'ACTIVE' | 'PAID' | 'EXPIRED' | 'TERMINATED' | 'TERMINATION_REQUESTED'
  payment_session_id: string
}
export interface CashfreePayment {
  cf_payment_id: string | number
  order_id: string
  payment_amount: number
  payment_currency: string
  payment_status: 'SUCCESS' | 'NOT_ATTEMPTED' | 'FAILED' | 'USER_DROPPED' | 'VOID' | 'CANCELLED' | 'PENDING'
  payment_group?: string
}

async function call<T>(keys: CashfreeKeys, method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const res = await (keys.fetchImpl ?? fetch)(`${cashfreeApi(keys.env)}${path}`, {
    method,
    headers: { 'x-client-id': keys.appId, 'x-client-secret': keys.secretKey, 'x-api-version': API_VERSION, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15_000),
  }).catch(() => {
    throw new AppError(502, 'payment_gateway_unavailable', 'The payment service is not reachable. Try again shortly.')
  })
  if (res.status === 401) throw new AppError(502, 'payment_gateway_misconfigured', 'Payments are not set up correctly on this deployment.')
  if (!res.ok) {
    const reason = await res
      .json()
      .then((b) => (b as { message?: string }).message ?? '')
      .catch(() => '')
    throw new AppError(502, 'payment_gateway_error', `The payment service refused the request${reason ? `: ${reason.slice(0, 160)}` : ''}.`)
  }
  return (await res.json()) as T
}

export interface CreateOrderInput {
  orderId: string
  amount: number
  customer: { id: string; email?: string; name?: string; phone: string }
  note: string
  returnUrl?: string
  notifyUrl?: string
  tags: Record<string, string>
}

/** Amounts are in rupees (₹50 → 50). */
export const createOrder = (keys: CashfreeKeys, input: CreateOrderInput) =>
  call<CashfreeOrder>(keys, 'POST', '/orders', {
    order_id: input.orderId,
    order_amount: input.amount,
    order_currency: 'INR',
    customer_details: { customer_id: input.customer.id, customer_phone: input.customer.phone, customer_email: input.customer.email, customer_name: input.customer.name },
    order_meta: { return_url: input.returnUrl, notify_url: input.notifyUrl },
    order_note: input.note,
    order_tags: input.tags,
  })

export const getOrder = (keys: CashfreeKeys, orderId: string) => call<CashfreeOrder>(keys, 'GET', `/orders/${encodeURIComponent(orderId)}`)

export const getOrderPayments = (keys: CashfreeKeys, orderId: string) => call<CashfreePayment[]>(keys, 'GET', `/orders/${encodeURIComponent(orderId)}/payments`)

/** Webhook: x-webhook-signature = base64(HMAC-SHA256(x-webhook-timestamp + raw body, secret key)). */
export function webhookSignatureValid(secretKey: string, timestamp: string, rawBody: string, signature: string) {
  const a = Buffer.from(createHmac('sha256', secretKey).update(timestamp + rawBody).digest('base64'), 'utf8')
  const b = Buffer.from(signature, 'utf8')
  return a.length === b.length && timingSafeEqual(a, b)
}
