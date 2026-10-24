import type { AppContext, Principal } from '../app/context.ts'
import { conflict, notFound } from '../app/errors.ts'
import { requireUser } from '../auth/devAuth.ts'
import { isDuplicateKeyError } from '../db/collections.ts'
import type { CandidateDoc, JobDescriptionDoc } from '../db/types.ts'
import { newId, normalizeEmail } from '../domain/ids.ts'
import { audit } from './audit.ts'

const hide = { projection: { _id: 0 } } as const

export async function createJobDescription(
  ctx: AppContext,
  p: Principal,
  correlationId: string,
  input: Pick<JobDescriptionDoc, 'title' | 'description' | 'requiredSkills' | 'seniority'>,
): Promise<JobDescriptionDoc> {
  requireUser(p, ['admin', 'recruiter'])
  const now = ctx.now()
  const doc: JobDescriptionDoc = { jobDescriptionId: newId('jd'), tenantId: p.tenantId, ...input, createdBy: p.userId, createdAt: now, updatedAt: now }
  await ctx.cols.jobDescriptions.insertOne({ ...doc })
  await audit(ctx, p, correlationId, { action: 'job_description.created', resourceType: 'job_description', resourceId: doc.jobDescriptionId })
  return doc
}

export async function getJobDescription(ctx: AppContext, p: Principal, jobDescriptionId: string) {
  requireUser(p, ['admin', 'recruiter', 'reviewer'])
  const jd = await ctx.cols.jobDescriptions.findOne({ tenantId: p.tenantId, jobDescriptionId }, hide)
  if (!jd) throw notFound('Job description')
  return jd
}

export async function createCandidate(ctx: AppContext, p: Principal, correlationId: string, input: { name: string; email: string }): Promise<CandidateDoc> {
  requireUser(p, ['admin', 'recruiter'])
  const now = ctx.now()
  const doc: CandidateDoc = {
    candidateId: newId('cand'),
    tenantId: p.tenantId,
    name: input.name,
    email: input.email,
    emailNormalized: normalizeEmail(input.email),
    createdAt: now,
    updatedAt: now,
  }
  try {
    await ctx.cols.candidates.insertOne({ ...doc })
  } catch (err) {
    if (isDuplicateKeyError(err)) throw conflict('A candidate with this email already exists in this workspace')
    throw err
  }
  // No name/email in the audit metadata.
  await audit(ctx, p, correlationId, { action: 'candidate.created', resourceType: 'candidate', resourceId: doc.candidateId })
  return doc
}
