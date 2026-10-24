import type { AppContext, Principal } from '../app/context.ts'
import { AppError, conflict } from '../app/errors.ts'
import { requireInterviewAccess } from '../auth/devAuth.ts'
import { isDuplicateKeyError, withTransaction } from '../db/collections.ts'
import type { QuestionDoc } from '../db/types.ts'
import { newId } from '../domain/ids.ts'
import { StubProvider } from '../llm/StubProvider.ts'
import { QUESTION_PROMPT_VERSION, type GeneratedQuestion, type QuestionContext } from '../llm/types.ts'
import { audit } from './audit.ts'
import { loadInterview } from './interviews.ts'

const hide = { projection: { _id: 0 } } as const
const fallback = new StubProvider()

export type NextQuestionResult = { done: true; question: null } | { done: false; question: QuestionDoc; reused: boolean }

/**
 * Generate and persist the next adaptive question.
 *
 * Idempotent: if the current question is still unanswered it is returned
 * unchanged, so a retried request never generates a second question. The
 * unique (tenantId, interviewId, sequenceNumber) index decides concurrent
 * races. The LLM is called OUTSIDE the transaction; only validated output is
 * persisted, and its competency must belong to the stored interview plan.
 */
export async function generateNextQuestion(ctx: AppContext, p: Principal, correlationId: string, interviewId: string): Promise<NextQuestionResult> {
  requireInterviewAccess(p, interviewId)
  const interview = await loadInterview(ctx, p.tenantId, interviewId)
  if (interview.status !== 'in_progress') throw conflict(`Interview is ${interview.status}`, { status: interview.status })

  if (interview.currentStage === 'awaiting_answer' && interview.currentQuestionId) {
    const existing = await ctx.cols.questions.findOne({ tenantId: p.tenantId, questionId: interview.currentQuestionId }, hide)
    if (existing) return { done: false, question: existing, reused: true }
  }
  const { maxQuestions, competencies } = interview.interviewPlan
  if (interview.questionCount >= maxQuestions) return { done: true, question: null }

  const sequenceNumber = interview.questionCount + 1
  const competency = competencies[(sequenceNumber - 1) % competencies.length]!
  const [jd, prevQuestions, prevAnswers] = await Promise.all([
    ctx.cols.jobDescriptions.findOne({ tenantId: p.tenantId, jobDescriptionId: interview.jobDescriptionId }, hide),
    ctx.cols.questions.find({ tenantId: p.tenantId, interviewId }, hide).sort({ sequenceNumber: 1 }).toArray(),
    ctx.cols.answers.find({ tenantId: p.tenantId, interviewId }, { projection: { _id: 0, questionId: 1, transcript: 1, processingStatus: 1 } }).toArray(),
  ])
  if (!jd) throw conflict('The job description for this interview no longer exists')
  const answerByQ = new Map(prevAnswers.map((a) => [a.questionId, a]))
  const qctx: QuestionContext = {
    jd,
    competency,
    sequenceNumber,
    maxQuestions,
    previous: prevQuestions.map((q) => {
      const a = answerByQ.get(q.questionId)
      return { competency: q.competency, questionText: q.questionText, answerExcerpt: a ? a.transcript.slice(0, 600) : null, nonAnswer: a?.processingStatus === 'non_answer' }
    }),
  }

  let generated: GeneratedQuestion
  let modelId: string
  let generationStatus: QuestionDoc['generationStatus'] = 'generated'
  try {
    const out = await ctx.llm.generateQuestion(qctx)
    if (out.value.competency.trim().toLowerCase() !== competency.toLowerCase()) throw new Error('competency outside plan')
    generated = { ...out.value, competency }
    modelId = out.modelId
  } catch {
    // Model unavailable or off-plan: use a deterministic template and label it as such.
    const out = await fallback.generateQuestion(qctx)
    generated = out.value
    modelId = out.modelId
    generationStatus = 'fallback_template'
  }

  const question: QuestionDoc = {
    questionId: newId('q'),
    tenantId: p.tenantId,
    interviewId,
    sequenceNumber,
    competency,
    questionText: generated.questionText,
    questionPurpose: generated.questionPurpose,
    generationStatus,
    promptVersion: QUESTION_PROMPT_VERSION,
    modelId,
    createdAt: ctx.now(),
  }

  try {
    await withTransaction(ctx.database.client, async (session) => {
      await ctx.cols.questions.insertOne({ ...question }, { session })
      const res = await ctx.cols.interviews.updateOne(
        { tenantId: p.tenantId, interviewId, status: 'in_progress', questionCount: sequenceNumber - 1 },
        { $set: { questionCount: sequenceNumber, currentQuestionId: question.questionId, currentStage: 'awaiting_answer', updatedAt: ctx.now() }, $inc: { stateVersion: 1 } },
        { session },
      )
      if (res.matchedCount !== 1) throw conflict('Interview changed while generating the question')
      await audit(
        ctx,
        p,
        correlationId,
        { action: 'question.generated', resourceType: 'question', resourceId: question.questionId, interviewId, metadata: { sequenceNumber, generationStatus, modelId } },
        session,
      )
    })
  } catch (err) {
    if (!isDuplicateKeyError(err) && !(err instanceof AppError && err.status === 409)) throw err
    // Lost a race to a concurrent request: return the question that won.
    const winner = await ctx.cols.questions.findOne({ tenantId: p.tenantId, interviewId, sequenceNumber }, hide)
    if (winner) return { done: false, question: winner, reused: true }
    throw err
  }
  return { done: false, question, reused: false }
}

export async function listQuestions(ctx: AppContext, p: Principal, interviewId: string) {
  requireInterviewAccess(p, interviewId, ['admin', 'recruiter', 'reviewer'])
  await loadInterview(ctx, p.tenantId, interviewId)
  return ctx.cols.questions.find({ tenantId: p.tenantId, interviewId }, hide).sort({ sequenceNumber: 1 }).toArray()
}
