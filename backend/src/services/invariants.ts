import type { AppContext } from '../app/context.ts'

export interface InvariantReport {
  lostAnswers: number
  duplicateCharges: number
  chargesForNonCompleted: number
  missingCharges: number
  duplicateInboxItems: number
  duplicateSideEffects: number
  duplicateSegments: number
  machineDecisions: number
  ok: boolean
  checked: { answerEvents: number; interviews: number; charges: number; inboxItems: number; sideEffects: number }
}

/**
 * The A1 pass condition, computed from the database. Scope: one tenant, or all
 * tenants when tenantId is null (crash demo / load run).
 * - lost answers: every stored answer.segment event must have its segment row;
 * - duplicate charges / inbox items / side effects: counts per unique key > 1;
 * - charges must exist exactly for completed interviews (N3);
 * - machine decisions: a `decided` interview without a human resolver (N7).
 */
export async function checkInvariants(ctx: AppContext, tenantId: string | null): Promise<InvariantReport> {
  const t = tenantId ? { tenantId } : {}
  const dupCount = async (coll: { aggregate: (p: object[]) => { toArray: () => Promise<unknown[]> } }, key: Record<string, string>) =>
    ((await coll.aggregate([{ $match: t }, { $group: { _id: key, n: { $sum: 1 } } }, { $match: { n: { $gt: 1 } } }, { $count: 'd' }]).toArray())[0] as { d?: number } | undefined)?.d ?? 0

  const [answerEvents, segmentEventIds, interviews, charges] = await Promise.all([
    ctx.cols.events.find({ ...t, type: 'answer.segment' }, { projection: { eventId: 1, tenantId: 1 } }).toArray(),
    ctx.cols.segments.find(t, { projection: { sourceEventId: 1, tenantId: 1 } }).toArray(),
    ctx.cols.interviews.find(t, { projection: { tenantId: 1, interviewId: 1, outcome: 1, status: 1, decidedBy: 1 } }).toArray(),
    ctx.cols.billingLedger.find(t, { projection: { tenantId: 1, interviewId: 1 } }).toArray(),
  ])
  const segSet = new Set(segmentEventIds.map((s) => `${s.tenantId}:${s.sourceEventId}`))
  const lostAnswers = answerEvents.filter((e) => !segSet.has(`${e.tenantId}:${e.eventId}`)).length
  const charged = new Set(charges.map((c) => `${c.tenantId}:${c.interviewId}`))
  const completed = interviews.filter((i) => i.outcome === 'completed')
  const report = {
    lostAnswers,
    duplicateCharges: await dupCount(ctx.cols.billingLedger as never, { t: '$tenantId', i: '$interviewId' }),
    chargesForNonCompleted: interviews.filter((i) => i.outcome !== 'completed' && charged.has(`${i.tenantId}:${i.interviewId}`)).length,
    missingCharges: completed.filter((i) => !charged.has(`${i.tenantId}:${i.interviewId}`)).length,
    duplicateInboxItems: await dupCount(ctx.cols.inbox as never, { t: '$tenantId', i: '$interviewId', k: '$kind' }),
    duplicateSideEffects: await dupCount(ctx.cols.sideEffects as never, { k: '$effectKey' }),
    duplicateSegments: await dupCount(ctx.cols.segments as never, { t: '$tenantId', e: '$sourceEventId' }),
    machineDecisions: interviews.filter((i) => i.status === 'decided' && !i.decidedBy).length,
  }
  return {
    ...report,
    ok: Object.values(report).every((v) => v === 0),
    checked: { answerEvents: answerEvents.length, interviews: interviews.length, charges: charges.length, inboxItems: await ctx.cols.inbox.countDocuments(t), sideEffects: await ctx.cols.sideEffects.countDocuments(t) },
  }
}
