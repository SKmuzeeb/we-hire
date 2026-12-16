import type { AppContext, Principal } from '../app/context.ts'
import { requireUser } from '../auth/auth.ts'
import { tenantCosts } from './costs.ts'
import { isOutageOpen } from './outage.ts'

/** Overview metrics, all computed from MongoDB for the caller's tenant. */
export async function dashboard(ctx: AppContext, p: Principal) {
  requireUser(p, ['admin', 'recruiter', 'reviewer'])
  const t = p.tenantId
  const since = new Date(ctx.now().getTime() - 14 * 86_400_000)
  const [byStatus, pendingInbox, evalQueued, series, recentInterviews, recentEvents, costs, outage, jobsPending, jobsFailed] = await Promise.all([
    ctx.cols.interviews.aggregate<{ _id: string; n: number }>([{ $match: { tenantId: t } }, { $group: { _id: '$status', n: { $sum: 1 } } }]).toArray(),
    ctx.cols.inbox.countDocuments({ tenantId: t, status: 'pending' }),
    ctx.cols.interviews.countDocuments({ tenantId: t, evaluationStatus: 'queued' }),
    ctx.cols.interviews
      .aggregate<{ _id: { day: string; kind: string }; n: number }>([
        { $match: { tenantId: t, $or: [{ finalisedAt: { $gte: since } }, { interruptedAt: { $gte: since } }] } },
        {
          $project: {
            pairs: [
              { k: 'completed', d: { $cond: [{ $and: [{ $eq: ['$outcome', 'completed'] }, { $gte: ['$finalisedAt', since] }] }, '$finalisedAt', null] } },
              { k: 'interrupted', d: { $cond: [{ $gte: ['$interruptedAt', since] }, '$interruptedAt', null] } },
            ],
          },
        },
        { $unwind: '$pairs' },
        { $match: { 'pairs.d': { $ne: null } } },
        { $group: { _id: { day: { $dateToString: { format: '%Y-%m-%d', date: '$pairs.d' } }, kind: '$pairs.k' }, n: { $sum: 1 } } },
      ])
      .toArray(),
    ctx.cols.interviews.find({ tenantId: t }, { projection: { _id: 0, interviewId: 1, title: 1, status: 1, progress: 1, updatedAt: 1, candidateId: 1 } }).sort({ updatedAt: -1 }).limit(6).toArray(),
    ctx.cols.events.find({ tenantId: t }, { projection: { _id: 0, eventId: 1, interviewId: 1, type: 1, applyStatus: 1, receivedAt: 1 } }).sort({ receivedAt: -1 }).limit(8).toArray(),
    tenantCosts(ctx, t),
    isOutageOpen(ctx),
    ctx.cols.jobs.countDocuments({ tenantId: t, status: { $in: ['pending', 'processing'] } }),
    ctx.cols.jobs.countDocuments({ tenantId: t, status: 'failed' }),
  ])
  const counts = Object.fromEntries(byStatus.map((b) => [b._id, b.n])) as Record<string, number>
  const days = Array.from({ length: 14 }, (_, i) => new Date(since.getTime() + (i + 1) * 86_400_000).toISOString().slice(0, 10))
  return {
    counts,
    total: byStatus.reduce((a, b) => a + b.n, 0),
    pendingInbox,
    evaluationsQueued: evalQueued,
    completionSeries: days.map((day) => ({
      day,
      completed: series.find((s) => s._id.day === day && s._id.kind === 'completed')?.n ?? 0,
      interrupted: series.find((s) => s._id.day === day && s._id.kind === 'interrupted')?.n ?? 0,
    })),
    recentInterviews: recentInterviews.map((r) => ({ interviewId: r.interviewId, title: r.title, status: r.status, answered: r.progress.filter((x) => x.status === 'answered').length, total: r.progress.length, updatedAt: r.updatedAt })),
    recentEvents,
    costs: { totalUsd: costs.totalUsd, avgCostPerInterviewUsd: costs.avgCostPerInterviewUsd, estimated: costs.estimated, charges: costs.charges, revenue: costs.revenue, currency: costs.currency },
    system: { outageOpen: outage, jobsPending, jobsFailed, llmProvider: ctx.llm.id === 'stub' ? 'stub' : 'hirenzo' },
  }
}
