import type { AppContext, Principal } from '../app/context.ts'
import { notFound } from '../app/errors.ts'
import { requireUser } from '../auth/devAuth.ts'
import type { JobDescriptionDoc } from '../db/types.ts'
import { newId } from '../domain/ids.ts'
import { audit } from './audit.ts'

const hide = { projection: { _id: 0 } } as const

export async function createJobDescription(ctx: AppContext, p: Principal, correlationId: string, input: Pick<JobDescriptionDoc, 'title' | 'description' | 'requiredSkills' | 'seniority'>) {
  requireUser(p, ['admin', 'recruiter'])
  const now = ctx.now()
  const doc: JobDescriptionDoc = { jobDescriptionId: newId('jd'), tenantId: p.tenantId, ...input, createdBy: p.userId, createdAt: now, updatedAt: now }
  await ctx.cols.jobDescriptions.insertOne({ ...doc })
  await audit(ctx, p, correlationId, { action: 'job_description.created', resourceType: 'job_description', resourceId: doc.jobDescriptionId })
  return doc
}

export async function listJobDescriptions(ctx: AppContext, p: Principal) {
  requireUser(p, ['admin', 'recruiter', 'reviewer'])
  return ctx.cols.jobDescriptions.find({ tenantId: p.tenantId }, hide).sort({ createdAt: -1 }).limit(200).toArray()
}

export async function getJobDescription(ctx: AppContext, p: Principal, jobDescriptionId: string) {
  requireUser(p, ['admin', 'recruiter', 'reviewer'])
  const jd = await ctx.cols.jobDescriptions.findOne({ tenantId: p.tenantId, jobDescriptionId }, hide)
  if (!jd) throw notFound('Job description')
  return jd
}
