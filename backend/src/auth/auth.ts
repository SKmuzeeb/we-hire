import { createHmac, timingSafeEqual } from 'node:crypto'
import type { AppContext, Principal } from '../app/context.ts'
import { AppError } from '../app/errors.ts'
import { ID_PATTERN } from '../domain/ids.ts'

/**
 * Session tokens.
 *
 * Staff sign in with email + password (services/accounts.ts); a candidate's
 * token is scoped to one interview and travels inside their link. Tokens are
 * HMAC-SHA256 signed with AUTH_SECRET and carry the subject, tenant, session
 * version and expiry. The server never trusts a client-supplied tenant header:
 * the tenant comes from the signed token AND must match the user/candidate
 * record in the database, which must be active. A password reset bumps the
 * user's session version, which revokes every token issued before it.
 */

/** What is written inside a ticket (token). */
export interface TokenClaims {
  /** "user" = staff (admin, recruiter, reviewer); "candidate" = someone taking an interview. */
  kind: 'user' | 'candidate'
  /** Who: the user id or candidate id. */
  sub: string
  /** Which company (tenant) they belong to. */
  tid: string
  /** Candidate tokens are scoped to a single interview. */
  iid?: string
  /** 1 once the candidate has entered the code emailed to them. */
  ev?: 1
  /** Staff session version; must equal the user's `tokenVersion`. */
  ver?: number
  /** When the ticket stops working (seconds since 1970). */
  exp: number
}

/** Turn bytes or text into URL-safe base64, so the ticket can travel in a header or a link. */
const b64url = (buf: Buffer | string) => Buffer.from(buf).toString('base64url')

/**
 * Make the signature: a fingerprint of the ticket's content mixed with AUTH_SECRET (HMAC-SHA256).
 * Only the server knows the secret, so only the server can make a signature that matches.
 * Change one letter of the content and the signature no longer fits.
 */
function sign(secret: string, payload: string) {
  return createHmac('sha256', secret).update(payload).digest()
}

/**
 * Make a signed ticket (token).
 * Format: "<content>.<signature>". The content is readable JSON (who, which company, expiry),
 * and the signature proves the server made it. Staff sessions use 12 hours (services/accounts.ts).
 */
export function issueToken(secret: string, claims: Omit<TokenClaims, 'exp'>, ttlSeconds = 8 * 3600, now = Date.now()): string {
  if (secret.length < 32) throw new Error('AUTH_SECRET must be at least 32 characters')
  const payload = b64url(JSON.stringify({ ...claims, exp: Math.floor(now / 1000) + ttlSeconds }))
  return `${payload}.${b64url(sign(secret, payload))}`
}

/** The "not signed in" error (HTTP 401). The website shows the sign-in screen again when it gets this. */
const unauthorized = (msg = 'Missing or invalid credentials') => new AppError(401, 'unauthorized', msg)

/**
 * Check that a ticket is genuine and still valid. Throws 401 if anything is wrong.
 * This only checks the ticket itself; `authenticate` below also checks the database.
 */
export function verifyToken(secret: string, token: string, now = Date.now()): TokenClaims {
  // A ticket must be exactly two parts: "<content>.<signature>".
  const [payload, sig, extra] = token.split('.')
  if (!payload || !sig || extra !== undefined) throw unauthorized()
  // Re-make the signature from the content and compare. A changed or forged ticket won't match.
  // timingSafeEqual compares in constant time, so an attacker can't guess the signature by timing.
  const expected = sign(secret, payload)
  const given = Buffer.from(sig, 'base64url')
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw unauthorized()
  // The signature is good: read the content.
  let claims: TokenClaims
  try {
    claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as TokenClaims
  } catch {
    throw unauthorized()
  }
  // Too old? Then the user has to sign in again.
  if (claims.exp * 1000 < now) throw unauthorized('Token expired')
  // The ids inside must look like real ids (letters, digits, _ and -).
  if (!['user', 'candidate'].includes(claims.kind) || !ID_PATTERN.test(claims.sub) || !ID_PATTERN.test(claims.tid)) throw unauthorized()
  if (claims.kind === 'candidate' && (!claims.iid || !ID_PATTERN.test(claims.iid))) throw unauthorized()
  return claims
}

/**
 * Turn the Authorization header into "who is asking" (the principal).
 * Runs on every request (see the preHandler hook in api/server.ts). Besides checking the ticket,
 * it checks the database, so a user who was disabled after signing in is locked out straight away.
 */
export async function authenticate(ctx: AppContext, authorization: string | undefined): Promise<Principal> {
  // The header must look like "Bearer <ticket>".
  const match = authorization?.match(/^Bearer\s+(\S+)$/)
  if (!match) throw unauthorized()
  const claims = verifyToken(ctx.config.AUTH_SECRET, match[1]!)
  // The company must still exist and be active.
  const tenant = await ctx.cols.tenants.findOne({ tenantId: claims.tid, status: 'active' }, { projection: { _id: 0, tenantId: 1 } })
  if (!tenant) throw unauthorized()

  // Staff: the user must exist, be active, and really belong to the company named in the ticket.
  // The role (admin, recruiter, reviewer…) is read from the database, not trusted from the ticket.
  if (claims.kind === 'user') {
    const user = await ctx.cols.users.findOne({ userId: claims.sub }, { projection: { _id: 0, tenantId: 1, role: 1, status: 1, tokenVersion: 1 } })
    if (!user || user.status !== 'active' || user.tenantId !== claims.tid) throw unauthorized()
    // A password reset bumps tokenVersion, which signs out every older session.
    if ((claims.ver ?? 0) !== (user.tokenVersion ?? 0)) throw unauthorized('Your session ended. Sign in again.')
    return { kind: 'user', userId: claims.sub, tenantId: user.tenantId, role: user.role }
  }
  // Candidate (not part of the staff sign-in screen): the ticket must match their one interview.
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
