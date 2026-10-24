import type { AppContext, Principal } from '../app/context.ts'
import { AppError, conflict, notFound } from '../app/errors.ts'
import { requireInterviewAccess } from '../auth/devAuth.ts'
import { isDuplicateKeyError, withTransaction } from '../db/collections.ts'
import type { AnswerDoc } from '../db/types.ts'
import { newId, normalizeText, sha256 } from '../domain/ids.ts'
import { audit } from './audit.ts'
import { loadInterview } from './interviews.ts'

const hide = { projection: { _id: 0 } } as const

export interface SubmitAnswerInput {
  answerId: string
  questionId: string
  idempotencyKey: string
  transcript: string
  language: AnswerDoc['language']
  source: AnswerDoc['source']
  asrConfidence: number | null
}

export type SubmitAnswerResult = { outcome: 'persisted' | 'duplicate'; answer: AnswerDoc }

/** Compare a retry with the stored answer. Same id + key + question + content ⇒ duplicate; anything else ⇒ conflict. */
function resolveRetry(existing: AnswerDoc, input: SubmitAnswerInput, contentHash: string): SubmitAnswerResult {
  const same =
    existing.answerId === input.answerId &&
    existing.idempotencyKey === input.idempotencyKey &&
    existing.questionId === input.questionId &&
    existing.contentHash === contentHash
  if (same) return { outcome: 'duplicate', answer: existing }
  // The original answer is preserved; the retry is reported, never silently applied.
  throw conflict('A different answer was already saved for this question or idempotency key. The original answer is kept.', {
    existingAnswerId: existing.answerId,
    persistedAt: existing.persistedAt.toISOString(),
  })
}

async function findExisting(ctx: AppContext, tenantId: string, interviewId: string, input: SubmitAnswerInput) {
  return ctx.cols.answers.findOne(
    { tenantId, $or: [{ idempotencyKey: input.idempotencyKey }, { answerId: input.answerId }, { interviewId, questionId: input.questionId }] },
    hide,
  )
}

/**
 * Persist an answer BEFORE acknowledging it. In one transaction: insert the
 * answer, advance the interview (conditional on it still awaiting this
 * question), enqueue evaluation via the outbox, and audit. If anything fails
 * the caller receives an error and nothing claims the answer was saved.
 */
export async function submitAnswer(ctx: AppContext, p: Principal, correlationId: string, interviewId: string, input: SubmitAnswerInput): Promise<SubmitAnswerResult> {
  requireInterviewAccess(p, interviewId)
  const receivedAt = ctx.now()
  const contentHash = sha256(normalizeText(input.transcript))
  const interview = await loadInterview(ctx, p.tenantId, interviewId)

  const prior = await findExisting(ctx, p.tenantId, interviewId, input)
  if (prior) return resolveRetry(prior, input, contentHash)

  if (interview.status !== 'in_progress') throw conflict(`Answers cannot be saved while the interview is ${interview.status}`, { status: interview.status })
  const question = await ctx.cols.questions.findOne({ tenantId: p.tenantId, interviewId, questionId: input.questionId }, hide)
  if (!question) throw notFound('Question')
  if (interview.currentQuestionId !== question.questionId || interview.currentStage !== 'awaiting_answer') {
    throw conflict('This question is not the one currently awaiting an answer', { currentQuestionId: interview.currentQuestionId })
  }

  let answer: AnswerDoc | null = null
  try {
    answer = await withTransaction(ctx.database.client, async (session) => {
      const persistedAt = ctx.now()
      const doc: AnswerDoc = {
        answerId: input.answerId,
        tenantId: p.tenantId,
        interviewId,
        questionId: question.questionId,
        sequenceNumber: question.sequenceNumber,
        transcript: input.transcript,
        contentHash,
        language: input.language,
        source: input.source,
        asrConfidence: input.asrConfidence,
        answerStatus: 'persisted',
        processingStatus: 'pending',
        idempotencyKey: input.idempotencyKey,
        receivedAt,
        persistedAt,
        createdAt: persistedAt,
        updatedAt: persistedAt,
      }
      await ctx.cols.answers.insertOne({ ...doc }, { session })
      const res = await ctx.cols.interviews.updateOne(
        { tenantId: p.tenantId, interviewId, status: 'in_progress', currentQuestionId: question.questionId, currentStage: 'awaiting_answer' },
        { $set: { currentStage: 'awaiting_question', updatedAt: persistedAt }, $inc: { answerCount: 1, stateVersion: 1 } },
        { session },
      )
      if (res.matchedCount !== 1) throw conflict('The interview changed while saving; reload and retry')
      await ctx.cols.outbox.insertOne(
        {
          eventId: newId('evt'),
          tenantId: p.tenantId,
          aggregateType: 'answer',
          aggregateId: doc.answerId,
          eventType: 'answer.persisted',
          payload: { answerId: doc.answerId, interviewId },
          status: 'pending',
          attempts: 0,
          lockedUntil: null,
          lastError: null,
          createdAt: persistedAt,
          processedAt: null,
        },
        { session },
      )
      await audit(
        ctx,
        p,
        correlationId,
        { action: 'answer.persisted', resourceType: 'answer', resourceId: doc.answerId, interviewId, metadata: { questionId: doc.questionId, sequenceNumber: doc.sequenceNumber, source: doc.source } },
        session,
      )
      return doc
    })
  } catch (err) {
    if (isDuplicateKeyError(err) || (err instanceof AppError && err.status === 409)) {
      // A concurrent request with the same key/question committed first.
      const winner = await findExisting(ctx, p.tenantId, interviewId, input)
      if (winner) return resolveRetry(winner, input, contentHash)
    }
    throw err
  }
  return { outcome: 'persisted', answer: answer! }
}

export async function listAnswers(ctx: AppContext, p: Principal, interviewId: string) {
  requireInterviewAccess(p, interviewId, ['admin', 'recruiter', 'reviewer'])
  await loadInterview(ctx, p.tenantId, interviewId)
  return ctx.cols.answers.find({ tenantId: p.tenantId, interviewId }, hide).sort({ sequenceNumber: 1 }).toArray()
}
