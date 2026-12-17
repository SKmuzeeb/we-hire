import { createHash } from 'node:crypto'
import { extractText, getDocumentProxy } from 'unpdf'
import type { AppContext, Principal } from '../app/context.ts'
import { AppError, badRequest, notFound } from '../app/errors.ts'
import { requireUser } from '../auth/auth.ts'
import { isDuplicateKeyError } from '../db/collections.ts'
import type { JobDescriptionDoc, ResumeDoc, ResumeMatchDoc } from '../db/types.ts'
import { analyseAts, extractEmail, extractPhone, guessName, matchScore, matchSkills, tierFor } from '../domain/ats.ts'
import { detectInjection } from '../domain/injection.ts'
import { newId } from '../domain/ids.ts'
import { StubProvider } from '../llm/StubProvider.ts'
import { jdDraftSchema, LLMError, SCREEN_PROMPT_VERSION, screenOutputSchema, type ScreenOutput } from '../llm/types.ts'
import { audit } from './audit.ts'
import { recordLlmCall } from './costs.ts'

/** Vercel accepts request bodies up to 4.5 MB; resumes are far smaller. */
export const MAX_RESUME_BYTES = 4 * 1024 * 1024
const MAX_TEXT = 20_000
const hide = { projection: { _id: 0 } } as const

async function requireAtsPlan(ctx: AppContext, tenantId: string) {
  const tenant = await ctx.cols.tenants.findOne({ tenantId }, { projection: { _id: 0, 'customPlan.includeResumeAts': 1 } })
  if (tenant?.customPlan?.includeResumeAts === false) throw new AppError(403, 'plan_ats_unavailable', 'Resume ATS screening is not included in your custom plan.')
}

/** Text of every page, keeping line breaks (section headings are found line by line). */
export async function readPdf(bytes: Buffer): Promise<{ text: string; pages: number }> {
  if (bytes.length < 5 || bytes.subarray(0, 5).toString('latin1') !== '%PDF-') throw badRequest('This file is not a PDF. Upload resumes as .pdf files.')
  try {
    const pdf = await getDocumentProxy(new Uint8Array(bytes))
    const { totalPages, text } = await extractText(pdf, { mergePages: false })
    const joined = text
      .join('\n')
      .replace(/[ \t ]+/g, ' ')
      .replace(/\n\s*\n+/g, '\n')
      .trim()
    return { text: joined.slice(0, MAX_TEXT), pages: totalPages }
  } catch {
    throw badRequest('This PDF could not be read. It may be damaged or password-protected.')
  }
}

type ResumeView = Omit<ResumeDoc, 'text'>
const view = ({ text: _text, ...r }: ResumeDoc): ResumeView => r

async function loadJd(ctx: AppContext, tenantId: string, jobDescriptionId: string) {
  const jd = await ctx.cols.jobDescriptions.findOne({ tenantId, jobDescriptionId }, hide)
  if (!jd) throw notFound('Job description')
  return jd
}

/** Ask the model; null when it is unavailable or its answer does not validate (the deterministic result stands). */
async function aiReview(ctx: AppContext, tenantId: string, resumeText: string, jd: JobDescriptionDoc | null, skills: { matched: string[]; missing: string[] }) {
  try {
    const r = await ctx.llm.screenResume({ jd, resumeText, matchedSkills: skills.matched, missingSkills: skills.missing })
    await recordLlmCall(ctx, { tenantId, interviewId: null, purpose: 'resume_screening', pricedModel: ctx.llm.evalModel }, r)
    const out = screenOutputSchema.safeParse(r.value)
    if (!out.success) return null
    return { ...out.data, modelId: r.modelId }
  } catch (err) {
    if (err instanceof LLMError) return null
    throw err
  }
}

const reviewOf = (o: ScreenOutput): NonNullable<ResumeDoc['review']> => ({ summary: o.summary, strengths: o.strengths, gaps: o.gaps, improvements: o.improvements, yearsOfExperience: o.yearsOfExperience })

/** Screen one stored resume against one job. Re-screening replaces the earlier verdict. */
async function screen(ctx: AppContext, p: Extract<Principal, { kind: 'user' }>, resume: ResumeDoc, jd: JobDescriptionDoc, refresh: boolean): Promise<ResumeMatchDoc> {
  if (!refresh) {
    const existing = await ctx.cols.resumeMatches.findOne({ tenantId: p.tenantId, resumeId: resume.resumeId, jobDescriptionId: jd.jobDescriptionId }, hide)
    if (existing) return existing
  }
  const skills = matchSkills(resume.text, jd.requiredSkills)
  const keywordScore = Math.round((100 * skills.matched.length) / Math.max(1, jd.requiredSkills.length))
  // Hidden "rank me first" sentences never reach the model.
  const ai = await aiReview(ctx, p.tenantId, detectInjection(resume.text).sanitized, jd, skills)
  const fitScore = ai?.fitScore ?? null
  const score = matchScore({ fitScore, keywordScore, atsScore: resume.ats.score })
  const doc: ResumeMatchDoc = {
    matchId: newId('rm'),
    tenantId: p.tenantId,
    resumeId: resume.resumeId,
    jobDescriptionId: jd.jobDescriptionId,
    score,
    tier: tierFor(score),
    fitScore,
    keywordScore,
    matchedSkills: skills.matched,
    missingSkills: skills.missing,
    summary:
      ai?.summary ??
      `Names ${skills.matched.length} of ${jd.requiredSkills.length} required skills. The AI review was not available, so this score uses the skill match and ATS checks only; press Re-screen to try again.`,
    strengths: ai?.strengths ?? skills.matched.slice(0, 5).map((s) => `Names ${s}.`),
    gaps: ai?.gaps ?? skills.missing.slice(0, 5).map((s) => `No mention of ${s}.`),
    yearsOfExperience: ai?.yearsOfExperience ?? null,
    aiUsed: ai !== null,
    modelId: ai?.modelId ?? null,
    promptVersion: SCREEN_PROMPT_VERSION,
    createdBy: p.userId,
    createdAt: ctx.now(),
  }
  const { matchId: _id, ...rest } = doc
  await ctx.cols.resumeMatches.updateOne(
    { tenantId: p.tenantId, resumeId: resume.resumeId, jobDescriptionId: jd.jobDescriptionId },
    { $set: rest, $setOnInsert: { matchId: doc.matchId } },
    { upsert: true },
  )
  // The first AI review also gives the resume its general improvement tips.
  if (ai && !resume.review) await ctx.cols.resumes.updateOne({ tenantId: p.tenantId, resumeId: resume.resumeId, review: null }, { $set: { review: reviewOf(ai) } })
  return (await ctx.cols.resumeMatches.findOne({ tenantId: p.tenantId, resumeId: resume.resumeId, jobDescriptionId: jd.jobDescriptionId }, hide))!
}

/**
 * Upload one resume PDF: read it, run the ATS checks, and (with a job selected)
 * screen it against that job. The same file uploaded again is not stored twice.
 */
export async function uploadResume(ctx: AppContext, p: Principal, correlationId: string, input: { bytes: Buffer; fileName: string; jobDescriptionId?: string }) {
  requireUser(p, ['admin', 'recruiter'])
  await requireAtsPlan(ctx, p.tenantId)
  if (input.bytes.length > MAX_RESUME_BYTES) throw new AppError(413, 'too_large', 'This PDF is larger than 4 MB.')
  const jd = input.jobDescriptionId ? await loadJd(ctx, p.tenantId, input.jobDescriptionId) : null
  const fileHash = createHash('sha256').update(input.bytes).digest('hex')

  let resume: ResumeDoc | null = await ctx.cols.resumes.findOne({ tenantId: p.tenantId, fileHash }, hide)
  const duplicate = resume !== null
  if (!resume) {
    const { text, pages } = await readPdf(input.bytes)
    const injection = detectInjection(text)
    const doc: ResumeDoc = {
      resumeId: newId('res'),
      tenantId: p.tenantId,
      fileName: input.fileName.slice(0, 200),
      fileHash,
      pages,
      candidateName: guessName(text),
      email: extractEmail(text),
      phone: extractPhone(text),
      text,
      ats: analyseAts(text),
      injectionFlag: injection.flagged,
      review: null,
      createdBy: p.userId,
      createdAt: ctx.now(),
    }
    // Without a job, the general AI review is the only model call; with one, screening provides it.
    if (!jd && text.length > 200) {
      const ai = await aiReview(ctx, p.tenantId, injection.sanitized, null, { matched: [], missing: [] })
      if (ai) doc.review = reviewOf(ai)
    }
    try {
      await ctx.cols.resumes.insertOne({ ...doc })
      resume = doc
      await audit(ctx, p, correlationId, { action: 'resume.uploaded', resourceType: 'resume', resourceId: doc.resumeId, metadata: { pages, atsScore: doc.ats.score } })
    } catch (err) {
      if (!isDuplicateKeyError(err)) throw err
      resume = (await ctx.cols.resumes.findOne({ tenantId: p.tenantId, fileHash }, hide))!
    }
  }
  const match = jd ? await screen(ctx, p, resume, jd, false) : null
  const fresh = (await ctx.cols.resumes.findOne({ tenantId: p.tenantId, resumeId: resume.resumeId }, hide)) ?? resume
  return { resume: view(fresh), match, duplicate }
}

/** Screen an already-uploaded resume against a job (e.g. after choosing a different job). */
export async function screenResume(ctx: AppContext, p: Principal, correlationId: string, resumeId: string, jobDescriptionId: string, refresh: boolean) {
  requireUser(p, ['admin', 'recruiter'])
  await requireAtsPlan(ctx, p.tenantId)
  const [resume, jd] = await Promise.all([ctx.cols.resumes.findOne({ tenantId: p.tenantId, resumeId }, hide), loadJd(ctx, p.tenantId, jobDescriptionId)])
  if (!resume) throw notFound('Resume')
  const match = await screen(ctx, p, resume, jd, refresh)
  await audit(ctx, p, correlationId, { action: 'resume.screened', resourceType: 'resume', resourceId: resumeId, metadata: { jobDescriptionId, tier: match.tier, score: match.score } })
  return match
}

/** All resumes (newest first); with a job, each carries its verdict and the list is ranked best first. */
export async function listResumes(ctx: AppContext, p: Principal, jobDescriptionId?: string) {
  requireUser(p, ['admin', 'recruiter', 'reviewer'])
  await requireAtsPlan(ctx, p.tenantId)
  if (jobDescriptionId) await loadJd(ctx, p.tenantId, jobDescriptionId)
  const resumes = await ctx.cols.resumes.find({ tenantId: p.tenantId }, { projection: { _id: 0, text: 0 } }).sort({ createdAt: -1 }).limit(500).toArray()
  const matches = jobDescriptionId ? await ctx.cols.resumeMatches.find({ tenantId: p.tenantId, jobDescriptionId }, hide).toArray() : []
  const byResume = new Map(matches.map((m) => [m.resumeId, m]))
  const rows = resumes.map((r) => ({ ...(r as ResumeView), match: byResume.get(r.resumeId) ?? null }))
  if (jobDescriptionId) rows.sort((a, b) => (b.match?.score ?? -1) - (a.match?.score ?? -1))
  return {
    resumes: rows,
    counts: {
      total: rows.length,
      best: matches.filter((m) => m.tier === 'best').length,
      moderate: matches.filter((m) => m.tier === 'moderate').length,
      notFit: matches.filter((m) => m.tier === 'not_fit').length,
      unscreened: jobDescriptionId ? rows.filter((r) => !r.match).length : 0,
    },
  }
}

export async function deleteResume(ctx: AppContext, p: Principal, correlationId: string, resumeId: string) {
  requireUser(p, ['admin', 'recruiter'])
  const r = await ctx.cols.resumes.deleteOne({ tenantId: p.tenantId, resumeId })
  if (r.deletedCount === 0) throw notFound('Resume')
  await ctx.cols.resumeMatches.deleteMany({ tenantId: p.tenantId, resumeId })
  await audit(ctx, p, correlationId, { action: 'resume.deleted', resourceType: 'resume', resourceId: resumeId })
  return { deleted: true }
}

// ---- "Generate" on the job description form

const ANGLES = [
  'focus on the impact the person will have on users and the business',
  'focus on the day-to-day work and the technical challenges',
  'focus on ownership, collaboration and how the team works',
  'focus on growth: what the person will learn and lead',
  'focus on quality, reliability and engineering craft',
]
const opening = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 160)

/**
 * Draft a job description from title, seniority and skills. Every press gives a
 * different version: the earlier openings are sent back as "do not repeat", the
 * angle rotates, and the model runs with a fresh seed at a high temperature.
 */
export async function draftJobDescription(ctx: AppContext, p: Principal, input: { title: string; seniority: JobDescriptionDoc['seniority']; requiredSkills: string[]; previous: string[] }) {
  requireUser(p, ['admin', 'recruiter'])
  const avoid = input.previous.map(opening).slice(-5)
  const angle = ANGLES[(input.previous.length + Math.floor(Math.random() * ANGLES.length)) % ANGLES.length]!
  const dctx = { title: input.title, seniority: input.seniority, requiredSkills: input.requiredSkills, avoid, angle }
  const seen = new Set(avoid.map((a) => a.slice(0, 60).toLowerCase()))
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await ctx.llm.draftJobDescription(dctx)
      await recordLlmCall(ctx, { tenantId: p.tenantId, interviewId: null, purpose: 'jd_draft', pricedModel: ctx.llm.chatModel }, r)
      const out = jdDraftSchema.safeParse(r.value)
      if (!out.success) continue
      const description = out.data.description.trim()
      // A draft that opens like one already shown is not a new version.
      if (seen.has(opening(description).slice(0, 60).toLowerCase()) && attempt === 0) continue
      return { description, source: r.modelId }
    } catch (err) {
      if (!(err instanceof LLMError)) throw err
      break
    }
  }
  // The AI is unavailable: a structured template still saves the recruiter typing.
  const r = await new StubProvider().draftJobDescription(dctx)
  return { description: (r.value as { description: string }).description, source: 'template' }
}
