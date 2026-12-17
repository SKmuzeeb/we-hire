import type { AppContext, Principal } from '../app/context.ts'
import { conflict, notFound } from '../app/errors.ts'
import { requireUser } from '../auth/auth.ts'
import type { EmailDoc, JobDoc } from '../db/types.ts'
import { PRODUCT_NAME } from '../email/sender.ts'
import { redact } from '../observability/redact.ts'
import { audit } from './audit.ts'
import { enqueueJobTx } from './effects.ts'
import { candidateLink } from './interviews.ts'
import { MAX_JOB_ATTEMPTS } from './jobs.ts'

const hide = { projection: { _id: 0 } } as const
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/**
 * Queue a candidate invite email. The email row and its send job share a
 * deterministic id (invite:<interviewId>:<n>), so a double click or a retried
 * request cannot create two sends of the same invite. Sending happens in the
 * worker (durable job with retries); the link and its token are generated at
 * send time and never stored.
 */
export async function queueInvite(ctx: AppContext, p: Principal, correlationId: string, interviewId: string, opts: { resend: boolean }) {
  requireUser(p, ['admin', 'recruiter'])
  const iv = await ctx.cols.interviews.findOne({ tenantId: p.tenantId, interviewId }, hide)
  if (!iv) throw notFound('Interview')
  if (iv.outcome) throw conflict(`This interview is already ${iv.status}; no invite is needed`)
  const candidate = await ctx.cols.candidates.findOne({ tenantId: p.tenantId, candidateId: iv.candidateId }, hide)
  if (!candidate) throw notFound('Candidate')
  const existing = await ctx.cols.emails.countDocuments({ tenantId: p.tenantId, interviewId, kind: 'candidate_invite' })
  if (existing > 0 && !opts.resend) return listInvites(ctx, p, interviewId)
  if (existing >= 5) throw conflict('Invite limit reached (5) for this interview')

  const now = ctx.now()
  const emailId = `invite:${interviewId}:${existing + 1}`
  const doc: EmailDoc = {
    emailId,
    tenantId: p.tenantId,
    interviewId,
    kind: 'candidate_invite',
    to: candidate.email,
    subject: `Your interview: ${iv.title} — ${PRODUCT_NAME}`,
    status: candidate.doNotContact ? 'skipped' : 'queued',
    provider: null,
    providerMessageId: null,
    error: candidate.doNotContact ? 'Candidate asked not to be contacted' : null,
    attempts: 0,
    requestedBy: p.kind === 'user' ? p.userId : 'system',
    createdAt: now,
    sentAt: null,
  }
  await ctx.cols.emails.updateOne({ emailId }, { $setOnInsert: doc }, { upsert: true })
  if (!candidate.doNotContact) await enqueueJobTx(ctx, undefined, { jobId: emailId, tenantId: p.tenantId, kind: 'send_email', interviewId, runAt: now, payload: { emailId } })
  // Audit without the address (personal data).
  await audit(ctx, p, correlationId, { action: 'invite.queued', resourceType: 'email', resourceId: emailId, interviewId, metadata: { status: doc.status } })
  return listInvites(ctx, p, interviewId)
}

export async function listInvites(ctx: AppContext, p: Principal, interviewId: string) {
  requireUser(p, ['admin', 'recruiter', 'reviewer'])
  return ctx.cols.emails.find({ tenantId: p.tenantId, interviewId }, hide).sort({ createdAt: -1 }).toArray()
}

/** Job handler: deliver one invite. Already-sent emails are never sent again. */
export async function sendEmailJob(ctx: AppContext, job: JobDoc) {
  const emailId = String(job.payload.emailId)
  const email = await ctx.cols.emails.findOne({ emailId, tenantId: job.tenantId })
  if (!email || email.status === 'sent' || email.status === 'logged' || email.status === 'skipped') return
  const iv = await ctx.cols.interviews.findOne({ tenantId: job.tenantId, interviewId: email.interviewId })
  if (!iv) return
  const cand = await ctx.cols.candidates.findOne({ tenantId: job.tenantId, candidateId: iv.candidateId })
  if (cand?.doNotContact) {
    await ctx.cols.emails.updateOne({ emailId }, { $set: { status: 'skipped', error: 'Candidate asked not to be contacted' } })
    return
  }
  const tenant = await ctx.cols.tenants.findOne({ tenantId: job.tenantId })
  const { url } = candidateLink(ctx, iv)
  const name = cand?.name ?? 'there'
  const company = tenant?.name ?? 'the hiring team'
  const deadline = iv.deadlineAt.toUTCString()
  const text = [
    `Hi ${name},`,
    '',
    `${company} has invited you to an AI-assisted screening interview for "${iv.title}".`,
    `It has ${iv.questions.length} questions and takes about ${Math.round(iv.plannedDurationS / 60)} minutes. You can answer by voice or by typing, in English, Hindi or Telugu.`,
    '',
    `Start here: ${url}`,
    '',
    `Please complete it before ${deadline}. If you get disconnected, open the same link again — you will continue where you stopped.`,
    'A person at the company reviews every interview and makes the decision; the AI does not.',
    '',
    'This link is personal — please do not share it.',
    '',
    `— ${PRODUCT_NAME}, on behalf of ${company}`,
  ].join('\n')
  const html = `<p>Hi ${escapeHtml(name)},</p>
<p>${escapeHtml(company)} has invited you to an AI-assisted screening interview for <strong>${escapeHtml(iv.title)}</strong>.</p>
<p>It has ${iv.questions.length} questions and takes about ${Math.round(iv.plannedDurationS / 60)} minutes. You can answer by voice or by typing, in English, Hindi or Telugu.</p>
<p><a href="${escapeHtml(url)}" style="display:inline-block;padding:10px 18px;background:#4f46e5;color:#fff;border-radius:6px;text-decoration:none">Start your interview</a></p>
<p>Please complete it before ${escapeHtml(deadline)}. If you get disconnected, open the same link again — you will continue where you stopped.</p>
<p>A person at the company reviews every interview and makes the decision; the AI does not.</p>
<p style="color:#64748b;font-size:12px">This link is personal — please do not share it.</p>
<p style="color:#64748b;font-size:12px">— ${PRODUCT_NAME}, on behalf of ${escapeHtml(company)}</p>`

  try {
    const r = await ctx.email.send({ to: email.to, subject: email.subject, text, html, messageId: `<${emailId.replace(/:/g, '.')}@vivaxai.local>` })
    await ctx.cols.emails.updateOne(
      { emailId },
      { $set: { status: ctx.email.provider === 'smtp' ? 'sent' : 'logged', provider: ctx.email.provider, providerMessageId: r.providerMessageId, error: null, sentAt: ctx.now() }, $inc: { attempts: 1 } },
    )
  } catch (err) {
    const message = redact(err instanceof Error ? err.message : String(err)).slice(0, 300)
    await ctx.cols.emails.updateOne(
      { emailId },
      { $set: { status: job.attempts >= MAX_JOB_ATTEMPTS ? 'failed' : 'queued', provider: ctx.email.provider, error: message }, $inc: { attempts: 1 } },
    )
    throw err // let the job queue retry with back-off; the row returns to 'sent' on success
  }
}
