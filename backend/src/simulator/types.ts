import { z } from 'zod'

/**
 * Scenario file format (scenarios/NN-slug.json). Steps are declarative; the
 * runner turns them into real events with seq numbers and feeds them through
 * the same ingest → apply → jobs pipeline the API uses, on a virtual clock.
 */
const at = z.number().min(0)
const iKey = z.string()

export const stepSchema = z.discriminatedUnion('do', [
  z.object({ do: z.literal('start'), at, i: iKey }),
  z.object({ do: z.literal('ask'), at, i: iKey, q: z.number().int(), audioDone: z.boolean().default(true) }),
  z.object({ do: z.literal('ask_unconfigured'), at, i: iKey, text: z.string() }),
  z.object({
    do: z.literal('say'),
    at,
    i: iKey,
    q: z.number().int(),
    style: z.string(),
    final: z.boolean().default(true),
    kind: z.enum(['answer', 'follow_up']).default('answer'),
    lang: z.enum(['en', 'hi', 'te']).default('en'),
    conf: z.number().nullable().default(null),
    unconfiguredId: z.string().optional(),
  }),
  z.object({ do: z.literal('complete_answer'), at, i: iKey, q: z.number().int() }),
  /** Macro: ask + audio done + say(style) + complete for questions from..to, 10 s apart. */
  z.object({ do: z.literal('answer_all'), at, i: iKey, from: z.number().int(), to: z.number().int(), style: z.string().default('good') }),
  z.object({ do: z.literal('followup'), at, i: iKey, q: z.number().int() }),
  z.object({ do: z.literal('drop'), at, i: iKey, reason: z.enum(['network', 'device_off', 'platform', 'vendor']).default('network') }),
  z.object({ do: z.literal('restore'), at, i: iKey }),
  z.object({ do: z.literal('silent'), at, i: iKey, seconds: z.number() }),
  z.object({ do: z.literal('stop'), at, i: iKey }),
  z.object({ do: z.literal('end'), at, i: iKey, reason: z.enum(['completed', 'candidate_hangup', 'platform']).default('completed') }),
  z.object({ do: z.literal('contact_result'), at, i: iKey, attempt: z.number().int(), outcome: z.enum(['answered', 'voicemail', 'no_answer']), voicemailText: z.string().optional() }),
  z.object({ do: z.literal('do_not_contact'), at, i: iKey }),
  /** Run timers and jobs up to this virtual time. */
  z.object({ do: z.literal('advance'), at }),
  /** Simulated process crash: a job is claimed and abandoned, the context is dropped, a new one takes over. */
  z.object({ do: z.literal('crash'), at }),
  /** Re-score the interview N times through the API service. */
  z.object({ do: z.literal('rescore'), at, i: iKey, times: z.number().int().default(3) }),
  /** Human decisions on an Inbox item, optionally concurrent, optionally replayed after a restart. */
  z.object({
    do: z.literal('decide'),
    at,
    i: iKey,
    kind: z.enum(['report_review', 'withdrawal', 'expiry', 'continuation_limit', 'contact_exhausted']),
    attempts: z.array(z.object({ reviewer: z.string(), key: z.string(), decision: z.enum(['advance', 'reject', 'hold', 'extend']) })),
    concurrent: z.boolean().default(false),
    restartBetween: z.boolean().default(false),
  }),
  /** Cross-tenant access probe (scenario 30). */
  z.object({ do: z.literal('cross_tenant_probe'), at, i: iKey, asUser: z.string() }),
])
export type Step = z.infer<typeof stepSchema>

export const scenarioSchema = z.object({
  number: z.number().int().min(1),
  slug: z.string(),
  title: z.string(),
  proves: z.array(z.string()),
  description: z.string(),
  tenant: z.enum(['tenant_acme', 'tenant_globex']).default('tenant_acme'),
  interviews: z.array(
    z.object({
      key: z.string(),
      channel: z.enum(['phone', 'voice', 'avatar']).default('voice'),
      timezone: z.string().default('Asia/Kolkata'),
      questionSet: z.string().default('backend_core'),
      deadlineHours: z.number().default(72),
      plannedDurationMin: z.number().default(10),
      count: z.number().int().min(1).default(1),
    }),
  ),
  /** Virtual time zero (ISO). Defaults to 2026-10-20T04:00:00Z (09:30 in Asia/Kolkata). */
  startAt: z.string().default('2026-10-20T04:00:00.000Z'),
  faults: z
    .object({
      duplicateEvery: z.number().int().min(1).optional(),
      shuffle: z.boolean().default(false),
      /** Deliver all events in one late batch at the end (delay injection). */
      delayAll: z.boolean().default(false),
      /** Drop (never deliver) these 1-based event indexes for the first interview. */
      dropIndexes: z.array(z.number().int()).default([]),
    })
    .default({}),
  steps: z.array(stepSchema),
  expected: z.record(z.unknown()),
})
export type Scenario = z.infer<typeof scenarioSchema>
