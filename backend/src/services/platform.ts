import type { AppContext, Principal } from '../app/context.ts'
import { badRequest, notFound } from '../app/errors.ts'
import { requireUser } from '../auth/auth.ts'
import type { InterviewStatus, PaymentDoc } from '../db/types.ts'
import { isDuplicateKeyError, withTransaction } from '../db/collections.ts'
import { SEED } from '../db/seed.ts'
import { audit } from './audit.ts'

/**
 * Product-admin (platform operator) views. These are the ONLY reads that span
 * companies, and they are deliberately aggregate: counts, statuses, model cost,
 * amounts billed and paid. No candidate names, emails, answers or reports are
 * returned — those stay inside each company. Every read is audited.
 */
const PLATFORM = SEED.tenants.platform
const round6 = (n: number) => Math.round(n * 1e6) / 1e6
const round2 = (n: number) => Math.round(n * 100) / 100

const STATUSES: InterviewStatus[] = ['scheduled', 'in_progress', 'paused', 'interrupted', 'completed', 'withdrawn', 'expired', 'platform_failed', 'decided']

export async function platformOverview(ctx: AppContext, p: Principal, correlationId: string) {
  requireUser(p, ['platform_admin'])
  const companies = { tenantId: { $ne: PLATFORM } }
  const [tenants, byStatus, costs, billed, paid, activity, people, sales, pending, grants, resumes] = await Promise.all([
    ctx.cols.tenants.find(companies, { projection: { _id: 0, tenantId: 1, name: 1, status: 1, credits: 1, createdAt: 1 } }).sort({ createdAt: -1 }).toArray(),
    ctx.cols.interviews.aggregate<{ _id: { t: string; s: InterviewStatus }; n: number }>([{ $match: companies }, { $group: { _id: { t: '$tenantId', s: '$status' }, n: { $sum: 1 } } }]).toArray(),
    ctx.cols.llmCalls.aggregate<{ _id: string; usd: number; calls: number; estimated: number }>([{ $match: companies }, { $group: { _id: '$tenantId', usd: { $sum: '$costUsd' }, calls: { $sum: 1 }, estimated: { $sum: { $cond: ['$estimated', 1, 0] } } } }]).toArray(),
    ctx.cols.billingLedger.aggregate<{ _id: string; amount: number; n: number }>([{ $match: companies }, { $group: { _id: '$tenantId', amount: { $sum: '$amount' }, n: { $sum: 1 } } }]).toArray(),
    ctx.cols.payments.aggregate<{ _id: string; amount: number; n: number; last: Date }>([{ $match: companies }, { $group: { _id: '$tenantId', amount: { $sum: '$amount' }, n: { $sum: 1 }, last: { $max: '$receivedAt' } } }]).toArray(),
    ctx.cols.interviews.aggregate<{ _id: string; last: Date }>([{ $match: companies }, { $group: { _id: '$tenantId', last: { $max: '$updatedAt' } } }]).toArray(),
    // The company's staff (not candidates): how many, the first admin as the contact, the last sign-in.
    ctx.cols.users
      .aggregate<{ _id: string; n: number; lastLogin: Date | null; owner: { name: string; email: string; role: string; verified: boolean } }>([
        { $match: companies },
        { $sort: { createdAt: 1 } },
        { $group: { _id: '$tenantId', n: { $sum: 1 }, lastLogin: { $max: '$lastLoginAt' }, owner: { $first: { name: '$displayName', email: '$email', role: '$role', verified: { $ne: [{ $ifNull: ['$emailVerifiedAt', null] }, null] } } } } },
      ])
      .toArray(),
    // Plans paid for (by any method) and what each company paid in total.
    ctx.cols.purchases
      .aggregate<{ _id: string; amount: number; n: number; last: Date; plans: string[] }>([{ $match: { ...companies, status: 'approved' } }, { $group: { _id: '$tenantId', amount: { $sum: '$amount' }, n: { $sum: 1 }, last: { $max: '$reviewedAt' }, plans: { $push: '$planId' } } }])
      .toArray(),
    ctx.cols.purchases.aggregate<{ _id: string; n: number }>([{ $match: { ...companies, status: 'submitted' } }, { $group: { _id: '$tenantId', n: { $sum: 1 } } }]).toArray(),
    ctx.cols.creditGrants.aggregate<{ _id: string; credits: number }>([{ $match: companies }, { $group: { _id: '$tenantId', credits: { $sum: '$credits' } } }]).toArray(),
    ctx.cols.resumes.aggregate<{ _id: string; n: number; last: Date }>([{ $match: companies }, { $group: { _id: '$tenantId', n: { $sum: 1 }, last: { $max: '$createdAt' } } }]).toArray(),
  ])
  const pick = <T extends { _id: unknown }>(rows: T[], id: string) => rows.find((r) => r._id === id)
  const rows = tenants.map((t) => {
    const counts = Object.fromEntries(STATUSES.map((s) => [s, byStatus.find((r) => r._id.t === t.tenantId && r._id.s === s)?.n ?? 0])) as Record<InterviewStatus, number>
    const total = Object.values(counts).reduce((a, b) => a + b, 0)
    const cost = pick(costs, t.tenantId)
    const b = pick(billed, t.tenantId)
    const pay = pick(paid, t.tenantId)
    const billedAmount = round2(b?.amount ?? 0)
    const paidAmount = round2(pay?.amount ?? 0)
    const team = pick(people, t.tenantId)
    const sold = pick(sales, t.tenantId)
    const cvs = pick(resumes, t.tenantId)
    const lastActivityAt = pick(activity, t.tenantId)?.last ?? null
    const plans: Record<string, number> = {}
    for (const id of sold?.plans ?? []) plans[id] = (plans[id] ?? 0) + 1
    const usage = {
      credits: t.credits ?? 0,
      revenue: round2(sold?.amount ?? 0),
      purchasesPaid: sold?.n ?? 0,
      plansBought: plans,
      lastPurchaseAt: sold?.last ?? null,
      pendingPayments: pick(pending, t.tenantId)?.n ?? 0,
      freeCredits: pick(grants, t.tenantId)?.credits ?? 0,
      resumesScreened: cvs?.n ?? 0,
      teamSize: team?.n ?? 0,
      owner: team?.owner ?? null,
      lastLoginAt: team?.lastLogin ?? null,
      registeredAt: t.createdAt,
    }
    const lastSeen = [lastActivityAt, usage.lastLoginAt, cvs?.last ?? null, usage.lastPurchaseAt].filter((d): d is Date => !!d).sort((a, z) => z.getTime() - a.getTime())[0] ?? null
    return {
      tenantId: t.tenantId,
      name: t.name,
      status: t.status,
      ...usage,
      lastSeenAt: lastSeen,
      health: companyHealth(ctx, { status: t.status, credits: usage.credits, pendingPayments: usage.pendingPayments, counts, total, lastSeen, registeredAt: t.createdAt }),
      interviews: { total, ...counts, finished: counts.completed + counts.decided, open: counts.scheduled + counts.in_progress + counts.paused + counts.interrupted },
      modelCostUsd: round6(cost?.usd ?? 0),
      modelCalls: cost?.calls ?? 0,
      costEstimated: (cost?.estimated ?? 0) > 0,
      charges: b?.n ?? 0,
      billed: billedAmount,
      paid: paidAmount,
      outstanding: round2(billedAmount - paidAmount),
      lastPaymentAt: pay?.last ?? null,
      lastActivityAt,
    }
  })
  const sum = (f: (r: (typeof rows)[number]) => number) => rows.reduce((a, r) => a + f(r), 0)
  await audit(ctx, p, correlationId, { action: 'platform.overview_viewed', resourceType: 'platform', resourceId: 'overview' })
  return {
    currency: ctx.config.BILLING_CURRENCY,
    unitPrice: ctx.config.BILLING_UNIT_AMOUNT,
    totals: {
      companies: rows.length,
      interviews: sum((r) => r.interviews.total),
      finished: sum((r) => r.interviews.finished),
      interrupted: sum((r) => r.interviews.interrupted),
      modelCostUsd: round6(sum((r) => r.modelCostUsd)),
      billed: round2(sum((r) => r.billed)),
      paid: round2(sum((r) => r.paid)),
      outstanding: round2(sum((r) => r.outstanding)),
      payingCompanies: rows.filter((r) => r.purchasesPaid > 0).length,
      revenue: round2(sum((r) => r.revenue)),
      creditsLeft: sum((r) => r.credits),
      freeCredits: sum((r) => r.freeCredits),
      pendingPayments: sum((r) => r.pendingPayments),
      needsAttention: rows.filter((r) => r.health.level === 'critical' || r.health.level === 'warning').length,
    },
    companies: rows,
  }
}

const DAY = 86_400_000
const IDLE_AFTER_DAYS = 14

/**
 * A company's health at a glance, worst first:
 *   critical: suspended, or 30%+ of its interviews (3 or more) were interrupted or failed on our side;
 *   warning:  a payment waits for the product admin, or it is out of credits and cannot schedule;
 *   idle:     never used, or no sign-in / interview / resume / payment for 14 days;
 *   good:     otherwise.
 */
function companyHealth(ctx: AppContext, c: { status: string; credits: number; pendingPayments: number; counts: Record<InterviewStatus, number>; total: number; lastSeen: Date | null; registeredAt: Date }) {
  const reasons: { level: 'critical' | 'warning' | 'idle'; text: string }[] = []
  if (c.status !== 'active') reasons.push({ level: 'critical', text: 'Account suspended' })
  const failed = c.counts.interrupted + c.counts.platform_failed
  if (c.total >= 3 && failed / c.total >= 0.3) reasons.push({ level: 'critical', text: `${Math.round((failed / c.total) * 100)}% of interviews were interrupted or failed` })
  if (c.pendingPayments) reasons.push({ level: 'warning', text: `${c.pendingPayments} payment(s) waiting for your approval` })
  if (ctx.config.CREDITS_REQUIRED && c.credits <= 0) reasons.push({ level: 'warning', text: 'No credits left: cannot schedule interviews' })
  const idleDays = Math.floor((ctx.now().getTime() - (c.lastSeen ?? c.registeredAt).getTime()) / DAY)
  if (c.total === 0 && idleDays >= IDLE_AFTER_DAYS) reasons.push({ level: 'idle', text: 'Registered but has not run an interview yet' })
  else if (idleDays >= IDLE_AFTER_DAYS) reasons.push({ level: 'idle', text: `No activity for ${idleDays} days` })
  const level = (['critical', 'warning', 'idle'] as const).find((l) => reasons.some((r) => r.level === l)) ?? 'good'
  const label = { critical: 'Needs attention', warning: 'Check', idle: 'Inactive', good: 'Healthy' }[level]
  return { level, label, reasons: reasons.map((r) => r.text) }
}

/**
 * Give a company free interview credits (to try the product, or as goodwill). Stored once per
 * Idempotency-Key, so a double click or retry credits once. Shown to the company on its billing page.
 */
export async function grantCredits(ctx: AppContext, p: Principal, correlationId: string, tenantId: string, idempotencyKey: string, input: { credits: number; note: string }) {
  requireUser(p, ['platform_admin'])
  if (p.kind !== 'user') throw badRequest('Product admin only')
  await companyOrThrow(ctx, tenantId)
  const grantId = `grant:${tenantId}:${idempotencyKey}`
  const now = ctx.now()
  let replayed = false
  try {
    await withTransaction(ctx.database.client, async (session) => {
      await ctx.cols.creditGrants.insertOne({ grantId, tenantId, credits: input.credits, note: input.note, grantedBy: p.userId, createdAt: now }, { session })
      await ctx.cols.tenants.updateOne({ tenantId }, { $inc: { credits: input.credits }, $set: { updatedAt: now } }, { session })
      await audit(ctx, p, correlationId, { action: 'platform.credits_granted', resourceType: 'tenant', resourceId: tenantId, metadata: { credits: input.credits } }, session)
    })
  } catch (err) {
    if (!isDuplicateKeyError(err)) throw err
    replayed = true
  }
  const [grant, tenant] = await Promise.all([ctx.cols.creditGrants.findOne({ grantId }, { projection: { _id: 0 } }), ctx.cols.tenants.findOne({ tenantId }, { projection: { _id: 0, credits: 1 } })])
  return { grant, credits: tenant?.credits ?? 0, replayed }
}

/** The company's custom plan (null = standard plans). Product admin only. */
export async function getCustomPlan(ctx: AppContext, p: Principal, tenantId: string) {
  requireUser(p, ['platform_admin'])
  await companyOrThrow(ctx, tenantId)
  const t = await ctx.cols.tenants.findOne({ tenantId }, { projection: { _id: 0, customPlan: 1 } })
  return {
    customPlan: t?.customPlan
      ? {
          interviews: t.customPlan.interviews,
          amount: t.customPlan.amount,
          includeCodingRound: t.customPlan.includeCodingRound ?? true,
          codingQuestionLimit: t.customPlan.codingQuestionLimit ?? null,
          questionLimit: t.customPlan.questionLimit ?? null,
          includeResumeAts: t.customPlan.includeResumeAts ?? true,
          updatedAt: t.customPlan.updatedAt,
        }
      : null,
  }
}

/** Turn a company's custom plan on (interviews + amount) or off (null). Unpaid orders at an old price are not reused. */
export async function setCustomPlan(ctx: AppContext, p: Principal, correlationId: string, tenantId: string, input: ({ interviews: number; amount: number } & import('../db/types.ts').CustomPlanFeatures) | null) {
  requireUser(p, ['platform_admin'])
  if (p.kind !== 'user') throw badRequest('Product admin only')
  await companyOrThrow(ctx, tenantId)
  const now = ctx.now()
  const customPlan = input ? { ...input, updatedAt: now, updatedBy: p.userId } : null
  await ctx.cols.tenants.updateOne({ tenantId }, { $set: { customPlan, updatedAt: now } })
  await audit(ctx, p, correlationId, { action: input ? 'platform.custom_plan_set' : 'platform.custom_plan_removed', resourceType: 'tenant', resourceId: tenantId, metadata: input ? { interviews: input.interviews, amount: input.amount, includeCodingRound: input.includeCodingRound, codingQuestionLimit: input.codingQuestionLimit, questionLimit: input.questionLimit, includeResumeAts: input.includeResumeAts } : {} })
  return getCustomPlan(ctx, p, tenantId)
}

async function companyOrThrow(ctx: AppContext, tenantId: string) {
  if (tenantId === PLATFORM) throw notFound('Company')
  const t = await ctx.cols.tenants.findOne({ tenantId }, { projection: { _id: 0, tenantId: 1, name: 1, status: 1 } })
  if (!t) throw notFound('Company')
  return t
}

/** One company's interview schedule: status, progress, model cost and charge — no candidate identity or answers. */
export async function platformCompanyInterviews(ctx: AppContext, p: Principal, correlationId: string, tenantId: string, q: { status?: InterviewStatus; page: number; pageSize: number }) {
  requireUser(p, ['platform_admin'])
  const company = await companyOrThrow(ctx, tenantId)
  const filter = { tenantId, ...(q.status ? { status: q.status } : {}) }
  const [total, ivs, payments] = await Promise.all([
    ctx.cols.interviews.countDocuments(filter),
    ctx.cols.interviews
      .find(filter, { projection: { _id: 0, interviewId: 1, title: 1, channel: 1, status: 1, outcome: 1, billable: 1, interruptionCount: 1, progress: 1, createdAt: 1, updatedAt: 1, deadlineAt: 1 } })
      .sort({ createdAt: -1 })
      .skip((q.page - 1) * q.pageSize)
      .limit(q.pageSize)
      .toArray(),
    ctx.cols.payments.find({ tenantId }, { projection: { _id: 0 } }).sort({ receivedAt: -1 }).limit(50).toArray(),
  ])
  const [purchases, grants] = await Promise.all([
    ctx.cols.purchases
      .find({ tenantId, status: { $ne: 'awaiting_payment' } }, { projection: { _id: 0, purchaseId: 1, planId: 1, interviews: 1, amount: 1, currency: 1, reference: 1, status: 1, method: 1, utr: 1, createdAt: 1, reviewedAt: 1 } })
      .sort({ createdAt: -1 })
      .limit(50)
      .toArray(),
    ctx.cols.creditGrants.find({ tenantId }, { projection: { _id: 0 } }).sort({ createdAt: -1 }).limit(50).toArray(),
  ])
  const ids = ivs.map((i) => i.interviewId)
  const [costs, charges] = await Promise.all([
    ctx.cols.llmCalls.aggregate<{ _id: string; usd: number }>([{ $match: { tenantId, interviewId: { $in: ids } } }, { $group: { _id: '$interviewId', usd: { $sum: '$costUsd' } } }]).toArray(),
    ctx.cols.billingLedger.find({ tenantId, interviewId: { $in: ids } }, { projection: { _id: 0, interviewId: 1, amount: 1, currency: 1, createdAt: 1 } }).toArray(),
  ])
  await audit(ctx, p, correlationId, { action: 'platform.company_viewed', resourceType: 'tenant', resourceId: tenantId, metadata: { status: q.status ?? 'all', page: q.page } })
  return {
    company,
    total,
    page: q.page,
    pageSize: q.pageSize,
    items: ivs.map((i) => {
      const charge = charges.find((c) => c.interviewId === i.interviewId)
      return {
        interviewId: i.interviewId,
        title: i.title,
        channel: i.channel,
        status: i.status,
        outcome: i.outcome,
        answered: i.progress.filter((x) => x.status === 'answered').length,
        total: i.progress.length,
        interruptionCount: i.interruptionCount,
        modelCostUsd: round6(costs.find((c) => c._id === i.interviewId)?.usd ?? 0),
        charged: charge ? { amount: charge.amount, currency: charge.currency, at: charge.createdAt } : null,
        billable: i.billable,
        createdAt: i.createdAt,
        updatedAt: i.updatedAt,
        deadlineAt: i.deadlineAt,
      }
    }),
    payments,
    purchases: purchases.map((x) => ({ ...x, method: x.method ?? 'upi_manual' })),
    grants,
  }
}

/** Record money received from a company. Idempotent on the Idempotency-Key, so a double submit is stored once. */
export async function recordPayment(ctx: AppContext, p: Principal, correlationId: string, tenantId: string, idempotencyKey: string, input: { amount: number; reference: string; receivedAt?: string }) {
  requireUser(p, ['platform_admin'])
  await companyOrThrow(ctx, tenantId)
  const receivedAt = input.receivedAt ? new Date(input.receivedAt) : ctx.now()
  if (Number.isNaN(receivedAt.getTime()) || receivedAt.getTime() > ctx.now().getTime() + 86_400_000) throw badRequest('receivedAt must be a valid date, not in the future')
  const paymentId = `pay:${tenantId}:${idempotencyKey}`
  const doc: PaymentDoc = { paymentId, tenantId, amount: round2(input.amount), currency: ctx.config.BILLING_CURRENCY, reference: input.reference, receivedAt, recordedBy: p.userId, createdAt: ctx.now() }
  const r = await ctx.cols.payments.updateOne({ paymentId }, { $setOnInsert: doc }, { upsert: true })
  if (r.upsertedCount) await audit(ctx, p, correlationId, { action: 'platform.payment_recorded', resourceType: 'payment', resourceId: paymentId, metadata: { tenantId, amount: doc.amount } })
  const stored = await ctx.cols.payments.findOne({ paymentId }, { projection: { _id: 0 } })
  return { payment: stored, replayed: r.upsertedCount === 0 }
}
