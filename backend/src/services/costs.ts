import type { ClientSession } from 'mongodb'
import type { AppContext } from '../app/context.ts'
import type { LlmCallDoc } from '../db/types.ts'
import { newId } from '../domain/ids.ts'
import { costUsd, priceTable } from '../llm/pricing.ts'
import type { LLMResult } from '../llm/types.ts'

/**
 * Record every model call with its token/audio usage and cost. Stub calls are
 * priced as if they ran on the configured Groq model (estimated = true), so a
 * stubbed load run still projects a realistic cost per interview.
 */
export async function recordLlmCall(
  ctx: AppContext,
  call: { tenantId: string; interviewId: string | null; purpose: LlmCallDoc['purpose']; pricedModel: string },
  result: Pick<LLMResult<unknown>, 'usage' | 'latencyMs' | 'modelId'>,
  session?: ClientSession,
) {
  // A fallback result identifies the provider/model that actually answered, not just the configured primary.
  const actual = /^(groq|gemini|openrouter):(.+)$/.exec(result.modelId)
  const provider = actual?.[1] === 'groq' || actual?.[1] === 'gemini' || actual?.[1] === 'openrouter' ? actual[1] : ctx.llm.id
  const model = actual?.[2] ?? call.pricedModel
  const pricedModel = provider === 'openrouter' ? `openrouter:${model}` : model
  const doc: LlmCallDoc = {
    callId: newId('llm'),
    tenantId: call.tenantId,
    interviewId: call.interviewId,
    purpose: call.purpose,
    provider,
    model,
    inputTokens: result.usage.inputTokens,
    outputTokens: result.usage.outputTokens,
    audioSeconds: result.usage.audioSeconds,
    costUsd: costUsd(pricedModel, result.usage),
    estimated: result.usage.estimated || (provider === 'openrouter' && result.usage.costUsd === undefined),
    latencyMs: result.latencyMs,
    createdAt: ctx.now(),
  }
  await ctx.cols.llmCalls.insertOne(doc, { session })
  return doc
}

export interface CostBreakdown {
  totalUsd: number
  byPurpose: Record<string, { calls: number; inputTokens: number; outputTokens: number; audioSeconds: number; costUsd: number }>
  estimated: boolean
}

function summarise(rows: LlmCallDoc[]): CostBreakdown {
  const byPurpose: CostBreakdown['byPurpose'] = {}
  let total = 0
  for (const r of rows) {
    const b = (byPurpose[r.purpose] ??= { calls: 0, inputTokens: 0, outputTokens: 0, audioSeconds: 0, costUsd: 0 })
    b.calls++
    b.inputTokens += r.inputTokens
    b.outputTokens += r.outputTokens
    b.audioSeconds += r.audioSeconds
    b.costUsd += r.costUsd
    total += r.costUsd
  }
  for (const b of Object.values(byPurpose)) b.costUsd = Math.round(b.costUsd * 1e6) / 1e6
  return { totalUsd: Math.round(total * 1e6) / 1e6, byPurpose, estimated: rows.some((r) => r.estimated) }
}

export async function interviewCost(ctx: AppContext, tenantId: string, interviewId: string): Promise<CostBreakdown> {
  return summarise(await ctx.cols.llmCalls.find({ tenantId, interviewId }, { projection: { _id: 0 } }).toArray())
}

/** Tenant-wide cost view: totals, average per finalised interview, and the price table used. */
export async function tenantCosts(ctx: AppContext, tenantId: string) {
  const [rows, finalised, charged] = await Promise.all([
    ctx.cols.llmCalls.find({ tenantId }, { projection: { _id: 0 } }).toArray(),
    ctx.cols.interviews.countDocuments({ tenantId, outcome: { $ne: null } }),
    ctx.cols.billingLedger.aggregate<{ n: number; amount: number }>([{ $match: { tenantId } }, { $group: { _id: null, n: { $sum: 1 }, amount: { $sum: '$amount' } } }]).toArray(),
  ])
  const all = summarise(rows)
  const perInterview = new Map<string, number>()
  for (const r of rows) if (r.interviewId) perInterview.set(r.interviewId, (perInterview.get(r.interviewId) ?? 0) + r.costUsd)
  const values = [...perInterview.values()]
  const top = [...perInterview.entries()].sort((a, b) => b[1] - a[1]).slice(0, 100)
  const ivs = await ctx.cols.interviews.find({ tenantId, interviewId: { $in: top.map(([id]) => id) } }, { projection: { _id: 0, interviewId: 1, title: 1, status: 1, billable: 1 } }).toArray()
  const meta = new Map(ivs.map((i) => [i.interviewId, i]))
  return {
    ...all,
    perInterview: top.map(([interviewId, cost]) => ({ interviewId, costUsd: Math.round(cost * 1e6) / 1e6, title: meta.get(interviewId)?.title ?? '', status: meta.get(interviewId)?.status ?? null, billable: meta.get(interviewId)?.billable ?? null })),
    interviewsWithCost: values.length,
    avgCostPerInterviewUsd: values.length ? Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 1e6) / 1e6 : 0,
    maxCostPerInterviewUsd: values.length ? Math.round(Math.max(...values) * 1e6) / 1e6 : 0,
    finalisedInterviews: finalised,
    charges: charged[0]?.n ?? 0,
    revenue: charged[0]?.amount ?? 0,
    currency: ctx.config.BILLING_CURRENCY,
    unitPrice: ctx.config.BILLING_UNIT_AMOUNT,
    priceTable: priceTable(),
  }
}
