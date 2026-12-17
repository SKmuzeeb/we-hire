import { randomInt } from 'node:crypto'
import type { ClientSession } from 'mongodb'
import type { AppContext, Principal } from '../app/context.ts'
import { AppError, badRequest, conflict, notFound } from '../app/errors.ts'
import { requireUser } from '../auth/auth.ts'
import { isDuplicateKeyError, withTransaction } from '../db/collections.ts'
import type { PurchaseDoc, TenantDoc } from '../db/types.ts'
import { newId } from '../domain/ids.ts'
import { escapeHtml, PRODUCT_NAME } from '../email/sender.ts'
import { audit } from './audit.ts'
import { PLATFORM_TENANT_ID } from './accounts.ts'
import * as cashfree from './cashfree.ts'
import { capturePayment, checkoutSignatureValid, createOrder, fetchPayment, webhookSignatureValid, type RazorpayKeys } from './razorpay.ts'

/**
 * Prepaid interview plans. Ways to pay, in order of preference:
 *
 * Cashfree (when CASHFREE_APP_ID/SECRET_KEY are set): the Cashfree checkout popup shows a UPI QR,
 * UPI apps, cards and net banking. The server looks the order up at Cashfree (paid, full amount)
 * and adds the credits at once. A webhook (sent to the order's notify_url, signed with the secret
 * key) covers buyers who close the tab before the page hears back.
 *
 * Razorpay (when RAZORPAY_KEY_ID/SECRET are set): Razorpay Checkout shows a UPI QR, cards and net
 * banking; the payment is verified on the server (signature + payment lookup) and the credits are
 * added at once. A webhook (order.paid) covers buyers who close the tab before the page hears back.
 *
 * Manual UPI QR (fallback, no gateway): payment cannot be confirmed automatically:
 *   1. a company admin picks a plan → a purchase with a short reference is created;
 *   2. they scan the UPI QR (amount and reference prefilled) and pay;
 *   3. they enter the 12-digit UPI transaction number (UTR) → "submitted";
 *   4. the product admin checks the bank statement and approves → credits are added.
 * Scheduling an interview uses one credit (see createInterview).
 */
export const PLANS = [
  { planId: 'basic', name: 'Basic', interviews: 1, amount: 50 },
  { planId: 'growth', name: 'Growth', interviews: 30, amount: 1000 },
  { planId: 'scale', name: 'Scale', interviews: 100, amount: 3500 },
] as const
export type PlanId = (typeof PLANS)[number]['planId'] | 'custom'

/** The plans a company may buy: only its custom plan when the product admin set one, otherwise the standard plans. */
export function plansFor(tenant: Pick<TenantDoc, 'customPlan'> | null) {
  const c = tenant?.customPlan
  const list: { planId: PlanId; name: string; interviews: number; amount: number; features?: { includeCodingRound: boolean; codingQuestionLimit: number | null; questionLimit: number | null; includeResumeAts: boolean } }[] = c
    ? [{
        planId: 'custom',
        name: 'Custom plan',
        interviews: c.interviews,
        amount: c.amount,
        features: {
          includeCodingRound: c.includeCodingRound ?? true,
          codingQuestionLimit: c.codingQuestionLimit ?? null,
          questionLimit: c.questionLimit ?? null,
          includeResumeAts: c.includeResumeAts ?? true,
        },
      }]
    : []
  return list
}

const hide = { projection: { _id: 0 } } as const
const REF_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const newReference = () => `VX${Array.from({ length: 6 }, () => REF_ALPHABET[randomInt(REF_ALPHABET.length)]).join('')}`

export type PaymentMode = 'cashfree' | 'razorpay' | 'upi_manual' | 'none'
export function paymentMode(ctx: AppContext): PaymentMode {
  if (ctx.config.CASHFREE_APP_ID && ctx.config.CASHFREE_SECRET_KEY) return 'cashfree'
  if (ctx.config.RAZORPAY_KEY_ID && ctx.config.RAZORPAY_KEY_SECRET) return 'razorpay'
  return ctx.config.UPI_PAYEE_VPA ? 'upi_manual' : 'none'
}
const razorpayKeys = (ctx: AppContext): RazorpayKeys => ({ keyId: ctx.config.RAZORPAY_KEY_ID, keySecret: ctx.config.RAZORPAY_KEY_SECRET })
const cashfreeKeys = (ctx: AppContext): cashfree.CashfreeKeys => ({ appId: ctx.config.CASHFREE_APP_ID, secretKey: ctx.config.CASHFREE_SECRET_KEY, env: ctx.config.CASHFREE_ENV })
/** Cashfree orders expire after 30 days; an unpaid one older than this is not reused. */
const CASHFREE_REUSE_MS = 20 * 24 * 3600_000
/** Where Cashfree sends payment webhooks for an order (it only accepts https). */
export const cashfreeWebhookUrl = (ctx: AppContext) => (/^https:\/\//.test(ctx.config.FRONTEND_URL) ? `${ctx.config.FRONTEND_URL.replace(/\/$/, '')}/api/billing/cashfree/webhook` : undefined)

/** UPI deep link encoded in the QR. Amount and note are prefilled; the payee name is the brand, not a person. */
export function upiLink(ctx: AppContext, purchase: Pick<PurchaseDoc, 'amount' | 'reference'>): string | null {
  if (!ctx.config.UPI_PAYEE_VPA) return null
  const q = new URLSearchParams({ pa: ctx.config.UPI_PAYEE_VPA, pn: ctx.config.UPI_PAYEE_NAME, am: purchase.amount.toFixed(2), cu: 'INR', tn: `${PRODUCT_NAME} ${purchase.reference}` })
  return `upi://pay?${q.toString().replace(/\+/g, '%20')}`
}

const view = (ctx: AppContext, p: PurchaseDoc) => ({
  purchaseId: p.purchaseId,
  planId: p.planId,
  interviews: p.interviews,
  amount: p.amount,
  currency: p.currency,
  reference: p.reference,
  status: p.status,
  utr: p.utr,
  rejectReason: p.rejectReason,
  createdAt: p.createdAt,
  submittedAt: p.submittedAt,
  reviewedAt: p.reviewedAt,
  method: p.method ?? 'upi_manual',
  // The QR is only needed until the payment is submitted.
  upiLink: p.status === 'awaiting_payment' && (p.method ?? 'upi_manual') === 'upi_manual' ? upiLink(ctx, p) : null,
})

/** Credits, plans and this company's purchases. Every company user can see the balance; only admins buy. */
export async function getBilling(ctx: AppContext, p: Principal) {
  requireUser(p, ['admin', 'recruiter', 'reviewer'])
  const [tenant, purchases, grants] = await Promise.all([
    ctx.cols.tenants.findOne({ tenantId: p.tenantId }, { projection: { _id: 0, credits: 1, customPlan: 1 } }),
    ctx.cols.purchases.find({ tenantId: p.tenantId }, hide).sort({ createdAt: -1 }).limit(50).toArray(),
    // Free credits from the product admin (the note is the admin's own text; who granted it is not shown).
    ctx.cols.creditGrants.find({ tenantId: p.tenantId }, { projection: { _id: 0, credits: 1, note: 1, createdAt: 1 } }).sort({ createdAt: -1 }).limit(50).toArray(),
  ])
  return {
    credits: tenant?.credits ?? 0,
    creditsRequired: ctx.config.CREDITS_REQUIRED,
    paymentsEnabled: paymentMode(ctx) !== 'none',
    paymentMode: paymentMode(ctx),
    plans: plansFor(tenant).map((x) => ({ ...x, currency: 'INR' as const, perInterview: Math.round((x.amount / x.interviews) * 100) / 100 })),
    purchases: purchases.map((x) => view(ctx, x)),
    grants,
  }
}

/** Start buying a plan. An unpaid purchase of the same plan is reused, so double clicks don't pile up. */
export async function createPurchase(ctx: AppContext, p: Principal, correlationId: string, planId: PlanId, phone: string) {
  requireUser(p, ['admin'])
  if (p.kind !== 'user') throw new AppError(403, 'forbidden', 'Only a company admin can buy a plan')
  const mode = paymentMode(ctx)
  if (mode === 'none') throw new AppError(503, 'payments_unavailable', 'Payments are not set up on this deployment yet.')
  const tenant = await ctx.cols.tenants.findOne({ tenantId: p.tenantId }, { projection: { _id: 0, customPlan: 1 } })
  // With a custom plan the company can buy only that plan, at the amount the product admin set.
  const plan = plansFor(tenant).find((x) => x.planId === planId)
  if (!plan) throw badRequest(tenant?.customPlan ? 'Only your custom plan can be bought' : 'No plan is set up for your company yet. Email contact@hiretarget.in.')
  const method = mode
  const now = ctx.now()
  const open = await ctx.cols.purchases.findOne(
    {
      tenantId: p.tenantId,
      planId,
      // Reuse only an order with the same interviews and price (a custom plan's price may have changed).
      interviews: plan.interviews,
      amount: plan.amount,
      // A Cashfree order carries the payer's mobile number: a new number means a new order.
      ...(method === 'cashfree' ? { customerPhone: phone } : {}),
      status: 'awaiting_payment',
      ...(method === 'upi_manual' ? { method: { $nin: ['razorpay', 'cashfree'] as ('razorpay' | 'cashfree')[] } } : { method }),
      // A Cashfree order only opens in the environment it was made in: after switching sandbox → production, start fresh.
      ...(method === 'cashfree'
        ? { gatewaySessionId: { $type: 'string' as const }, createdAt: { $gt: new Date(now.getTime() - CASHFREE_REUSE_MS) }, gatewayEnv: ctx.config.CASHFREE_ENV === 'production' ? 'production' : { $ne: 'production' } }
        : {}),
    },
    hide,
  )
  if (open) return withCheckout(ctx, open)
  for (let attempt = 0; ; attempt++) {
    const doc: PurchaseDoc = {
      purchaseId: newId('pur'),
      tenantId: p.tenantId,
      planId: plan.planId,
      interviews: plan.interviews,
      amount: plan.amount,
      currency: 'INR',
      reference: newReference(),
      status: 'awaiting_payment',
      utr: null,
      createdBy: p.userId,
      submittedAt: null,
      reviewedBy: null,
      reviewedAt: null,
      rejectReason: null,
      method,
      gatewayOrderId: null,
      gatewayPaymentId: null,
      customerPhone: phone,
      createdAt: now,
      updatedAt: now,
    }
    if (method === 'razorpay') {
      const order = await createOrder(razorpayKeys(ctx), { amountPaise: plan.amount * 100, receipt: doc.reference, notes: { purchaseId: doc.purchaseId, tenantId: doc.tenantId, planId: plan.planId } })
      doc.gatewayOrderId = order.id
    }
    if (method === 'cashfree') {
      const user = await ctx.cols.users.findOne({ userId: p.userId }, { projection: { _id: 0, email: 1, displayName: 1 } })
      const returnUrl = /^https:\/\//.test(ctx.config.FRONTEND_URL) ? `${ctx.config.FRONTEND_URL.replace(/\/$/, '')}/billing?cf_order={order_id}` : undefined
      const order = await cashfree.createOrder(cashfreeKeys(ctx), {
        orderId: doc.purchaseId,
        amount: plan.amount,
        customer: { id: p.userId.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 50), email: user?.email, name: user?.displayName?.slice(0, 100), phone },
        note: `${PRODUCT_NAME} ${plan.name} ${doc.reference}`,
        returnUrl,
        notifyUrl: cashfreeWebhookUrl(ctx),
        tags: { purchaseId: doc.purchaseId, tenantId: doc.tenantId, planId: plan.planId },
      })
      doc.gatewayOrderId = order.order_id
      doc.gatewaySessionId = order.payment_session_id
      doc.gatewayEnv = ctx.config.CASHFREE_ENV
    }
    try {
      await ctx.cols.purchases.insertOne({ ...doc })
      await audit(ctx, p, correlationId, { action: 'billing.purchase_started', resourceType: 'purchase', resourceId: doc.purchaseId, metadata: { planId, amount: plan.amount, method } })
      return withCheckout(ctx, doc)
    } catch (err) {
      if (!isDuplicateKeyError(err) || attempt > 2) throw err
    }
  }
}

/** The company says it has paid: record the UPI transaction number for the product admin to check. */
export async function submitPayment(ctx: AppContext, p: Principal, correlationId: string, purchaseId: string, utr: string) {
  requireUser(p, ['admin'])
  const purchase = await ctx.cols.purchases.findOne({ tenantId: p.tenantId, purchaseId }, hide)
  if (!purchase) throw notFound('Purchase')
  if (purchase.method === 'razorpay' || purchase.method === 'cashfree') throw conflict('This purchase is paid through the payment window and confirmed automatically.')
  if (purchase.status === 'submitted' && purchase.utr === utr) return view(ctx, purchase)
  if (purchase.status !== 'awaiting_payment' && purchase.status !== 'rejected') throw conflict(`This purchase is already ${purchase.status}.`)
  const now = ctx.now()
  try {
    await ctx.cols.purchases.updateOne({ purchaseId, status: purchase.status }, { $set: { status: 'submitted', utr, submittedAt: now, rejectReason: null, updatedAt: now } })
  } catch (err) {
    if (isDuplicateKeyError(err)) throw conflict('This UPI transaction number was already used for another purchase.')
    throw err
  }
  await audit(ctx, p, correlationId, { action: 'billing.payment_submitted', resourceType: 'purchase', resourceId: purchaseId, metadata: { planId: purchase.planId, amount: purchase.amount } })
  const updated = (await ctx.cols.purchases.findOne({ purchaseId }, hide))!
  void notifyProductAdmins(ctx, updated).catch(() => undefined)
  return view(ctx, updated)
}

/** Tell the product admins a payment is waiting to be checked. Best effort. */
async function notifyProductAdmins(ctx: AppContext, x: PurchaseDoc) {
  const to = ctx.config.PLATFORM_ADMIN_EMAILS.split(',').map((s) => s.trim()).filter(Boolean)
  if (!to.length) return
  const company = await ctx.cols.tenants.findOne({ tenantId: x.tenantId }, { projection: { _id: 0, name: 1 } })
  const subject = `${PRODUCT_NAME}: payment to verify, ₹${x.amount} (${x.reference})`
  const text = `${company?.name ?? x.tenantId} says it paid ₹${x.amount} for ${x.interviews} interview(s).\nReference: ${x.reference}\nUPI transaction number: ${x.utr}\n\nCheck your bank statement, then approve or reject it on the Companies page: ${ctx.config.FRONTEND_URL}/platform`
  const html = `<p>${escapeHtml(company?.name ?? x.tenantId)} says it paid <b>₹${x.amount}</b> for ${x.interviews} interview(s).</p><p>Reference: <b>${x.reference}</b><br>UPI transaction number: <b>${escapeHtml(x.utr ?? '')}</b></p><p>Check your bank statement, then approve or reject it on the <a href="${ctx.config.FRONTEND_URL}/platform">Companies page</a>.</p>`
  for (const addr of to) await ctx.email.send({ to: addr, subject, text, html, messageId: `<${x.purchaseId}.${addr.replace(/[^A-Za-z0-9]/g, '')}@vivaxai.local>` })
}

/** What the browser needs to open the gateway's checkout for this purchase (nothing secret). */
function withCheckout(ctx: AppContext, x: PurchaseDoc) {
  const open = x.status === 'awaiting_payment' && !!x.gatewayOrderId
  const checkout =
    open && x.method === 'razorpay'
      ? { provider: 'razorpay' as const, keyId: ctx.config.RAZORPAY_KEY_ID, orderId: x.gatewayOrderId!, amountPaise: x.amount * 100, currency: 'INR' as const, name: PRODUCT_NAME }
      : open && x.method === 'cashfree' && x.gatewaySessionId && (x.gatewayEnv ?? 'sandbox') === ctx.config.CASHFREE_ENV
        ? { provider: 'cashfree' as const, mode: ctx.config.CASHFREE_ENV, orderId: x.gatewayOrderId!, paymentSessionId: x.gatewaySessionId }
        : null
  return { ...view(ctx, x), checkout }
}

/** Mark a gateway purchase approved and add its credits, exactly once (a second caller finds it already approved). */
async function markPaid(ctx: AppContext, purchase: PurchaseDoc, paymentId: string, gateway: 'razorpay' | 'cashfree', paidWith: string, actor: Principal, correlationId: string) {
  const now = ctx.now()
  await withTransaction(ctx.database.client, async (session) => {
    const r = await ctx.cols.purchases.findOneAndUpdate(
      { purchaseId: purchase.purchaseId, status: 'awaiting_payment' },
      { $set: { status: 'approved', gatewayPaymentId: paymentId, submittedAt: now, reviewedBy: gateway, reviewedAt: now, updatedAt: now } },
      { session, projection: { _id: 0 } },
    )
    if (!r) return // already settled by the other path
    await ctx.cols.tenants.updateOne({ tenantId: r.tenantId }, { $inc: { credits: r.interviews }, $set: { updatedAt: now } }, { session })
    await audit(ctx, actor, correlationId, { action: 'billing.purchase_paid', resourceType: 'purchase', resourceId: r.purchaseId, metadata: { tenantId: r.tenantId, interviews: r.interviews, amount: r.amount, method: paidWith } }, session)
  })
  return (await ctx.cols.purchases.findOne({ purchaseId: purchase.purchaseId }, hide))!
}

/**
 * Mark a Razorpay purchase paid and add its credits, exactly once (shared by the checkout
 * confirmation and the webhook). The payment is looked up at Razorpay: it must belong to this
 * order, be for the full amount, and be captured (an authorized payment is captured here).
 */
async function settleRazorpay(ctx: AppContext, purchase: PurchaseDoc, paymentId: string, actor: Principal, correlationId: string) {
  if (purchase.status === 'approved') return purchase
  const keys = razorpayKeys(ctx)
  let payment = await fetchPayment(keys, paymentId)
  const amountPaise = purchase.amount * 100
  if (payment.order_id !== purchase.gatewayOrderId || payment.amount !== amountPaise || payment.currency !== 'INR') throw new AppError(400, 'payment_mismatch', 'This payment does not match the purchase.')
  if (payment.status === 'authorized') payment = await capturePayment(keys, paymentId, amountPaise)
  if (payment.status !== 'captured') throw new AppError(402, 'payment_not_completed', 'The payment has not completed yet.')
  return markPaid(ctx, purchase, paymentId, 'razorpay', payment.method ?? 'razorpay', actor, correlationId)
}

/**
 * Settle a Cashfree purchase if Cashfree says its order is paid. Nothing from the browser or the
 * webhook body is trusted: the order and its payments are fetched from Cashfree, and the order must
 * be PAID with a successful payment for the full amount in INR. Returns null when not paid yet.
 */
async function settleCashfree(ctx: AppContext, purchase: PurchaseDoc, actor: Principal, correlationId: string) {
  if (purchase.status === 'approved') return purchase
  // A test-mode order does not exist at the live gateway (and the other way round).
  if ((purchase.gatewayEnv ?? 'sandbox') !== ctx.config.CASHFREE_ENV) throw new AppError(409, 'order_from_other_environment', 'This order was created in Cashfree test mode and cannot be paid now. Choose the plan again to pay.')
  const keys = cashfreeKeys(ctx)
  const orderId = purchase.gatewayOrderId!
  const order = await cashfree.getOrder(keys, orderId)
  if (order.order_id !== orderId || Number(order.order_amount) !== purchase.amount || order.order_currency !== 'INR') throw new AppError(400, 'payment_mismatch', 'This payment does not match the purchase.')
  if (order.order_status !== 'PAID') return null
  const paid = (await cashfree.getOrderPayments(keys, orderId)).find((x) => x.payment_status === 'SUCCESS' && Number(x.payment_amount) === purchase.amount && x.payment_currency === 'INR')
  if (!paid) return null
  return markPaid(ctx, purchase, `cf_${paid.cf_payment_id}`, 'cashfree', paid.payment_group ?? 'cashfree', actor, correlationId)
}

/** The Cashfree popup closed after a payment (or the buyer came back to /billing?cf_order=…): check at Cashfree and settle. */
export async function confirmCashfreePayment(ctx: AppContext, p: Principal, correlationId: string, purchaseId: string) {
  requireUser(p, ['admin'])
  const purchase = await ctx.cols.purchases.findOne({ tenantId: p.tenantId, purchaseId }, hide)
  if (!purchase || purchase.method !== 'cashfree' || !purchase.gatewayOrderId) throw notFound('Purchase')
  const settled = await settleCashfree(ctx, purchase, p, correlationId)
  if (!settled) throw new AppError(402, 'payment_not_completed', 'The payment has not completed yet.')
  return view(ctx, settled)
}

/**
 * Cashfree webhook (PAYMENT_SUCCESS_WEBHOOK). Public route; trusted only after the signature check
 * (HMAC of timestamp + raw body with the secret key), and even then the order is re-checked at
 * Cashfree before credits are added. Replays are harmless (settling is idempotent).
 */
export async function handleCashfreeWebhook(ctx: AppContext, rawBody: string, signature: string | undefined, timestamp: string | undefined) {
  if (!ctx.config.CASHFREE_SECRET_KEY) throw new AppError(404, 'not_found', 'Not found')
  if (!signature || !timestamp || !cashfree.webhookSignatureValid(ctx.config.CASHFREE_SECRET_KEY, timestamp, rawBody, signature)) throw new AppError(400, 'invalid_signature', 'Invalid webhook signature')
  let event: { type?: string; data?: { order?: { order_id?: string } } }
  try {
    event = JSON.parse(rawBody)
  } catch {
    return { status: 'ignored' }
  }
  if (event.type !== 'PAYMENT_SUCCESS_WEBHOOK') return { status: 'ignored' }
  const orderId = event.data?.order?.order_id
  if (!orderId) return { status: 'ignored' }
  const purchase = await ctx.cols.purchases.findOne({ gatewayOrderId: orderId, method: 'cashfree' }, hide)
  if (!purchase) return { status: 'unknown_order' }
  const settled = await settleCashfree(ctx, purchase, { kind: 'system', actorId: 'system:cashfree', tenantId: purchase.tenantId }, 'cashfree:' + orderId)
  return { status: settled ? 'ok' : 'not_paid' }
}

/** Razorpay Checkout returned success: verify the signature against OUR stored order id, then settle. */
export async function confirmRazorpayPayment(ctx: AppContext, p: Principal, correlationId: string, purchaseId: string, input: { paymentId: string; signature: string }) {
  requireUser(p, ['admin'])
  const purchase = await ctx.cols.purchases.findOne({ tenantId: p.tenantId, purchaseId }, hide)
  if (!purchase || purchase.method !== 'razorpay' || !purchase.gatewayOrderId) throw notFound('Purchase')
  if (!checkoutSignatureValid(ctx.config.RAZORPAY_KEY_SECRET, purchase.gatewayOrderId, input.paymentId, input.signature)) throw new AppError(400, 'invalid_signature', 'The payment could not be verified.')
  return view(ctx, await settleRazorpay(ctx, purchase, input.paymentId, p, correlationId))
}

/**
 * Razorpay webhook (order.paid / payment.captured). Public route; trusted only after the
 * X-Razorpay-Signature check over the raw body. Replays are harmless (settling is idempotent).
 */
export async function handleRazorpayWebhook(ctx: AppContext, rawBody: string, signature: string | undefined) {
  if (!ctx.config.RAZORPAY_WEBHOOK_SECRET) throw new AppError(404, 'not_found', 'Not found')
  if (!signature || !webhookSignatureValid(ctx.config.RAZORPAY_WEBHOOK_SECRET, rawBody, signature)) throw new AppError(400, 'invalid_signature', 'Invalid webhook signature')
  const event = JSON.parse(rawBody) as { event?: string; payload?: { payment?: { entity?: { id?: string; order_id?: string } }; order?: { entity?: { id?: string } } } }
  if (event.event !== 'order.paid' && event.event !== 'payment.captured') return { status: 'ignored' }
  const orderId = event.payload?.payment?.entity?.order_id ?? event.payload?.order?.entity?.id
  const paymentId = event.payload?.payment?.entity?.id
  if (!orderId || !paymentId) return { status: 'ignored' }
  const purchase = await ctx.cols.purchases.findOne({ gatewayOrderId: orderId }, hide)
  if (!purchase) return { status: 'unknown_order' }
  await settleRazorpay(ctx, purchase, paymentId, { kind: 'system', actorId: 'system:razorpay', tenantId: purchase.tenantId }, 'razorpay:' + paymentId)
  return { status: 'ok' }
}

// ---- product admin

export async function listPurchasesForReview(ctx: AppContext, p: Principal) {
  requireUser(p, ['platform_admin'])
  const rows = await ctx.cols.purchases.find({ tenantId: { $ne: PLATFORM_TENANT_ID }, status: { $in: ['submitted', 'approved', 'rejected'] } }, hide).sort({ submittedAt: -1 }).limit(100).toArray()
  const names = new Map((await ctx.cols.tenants.find({ tenantId: { $in: [...new Set(rows.map((r) => r.tenantId))] } }, { projection: { _id: 0, tenantId: 1, name: 1 } }).toArray()).map((t) => [t.tenantId, t.name]))
  return { purchases: rows.map((r) => ({ ...view(ctx, r), tenantId: r.tenantId, companyName: names.get(r.tenantId) ?? r.tenantId })) }
}

/** Approve a submitted payment: adds the plan's interviews to the company's credits, exactly once. */
export async function approvePurchase(ctx: AppContext, p: Principal, correlationId: string, purchaseId: string) {
  requireUser(p, ['platform_admin'])
  if (p.kind !== 'user') throw new AppError(403, 'forbidden', 'Product admin only')
  const now = ctx.now()
  let approved: PurchaseDoc | null = null
  await withTransaction(ctx.database.client, async (session: ClientSession) => {
    const r = await ctx.cols.purchases.findOneAndUpdate({ purchaseId, status: 'submitted' }, { $set: { status: 'approved', reviewedBy: p.userId, reviewedAt: now, updatedAt: now } }, { session, returnDocument: 'after', projection: { _id: 0 } })
    if (!r) return
    approved = r
    await ctx.cols.tenants.updateOne({ tenantId: r.tenantId }, { $inc: { credits: r.interviews }, $set: { updatedAt: now } }, { session })
    await audit(ctx, p, correlationId, { action: 'billing.purchase_approved', resourceType: 'purchase', resourceId: purchaseId, metadata: { tenantId: r.tenantId, interviews: r.interviews, amount: r.amount } }, session)
  })
  const current = await ctx.cols.purchases.findOne({ purchaseId }, hide)
  if (!current) throw notFound('Purchase')
  if (!approved && current.status !== 'approved') throw conflict(`Only a submitted payment can be approved (this one is ${current.status}).`)
  return view(ctx, current)
}

/** Reject a submitted payment (e.g. no matching credit in the bank). The company can submit a corrected number. */
export async function rejectPurchase(ctx: AppContext, p: Principal, correlationId: string, purchaseId: string, reason: string) {
  requireUser(p, ['platform_admin'])
  if (p.kind !== 'user') throw new AppError(403, 'forbidden', 'Product admin only')
  const now = ctx.now()
  // The UTR is cleared so a corrected number (or the same one, if this was a mistake) can be submitted again.
  const r = await ctx.cols.purchases.findOneAndUpdate({ purchaseId, status: 'submitted' }, { $set: { status: 'rejected', rejectReason: reason, utr: null, reviewedBy: p.userId, reviewedAt: now, updatedAt: now } }, { returnDocument: 'after', projection: { _id: 0 } })
  if (!r) throw conflict('Only a submitted payment can be rejected.')
  await audit(ctx, p, correlationId, { action: 'billing.purchase_rejected', resourceType: 'purchase', resourceId: purchaseId, metadata: { tenantId: r.tenantId } })
  return view(ctx, r)
}

/**
 * Take one credit for a new interview, inside the scheduling transaction. Throws 402 when the company
 * has none. Skipped when credits are not required, and for Simulation Lab runs (their own job lane).
 */
export async function useCreditTx(ctx: AppContext, session: ClientSession, tenantId: string) {
  if (!ctx.config.CREDITS_REQUIRED || ctx.jobLane) return
  const r = await ctx.cols.tenants.updateOne({ tenantId, credits: { $gte: 1 } }, { $inc: { credits: -1 }, $set: { updatedAt: ctx.now() } }, { session })
  if (r.modifiedCount === 0) throw noCredits()
}

/** Cheap check before the AI plans questions, so a company without credits doesn't spend a model call. */
export async function requireCredit(ctx: AppContext, tenantId: string) {
  if (!ctx.config.CREDITS_REQUIRED || ctx.jobLane) return
  const t = await ctx.cols.tenants.findOne({ tenantId }, { projection: { _id: 0, credits: 1 } })
  if ((t?.credits ?? 0) < 1) throw noCredits()
}

const noCredits = () => new AppError(402, 'no_credits', 'Your company has no interview credits left. Buy a plan on the Plans & billing page to schedule interviews.')
