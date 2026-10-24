import { z } from 'zod'
import { badRequest } from '../app/errors.ts'

export const idSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, 'must be 1–64 characters of letters, digits, _ or -')
const text = (max: number) => z.string().trim().min(1).max(max)

export const createJobDescriptionBody = z
  .object({
    title: text(200),
    description: text(10_000),
    requiredSkills: z.array(text(80)).min(1).max(30),
    seniority: z.enum(['junior', 'mid', 'senior', 'staff']),
  })
  .strict()

export const createCandidateBody = z.object({ name: text(200), email: z.string().trim().email().max(320) }).strict()

export const createInterviewBody = z
  .object({ candidateId: idSchema, jobDescriptionId: idSchema, maxQuestions: z.number().int().min(1).max(12).optional() })
  .strict()

export const submitAnswerBody = z
  .object({
    answerId: idSchema,
    questionId: idSchema,
    idempotencyKey: z.string().regex(/^[A-Za-z0-9:_-]{8,200}$/, 'must be 8–200 characters of letters, digits, : _ or -'),
    // Empty transcript is allowed: silence is a labelled non-answer, not an error.
    transcript: z.string().max(20_000),
    language: z.enum(['en', 'hi', 'te']).default('en'),
    source: z.enum(['voice', 'text']).default('text'),
    asrConfidence: z.number().min(0).max(1).nullable().default(null),
  })
  .strict()

export const decisionBody = z.object({ decision: z.enum(['advance', 'hold', 'reject']), reason: text(2000) }).strict()

export const platformFailureBody = z.object({ reason: text(300) }).strict()

export const idempotencyKeyHeader = z.string().regex(/^[A-Za-z0-9:_-]{8,200}$/, 'Idempotency-Key header must be 8–200 characters of letters, digits, : _ or -')

/** Reject MongoDB operator-looking keys anywhere in a payload (defence in depth on top of strict schemas). */
export function assertNoOperators(value: unknown, path = 'body'): void {
  if (Array.isArray(value)) return value.forEach((v, i) => assertNoOperators(v, `${path}[${i}]`))
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (k.startsWith('$') || k.includes('.')) throw badRequest(`Field names may not start with "$" or contain "." (${path})`)
      assertNoOperators(v, `${path}.${k}`)
    }
  }
}

export function parse<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, value: unknown, label = 'body'): T {
  const r = schema.safeParse(value)
  if (!r.success) {
    throw badRequest(`Invalid ${label}`, { issues: r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) })
  }
  return r.data
}
