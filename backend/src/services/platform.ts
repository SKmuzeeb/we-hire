import type { AppContext, Principal } from '../app/context.ts'
import { badRequest, notFound } from '../app/errors.ts'
import { requireUser } from '../auth/devAuth.ts'
import type { InterviewStatus, PaymentDoc } from '../db/types.ts'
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
  const [tenants, byStatus, costs, billed, paid, activity] = await Promise.all([
    ctx.cols.tenants.find(companies, { projection: { _id: 0, tenantId: 1, name: 1, status: 1, createdAt: 1 } }).sort({ name: 1 }).toArray(),
    ctx.cols.interviews.aggregate<{ _id: { t: string; s: InterviewStatus }; n: number }>([{ $match: companies }, { $group: { _id: { t: '$tenantId', s: '$status' }, n: { $sum: 1 } } }]).toArray(),
    ctx.cols.llmCalls.aggregate<{ _id: string; usd: number; calls: number; estimated: number }>([{ $match: companies }, { $group: { _id: '$tenantId', usd: { $sum: '$costUsd' }, calls: { $sum: 1 }, estimated: { $sum: { $cond: ['$estimated', 1, 0] } } } }]).toArray(),
    ctx.cols.billingLedger.aggregate<{ _id: string; amount: number; n: number }>([{ $match: companies }, { $group: { _id: '$tenantId', amount: { $sum: '$amount' }, n: { $sum: 1 } } }]).toArray(),
    ctx.cols.payments.aggregate<{ _id: string; amount: number; n: number; last: Date }>([{ $match: companies }, { $group: { _id: '$tenantId', amount: { $sum: '$amount' }, n: { $sum: 1 }, last: { $max: '$receivedAt' } } }]).toArray(),
    ctx.cols.interviews.aggregate<{ _id: string; last: Date }>([{ $match: companies }, { $group: { _id: '$tenantId', last: { $max: '$updatedAt' } } }]).toArray(),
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
    return {
      tenantId: t.tenantId,
      name: t.name,
      status: t.status,
      interviews: { total, ...counts, finished: counts.completed + counts.decided, open: counts.scheduled + counts.in_progress + counts.paused + counts.interrupted },
      modelCostUsd: round6(cost?.usd ?? 0),
      modelCalls: cost?.calls ?? 0,
      costEstimated: (cost?.estimated ?? 0) > 0,
      charges: b?.n ?? 0,
      billed: billedAmount,
      paid: paidAmount,
      outstanding: round2(billedAmount - paidAmount),
      lastPaymentAt: pay?.last ?? null,
      lastActivityAt: pick(activity, t.tenantId)?.last ?? null,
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
    },
    companies: rows,
  }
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
