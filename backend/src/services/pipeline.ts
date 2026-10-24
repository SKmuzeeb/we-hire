import type { AppContext, Principal } from '../app/context.ts'
import { AppError, badRequest, notFound } from '../app/errors.ts'
import { isDuplicateKeyError, withTransaction } from '../db/collections.ts'
import type { EventDoc, InterviewDoc } from '../db/types.ts'
import { envelopeSchema, payloadSchemas, type EventEnvelope } from '../domain/events.ts'
import { normalizeText, sha256 } from '../domain/ids.ts'
import { isFinal, POLICY } from '../domain/policies.ts'
import { reduce } from '../domain/reducer.ts'
import { audit } from './audit.ts'
import { enqueueJobTx, executeEffects, saveInterview } from './effects.ts'
import { checkOutage, isOutageOpen } from './outage.ts'

export type IngestStatus = 'stored' | 'duplicate' | 'conflict' | 'rejected'
export interface IngestResult {
  eventId: string
  status: IngestStatus
  reason?: string
}

const payloadHash = (e: EventEnvelope) => sha256(JSON.stringify({ t: e.type, s: e.seq, i: e.interviewId, p: e.payload }))

/**
 * Store first, process later. Each event is written in ONE transaction with:
 *  - its answer segment (if it carries one) → the answer is durable before we acknowledge (N1),
 *  - an `apply_events` job → a crash after commit still gets the event applied.
 * A duplicate eventId is a no-op (A2, scenario 14); the same id with a different
 * payload is reported as a conflict and never applied.
 */
export async function ingestEvents(ctx: AppContext, p: Principal, raw: unknown[], opts: { applyInline?: boolean } = {}): Promise<IngestResult[]> {
  const events: EventEnvelope[] = raw.map((r, i) => {
    const parsed = envelopeSchema.safeParse(r)
    if (!parsed.success) throw badRequest(`Invalid event at index ${i}`, { issues: parsed.error.issues.map((x) => ({ path: x.path.join('.'), message: x.message })) })
    const payload = payloadSchemas[parsed.data.type].safeParse(parsed.data.payload)
    if (!payload.success) throw badRequest(`Invalid payload for ${parsed.data.type} at index ${i}`)
    return parsed.data
  })

  const results: IngestResult[] = []
  const touched = new Set<string>()
  for (const ev of events) {
    if (p.kind === 'candidate' && (ev.interviewId !== p.interviewId || ev.source !== 'client')) throw new AppError(404, 'not_found', 'Interview not found')
    const iv = await ctx.cols.interviews.findOne({ tenantId: p.tenantId, interviewId: ev.interviewId }, { projection: { _id: 0, interviewId: 1 } })
    if (!iv) {
      results.push({ eventId: ev.eventId, status: 'rejected', reason: 'unknown interview' })
      continue
    }
    const now = ctx.now()
    const hash = payloadHash(ev)
    const doc: EventDoc & { payloadHash: string } = {
      tenantId: p.tenantId,
      eventId: ev.eventId,
      interviewId: ev.interviewId,
      type: ev.type,
      seq: ev.seq,
      occurredAt: new Date(ev.occurredAt),
      receivedAt: now,
      source: ev.source,
      payload: ev.payload,
      applyStatus: 'pending',
      applyNote: null,
      appliedAt: null,
      payloadHash: hash,
    }
    try {
      await withTransaction(ctx.database.client, async (session) => {
        await ctx.cols.events.insertOne({ ...doc }, { session })
        if (ev.type === 'answer.segment') {
          const pl = payloadSchemas['answer.segment'].parse(ev.payload) as { questionId: string; transcript: string; final: boolean; kind: 'answer' | 'follow_up'; language: 'en' | 'hi' | 'te'; asrConfidence: number | null }
          await ctx.cols.segments.insertOne(
            {
              segmentId: `seg_${ev.eventId}`.slice(0, 128),
              tenantId: p.tenantId,
              interviewId: ev.interviewId,
              questionId: pl.questionId,
              seq: ev.seq,
              kind: pl.kind,
              transcript: pl.transcript,
              contentHash: sha256(normalizeText(pl.transcript)),
              language: pl.language,
              asrConfidence: pl.asrConfidence,
              final: pl.final,
              sourceEventId: ev.eventId,
              capturedAt: doc.occurredAt,
              persistedAt: now,
              excludedReason: null,
            },
            { session },
          )
        }
        await enqueueJobTx(ctx, session, { jobId: `apply:${p.tenantId}:${ev.interviewId}:${ev.eventId}`, tenantId: p.tenantId, kind: 'apply_events', interviewId: ev.interviewId, runAt: now })
      })
      results.push({ eventId: ev.eventId, status: 'stored' })
      touched.add(ev.interviewId)
    } catch (err) {
      if (!isDuplicateKeyError(err)) throw err
      const existing = (await ctx.cols.events.findOne({ tenantId: p.tenantId, eventId: ev.eventId })) as (EventDoc & { payloadHash?: string }) | null
      results.push(existing && existing.payloadHash !== hash ? { eventId: ev.eventId, status: 'conflict', reason: 'same eventId, different content; original kept' } : { eventId: ev.eventId, status: 'duplicate' })
    }
  }

  if (opts.applyInline) {
    for (const interviewId of touched) {
      // Best effort: if this fails or the process dies, the queued apply job does it later.
      await applyPendingEvents(ctx, p.tenantId, interviewId).catch(() => {})
    }
  }
  return results
}

/**
 * Apply stored events for one interview strictly in seq order, one event per
 * transaction. Out-of-order events wait ("buffered") for the missing seq; after
 * POLICY.gapTimeoutS the gap is recorded and skipped so an interview can never
 * stall forever. Idempotent: safe to run concurrently and repeatedly.
 */
export async function applyPendingEvents(ctx: AppContext, tenantId: string, interviewId: string): Promise<{ applied: number; waiting: boolean }> {
  let applied = 0
  for (let guard = 0; guard < 10_000; guard++) {
    let outageSignal = false
    let signalAt: Date | null = null
    const outcome = await withTransaction(ctx.database.client, async (session) => {
      const iv = await ctx.cols.interviews.findOne({ tenantId, interviewId }, { projection: { _id: 0 }, session })
      if (!iv) return 'done' as const
      const next = await ctx.cols.events.findOne(
        { tenantId, interviewId, applyStatus: { $in: ['pending', 'buffered'] } },
        { sort: { seq: 1, receivedAt: 1 }, projection: { _id: 0 }, session },
      )
      if (!next) return 'done' as const
      const now = ctx.now()

      // Older than what was already applied (only possible after a gap was skipped, or a reused seq).
      if (next.seq <= iv.lastAppliedSeq) {
        await ctx.cols.events.updateOne(
          { tenantId, eventId: next.eventId },
          { $set: { applyStatus: 'late_ignored', applyNote: `seq ${next.seq} ≤ applied ${iv.lastAppliedSeq}; stored, not applied`, appliedAt: now } },
          { session },
        )
        if (next.type === 'answer.segment' && isFinal(iv.status)) {
          await ctx.cols.segments.updateOne({ tenantId, sourceEventId: next.eventId }, { $set: { excludedReason: 'late_after_finalisation' } }, { session })
        }
        return 'progress' as const
      }

      let working: InterviewDoc = iv
      let gapNote = ''
      if (next.seq > iv.lastAppliedSeq + 1) {
        const waitedS = (now.getTime() - next.receivedAt.getTime()) / 1000
        if (waitedS < POLICY.gapTimeoutS) {
          await ctx.cols.events.updateMany({ tenantId, interviewId, applyStatus: 'pending' }, { $set: { applyStatus: 'buffered', applyNote: `waiting for seq ${iv.lastAppliedSeq + 1}` } }, { session })
          await enqueueJobTx(ctx, session, {
            jobId: `gap:${tenantId}:${interviewId}:${iv.lastAppliedSeq + 1}`,
            tenantId,
            kind: 'apply_events',
            interviewId,
            runAt: new Date(next.receivedAt.getTime() + POLICY.gapTimeoutS * 1000),
          })
          return 'waiting' as const
        }
        gapNote = ` (gap: seq ${iv.lastAppliedSeq + 1}–${next.seq - 1} never arrived; skipped after ${POLICY.gapTimeoutS}s)`
        working = { ...iv, lastAppliedSeq: next.seq - 1 }
      }

      const outageOpen = await isOutageOpen(ctx, session)
      const r = reduce(working, { type: next.type as never, seq: next.seq, occurredAt: next.occurredAt, payload: next.payload }, { outageOpen })
      if (outageOpen && r.iv.interruptionCause && r.iv.interruptionCause !== 'candidate' && r.iv.status === 'interrupted') r.iv.outageAffected = true
      await saveInterview(ctx, session, iv, r.iv)
      await ctx.cols.events.updateOne({ tenantId, eventId: next.eventId }, { $set: { applyStatus: r.status, applyNote: (r.note ?? '') + gapNote || null, appliedAt: now } }, { session })
      if (next.type === 'answer.segment' && r.segmentExclusion) {
        await ctx.cols.segments.updateOne({ tenantId, sourceEventId: next.eventId }, { $set: { excludedReason: r.segmentExclusion } }, { session })
      }
      if (next.type === 'candidate.do_not_contact') {
        await ctx.cols.candidates.updateOne({ tenantId, candidateId: iv.candidateId }, { $set: { doNotContact: true, updatedAt: now } }, { session })
      }
      outageSignal = await executeEffects(ctx, session, r.iv, r.effects)
      signalAt = next.occurredAt
      if (r.iv.status !== iv.status) {
        await audit(
          ctx,
          { kind: 'system', actorId: 'system:pipeline', tenantId },
          `evt:${next.eventId}`,
          { action: `interview.${r.iv.status}`, resourceType: 'interview', resourceId: interviewId, interviewId, metadata: { from: iv.status, eventType: next.type, seq: next.seq } },
          session,
        )
      }
      return 'progress' as const
    })
    if (outageSignal && signalAt) await checkOutage(ctx, signalAt)
    if (outcome === 'done') return { applied, waiting: false }
    if (outcome === 'waiting') return { applied, waiting: true }
    applied++
  }
  return { applied, waiting: false }
}

export async function assertInterviewInTenant(ctx: AppContext, tenantId: string, interviewId: string) {
  const iv = await ctx.cols.interviews.findOne({ tenantId, interviewId }, { projection: { _id: 0 } })
  if (!iv) throw notFound('Interview')
  return iv
}
