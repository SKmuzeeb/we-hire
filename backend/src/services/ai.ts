import type { AppContext, Principal } from '../app/context.ts'
import { AppError, badRequest, notFound } from '../app/errors.ts'
import { requireInterviewAccess } from '../auth/devAuth.ts'
import { LLMError, turnOutputSchema, type TurnContext } from '../llm/types.ts'
import { recordLlmCall } from './costs.ts'

/**
 * Interviewer phrasing for the candidate room, generated on the server (the
 * key never reaches the browser). The configured question is loaded here by
 * id — the client cannot supply question text — and a reply that names any
 * other question id is discarded in favour of the configured text (scenario 24).
 */
export async function interviewerTurn(ctx: AppContext, p: Principal, interviewId: string, input: { kind: TurnContext['kind']; questionId?: string; language: 'en' | 'hi' | 'te' }) {
  requireInterviewAccess(p, interviewId)
  const iv = await ctx.cols.interviews.findOne({ tenantId: p.tenantId, interviewId }, { projection: { _id: 0 } })
  if (!iv) throw notFound('Interview')
  const q = input.questionId ? iv.questions.find((x) => x.questionId === input.questionId) : undefined
  if (input.kind === 'present_question' && !q) throw badRequest('questionId must be a configured question of this interview')
  const tctx: TurnContext = {
    kind: input.kind,
    title: iv.title,
    questionCount: iv.questions.length,
    question: q ? { questionId: q.questionId, ordinal: q.ordinal, text: q.text } : undefined,
    language: input.language,
    resumed: iv.interruptionCount > 0,
  }
  const fallback = { say: q ? `Question ${q.ordinal} of ${iv.questions.length}. ${q.text}` : 'Let us continue.', questionId: q?.questionId ?? null }
  try {
    const r = await ctx.llm.interviewerTurn(tctx)
    await recordLlmCall(ctx, { tenantId: p.tenantId, interviewId, purpose: 'interviewer_turn', pricedModel: ctx.llm.chatModel }, r)
    const out = turnOutputSchema.safeParse(r.value)
    const expected = input.kind === 'present_question' ? q!.questionId : null
    if (!out.success || out.data.questionId !== expected) return { ...fallback, source: 'configured_text', discarded: out.success ? 'unconfigured_or_mismatched_question' : 'invalid_output' }
    return { say: out.data.say, questionId: out.data.questionId, source: r.modelId }
  } catch {
    return { ...fallback, source: 'configured_text', discarded: 'provider_error' }
  }
}

export async function transcribe(ctx: AppContext, p: Principal, interviewId: string, audio: Buffer, mimeType: string, language: 'en' | 'hi' | 'te') {
  requireInterviewAccess(p, interviewId)
  try {
    const r = await ctx.llm.transcribe(audio, mimeType, language)
    await recordLlmCall(ctx, { tenantId: p.tenantId, interviewId, purpose: 'transcription', pricedModel: 'whisper-large-v3-turbo' }, r)
    return { text: r.value.text, audioSeconds: r.usage.audioSeconds }
  } catch (err) {
    if (err instanceof LLMError && err.code === 'unsupported') throw new AppError(501, 'not_supported', err.message)
    throw new AppError(502, 'transcription_failed', 'Transcription failed; the browser recogniser or typed answers can be used instead.')
  }
}
