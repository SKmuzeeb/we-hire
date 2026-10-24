import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import type { AppContext, Principal } from '../app/context.ts'
import { requireUser } from '../auth/devAuth.ts'
import { listAnswers, submitAnswer } from '../services/answers.ts'
import { listAudit } from '../services/audit.ts'
import { createCandidate, createJobDescription, getJobDescription } from '../services/catalog.ts'
import { listEvaluations } from '../services/evaluation.ts'
import { completeInterview, createInterview, getInterview, getProgress, interruptInterview, markPlatformFailure, startInterview } from '../services/interviews.ts'
import { generateNextQuestion, listQuestions } from '../services/questions.ts'
import { getReviewItem, listReviewItems, recordDecision } from '../services/review.ts'
import {
  createCandidateBody,
  createInterviewBody,
  createJobDescriptionBody,
  decisionBody,
  idempotencyKeyHeader,
  idSchema,
  parse,
  platformFailureBody,
  submitAnswerBody,
} from './validation.ts'

const principal = (req: FastifyRequest): Principal => req.principal!
const param = (req: FastifyRequest, name: string) => parse(idSchema, (req.params as Record<string, unknown>)[name], `path parameter "${name}"`)

export function registerRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get('/me', async (req) => principal(req))

  // Job descriptions & candidates
  app.post('/job-descriptions', async (req, reply) => {
    const jd = await createJobDescription(ctx, principal(req), req.correlationId, parse(createJobDescriptionBody, req.body))
    return reply.status(201).send(jd)
  })
  app.get('/job-descriptions/:jobDescriptionId', async (req) => getJobDescription(ctx, principal(req), param(req, 'jobDescriptionId')))
  app.post('/candidates', async (req, reply) => {
    const c = await createCandidate(ctx, principal(req), req.correlationId, parse(createCandidateBody, req.body))
    return reply.status(201).send({ candidateId: c.candidateId, createdAt: c.createdAt })
  })

  // Interviews
  app.post('/interviews', async (req, reply) => reply.status(201).send(await createInterview(ctx, principal(req), req.correlationId, parse(createInterviewBody, req.body))))
  app.get('/interviews/:interviewId', async (req) => getInterview(ctx, principal(req), param(req, 'interviewId')))
  app.get('/interviews/:interviewId/progress', async (req) => getProgress(ctx, principal(req), param(req, 'interviewId')))
  app.post('/interviews/:interviewId/start', async (req) => startInterview(ctx, principal(req), req.correlationId, param(req, 'interviewId')))
  app.post('/interviews/:interviewId/interrupt', async (req) => interruptInterview(ctx, principal(req), req.correlationId, param(req, 'interviewId')))
  app.post('/interviews/:interviewId/complete', async (req, reply) => {
    const r = await completeInterview(ctx, principal(req), req.correlationId, param(req, 'interviewId'))
    return reply.status(r.alreadyCompleted ? 200 : 201).send(r)
  })
  app.post('/interviews/:interviewId/platform-failure', async (req) =>
    markPlatformFailure(ctx, principal(req), req.correlationId, param(req, 'interviewId'), parse(platformFailureBody, req.body).reason),
  )

  // Questions & answers
  app.post('/interviews/:interviewId/questions/next', async (req, reply) => {
    const r = await generateNextQuestion(ctx, principal(req), req.correlationId, param(req, 'interviewId'))
    return reply.status(r.done || r.reused ? 200 : 201).send(r)
  })
  app.get('/interviews/:interviewId/questions', async (req) => listQuestions(ctx, principal(req), param(req, 'interviewId')))
  app.post('/interviews/:interviewId/answers', async (req, reply) => {
    const r = await submitAnswer(ctx, principal(req), req.correlationId, param(req, 'interviewId'), parse(submitAnswerBody, req.body))
    // 201 only after the transaction committed; 200 for an identical retry.
    return reply.status(r.outcome === 'persisted' ? 201 : 200).send({ status: r.outcome, answer: { ...r.answer, transcript: undefined } })
  })
  app.get('/interviews/:interviewId/answers', async (req) => listAnswers(ctx, principal(req), param(req, 'interviewId')))
  app.get('/interviews/:interviewId/evaluations', async (req) => listEvaluations(ctx, principal(req), param(req, 'interviewId')))

  // Review inbox (human decisions)
  app.get('/review-inbox', async (req) => {
    const { status } = parse(z.object({ status: z.enum(['pending', 'decided']).optional() }).strict(), req.query, 'query')
    return listReviewItems(ctx, principal(req), status)
  })
  app.get('/review-inbox/:reviewItemId', async (req) => getReviewItem(ctx, principal(req), param(req, 'reviewItemId')))
  app.post('/review-inbox/:reviewItemId/decision', async (req, reply) => {
    const key = parse(idempotencyKeyHeader, req.headers['idempotency-key'], 'Idempotency-Key header')
    const r = await recordDecision(ctx, principal(req), req.correlationId, param(req, 'reviewItemId'), key, parse(decisionBody, req.body))
    if (r.replayed) reply.header('Idempotent-Replayed', 'true')
    if (r.httpStatus === 409) return reply.status(409).type('application/problem+json').send({ type: 'https://exterview.dev/problems/already_decided', title: 'This review item was already decided', status: 409, ...r.body })
    return reply.status(200).send(r.body)
  })

  // Audit
  app.get('/audit-logs', async (req) => {
    const p = principal(req)
    requireUser(p, ['admin', 'reviewer'])
    const q = parse(z.object({ interviewId: idSchema.optional(), resourceId: idSchema.optional() }).strict(), req.query, 'query')
    return listAudit(ctx, p.tenantId, q)
  })
}
