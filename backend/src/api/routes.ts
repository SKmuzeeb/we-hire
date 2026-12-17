import { randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import type { AppContext, Principal } from '../app/context.ts'
import { AppError, notFound } from '../app/errors.ts'
import { requireUser } from '../auth/auth.ts'
import { checkDatabase } from '../db/setup.ts'
import { interviewerTurn, nextTurn, transcribe } from '../services/ai.ts'
import { changePassword, inviteTeammate, listTeam, logoutEverywhere, resendTeamInvite, updateTeammate } from '../services/accounts.ts'
import { listAudit } from '../services/audit.ts'
import { createJobDescription, getJobDescription, listJobDescriptions } from '../services/catalog.ts'
import { deleteResume, draftJobDescription, listResumes, MAX_RESUME_BYTES, screenResume, uploadResume } from '../services/resumes.ts'
import { interviewCost, tenantCosts } from '../services/costs.ts'
import { dashboard } from '../services/dashboard.ts'
import { getReport, listReports, rescoreInterview } from '../services/evaluation.ts'
import { decide, getInboxItem, listInbox } from '../services/inbox.ts'
import { candidateSession, createInterview, draftQuestions, interviewDetail, issueCandidateLink, listInterviews, markPlatformFailure, updateInterviewQuestions } from '../services/interviews.ts'
import { checkInvariants } from '../services/invariants.ts'
import { listInvites, queueInvite } from '../services/invites.ts'
import { isOutageOpen } from '../services/outage.ts'
import { ingestEvents } from '../services/pipeline.ts'
import { decideFollowUp } from '../services/followUpGraph.ts'
import { readSnapshot, recordIntegrity, storeSnapshot } from '../services/integrity.ts'
import { regeneratePersonality } from '../services/personality.ts'
import { codingAvailability, finishCodingRound, getCodingResult, getCodingRound, runCodingAttempt, startCodingRound, submitCodingAttempt, updateCodingTests } from '../services/coding.ts'
import { LANGUAGES } from '../services/codeRunner.ts'
import { getCustomPlan, grantCredits, setCustomPlan, platformCompanyInterviews, platformOverview, recordPayment } from '../services/platform.ts'
import { approvePurchase, confirmCashfreePayment, confirmRazorpayPayment, createPurchase, getBilling, listPurchasesForReview, rejectPurchase, submitPayment } from '../services/billing.ts'
import { heartbeat } from '../services/presence.ts'
import { confirmVerification, startVerification } from '../services/verification.ts'
import {
  createProspect,
  deletePractice,
  deleteProspect,
  draftProposal,
  endCall,
  getCall,
  getPractice,
  getProspect,
  listPractice,
  listProspects,
  practiceReply,
  redoFeedback,
  rehearsalReply,
  salesStatus,
  scorePractice,
  sendProposal,
  startPhoneCall,
  startPractice,
  startRehearsal,
  updateProspect,
} from '../services/sales.ts'
import { loadScenarios } from '../simulator/catalog.ts'
import { runScenario } from '../simulator/runner.ts'
import { StubProvider } from '../llm/StubProvider.ts'
import {
  changePasswordBody,
  createInterviewBody,
  draftQuestionsBody,
  questionListBody,
  codingTestCasesBody,
  createJobDescriptionBody,
  draftJobDescriptionBody,
  screenResumeBody,
  uploadResumeQuery,
  decisionBody,
  eventsBody,
  idempotencyKeyHeader,
  idSchema,
  parse,
  platformFailureBody,
  purchaseBody,
  razorpayConfirmBody,
  rejectPurchaseBody,
  submitPaymentBody,
  teamInviteBody,
  teamUpdateBody,
  turnBody,
} from './validation.ts'

const principal = (req: FastifyRequest): Principal => req.principal!
const param = (req: FastifyRequest, name: string) => parse(idSchema, (req.params as Record<string, unknown>)[name], `path parameter "${name}"`)
const candidateOnly = (p: Principal) => {
  if (p.kind !== 'candidate') throw new AppError(403, 'forbidden', 'Candidate token required')
  return p
}

export function registerRoutes(app: FastifyInstance, ctx: AppContext) {
  /** "Who am I?" — the token was already checked by the preHandler; this adds name, email and company name for the UI. */
  app.get('/me', async (req) => {
    const p = principal(req)
    if (p.kind !== 'user') return p
    const [user, tenant] = await Promise.all([
      ctx.cols.users.findOne({ userId: p.userId }, { projection: { _id: 0, displayName: 1, email: 1, role: 1 } }),
      ctx.cols.tenants.findOne({ tenantId: p.tenantId }, { projection: { _id: 0, name: 1, credits: 1 } }),
    ])
    return { ...p, displayName: user?.displayName, email: user?.email, tenantName: tenant?.name, credits: tenant?.credits ?? 0, creditsRequired: ctx.config.CREDITS_REQUIRED }
  })

  // ---- Own account
  app.post('/auth/change-password', async (req) => changePassword(ctx, principal(req), req.correlationId, parse(changePasswordBody, req.body)))
  app.post('/auth/logout-everywhere', async (req) => logoutEverywhere(ctx, principal(req), req.correlationId))

  // ---- Team (the company's staff accounts; only admins change them)
  app.get('/team', async (req) => listTeam(ctx, principal(req)))
  app.post('/team', async (req, reply) => reply.status(201).send(await inviteTeammate(ctx, principal(req), req.correlationId, parse(teamInviteBody, req.body))))
  app.post('/team/:id/resend-invite', async (req) => resendTeamInvite(ctx, principal(req), param(req, 'id')))
  app.patch('/team/:id', async (req) => updateTeammate(ctx, principal(req), req.correlationId, param(req, 'id'), parse(teamUpdateBody, req.body)))

  // ---- Product admin (cross-company, aggregate only)
  app.get('/platform/overview', async (req) => platformOverview(ctx, principal(req), req.correlationId))
  app.get('/platform/companies/:id/interviews', async (req) => {
    const q = parse(
      z.object({ status: z.enum(['scheduled', 'in_progress', 'paused', 'interrupted', 'completed', 'withdrawn', 'expired', 'platform_failed', 'decided']).optional(), page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(25) }).strict(),
      req.query,
    )
    return platformCompanyInterviews(ctx, principal(req), req.correlationId, param(req, 'id'), q)
  })
  app.post('/platform/companies/:id/payments', async (req, reply) => {
    const key = parse(idempotencyKeyHeader, req.headers['idempotency-key'], 'Idempotency-Key header')
    const body = parse(z.object({ amount: z.number().positive().max(10_000_000), reference: z.string().trim().min(1).max(200), receivedAt: z.string().datetime().optional() }).strict(), req.body)
    const r = await recordPayment(ctx, principal(req), req.correlationId, param(req, 'id'), key, body)
    return reply.status(r.replayed ? 200 : 201).send(r)
  })
  app.get('/platform/companies/:id/custom-plan', async (req) => getCustomPlan(ctx, principal(req), param(req, 'id')))
  app.put('/platform/companies/:id/custom-plan', async (req) => {
    const body = parse(
      z.object({
        customPlan: z
          .object({
            interviews: z.number().int().min(1).max(10_000),
            amount: z.number().int().min(1).max(10_000_000),
            includeCodingRound: z.boolean().default(true),
            codingQuestionLimit: z.number().int().min(1).max(3).nullable().default(null),
            questionLimit: z.number().int().min(1).max(30).nullable().default(null),
            includeResumeAts: z.boolean().default(true),
          })
          .strict()
          .nullable(),
      }).strict(),
      req.body,
    )
    return setCustomPlan(ctx, principal(req), req.correlationId, param(req, 'id'), body.customPlan)
  })
  app.post('/platform/companies/:id/credits', async (req, reply) => {
    const key = parse(idempotencyKeyHeader, req.headers['idempotency-key'], 'Idempotency-Key header')
    const body = parse(z.object({ credits: z.number().int().min(1).max(500), note: z.string().trim().min(3).max(200) }).strict(), req.body)
    const r = await grantCredits(ctx, principal(req), req.correlationId, param(req, 'id'), key, body)
    return reply.status(r.replayed ? 200 : 201).send(r)
  })

  // ---- B2B sales room (product admin): companies to sell to, AI calls, proposals, pitch practice
  const prospectFields = {
    company: z.string().trim().min(1).max(120),
    contactName: z.string().trim().max(120).nullable().optional(),
    phone: z.string().trim().min(6).max(24),
    email: z.string().trim().email().max(200).nullable().optional().or(z.literal('')),
    brief: z.string().trim().min(10).max(3000),
    region: z.enum(['india', 'global']),
    consent: z.boolean(),
  }
  const text = (max: number) => z.object({ text: z.string().trim().min(1).max(max) }).strict()
  app.get('/sales/status', async (req) => salesStatus(ctx, principal(req)))
  app.get('/sales/prospects', async (req) => listProspects(ctx, principal(req)))
  app.post('/sales/prospects', async (req, reply) => reply.status(201).send(await createProspect(ctx, principal(req), req.correlationId, parse(z.object(prospectFields).strict(), req.body))))
  app.get('/sales/prospects/:id', async (req) => getProspect(ctx, principal(req), param(req, 'id')))
  app.patch('/sales/prospects/:id', async (req) => {
    const body = parse(z.object({ ...prospectFields, stage: z.enum(['new', 'contacted', 'interested', 'proposal_sent', 'won', 'lost']), doNotCall: z.boolean() }).partial().strict(), req.body)
    return updateProspect(ctx, principal(req), req.correlationId, param(req, 'id'), body)
  })
  app.delete('/sales/prospects/:id', async (req) => deleteProspect(ctx, principal(req), req.correlationId, param(req, 'id')))
  app.post('/sales/prospects/:id/call', async (req, reply) => reply.status(201).send(await startPhoneCall(ctx, principal(req), req.correlationId, param(req, 'id'))))
  app.post('/sales/prospects/:id/rehearse', async (req, reply) => reply.status(201).send(await startRehearsal(ctx, principal(req), param(req, 'id'))))
  app.post('/sales/prospects/:id/proposal/draft', async (req) => draftProposal(ctx, principal(req), param(req, 'id'), parse(z.object({ previous: z.array(z.string().max(200)).max(10).default([]) }).strict(), req.body ?? {}).previous))
  app.post('/sales/prospects/:id/proposal/send', async (req) =>
    sendProposal(ctx, principal(req), req.correlationId, param(req, 'id'), parse(z.object({ to: z.string().trim().email().max(200), subject: z.string().trim().min(3).max(150), body: z.string().trim().min(20).max(8000) }).strict(), req.body)),
  )
  app.get('/sales/calls/:id', async (req) => getCall(ctx, principal(req), param(req, 'id')))
  app.post('/sales/calls/:id/reply', async (req) => rehearsalReply(ctx, principal(req), param(req, 'id'), parse(text(1000), req.body).text))
  app.post('/sales/calls/:id/end', async (req) => endCall(ctx, principal(req), param(req, 'id')))
  app.post('/sales/calls/:id/feedback', async (req) => redoFeedback(ctx, principal(req), param(req, 'id')))
  app.get('/sales/practice', async (req) => listPractice(ctx, principal(req)))
  app.post('/sales/practice', async (req, reply) => reply.status(201).send(await startPractice(ctx, principal(req), parse(z.object({ title: z.string().trim().min(1).max(120), scenario: z.string().trim().min(20).max(3000) }).strict(), req.body))))
  app.get('/sales/practice/:id', async (req) => getPractice(ctx, principal(req), param(req, 'id')))
  app.post('/sales/practice/:id/reply', async (req) => practiceReply(ctx, principal(req), param(req, 'id'), parse(text(1500), req.body).text))
  app.post('/sales/practice/:id/score', async (req) => scorePractice(ctx, principal(req), param(req, 'id')))
  app.delete('/sales/practice/:id', async (req) => deletePractice(ctx, principal(req), param(req, 'id')))

  // ---- Plans & billing (prepaid interview credits, paid over UPI)
  app.get('/billing', async (req) => getBilling(ctx, principal(req)))
  app.post('/billing/purchases', async (req, reply) => {
    const body = parse(purchaseBody, req.body)
    return reply.status(201).send(await createPurchase(ctx, principal(req), req.correlationId, body.planId, body.phone))
  })
  app.post('/billing/purchases/:id/submit', async (req) => submitPayment(ctx, principal(req), req.correlationId, param(req, 'id'), parse(submitPaymentBody, req.body).utr))
  app.post('/billing/purchases/:id/razorpay', async (req) => {
    const b = parse(razorpayConfirmBody, req.body)
    return confirmRazorpayPayment(ctx, principal(req), req.correlationId, param(req, 'id'), { paymentId: b.razorpay_payment_id, signature: b.razorpay_signature })
  })
  app.post('/billing/purchases/:id/cashfree', async (req) => confirmCashfreePayment(ctx, principal(req), req.correlationId, param(req, 'id')))
  app.get('/platform/purchases', async (req) => listPurchasesForReview(ctx, principal(req)))
  app.post('/platform/purchases/:id/approve', async (req) => approvePurchase(ctx, principal(req), req.correlationId, param(req, 'id')))
  app.post('/platform/purchases/:id/reject', async (req) => rejectPurchase(ctx, principal(req), req.correlationId, param(req, 'id'), parse(rejectPurchaseBody, req.body).reason))

  // ---- Job descriptions
  app.get('/job-descriptions', async (req) => listJobDescriptions(ctx, principal(req)))
  app.post('/job-descriptions', async (req, reply) => reply.status(201).send(await createJobDescription(ctx, principal(req), req.correlationId, parse(createJobDescriptionBody, req.body))))
  app.get('/job-descriptions/:id', async (req) => getJobDescription(ctx, principal(req), param(req, 'id')))
  // Generate questions to review before scheduling (nothing is scheduled, no credit is used).
  app.post('/job-descriptions/:id/questions/draft', async (req) => draftQuestions(ctx, principal(req), param(req, 'id'), parse(draftQuestionsBody, req.body)))
  app.post('/job-descriptions/draft', async (req) => draftJobDescription(ctx, principal(req), parse(draftJobDescriptionBody, req.body)))

  // ---- Resume screening (ATS checks; ranking against a job description)
  app.get('/resumes', async (req) => listResumes(ctx, principal(req), parse(z.object({ jobDescriptionId: idSchema.optional() }).strict(), req.query, 'query').jobDescriptionId))
  app.post('/resumes', { bodyLimit: MAX_RESUME_BYTES + 512 * 1024 }, async (req, reply) => {
    const q = parse(uploadResumeQuery, req.query, 'query')
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw new AppError(400, 'bad_request', 'Expected a PDF file (Content-Type: application/pdf)')
    const r = await uploadResume(ctx, principal(req), req.correlationId, { bytes: req.body, fileName: q.fileName, jobDescriptionId: q.jobDescriptionId })
    return reply.status(r.duplicate ? 200 : 201).send(r)
  })
  app.post('/resumes/:id/screen', async (req) => {
    const b = parse(screenResumeBody, req.body)
    return screenResume(ctx, principal(req), req.correlationId, param(req, 'id'), b.jobDescriptionId, b.refresh)
  })
  app.delete('/resumes/:id', async (req) => deleteResume(ctx, principal(req), req.correlationId, param(req, 'id')))

  // ---- Interviews (recruiter side)
  app.post('/interviews', async (req, reply) => {
    const { sendInvite, ...input } = parse(createInterviewBody, req.body)
    const p = principal(req)
    const r = await createInterview(ctx, p, req.correlationId, input)
    const emails = sendInvite ? await queueInvite(ctx, p, req.correlationId, r.interview.interviewId, { resend: false }) : []
    return reply.status(201).send({ interview: r.interview, candidateLink: r.candidateLink.url, invite: emails[0] ?? null, emailProvider: ctx.email.provider })
  })
  app.post('/interviews/:id/invite', async (req) => {
    const emails = await queueInvite(ctx, principal(req), req.correlationId, param(req, 'id'), { resend: true })
    return { invite: emails[0] ?? null, emails, emailProvider: ctx.email.provider }
  })
  app.get('/interviews/:id/emails', async (req) => ({ emails: await listInvites(ctx, principal(req), param(req, 'id')), emailProvider: ctx.email.provider }))
  app.get('/interviews', async (req) => {
    const q = parse(
      z.object({ status: z.enum(['scheduled', 'in_progress', 'paused', 'interrupted', 'completed', 'withdrawn', 'expired', 'platform_failed', 'decided']).optional(), q: z.string().max(100).optional(), jobDescriptionId: idSchema.optional(), page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(20) }).strict(),
      req.query,
      'query',
    )
    return listInterviews(ctx, principal(req), { status: q.status, search: q.q, jobDescriptionId: q.jobDescriptionId, page: q.page, pageSize: q.pageSize })
  })
  app.get('/interviews/:id', async (req) => interviewDetail(ctx, principal(req), param(req, 'id')))
  // Edit, delete, add or reorder the questions, until the candidate starts.
  app.put('/interviews/:id/questions', async (req) => updateInterviewQuestions(ctx, principal(req), req.correlationId, param(req, 'id'), parse(questionListBody, req.body).questions))
  app.post('/interviews/:id/candidate-link', async (req) => ({ url: (await issueCandidateLink(ctx, principal(req), param(req, 'id'))).url }))
  app.post('/interviews/:id/platform-failure', async (req) => markPlatformFailure(ctx, principal(req), req.correlationId, param(req, 'id'), parse(platformFailureBody, req.body).reason))
  // Coding round: whether it can be offered (code runner set up), and the result for the recruiter.
  app.get('/coding/availability', async () => codingAvailability(ctx))
  app.get('/interviews/:id/coding', async (req) => ({ coding: await getCodingResult(ctx, principal(req), param(req, 'id')) }))
  app.put('/interviews/:id/coding/tests', async (req) => updateCodingTests(ctx, principal(req), req.correlationId, param(req, 'id'), parse(codingTestCasesBody, req.body)))
  app.get('/interviews/:id/cost', async (req) => {
    const p = principal(req)
    requireUser(p, ['admin', 'recruiter', 'reviewer'])
    if (!(await ctx.cols.interviews.findOne({ tenantId: p.tenantId, interviewId: param(req, 'id') }))) throw notFound('Interview')
    return interviewCost(ctx, p.tenantId, param(req, 'id'))
  })

  // ---- Events (vendor webhooks, simulator, candidate client). Store first, apply after.
  app.post('/events', async (req, reply) => {
    const p = principal(req)
    if (p.kind === 'user') requireUser(p, ['admin'])
    const body = parse(eventsBody, req.body)
    const raw = 'events' in body && Array.isArray(body.events) ? body.events : [body]
    const results = await ingestEvents(ctx, p, raw, { applyInline: true })
    return reply.status(202).send({ results })
  })

  // ---- Candidate
  // Email verification: the only candidate routes open before the emailed code is entered.
  app.post('/candidate/verify/start', async (req) => startVerification(ctx, candidateOnly(principal(req)), req.correlationId))
  app.post('/candidate/verify/confirm', async (req) =>
    confirmVerification(ctx, candidateOnly(principal(req)), req.correlationId, parse(z.object({ code: z.string().regex(/^\d{6}$/, 'must be the 6-digit code') }).strict(), req.body).code),
  )
  // G5: "I'm still here" from the open interview room, every ~15 s.
  app.post('/candidate/heartbeat', async (req) => heartbeat(ctx, candidateOnly(principal(req))))
  app.get('/candidate/session', async (req) => {
    const p = candidateOnly(principal(req))
    return candidateSession(ctx, p, p.interviewId)
  })
  app.post('/candidate/turn', async (req) => {
    const p = candidateOnly(principal(req))
    return interviewerTurn(ctx, p, p.interviewId, parse(turnBody, req.body))
  })
  // Live follow-up (LangGraph): called after an answer is saved and before it is completed.
  app.post('/candidate/followup', async (req) => {
    const p = candidateOnly(principal(req))
    const body = parse(z.object({ questionId: z.string().min(1).max(128), language: z.enum(['en', 'hi', 'te']).default('en') }).strict(), req.body)
    const d = await decideFollowUp(ctx, p, p.interviewId, body)
    // No follow-up: the next question's line comes back in the same response (one request fewer per answer).
    return d.ask ? d : { ...d, next: await nextTurn(ctx, p, p.interviewId, body.questionId, body.language) }
  })
  // Integrity signals from the room; `snapshot: true` asks the room to upload one camera frame.
  app.post('/candidate/integrity', async (req, reply) => {
    const p = candidateOnly(principal(req))
    const body = parse(
      z
        .object({
          kind: z.enum(['tab_hidden', 'window_blur', 'fullscreen_exited', 'answer_pasted', 'device_lost', 'permission_revoked', 'phone_detected', 'multiple_people', 'candidate_absent']),
          questionId: z.string().min(1).max(128).nullable().optional(),
          awayMs: z.number().int().min(0).max(24 * 3600 * 1000).nullable().optional(),
          chars: z.number().int().min(0).max(1_000_000).nullable().optional(),
          detail: z.string().max(300).nullable().optional(),
          occurredAt: z.string().datetime().optional(),
        })
        .strict(),
      req.body,
    )
    return reply.status(201).send(await recordIntegrity(ctx, p, p.interviewId, body))
  })
  app.put('/candidate/integrity/:id/snapshot', { bodyLimit: 512 * 1024 }, async (req, reply) => {
    const p = candidateOnly(principal(req))
    if (!Buffer.isBuffer(req.body)) throw new AppError(400, 'bad_request', 'Expected an image/jpeg, image/png or image/webp body')
    return reply.status(201).send(await storeSnapshot(ctx, p, p.interviewId, param(req, 'id'), req.body, String(req.headers['content-type']).split(';')[0]!))
  })
  // ---- Round 2: technical coding round (candidate)
  const codeBody = z.object({ language: z.enum(LANGUAGES), code: z.string().min(1).max(50_000) }).strict()
  app.get('/candidate/coding', async (req) => {
    const p = candidateOnly(principal(req))
    return getCodingRound(ctx, p, p.interviewId)
  })
  app.post('/candidate/coding/start', async (req) => {
    const p = candidateOnly(principal(req))
    return startCodingRound(ctx, p, p.interviewId)
  })
  app.post('/candidate/coding/:questionId/run', async (req) => {
    const p = candidateOnly(principal(req))
    const body = parse(codeBody.extend({ customInput: z.string().max(20_000).nullable().optional() }).strict(), req.body)
    return runCodingAttempt(ctx, p, p.interviewId, param(req, 'questionId'), body)
  })
  app.post('/candidate/coding/:questionId/submit', async (req) => {
    const p = candidateOnly(principal(req))
    return submitCodingAttempt(ctx, p, p.interviewId, param(req, 'questionId'), parse(codeBody, req.body))
  })
  app.post('/candidate/coding/finish', async (req) => {
    const p = candidateOnly(principal(req))
    return finishCodingRound(ctx, p, p.interviewId)
  })
  app.post('/candidate/transcribe', { bodyLimit: 10 * 1024 * 1024 }, async (req) => {
    const p = candidateOnly(principal(req))
    const { language } = parse(z.object({ language: z.enum(['en', 'hi', 'te']).default('en') }).strict(), req.query, 'query')
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw new AppError(400, 'bad_request', 'Expected a non-empty audio/* body')
    return transcribe(ctx, p, p.interviewId, req.body, String(req.headers['content-type'] ?? 'audio/webm').split(';')[0]!, language)
  })

  // ---- Reports
  app.get('/reports', async (req) => listReports(ctx, principal(req)))
  app.get('/reports/:id', async (req) => getReport(ctx, principal(req), param(req, 'id')))
  app.post('/reports/:id/personality', async (req) => regeneratePersonality(ctx, principal(req), param(req, 'id')))
  app.get('/reports/:id/snapshots/:snapshotId', async (req, reply) => {
    const snap = await readSnapshot(ctx, principal(req), param(req, 'id'), param(req, 'snapshotId'))
    return reply.type(snap.contentType).header('cache-control', 'private, max-age=300').send(snap.data)
  })
  app.post('/reports/:id/rescore', async (req) => {
    const { mode } = parse(z.object({ mode: z.enum(['cached', 'replay']).default('cached') }).strict(), req.query, 'query')
    return rescoreInterview(ctx, principal(req), param(req, 'id'), { bypassCache: mode === 'replay' })
  })

  // ---- Inbox (human decisions)
  app.get('/inbox', async (req) => {
    const q = parse(z.object({ status: z.enum(['pending', 'resolved']).optional(), kind: z.enum(['report_review', 'withdrawal', 'expiry', 'continuation_limit']).optional() }).strict(), req.query, 'query')
    return listInbox(ctx, principal(req), q)
  })
  app.get('/inbox/:id', async (req) => getInboxItem(ctx, principal(req), param(req, 'id')))
  app.post('/inbox/:id/decision', async (req, reply) => {
    const key = parse(idempotencyKeyHeader, req.headers['idempotency-key'], 'Idempotency-Key header')
    const r = await decide(ctx, principal(req), req.correlationId, param(req, 'id'), key, parse(decisionBody, req.body))
    if (r.replayed) reply.header('Idempotent-Replayed', 'true')
    if (r.httpStatus === 409) return reply.status(409).type('application/problem+json').send({ type: 'https://vivaxai.dev/problems/already_resolved', title: 'This Inbox item was already resolved', status: 409, ...r.body })
    return reply.status(200).send(r.body)
  })

  // ---- Reliability, costs, dashboard, audit
  app.get('/dashboard', async (req) => dashboard(ctx, principal(req)))
  app.get('/costs', async (req) => {
    const p = principal(req)
    requireUser(p, ['admin', 'recruiter', 'reviewer'])
    return tenantCosts(ctx, p.tenantId)
  })
  app.get('/reliability/events', async (req) => {
    const p = principal(req)
    requireUser(p, ['admin', 'recruiter', 'reviewer'])
    const q = parse(
      z.object({ interviewId: idSchema.optional(), type: z.string().regex(/^[a-z_.]{1,40}$/).optional(), status: z.enum(['pending', 'applied', 'buffered', 'late_ignored', 'rejected']).optional(), limit: z.coerce.number().int().min(1).max(500).default(200) }).strict(),
      req.query,
      'query',
    )
    return ctx.cols.events
      .find({ tenantId: p.tenantId, ...(q.interviewId ? { interviewId: q.interviewId } : {}), ...(q.type ? { type: q.type } : {}), ...(q.status ? { applyStatus: q.status } : {}) }, { projection: { _id: 0, payloadHash: 0 } })
      .sort({ receivedAt: -1 })
      .limit(q.limit)
      .toArray()
  })
  app.get('/reliability/jobs', async (req) => {
    const p = principal(req)
    requireUser(p, ['admin', 'reviewer'])
    const [jobs, effects, outage] = await Promise.all([
      ctx.cols.jobs.find({ tenantId: p.tenantId }, { projection: { _id: 0 } }).sort({ createdAt: -1 }).limit(200).toArray(),
      ctx.cols.sideEffects.find({ tenantId: p.tenantId }, { projection: { _id: 0 } }).sort({ createdAt: -1 }).limit(100).toArray(),
      isOutageOpen(ctx),
    ])
    return { jobs, sideEffects: effects, outageOpen: outage }
  })
  app.get('/admin/invariants', async (req) => {
    const p = principal(req)
    requireUser(p, ['admin'])
    return checkInvariants(ctx, p.tenantId)
  })
  app.get('/admin/schema', async (req) => {
    requireUser(principal(req), ['admin'])
    return checkDatabase(ctx.database.db)
  })
  app.get('/audit-logs', async (req) => {
    const p = principal(req)
    requireUser(p, ['admin', 'reviewer'])
    return listAudit(ctx, p.tenantId, parse(z.object({ interviewId: idSchema.optional(), resourceId: idSchema.optional() }).strict(), req.query, 'query'))
  })

  // ---- Simulation Lab: run brief scenarios against the real pipeline in the caller's tenant.
  app.get('/simulations', async (req) => {
    requireUser(principal(req), ['admin', 'reviewer', 'recruiter'])
    return loadScenarios().map((s) => ({ number: s.number, slug: s.slug, title: s.title, proves: s.proves, description: s.description, interviews: s.interviews.reduce((n, i) => n + i.count, 0), expected: s.expected }))
  })
  app.post('/simulations/:number/run', async (req) => {
    const p = principal(req)
    requireUser(p, ['admin'])
    // Runs write synthetic interviews (and charges) into the caller's company, so production keeps them off.
    if (!ctx.config.SIMULATION_LAB_ENABLED) throw new AppError(403, 'feature_disabled', 'The Simulation Lab is turned off on this deployment. It writes synthetic interviews into your company, so it is meant for test environments (SIMULATION_LAB_ENABLED=true).')
    const n = parse(z.coerce.number().int().min(1).max(99), (req.params as { number: string }).number, 'scenario number')
    const scenario = loadScenarios().find((s) => s.number === n)
    if (!scenario) throw notFound('Scenario')
    // Scenario files assert exact scores from the deterministic scorer (as the automated tests do).
    // Running them on the live model would make results unrepeatable and spend the Groq quota
    // (scenario 17 alone runs 300 interviews), so simulations always use the stub.
    // Its own job lane: the live worker (real clock, live AI) must not run this simulation's timers
    // or scoring, which run on the simulation's virtual clock.
    const lane = `sim:${randomUUID()}`
    try {
      return await runScenario({ ...ctx, llm: new StubProvider(ctx.llm.chatModel, ctx.llm.evalModel), jobLane: lane }, scenario, { tenantId: p.tenantId })
    } finally {
      // Timers still in the future when the run ends belong to the finished simulation.
      await ctx.cols.jobs.updateMany({ lane, status: { $in: ['pending', 'processing'] } }, { $set: { status: 'done', doneAt: ctx.now(), lockedUntil: null, lastError: 'simulation finished' } })
    }
  })
}
