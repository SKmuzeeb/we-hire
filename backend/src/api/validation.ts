import { DateTime } from 'luxon'
import { z } from 'zod'
import { badRequest } from '../app/errors.ts'

export const idSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, 'must be 1–64 characters of letters, digits, _ or -')
const text = (max: number) => z.string().trim().min(1).max(max)

export const createJobDescriptionBody = z
  .object({ title: text(200), description: text(10_000), requiredSkills: z.array(text(80)).min(1).max(30), seniority: z.enum(['junior', 'mid', 'senior', 'staff']) })
  .strict()

export const draftJobDescriptionBody = z
  .object({
    title: text(200),
    seniority: z.enum(['junior', 'mid', 'senior', 'staff']),
    requiredSkills: z.array(text(80)).min(1).max(30),
    /** Drafts already shown for this form, so the next one reads differently. */
    previous: z.array(z.string().max(10_000)).max(10).default([]),
  })
  .strict()

export const uploadResumeQuery = z
  .object({ fileName: z.string().trim().min(1).max(200).default('resume.pdf'), jobDescriptionId: idSchema.optional() })
  .strict()
export const screenResumeBody = z.object({ jobDescriptionId: idSchema, refresh: z.boolean().default(false) }).strict()

/** One question as a recruiter edits it (hand-written questions may have no key points yet). */
export const editedQuestion = z
  .object({
    text: z.string().trim().min(10, 'must be at least 10 characters').max(600),
    competency: z.string().trim().min(1).max(80),
    weight: z.number().int().min(1).max(3),
    answerType: z.enum(['open', 'closed']),
    keyPoints: z.array(z.string().trim().min(2).max(60)).max(5),
  })
  .strict()
export const questionListBody = z.object({ questions: z.array(editedQuestion).min(1, 'add at least one question').max(30) }).strict()
export const codingTestCasesBody = z
  .object({
    questions: z
      .array(
        z
          .object({
            questionId: idSchema,
            tests: z
              .array(
                z
                  .object({
                    input: z.string().max(3_000),
                    expected: z.string().max(3_000),
                    visible: z.boolean(),
                    explanation: z.string().max(500),
                  })
                  .strict(),
              )
              .min(2)
              .max(30),
          })
          .strict(),
      )
      .min(1)
      .max(3),
  })
  .strict()
export const draftQuestionsBody = z.object({ count: z.number().int().min(1).max(20), avoid: z.array(z.string().max(600)).max(30).default([]) }).strict()

export const createInterviewBody = z
  .object({
    candidate: z.object({ name: text(200), email: z.string().trim().email().max(320) }).strict(),
    jobDescriptionId: idSchema,
    channel: z.enum(['voice', 'avatar']).default('voice'),
    timezone: z
      .string()
      .default('Asia/Kolkata')
      .refine((tz) => DateTime.now().setZone(tz).isValid, 'must be a valid IANA timezone, e.g. Asia/Kolkata'),
    plannedDurationMin: z.number().int().min(5).max(120).default(30),
    deadlineHours: z.number().int().min(1).max(720).default(72),
    questionCount: z.number().int().min(1).max(20).default(8),
    /** Questions reviewed and edited before scheduling; when given, nothing is generated. */
    questions: z.array(editedQuestion).min(1).max(30).optional(),
    /** Questions given to other candidates in the same batch: generated questions never repeat them. */
    avoid: z.array(z.string().trim().max(600)).max(400).default([]),
    /** Round 2: a technical coding round after the voice interview (1–3 problems, 1–3 visible tests each). */
    coding: z.object({ questionCount: z.number().int().min(1).max(3), visibleTests: z.number().int().min(1).max(3).default(2) }).strict().nullable().default(null),
    /** Email the candidate their interview link once scheduled. */
    sendInvite: z.boolean().default(true),
  })
  .strict()

export const eventsBody = z.union([z.object({ events: z.array(z.unknown()).min(1).max(500) }).strict(), z.record(z.string(), z.unknown())])

export const decisionBody = z.object({ decision: z.enum(['advance', 'reject', 'hold', 'extend']), reason: text(2000) }).strict()
export const platformFailureBody = z.object({ reason: text(300) }).strict()
export const turnBody = z
  .object({
    kind: z.enum(['greeting', 'present_question', 'acknowledge', 'closing']),
    questionId: idSchema.optional(),
    language: z.enum(['en', 'hi', 'te']).default('en'),
    /** True right after an answer: the interviewer reacts to it and links the next question to it. */
    afterAnswer: z.boolean().default(false),
  })
  .strict()
const email = z.string().trim().email('must be a valid email address').max(320)
const code = z.string().trim().regex(/^\d{6}$/, 'must be the 6-digit code from the email')
// Length/letter/digit rules are checked in auth/passwords.ts so the message is friendly.
const password = z.string().min(1).max(128)
export const registerBody = z.object({ name: text(120), email, password, companyName: text(160) }).strict()
export const loginBody = z.object({ email, password }).strict()
export const googleBody = z.object({ credential: z.string().min(20).max(8000), mode: z.enum(['signin', 'register']), companyName: z.string().trim().max(160).optional() }).strict()
export const emailOnlyBody = z.object({ email }).strict()
export const verifyEmailBody = z.object({ email, code }).strict()
export const resetPasswordBody = z.object({ email, code, password }).strict()
export const changePasswordBody = z.object({ currentPassword: password, newPassword: password }).strict()
const teamRole = z.enum(['admin', 'recruiter', 'reviewer'])
export const teamInviteBody = z.object({ name: text(120), email, role: teamRole }).strict()
export const teamUpdateBody = z
  .object({ role: teamRole.optional(), status: z.enum(['active', 'disabled']).optional() })
  .strict()
  .refine((b) => b.role || b.status, 'send a role or a status')

/** The payer's 10-digit Indian mobile number is required: Cashfree needs a real one (no placeholder). */
export const purchaseBody = z.object({ planId: z.enum(['basic', 'growth', 'scale', 'custom']), phone: z.string().trim().regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit mobile number') }).strict()
/** UPI transaction number (UTR / RRN): 12 digits. */
export const submitPaymentBody = z.object({ utr: z.string().trim().regex(/^\d{12}$/, 'The UPI transaction number has 12 digits') }).strict()
/** Razorpay Checkout success response (ids are alphanumeric with an underscore prefix). */
export const razorpayConfirmBody = z
  .object({ razorpay_payment_id: z.string().regex(/^pay_[A-Za-z0-9]{6,40}$/), razorpay_order_id: z.string().max(60).optional(), razorpay_signature: z.string().regex(/^[a-f0-9]{64}$/) })
  .strict()
export const rejectPurchaseBody = z.object({ reason: text(300) }).strict()
export const idempotencyKeyHeader = z.string().regex(/^[A-Za-z0-9:_-]{8,200}$/, 'Idempotency-Key header must be 8–200 characters of letters, digits, : _ or -')

/** Reject MongoDB operator-looking keys anywhere in a payload (defence in depth on top of strict schemas). */
export function assertNoOperators(value: unknown, path = 'body'): void {
  if (Array.isArray(value)) return value.forEach((v, i) => assertNoOperators(v, `${path}[${i}]`))
  if (value && typeof value === 'object' && !Buffer.isBuffer(value)) {
    for (const [k, v] of Object.entries(value)) {
      if (k.startsWith('$') || k.includes('.')) throw badRequest(`Field names may not start with "$" or contain "." (${path})`)
      assertNoOperators(v, `${path}.${k}`)
    }
  }
}

export function parse<T extends z.ZodType>(schema: T, value: unknown, label = 'body'): z.output<T> {
  const r = schema.safeParse(value)
  if (!r.success) throw badRequest(`Invalid ${label}`, { issues: r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) })
  return r.data
}
