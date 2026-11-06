import { randomInt } from 'node:crypto'
import type { ClientSession } from 'mongodb'
import type { AppContext, Principal } from '../app/context.ts'
import { AppError, badRequest, conflict, notFound } from '../app/errors.ts'
import { requireUser } from '../auth/auth.ts'
import { isDuplicateKeyError, withTransaction } from '../db/collections.ts'
import type { PurchaseDoc } from '../db/types.ts'
import { newId } from '../domain/ids.ts'
import { escapeHtml, PRODUCT_NAME } from '../email/sender.ts'
import { audit } from './audit.ts'
import { PLATFORM_TENANT_ID } from './accounts.ts'

/**
 * Prepaid interview plans, paid over UPI.
 *
 * There is no payment gateway, so payment cannot be confirmed automatically:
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
export type PlanId = (typeof PLANS)[number]['planId']

const hide = { projection: { _id: 0 } } as const
const REF_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const newReference = () => `VX${Array.from({ length: 6 }, () => REF_ALPHABET[randomInt(REF_ALPHABET.length)]).join('')}`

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
  // The QR is only needed until the payment is submitted.
  upiLink: p.status === 'awaiting_payment' ? upiLink(ctx, p) : null,
})

/** Credits, plans and this company's purchases. Every company user can see the balance; only admins buy. */
export async function getBilling(ctx: AppContext, p: Principal) {
  requireUser(p, ['admin', 'recruiter', 'reviewer'])
  const [tenant, purchases] = await Promise.all([
    ctx.cols.tenants.findOne({ tenantId: p.tenantId }, { projection: { _id: 0, credits: 1 } }),
    ctx.cols.purchases.find({ tenantId: p.tenantId }, hide).sort({ createdAt: -1 }).limit(50).toArray(),
  ])
  return {
    credits: tenant?.credits ?? 0,
    creditsRequired: ctx.config.CREDITS_REQUIRED,
    paymentsEnabled: Boolean(ctx.config.UPI_PAYEE_VPA),
    plans: PLANS.map((x) => ({ ...x, currency: 'INR' as const, perInterview: Math.round((x.amount / x.interviews) * 100) / 100 })),
    purchases: purchases.map((x) => view(ctx, x)),
  }
}

/** Start buying a plan. An unpaid purchase of the same plan is reused, so double clicks don't pile up. */
export async function createPurchase(ctx: AppContext, p: Principal, correlationId: string, planId: PlanId) {
  requireUser(p, ['admin'])
  if (p.kind !== 'user') throw new AppError(403, 'forbidden', 'Only a company admin can buy a plan')
  if (!ctx.config.UPI_PAYEE_VPA) throw new AppError(503, 'payments_unavailable', 'Payments are not set up on this deployment yet.')
  const plan = PLANS.find((x) => x.planId === planId)
  if (!plan) throw badRequest('Unknown plan')
  const open = await ctx.cols.purchases.findOne({ tenantId: p.tenantId, planId, status: 'awaiting_payment' }, hide)
  if (open) return view(ctx, open)
  const now = ctx.now()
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
      createdAt: now,
      updatedAt: now,
    }
    try {
      await ctx.cols.purchases.insertOne({ ...doc })
      await audit(ctx, p, correlationId, { action: 'billing.purchase_started', resourceType: 'purchase', resourceId: doc.purchaseId, metadata: { planId, amount: plan.amount } })
      return view(ctx, doc)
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
