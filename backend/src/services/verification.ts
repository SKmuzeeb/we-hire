import { createHmac, randomInt, timingSafeEqual } from 'node:crypto'
import type { AppContext, Principal } from '../app/context.ts'
import { AppError, notFound } from '../app/errors.ts'
import { issueDevToken, maskEmail } from '../auth/devAuth.ts'
import { newId } from '../domain/ids.ts'
import { PRODUCT_NAME } from '../email/sender.ts'
import { redact } from '../observability/redact.ts'
import { audit } from './audit.ts'
import { candidateTokenTtl } from './interviews.ts'

export const CODE_TTL_S = 600
export const MAX_CODE_ATTEMPTS = 5
const RESEND_COOLDOWN_S = 30
const MAX_CODES_PER_HOUR = 5

const hashCode = (ctx: AppContext, interviewId: string, code: string) => createHmac('sha256', ctx.config.DEV_AUTH_SECRET).update(`otp:${interviewId}:${code}`).digest('hex')

function candidateOf(p: Principal) {
  if (p.kind !== 'candidate') throw new AppError(403, 'forbidden', 'Candidate access only')
  return p
}

/**
 * Email a 6-digit code to the candidate's address on file. Possessing the link
 * is not enough: whoever opens it must also control that inbox. Only an HMAC of
 * the code is stored; it expires after 10 minutes and allows 5 tries.
 */
export async function startVerification(ctx: AppContext, principal: Principal, correlationId: string) {
  const p = candidateOf(principal)
  const [iv, cand] = await Promise.all([
    ctx.cols.interviews.findOne({ tenantId: p.tenantId, interviewId: p.interviewId }),
    ctx.cols.candidates.findOne({ tenantId: p.tenantId, candidateId: p.candidateId }),
  ])
  if (!iv || !cand) throw notFound('Interview')
  const now = ctx.now()
  const recent = await ctx.cols.verificationCodes.find({ tenantId: p.tenantId, interviewId: p.interviewId, createdAt: { $gte: new Date(now.getTime() - 3600_000) } }).sort({ createdAt: -1 }).toArray()
  const last = recent[0]
  if (last && now.getTime() - last.createdAt.getTime() < RESEND_COOLDOWN_S * 1000) {
    const retryAfterS = Math.ceil(RESEND_COOLDOWN_S - (now.getTime() - last.createdAt.getTime()) / 1000)
    throw new AppError(429, 'too_many_requests', `Please wait ${retryAfterS}s before requesting another code`, { retryAfterS })
  }
  if (recent.length >= MAX_CODES_PER_HOUR) throw new AppError(429, 'too_many_requests', 'Too many codes requested. Try again in an hour.', { retryAfterS: 3600 })

  const code = String(randomInt(0, 1_000_000)).padStart(6, '0')
  await ctx.cols.verificationCodes.insertOne({ codeId: newId('otp'), tenantId: p.tenantId, interviewId: p.interviewId, codeHash: hashCode(ctx, p.interviewId, code), attempts: 0, expiresAt: new Date(now.getTime() + CODE_TTL_S * 1000), usedAt: null, createdAt: now })
  try {
    await ctx.email.send({
      to: cand.email,
      subject: `${code} is your ${PRODUCT_NAME} verification code`,
      text: `Hi ${cand.name},\n\nYour code to open the "${iv.title}" interview is: ${code}\n\nIt expires in 10 minutes. If you did not request it, ignore this email.\n\n— ${PRODUCT_NAME}`,
      html: `<p>Hi ${escapeHtml(cand.name)},</p><p>Your code to open the <strong>${escapeHtml(iv.title)}</strong> interview is:</p><p style="font-size:28px;font-weight:700;letter-spacing:6px">${code}</p><p>It expires in 10 minutes. If you did not request it, ignore this email.</p><p style="color:#64748b;font-size:12px">— ${PRODUCT_NAME}</p>`,
      messageId: `<otp.${p.interviewId}.${now.getTime()}@resilient-interview-swarm.local>`,
    })
  } catch (err) {
    throw new AppError(502, 'email_failed', 'Could not send the verification email. Try again shortly.', { detail: redact(err instanceof Error ? err.message : String(err)).slice(0, 200) })
  }
  await audit(ctx, p, correlationId, { action: 'candidate.verification_sent', resourceType: 'interview', resourceId: p.interviewId, interviewId: p.interviewId })
  return {
    sentTo: maskEmail(cand.email),
    expiresInS: CODE_TTL_S,
    // Log mode delivers nothing, so the code is shown on screen for local development only.
    ...(ctx.email.provider === 'log' ? { devCode: code } : {}),
  }
}

/** Check the code; on success return a candidate token marked as email-verified. */
export async function confirmVerification(ctx: AppContext, principal: Principal, correlationId: string, code: string) {
  const p = candidateOf(principal)
  const now = ctx.now()
  const doc = await ctx.cols.verificationCodes.findOne({ tenantId: p.tenantId, interviewId: p.interviewId, usedAt: null }, { sort: { createdAt: -1 } })
  if (!doc || doc.expiresAt <= now) throw new AppError(400, 'code_expired', 'This code has expired. Request a new one.')
  if (doc.attempts >= MAX_CODE_ATTEMPTS) throw new AppError(429, 'too_many_attempts', 'Too many wrong codes. Request a new one.')
  const given = Buffer.from(hashCode(ctx, p.interviewId, code), 'hex')
  const ok = timingSafeEqual(given, Buffer.from(doc.codeHash, 'hex'))
  if (!ok) {
    await ctx.cols.verificationCodes.updateOne({ codeId: doc.codeId }, { $inc: { attempts: 1 } })
    const left = MAX_CODE_ATTEMPTS - doc.attempts - 1
    throw new AppError(400, 'invalid_code', left > 0 ? `That code is not right. ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'Too many wrong codes. Request a new one.', { attemptsLeft: left })
  }
  // Single use: a second confirm with the same code fails.
  const used = await ctx.cols.verificationCodes.updateOne({ codeId: doc.codeId, usedAt: null }, { $set: { usedAt: now } })
  if (used.modifiedCount === 0) throw new AppError(400, 'code_expired', 'This code was already used. Request a new one.')
  const iv = await ctx.cols.interviews.findOne({ tenantId: p.tenantId, interviewId: p.interviewId }, { projection: { deadlineAt: 1 } })
  if (!iv) throw notFound('Interview')
  await audit(ctx, p, correlationId, { action: 'candidate.email_verified', resourceType: 'interview', resourceId: p.interviewId, interviewId: p.interviewId })
  return { token: issueDevToken(ctx.config.DEV_AUTH_SECRET, { kind: 'candidate', sub: p.candidateId, tid: p.tenantId, iid: p.interviewId, ev: 1 }, candidateTokenTtl(iv)) }
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
