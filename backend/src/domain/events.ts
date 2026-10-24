import { z } from 'zod'

/**
 * Event envelope. Every interview event, from the vendor, the candidate client
 * or the simulator, uses this shape.
 * - eventId: unique per tenant → duplicates are no-ops.
 * - seq: per-interview, monotonic from the source → events are applied in seq
 *   order; gaps are buffered (and released after a timeout).
 * - occurredAt: source time; all time-based policies use it, so replays are deterministic.
 */
const idRx = /^[A-Za-z0-9_:-]{1,128}$/

export const EVENT_TYPES = [
  'interview.started',
  'question.asked',
  'question.audio_completed',
  'answer.segment',
  'answer.completed',
  'followup.asked',
  'connection.dropped',
  'connection.restored',
  'interviewer.silent',
  'candidate.stop_requested',
  'interview.ended',
  'contact.attempt_result',
  'candidate.do_not_contact',
] as const
export type EventType = (typeof EVENT_TYPES)[number]

export const envelopeSchema = z
  .object({
    eventId: z.string().regex(idRx),
    interviewId: z.string().regex(idRx),
    type: z.enum(EVENT_TYPES),
    seq: z.number().int().min(1).max(1_000_000),
    occurredAt: z.string().datetime({ offset: true }),
    source: z.enum(['vendor', 'client', 'simulator']),
    payload: z.record(z.unknown()).default({}),
  })
  .strict()
export type EventEnvelope = z.infer<typeof envelopeSchema>

const qid = z.string().regex(idRx)

/** Payload schemas per type. Unknown payload fields are ignored, never applied. */
export const payloadSchemas: Record<EventType, z.ZodTypeAny> = {
  'interview.started': z.object({}).passthrough(),
  'question.asked': z.object({ questionId: qid }).passthrough(),
  'question.audio_completed': z.object({ questionId: qid }).passthrough(),
  'answer.segment': z
    .object({
      questionId: qid,
      transcript: z.string().max(20_000),
      final: z.boolean().default(true),
      kind: z.enum(['answer', 'follow_up']).default('answer'),
      language: z.enum(['en', 'hi', 'te']).default('en'),
      asrConfidence: z.number().min(0).max(1).nullable().default(null),
    })
    .passthrough(),
  'answer.completed': z.object({ questionId: qid }).passthrough(),
  'followup.asked': z.object({ questionId: qid }).passthrough(),
  'connection.dropped': z.object({ reason: z.enum(['network', 'device_off', 'platform', 'vendor']).default('network') }).passthrough(),
  'connection.restored': z.object({}).passthrough(),
  'interviewer.silent': z.object({ seconds: z.number().min(0).max(3600) }).passthrough(),
  'candidate.stop_requested': z.object({}).passthrough(),
  'interview.ended': z.object({ reason: z.enum(['completed', 'candidate_hangup', 'platform']).default('completed') }).passthrough(),
  'contact.attempt_result': z.object({ attemptNo: z.number().int().min(1), outcome: z.enum(['answered', 'voicemail', 'no_answer']) }).passthrough(),
  'candidate.do_not_contact': z.object({}).passthrough(),
}

export function parsePayload<T = Record<string, unknown>>(type: EventType, payload: unknown): T {
  return payloadSchemas[type].parse(payload) as T
}
