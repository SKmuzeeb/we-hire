import type { AppContext, Principal } from '../app/context.ts'
import { AppError, notFound } from '../app/errors.ts'
import { requireUser } from '../auth/auth.ts'
import type { FollowUpRound, HonestyLevel, PersonalityReportDoc } from '../db/types.ts'
import { normalizeText } from '../domain/ids.ts'
import { detectInjection } from '../domain/injection.ts'
import { PERSONALITY_PROMPT_VERSION, personalitySchema, type PersonalityContext } from '../llm/types.ts'
import { recordLlmCall } from './costs.ts'
import { summarizeIntegrity, type IntegrityVerdict } from './integrity.ts'

/**
 * Personality and work-style report for one finished interview: six job-related traits with verbatim
 * evidence, strengths, watch-outs, and an honesty level. Generated after scoring (best effort) or on
 * demand. It is evidence for a person, never part of the score or the decision.
 */

/** The room's integrity signals cap honesty: possible cheating â at most low; some concerns â at most moderate. */
export function capHonesty(candor: HonestyLevel, verdict: IntegrityVerdict): HonestyLevel {
  if (verdict === 'likely_cheating') return 'low'
  if (verdict === 'some_concerns' && candor === 'high') return 'moderate'
  return candor
}

async function loadContext(ctx: AppContext, tenantId: string, interviewId: string) {
  const iv = await ctx.cols.interviews.findOne({ tenantId, interviewId }, { projection: { _id: 0, title: 1, questions: 1, outcome: 1, finalisedAt: 1 } })
  if (!iv) throw notFound('Interview')
  const [segments, followUps, events] = await Promise.all([
    ctx.cols.segments.find({ tenantId, interviewId, excludedReason: null }, { projection: { _id: 0, questionId: 1, kind: 1, transcript: 1, seq: 1 } }).sort({ seq: 1 }).toArray(),
    ctx.cols.followUps.find({ tenantId, interviewId }, { projection: { _id: 0, questionId: 1, question: 1, rounds: 1 } }).toArray(),
    ctx.cols.integrityEvents.find({ tenantId, interviewId }, { projection: { _id: 0, kind: 1, awayMs: 1, chars: 1 } }).toArray(),
  ])
  const text = (questionId: string, kind: 'answer' | 'follow_up') =>
    detectInjection(segments.filter((s) => s.questionId === questionId && s.kind === kind).map((s) => s.transcript).join(' ')).sanitized.trim().slice(0, 2000)
  const answers: PersonalityContext['answers'] = iv.questions.map((q) => {
    const fu = followUps.find((f) => f.questionId === q.questionId)
    // Each follow-up asked after round n is answered in round n + 1 (older records hold a single follow-up).
    const rounds: FollowUpRound[] = fu?.rounds ?? []
    const asked = rounds.length
      ? rounds.flatMap((r, i) => (r.question ? [{ question: r.question, answer: detectInjection(rounds[i + 1]?.answer ?? '').sanitized.trim().slice(0, 2000) }] : []))
      : fu?.question
        ? [{ question: fu.question, answer: text(q.questionId, 'follow_up') }]
        : []
    return { ordinal: q.ordinal, question: q.text, answer: text(q.questionId, 'answer'), followUps: asked }
  })
  return { iv, answers, verdict: summarizeIntegrity(events).verdict }
}

/** Case and spacing ignored, so a quote with different capitals or line breaks still matches. */
const norm = (s: string) => normalizeText(s).toLowerCase()
/** A quote counts only if it appears in what the candidate said. Surrounding quote marks and end punctuation are ignored. */
const verbatim = (said: string) => (quote: string) => {
  const q = norm(quote).replace(/^["“‘']+|["”’'.,!?]+$/gu, '')
  return q.length >= 4 && said.includes(q)
}

export async function generatePersonality(ctx: AppContext, tenantId: string, interviewId: string, opts: { force?: boolean } = {}): Promise<PersonalityReportDoc> {
  if (!opts.force) {
    const existing = await ctx.cols.personalityReports.findOne({ tenantId, interviewId }, { projection: { _id: 0 } })
    if (existing) return existing
  }
  const { iv, answers, verdict } = await loadContext(ctx, tenantId, interviewId)
  if (!iv.outcome && !iv.finalisedAt) throw new AppError(409, 'not_finished', 'The personality report is made after the interview has finished.')
  const said = norm(answers.flatMap((a) => [a.answer, ...a.followUps.map((f) => f.answer)]).join(' '))
  const now = ctx.now()
  let doc: PersonalityReportDoc
  if (!said.trim()) {
    doc = {
      tenantId,
      interviewId,
      traits: (['communication', 'structured_thinking', 'ownership', 'collaboration', 'adaptability', 'confidence'] as const).map((trait) => ({ trait, level: 'not_enough_evidence', summary: 'The candidate gave no answers to observe.', evidence: [] })),
      workStyle: 'Not enough answers to describe a work style.',
      strengths: [],
      watchouts: [],
      honesty: { level: capHonesty('unclear', verdict), candor: 'unclear', integrityVerdict: verdict, reasons: ['No answers to judge candor from.'] },
      modelId: 'rules@1',
      promptVersion: PERSONALITY_PROMPT_VERSION,
      createdAt: now,
    }
  } else {
    // Like answer scoring: one retry when the model returns something unusable.
    let r: Awaited<ReturnType<typeof ctx.llm.personality>> | null = null
    let parsed: ReturnType<typeof personalitySchema.safeParse> | null = null
    for (let attempt = 0; attempt < 2 && !parsed?.success; attempt++) {
      try {
        r = await ctx.llm.personality({ title: iv.title, answers })
      } catch (err) {
        // e.g. the provider rejecting its own malformed JSON (Groq "json_validate_failed"): try once more.
        if (attempt === 1) throw err
        continue
      }
      await recordLlmCall(ctx, { tenantId, interviewId, purpose: 'personality', pricedModel: ctx.llm.evalModel }, r)
      parsed = personalitySchema.safeParse(r.value)
    }
    if (!r || !parsed?.success) throw new AppError(502, 'personality_unavailable', 'The AI returned an unusable personality report. Try again.')
    const out = parsed.data
    const keep = verbatim(said)
    // One entry per trait, in a fixed order; a trait the model skipped is "not enough evidence".
    const traits = (['communication', 'structured_thinking', 'ownership', 'collaboration', 'adaptability', 'confidence'] as const).map((trait) => {
      const t = out.traits.find((x) => x.trait === trait)
      return t ? { trait, level: t.level, summary: t.summary, evidence: t.evidence.filter(keep) } : { trait, level: 'not_enough_evidence' as const, summary: 'Not assessed.', evidence: [] }
    })
    const level = capHonesty(out.honesty.candor, verdict)
    const integrityReason =
      verdict === 'likely_cheating' ? 'The interview room recorded signs of possible cheating (see Integrity).' : verdict === 'some_concerns' ? 'The interview room recorded some integrity concerns (see Integrity).' : null
    doc = {
      tenantId,
      interviewId,
      traits,
      workStyle: out.workStyle,
      strengths: out.strengths,
      watchouts: out.watchouts,
      honesty: { level, candor: out.honesty.candor, integrityVerdict: verdict, reasons: integrityReason && level !== out.honesty.candor ? [integrityReason, ...out.honesty.reasons].slice(0, 5) : out.honesty.reasons },
      modelId: r.modelId,
      promptVersion: PERSONALITY_PROMPT_VERSION,
      createdAt: now,
    }
  }
  await ctx.cols.personalityReports.replaceOne({ tenantId, interviewId }, { ...doc }, { upsert: true })
  return doc
}

/** "Generate" / "Regenerate" on the report page. */
export async function regeneratePersonality(ctx: AppContext, p: Principal, interviewId: string) {
  requireUser(p, ['admin', 'recruiter', 'reviewer'])
  return generatePersonality(ctx, p.tenantId, interviewId, { force: true })
}
