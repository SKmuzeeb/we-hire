import type { AppContext, Principal } from '../app/context.ts'
import { requireUser } from '../auth/devAuth.ts'
import { isDuplicateKeyError, withTransaction } from '../db/collections.ts'
import type { AnswerClassification, EvaluationDoc, EvidenceDoc, IntegrityFlag } from '../db/types.ts'
import { newId, normalizeText } from '../domain/ids.ts'
import { detectInjection } from '../domain/injection.ts'
import { classifyNonAnswer } from '../domain/nonAnswer.ts'
import { EVAL_PROMPT_VERSION, evaluationOutputSchema, MAX_SCORE, RUBRIC_VERSION, type EvaluationOutput } from '../llm/types.ts'
import { audit } from './audit.ts'
import { loadInterview } from './interviews.ts'

const hide = { projection: { _id: 0 } } as const

/**
 * Locate a model-provided quote in the transcript. Returns its offsets, or
 * {-1,-1} when it matches only after whitespace normalisation, or null when
 * it is not in the answer at all (fabricated evidence).
 */
export function locateQuote(transcript: string, quote: string): { start: number; end: number } | null {
  const exact = transcript.indexOf(quote)
  if (exact >= 0) return { start: exact, end: exact + quote.length }
  const norm = normalizeText(quote)
  const idx = normalizeText(transcript).indexOf(norm)
  return idx >= 0 ? { start: -1, end: -1 } : null
}

/** Validate structured model output, including that every evidence quote exists in the answer. */
export function validateEvaluation(raw: unknown, answerText: string): { ok: true; value: EvaluationOutput } | { ok: false; reason: string } {
  const parsed = evaluationOutputSchema.safeParse(raw)
  if (!parsed.success) return { ok: false, reason: 'schema validation failed' }
  for (const e of parsed.data.evidence) {
    if (!locateQuote(answerText, e.quote)) return { ok: false, reason: 'evidence quote not found verbatim in the answer' }
  }
  return { ok: true, value: parsed.data }
}

export type EvaluateOutcome = 'evaluated' | 'non_answer' | 'needs_human_review' | 'already_processed'

/**
 * Evaluate one persisted answer. Safe to call any number of times for the
 * same message: the final transaction records the message in
 * processed_messages and inserts the evaluation under a unique
 * (answer, rubric, prompt) key, so effects happen exactly once.
 */
export async function evaluateAnswer(ctx: AppContext, msg: { messageId: string; tenantId: string; answerId: string }): Promise<EvaluateOutcome> {
  const { tenantId, answerId, messageId } = msg
  if (await ctx.cols.processedMessages.findOne({ tenantId, messageId })) return 'already_processed'
  const answer = await ctx.cols.answers.findOne({ tenantId, answerId }, hide)
  if (!answer) throw new Error(`answer ${answerId} not found for evaluation`)
  const question = await ctx.cols.questions.findOne({ tenantId, questionId: answer.questionId }, hide)
  if (!question) throw new Error(`question ${answer.questionId} not found for evaluation`)

  const evaluationId = newId('eval')
  const now = ctx.now()
  const evidence: EvidenceDoc[] = []
  const flags: IntegrityFlag[] = []
  let classification: AnswerClassification
  let score: number | null = null
  let reasoning: string
  let confidence: number | null = null
  let status: EvaluationDoc['status']
  let modelId = 'rules@1'

  const addEvidence = (text: string, type: EvidenceDoc['evidenceType'], ref: EvidenceDoc['sourceReference']) =>
    evidence.push({ evidenceId: newId('evd'), tenantId, interviewId: answer.interviewId, answerId, evaluationId, evidenceText: text.slice(0, 2000), evidenceType: type, sourceReference: ref, createdAt: now })

  const nonAnswer = classifyNonAnswer(answer.transcript, answer.asrConfidence)
  if (nonAnswer) {
    // N4: labelled, never scored, never "wrong".
    classification = nonAnswer.classification
    reasoning = nonAnswer.reason
    status = 'non_answer'
    addEvidence(nonAnswer.reason, 'non_answer', null)
  } else {
    const injection = detectInjection(answer.transcript)
    if (injection.flagged) {
      flags.push('prompt_injection')
      for (const s of injection.removed) addEvidence(s, 'integrity', { answerId, start: answer.transcript.indexOf(s), end: answer.transcript.indexOf(s) + s.length })
    }
    if (!injection.sanitized.trim()) {
      classification = 'off_topic'
      reasoning = 'The answer contained only instructions addressed to the evaluator; nothing to score.'
      status = 'needs_human_review'
    } else {
      let validated: EvaluationOutput | null = null
      let failure = ''
      for (let attempt = 0; attempt < 2 && !validated; attempt++) {
        try {
          const out = await ctx.llm.evaluateAnswer({ questionText: question.questionText, competency: question.competency, answerText: injection.sanitized })
          modelId = out.modelId
          const v = validateEvaluation(out.value, injection.sanitized)
          if (v.ok) validated = v.value
          else failure = v.reason
        } catch (err) {
          failure = err instanceof Error ? err.name : 'model error'
        }
      }
      if (validated) {
        classification = validated.classification
        score = validated.score
        reasoning = validated.reasoning
        confidence = validated.confidence
        status = 'completed'
        for (const e of validated.evidence) {
          const at = locateQuote(answer.transcript, e.quote)
          addEvidence(e.quote, e.type, at && at.start >= 0 ? { answerId, ...at } : { answerId, start: -1, end: -1 })
        }
      } else {
        // Never invent a score: route to a human.
        classification = 'partial'
        reasoning = `Automatic evaluation unavailable (${failure}). A human reviewer must assess this answer.`
        status = 'needs_human_review'
      }
    }
  }

  const evaluation: EvaluationDoc = {
    evaluationId,
    tenantId,
    interviewId: answer.interviewId,
    questionId: answer.questionId,
    answerId,
    competency: question.competency,
    classification,
    score,
    maxScore: MAX_SCORE,
    reasoning,
    confidence,
    evidenceIds: evidence.map((e) => e.evidenceId),
    integrityFlags: flags,
    rubricVersion: RUBRIC_VERSION,
    promptVersion: EVAL_PROMPT_VERSION,
    modelId,
    status,
    createdAt: now,
  }
  const system: Principal = { kind: 'system', actorId: 'system:evaluator', tenantId }

  try {
    await withTransaction(ctx.database.client, async (session) => {
      await ctx.cols.processedMessages.insertOne({ messageId, tenantId, messageType: 'answer.persisted', status: 'processed', processedAt: now, createdAt: now }, { session })
      await ctx.cols.evaluations.insertOne({ ...evaluation }, { session })
      if (evidence.length) await ctx.cols.evidence.insertMany(evidence.map((e) => ({ ...e })), { session })
      await ctx.cols.answers.updateOne(
        { tenantId, answerId },
        { $set: { processingStatus: status === 'completed' ? 'evaluated' : status, updatedAt: now } },
        { session },
      )
      await audit(
        ctx,
        system,
        `eval:${messageId}`,
        { action: 'evaluation.recorded', resourceType: 'evaluation', resourceId: evaluationId, interviewId: answer.interviewId, metadata: { answerId, status, flagged: flags.length > 0 } },
        session,
      )
    })
  } catch (err) {
    // Message already processed, or an evaluation for this answer/version already exists.
    if (isDuplicateKeyError(err)) return 'already_processed'
    throw err
  }
  return status === 'completed' ? 'evaluated' : status
}

export async function listEvaluations(ctx: AppContext, p: Principal, interviewId: string) {
  requireUser(p, ['admin', 'reviewer', 'recruiter'])
  await loadInterview(ctx, p.tenantId, interviewId)
  const [evaluations, evidence] = await Promise.all([
    ctx.cols.evaluations.find({ tenantId: p.tenantId, interviewId }, hide).toArray(),
    ctx.cols.evidence.find({ tenantId: p.tenantId, interviewId }, hide).toArray(),
  ])
  return evaluations.map((e) => ({ ...e, evidence: evidence.filter((x) => x.evaluationId === e.evaluationId) }))
}
