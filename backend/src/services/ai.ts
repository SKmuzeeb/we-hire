import type { AppContext, Principal } from '../app/context.ts'
import { AppError, badRequest, notFound } from '../app/errors.ts'
import { requireInterviewAccess } from '../auth/auth.ts'
import type { ConfiguredQuestion } from '../db/types.ts'
import { detectInjection } from '../domain/injection.ts'
import { classifyNonAnswer } from '../domain/nonAnswer.ts'
import { LLMError, turnOutputSchema, type TurnContext } from '../llm/types.ts'
import { recordLlmCall } from './costs.ts'

/**
 * Interviewer phrasing for the candidate room, generated on the server (the
 * key never reaches the browser). The configured question is loaded here by
 * id — the client cannot supply question text — and a reply that names any
 * other question id is discarded in favour of the configured text (scenario 24).
 */
export async function interviewerTurn(ctx: AppContext, p: Principal, interviewId: string, input: { kind: TurnContext['kind']; questionId?: string; language: 'en' | 'hi' | 'te'; afterAnswer?: boolean }) {
  requireInterviewAccess(p, interviewId)
  const iv = await ctx.cols.interviews.findOne({ tenantId: p.tenantId, interviewId }, { projection: { _id: 0 } })
  if (!iv) throw notFound('Interview')
  const q = input.questionId ? iv.questions.find((x) => x.questionId === input.questionId) : undefined
  if (input.kind === 'present_question' && !q) throw badRequest('questionId must be a configured question of this interview')
  const previous = input.afterAnswer && input.kind !== 'greeting' ? await previousAnswer(ctx, iv.tenantId, interviewId, iv.questions, q?.questionId) : undefined
  const tctx: TurnContext = {
    kind: input.kind,
    title: iv.title,
    questionCount: iv.questions.length,
    question: q ? { questionId: q.questionId, ordinal: q.ordinal, text: q.text } : undefined,
    language: input.language,
    resumed: iv.interruptionCount > 0,
    previous,
    jobSkills: [...new Set(iv.questions.map((x) => x.competency))],
  }
  const lead = previous?.nonAnswer && previous.lead ? `${previous.lead} ` : ''
  const fallback = { say: q ? `${lead}Question ${q.ordinal} of ${iv.questions.length}. ${q.text}` : 'Let us continue.', questionId: q?.questionId ?? null }
  try {
    const r = await ctx.llm.interviewerTurn(tctx)
    await recordLlmCall(ctx, { tenantId: p.tenantId, interviewId, purpose: 'interviewer_turn', pricedModel: ctx.llm.chatModel }, r)
    const out = turnOutputSchema.safeParse(r.value)
    const expected = input.kind === 'present_question' ? q!.questionId : null
    if (!out.success || out.data.questionId !== expected) return { ...fallback, source: 'configured_text', discarded: out.success ? 'unconfigured_or_mismatched_question' : 'invalid_output' }
    // A reaction that praises or judges is replaced: the interviewer must not signal a score.
    const reaction = !previous ? '' : previous.nonAnswer ? lead.trim() : out.data.reaction && !JUDGING.test(out.data.reaction) ? out.data.reaction.trim() : 'Thanks for walking me through that.'
    let ask = out.data.say.trim()
    // The question must actually be asked. In English we can check it kept the question's meaning;
    // if the model only chatted, fall back to the configured wording.
    if (q && input.language === 'en' && !keepsQuestion(ask, q.text)) ask = `Question ${q.ordinal} of ${iv.questions.length}. ${q.text}`
    const say = reaction && !ask.toLowerCase().startsWith(reaction.toLowerCase().slice(0, 20)) ? `${reaction} ${ask}` : ask
    return { say, questionId: out.data.questionId, source: r.modelId }
  } catch {
    return { ...fallback, source: 'configured_text', discarded: 'provider_error' }
  }
}

/**
 * What the interviewer says after the current answer when there is no follow-up: the next unanswered question
 * (reacting to the answer just given), or the closing line after the last one.
 */
export async function nextTurn(ctx: AppContext, p: Principal, interviewId: string, currentQuestionId: string, language: 'en' | 'hi' | 'te') {
  const iv = await ctx.cols.interviews.findOne({ tenantId: p.tenantId, interviewId }, { projection: { _id: 0, questions: 1, progress: 1 } })
  if (!iv) throw notFound('Interview')
  const answered = new Set(iv.progress.filter((x) => x.status === 'answered').map((x) => x.questionId))
  const next = [...iv.questions].sort((a, b) => a.ordinal - b.ordinal).find((q) => q.questionId !== currentQuestionId && !answered.has(q.questionId))
  const t = await interviewerTurn(ctx, p, interviewId, next ? { kind: 'present_question', questionId: next.questionId, language, afterAnswer: true } : { kind: 'closing', language, afterAnswer: true })
  return { ...t, kind: next ? ('present_question' as const) : ('closing' as const) }
}

export const JUDGING = /\b(great|good|excellent|correct|incorrect|right|wrong|impressive|perfect|nice|well done|interesting|awesome|strong|weak)\b/i

const contentWords = (s: string) => new Set(s.toLowerCase().split(/[^a-z0-9.+#]+/).filter((w) => w.length > 3))
/** True when `said` contains at least 40% of the configured question's content words. */
export function keepsQuestion(said: string, question: string) {
  const qw = contentWords(question)
  if (qw.size === 0) return true
  const sw = contentWords(said)
  return [...qw].filter((w) => sw.has(w)).length / qw.size >= 0.4
}

/**
 * The most recently answered configured question (other than the one about to
 * be asked) and its merged answer. Loaded from stored segments — never from the
 * client — and injection-stripped before it goes anywhere near a prompt.
 */
async function previousAnswer(ctx: AppContext, tenantId: string, interviewId: string, questions: ConfiguredQuestion[], nextQuestionId: string | undefined): Promise<TurnContext['previous']> {
  const ids = questions.map((x) => x.questionId).filter((id) => id !== nextQuestionId)
  const [last] = await ctx.cols.segments.find({ tenantId, interviewId, questionId: { $in: ids } }, { projection: { questionId: 1 } }).sort({ seq: -1 }).limit(1).toArray()
  if (!last) return undefined
  const segs = await ctx.cols.segments.find({ tenantId, interviewId, questionId: last.questionId, excludedReason: null }, { projection: { transcript: 1 } }).sort({ seq: 1 }).toArray()
  const text = segs.map((s) => s.transcript).join(' ').trim()
  const question = questions.find((x) => x.questionId === last.questionId)!
  const moveOn = "Let's move on to the next one."
  // Non-answers and too-short answers get a fixed line: the interviewer never comments on (or quotes)
  // gibberish, filler or a few words — that would sound like the answer was accepted (G4).
  const rule = classifyNonAnswer(text, null)
  if (rule) return { questionText: question.text, answer: '', nonAnswer: true, lead: rule.classification === 'dont_know' ? "No worries, let's continue with the next one." : moveOn }
  const clean = detectInjection(text).sanitized.trim()
  const realWords = (clean.match(/[\p{L}\p{N}]+/gu) ?? []).length
  if (!clean) return { questionText: question.text, answer: '', nonAnswer: true, lead: moveOn }
  if (realWords < 5) return { questionText: question.text, answer: '', nonAnswer: true, lead: `Thanks. ${moveOn}` }
  return { questionText: question.text, answer: clean.slice(0, 1500), nonAnswer: false }
}

export async function transcribe(ctx: AppContext, p: Principal, interviewId: string, audio: Buffer, mimeType: string, language: 'en' | 'hi' | 'te') {
  requireInterviewAccess(p, interviewId)
  try {
    const r = await ctx.llm.transcribe(audio, mimeType, language)
    await recordLlmCall(ctx, { tenantId: p.tenantId, interviewId, purpose: 'transcription', pricedModel: 'whisper-large-v3-turbo' }, r)
    return { text: r.value.text, confidence: r.value.confidence, audioSeconds: r.usage.audioSeconds }
  } catch (err) {
    if (err instanceof LLMError && err.code === 'unsupported') throw new AppError(501, 'not_supported', err.message)
    throw new AppError(502, 'transcription_failed', 'Transcription failed; the browser recogniser or typed answers can be used instead.')
  }
}
