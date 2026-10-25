import { createHmac, timingSafeEqual } from 'node:crypto'
import type { AppContext, Principal } from '../app/context.ts'
import { AppError } from '../app/errors.ts'
import { ID_PATTERN } from '../domain/ids.ts'

/**
 * DEVELOPMENT-ONLY authentication. NOT PRODUCTION-READY.
 *
 * Tokens are HMAC-SHA256 signed with DEV_AUTH_SECRET and carry the subject,
 * tenant and expiry. The server never trusts a client-supplied tenant header:
 * the tenant comes from the signed token AND must match the user/candidate
 * record in the database, which must be active. Production needs a real
 * identity provider (OIDC), key rotation, revocation and MFA — see docs/SECURITY.md.
 */

export interface DevTokenClaims {
  kind: 'user' | 'candidate'
  sub: string
  tid: string
  /** Candidate tokens are scoped to a single interview. */
  iid?: string
  /** 1 once the candidate has entered the code emailed to them. */
  ev?: 1
  exp: number
}

const b64url = (buf: Buffer | string) => Buffer.from(buf).toString('base64url')

function sign(secret: string, payload: string) {
  return createHmac('sha256', secret).update(payload).digest()
}

export function issueDevToken(secret: string, claims: Omit<DevTokenClaims, 'exp'>, ttlSeconds = 8 * 3600, now = Date.now()): string {
  if (secret.length < 32) throw new Error('DEV_AUTH_SECRET must be at least 32 characters')
  const payload = b64url(JSON.stringify({ ...claims, exp: Math.floor(now / 1000) + ttlSeconds }))
  return `${payload}.${b64url(sign(secret, payload))}`
}

const unauthorized = (msg = 'Missing or invalid credentials') => new AppError(401, 'unauthorized', msg)

export function verifyDevToken(secret: string, token: string, now = Date.now()): DevTokenClaims {
  const [payload, sig, extra] = token.split('.')
  if (!payload || !sig || extra !== undefined) throw unauthorized()
  const expected = sign(secret, payload)
  const given = Buffer.from(sig, 'base64url')
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw unauthorized()
  let claims: DevTokenClaims
  try {
    claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as DevTokenClaims
  } catch {
    throw unauthorized()
  }
  if (claims.exp * 1000 < now) throw unauthorized('Token expired')
  if (!['user', 'candidate'].includes(claims.kind) || !ID_PATTERN.test(claims.sub) || !ID_PATTERN.test(claims.tid)) throw unauthorized()
  if (claims.kind === 'candidate' && (!claims.iid || !ID_PATTERN.test(claims.iid))) throw unauthorized()
  return claims
}

/** Resolve an Authorization header into a principal backed by active database records. */
export async function authenticate(ctx: AppContext, authorization: string | undefined): Promise<Principal> {
  const match = authorization?.match(/^Bearer\s+(\S+)$/)
  if (!match) throw unauthorized()
  const claims = verifyDevToken(ctx.config.DEV_AUTH_SECRET, match[1]!)
  const tenant = await ctx.cols.tenants.findOne({ tenantId: claims.tid, status: 'active' }, { projection: { _id: 0, tenantId: 1 } })
  if (!tenant) throw unauthorized()

  if (claims.kind === 'user') {
    const user = await ctx.cols.users.findOne({ userId: claims.sub }, { projection: { _id: 0, tenantId: 1, role: 1, status: 1 } })
    if (!user || user.status !== 'active' || user.tenantId !== claims.tid) throw unauthorized()
    return { kind: 'user', userId: claims.sub, tenantId: user.tenantId, role: user.role }
  }
  const interview = await ctx.cols.interviews.findOne(
    { tenantId: claims.tid, interviewId: claims.iid!, candidateId: claims.sub },
    { projection: { _id: 0, interviewId: 1 } },
  )
  if (!interview) throw unauthorized()
  return { kind: 'candidate', candidateId: claims.sub, tenantId: claims.tid, interviewId: claims.iid!, emailVerified: claims.ev === 1 }
}

/** With CANDIDATE_EMAIL_OTP on, a candidate may only request/enter the email code until verified. */
export async function requireCandidateVerified(ctx: AppContext, p: Principal, path: string) {
  if (p.kind !== 'candidate' || p.emailVerified || !ctx.config.CANDIDATE_EMAIL_OTP || path.startsWith('/candidate/verify/')) return
  const [cand, iv] = await Promise.all([
    ctx.cols.candidates.findOne({ tenantId: p.tenantId, candidateId: p.candidateId }, { projection: { _id: 0, email: 1 } }),
    ctx.cols.interviews.findOne({ tenantId: p.tenantId, interviewId: p.interviewId }, { projection: { _id: 0, status: 1, deadlineAt: 1 } }),
  ])
  // G2: an expired link says so straight away — no point asking for an email code first.
  const linkExpired = Boolean(iv && (iv.status === 'expired' || (iv.status === 'scheduled' && ctx.now().getTime() >= iv.deadlineAt.getTime())))
  throw new AppError(403, 'verification_required', 'Verify your email to open this interview', { maskedEmail: maskEmail(cand?.email ?? ''), linkExpired, deadlineAt: iv?.deadlineAt ?? null })
}

/** "skmuzeeb9666@gmail.com" → "sk••••••66@gmail.com" */
export function maskEmail(email: string) {
  const [local = '', domain = ''] = email.split('@')
  if (!domain) return ''
  const keep = local.length <= 4 ? 1 : 2
  return `${local.slice(0, keep)}${'•'.repeat(Math.max(2, local.length - keep * 2))}${local.length > 4 ? local.slice(-2) : ''}@${domain}`
}

type Role = 'admin' | 'recruiter' | 'reviewer' | 'platform_admin'

export function requireUser(p: Principal, roles: Role[]): asserts p is Extract<Principal, { kind: 'user' }> {
  if (p.kind !== 'user' || !roles.includes(p.role)) throw new AppError(403, 'forbidden', 'You do not have permission for this action')
}

/** Candidates may only touch their own interview; staff may touch any interview in their tenant. */
export function requireInterviewAccess(p: Principal, interviewId: string, staffRoles: Role[] = ['admin', 'recruiter']) {
  if (p.kind === 'candidate') {
    if (p.interviewId !== interviewId) throw new AppError(404, 'not_found', 'Interview not found')
    return
  }
  requireUser(p, staffRoles)
}
