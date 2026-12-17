import { createHmac, randomInt, timingSafeEqual } from 'node:crypto'
import type { AppContext, Principal } from '../app/context.ts'
import { AppError, badRequest, conflict, forbidden, notFound } from '../app/errors.ts'
import { issueToken, maskEmail, requireUser } from '../auth/auth.ts'
import { burnPasswordCheck, hashPassword, passwordProblem, verifyPassword } from '../auth/passwords.ts'
import { isDuplicateKeyError, withTransaction } from '../db/collections.ts'
import type { AuthCodeDoc, UserDoc, UserRole } from '../db/types.ts'
import { newId, normalizeEmail } from '../domain/ids.ts'
import { PRODUCT_NAME } from '../email/sender.ts'
import { redact } from '../observability/redact.ts'
import { audit } from './audit.ts'
import { verifyGoogleIdToken } from '../auth/google.ts'

/** Staff sessions last 12 hours; after that the person signs in again. */
export const SESSION_TTL_S = 12 * 3600
export const MAX_FAILED_LOGINS = 5
const LOCK_MINUTES = 15
const CODE_TTL_S = { verify_email: 30 * 60, set_password: 30 * 60, invite: 72 * 3600 } as const
const MAX_CODE_ATTEMPTS = 5
const RESEND_COOLDOWN_S = 30
const MAX_CODES_PER_HOUR = 5
export const PLATFORM_TENANT_ID = 'tenant_platform'

type Purpose = AuthCodeDoc['purpose']

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
const hashCode = (ctx: AppContext, userId: string, purpose: Purpose, code: string) => createHmac('sha256', ctx.config.AUTH_SECRET).update(`auth:${purpose}:${userId}:${code}`).digest('hex')
const asPrincipal = (u: Pick<UserDoc, 'userId' | 'tenantId' | 'role'>): Principal => ({ kind: 'user', userId: u.userId, tenantId: u.tenantId, role: u.role })
const badLogin = () => new AppError(401, 'invalid_credentials', 'Email or password is incorrect')

function platformAdminEmails(ctx: AppContext) {
  const raw = ctx.config.PLATFORM_ADMIN_EMAILS
  return new Set(raw.split(',').map((e) => normalizeEmail(e)).filter(Boolean))
}

/** A signed-in session: the token plus who it belongs to. */
function session(ctx: AppContext, user: UserDoc) {
  return {
    token: issueToken(ctx.config.AUTH_SECRET, { kind: 'user', sub: user.userId, tid: user.tenantId, ver: user.tokenVersion ?? 0 }, SESSION_TTL_S),
    expiresInS: SESSION_TTL_S,
  }
}

/**
 * Email a 6-digit code. Only an HMAC of the code is stored; it is single use,
 * expires, allows 5 tries, and at most 5 can be requested per hour.
 */
async function sendCode(ctx: AppContext, user: UserDoc, purpose: Purpose, opts: { ttlS: number; invitedBy?: string; companyName?: string }) {
  const now = ctx.now()
  const recent = await ctx.cols.authCodes.find({ userId: user.userId, purpose, createdAt: { $gte: new Date(now.getTime() - 3600_000) } }).sort({ createdAt: -1 }).toArray()
  const last = recent[0]
  if (last && now.getTime() - last.createdAt.getTime() < RESEND_COOLDOWN_S * 1000) {
    const retryAfterS = Math.ceil(RESEND_COOLDOWN_S - (now.getTime() - last.createdAt.getTime()) / 1000)
    throw new AppError(429, 'too_many_requests', `Please wait ${retryAfterS}s before requesting another code`, { retryAfterS })
  }
  if (recent.length >= MAX_CODES_PER_HOUR) throw new AppError(429, 'too_many_requests', 'Too many codes requested. Try again in an hour.', { retryAfterS: 3600 })

  const code = String(randomInt(0, 1_000_000)).padStart(6, '0')
  const codeId = newId('ac')
  await ctx.cols.authCodes.insertOne({ codeId, userId: user.userId, purpose, codeHash: hashCode(ctx, user.userId, purpose, code), attempts: 0, expiresAt: new Date(now.getTime() + opts.ttlS * 1000), usedAt: null, createdAt: now })

  const link = `${ctx.config.FRONTEND_URL}/?${purpose === 'verify_email' ? 'verify' : 'reset'}=${encodeURIComponent(user.email)}`
  const hours = opts.ttlS >= 3600 ? `${Math.round(opts.ttlS / 3600)} hours` : `${Math.round(opts.ttlS / 60)} minutes`
  const [subject, intro] = opts.invitedBy
    ? [`You're invited to ${opts.companyName ?? 'a team'} on ${PRODUCT_NAME}`, `${opts.invitedBy} invited you to join ${opts.companyName ?? 'their team'} on ${PRODUCT_NAME}. Use this code to set your password:`]
    : purpose === 'verify_email'
      ? [`${code} is your ${PRODUCT_NAME} verification code`, `Use this code to confirm your email address:`]
      : [`${code} is your ${PRODUCT_NAME} password reset code`, `Use this code to set a new password:`]
  try {
    await ctx.email.send({
      to: user.email,
      subject,
      text: `Hi ${user.displayName},\n\n${intro} ${code}\n\nOr open ${link}\n\nThe code expires in ${hours}. If you did not ask for it, ignore this email.\n\n— ${PRODUCT_NAME}`,
      html: `<p>Hi ${escapeHtml(user.displayName)},</p><p>${escapeHtml(intro)}</p><p style="font-size:28px;font-weight:700;letter-spacing:6px">${code}</p><p><a href="${escapeHtml(link)}">Open ${PRODUCT_NAME}</a></p><p>The code expires in ${hours}. If you did not ask for it, ignore this email.</p><p style="color:#64748b;font-size:12px">— ${PRODUCT_NAME}</p>`,
      messageId: `<${codeId}@vivaxai.local>`,
    })
  } catch (err) {
    throw new AppError(502, 'email_failed', 'Could not send the email. Try again shortly.', { detail: redact(err instanceof Error ? err.message : String(err)).slice(0, 200) })
  }
  // Log mode delivers nothing, so the code is returned for local development only (never with EMAIL_PROVIDER=smtp).
  return { sentTo: maskEmail(user.email), ...(ctx.email.provider === 'log' ? { devCode: code } : {}) }
}

/** Ignore "wait 30 s" limits where answering differently would reveal whether an email has an account. */
async function sendCodeQuietly(ctx: AppContext, user: UserDoc, purpose: Purpose, ttlS: number) {
  try {
    return await sendCode(ctx, user, purpose, { ttlS })
  } catch (err) {
    if (err instanceof AppError && err.status === 429) return { sentTo: maskEmail(user.email) }
    throw err
  }
}

/** Check a code and mark it used. Throws a clear 400/429 when it is wrong, used or expired. */
async function consumeCode(ctx: AppContext, user: UserDoc, purpose: Purpose, code: string) {
  const now = ctx.now()
  const doc = await ctx.cols.authCodes.findOne({ userId: user.userId, purpose, usedAt: null }, { sort: { createdAt: -1 } })
  if (!doc || doc.expiresAt <= now) throw new AppError(400, 'code_expired', 'This code has expired. Request a new one.')
  if (doc.attempts >= MAX_CODE_ATTEMPTS) throw new AppError(429, 'too_many_attempts', 'Too many wrong codes. Request a new one.')
  const ok = timingSafeEqual(Buffer.from(hashCode(ctx, user.userId, purpose, code), 'hex'), Buffer.from(doc.codeHash, 'hex'))
  if (!ok) {
    await ctx.cols.authCodes.updateOne({ codeId: doc.codeId }, { $inc: { attempts: 1 } })
    const left = MAX_CODE_ATTEMPTS - doc.attempts - 1
    throw new AppError(400, 'invalid_code', left > 0 ? `That code is not right. ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'Too many wrong codes. Request a new one.', { attemptsLeft: left })
  }
  const used = await ctx.cols.authCodes.updateOne({ codeId: doc.codeId, usedAt: null }, { $set: { usedAt: now } })
  if (used.modifiedCount === 0) throw new AppError(400, 'code_expired', 'This code was already used. Request a new one.')
}

const findByEmail = (ctx: AppContext, email: string) => ctx.cols.users.findOne({ emailNormalized: normalizeEmail(email) })

/**
 * Create a company and its first admin. The account cannot sign in until the
 * emailed code is entered. An email listed in PLATFORM_ADMIN_EMAILS becomes the
 * product admin instead (no company is created).
 */
export async function register(ctx: AppContext, correlationId: string, body: { name: string; email: string; password: string; companyName: string }) {
  const problem = passwordProblem(body.password)
  if (problem) throw badRequest(problem)
  const emailNormalized = normalizeEmail(body.email)
  if (await findByEmail(ctx, emailNormalized)) throw conflict('An account with this email already exists. Sign in, or use "Forgot password".')

  const now = ctx.now()
  const isPlatform = platformAdminEmails(ctx).has(emailNormalized)
  const tenantId = isPlatform ? PLATFORM_TENANT_ID : newId('tenant')
  const user: UserDoc = {
    userId: newId('usr'),
    tenantId,
    email: body.email.trim(),
    emailNormalized,
    displayName: body.name,
    role: isPlatform ? 'platform_admin' : 'admin',
    status: 'active',
    passwordHash: await hashPassword(body.password),
    emailVerifiedAt: null,
    tokenVersion: 0,
    failedLogins: 0,
    lockedUntil: null,
    lastLoginAt: null,
    createdAt: now,
    updatedAt: now,
  }
  try {
    await withTransaction(ctx.database.client, async (session) => {
      if (isPlatform) await ctx.cols.tenants.updateOne({ tenantId }, { $setOnInsert: { tenantId, name: `${PRODUCT_NAME} (product admin)`, status: 'active', createdAt: now, updatedAt: now } }, { upsert: true, session })
      else await ctx.cols.tenants.insertOne({ tenantId, name: body.companyName, status: 'active', createdAt: now, updatedAt: now }, { session })
      await ctx.cols.users.insertOne(user, { session })
    })
  } catch (err) {
    if (isDuplicateKeyError(err)) throw conflict('An account with this email already exists. Sign in, or use "Forgot password".')
    throw err
  }
  await audit(ctx, asPrincipal(user), correlationId, { action: 'account.registered', resourceType: 'user', resourceId: user.userId })
  const sent = await sendCode(ctx, user, 'verify_email', { ttlS: CODE_TTL_S.verify_email })
  return { status: 'verification_required' as const, ...sent }
}

/** Email a new verification code. Always answers the same way so it does not reveal which emails have accounts. */
export async function resendVerification(ctx: AppContext, email: string) {
  const user = await findByEmail(ctx, email)
  if (user && !user.emailVerifiedAt && user.status === 'active') return { status: 'sent' as const, ...(await sendCodeQuietly(ctx, user, 'verify_email', CODE_TTL_S.verify_email)) }
  return { status: 'sent' as const, sentTo: maskEmail(normalizeEmail(email)) }
}

/** Enter the emailed code → the email is confirmed and the person is signed in. */
export async function verifyEmail(ctx: AppContext, correlationId: string, body: { email: string; code: string }) {
  const user = await findByEmail(ctx, body.email)
  if (!user || user.status !== 'active') throw new AppError(400, 'code_expired', 'This code has expired. Request a new one.')
  if (user.emailVerifiedAt) throw new AppError(409, 'already_verified', 'This email is already confirmed. Sign in with your password.')
  await consumeCode(ctx, user, 'verify_email', body.code)
  const now = ctx.now()
  await ctx.cols.users.updateOne({ userId: user.userId }, { $set: { emailVerifiedAt: now, lastLoginAt: now, updatedAt: now } })
  await audit(ctx, asPrincipal(user), correlationId, { action: 'account.email_verified', resourceType: 'user', resourceId: user.userId })
  return session(ctx, user)
}

/**
 * Email + password sign-in. Wrong email and wrong password give the same answer
 * in the same time. Five wrong passwords in a row lock the account for 15 minutes.
 */
export async function login(ctx: AppContext, correlationId: string, body: { email: string; password: string }) {
  const user = await findByEmail(ctx, body.email)
  if (!user?.passwordHash) {
    await burnPasswordCheck(body.password)
    throw badLogin()
  }
  const now = ctx.now()
  if (user.lockedUntil && user.lockedUntil > now) {
    const minutes = Math.ceil((user.lockedUntil.getTime() - now.getTime()) / 60_000)
    throw new AppError(429, 'account_locked', `Too many failed sign-ins. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}, or reset your password.`, { retryAfterS: minutes * 60 })
  }
  if (!(await verifyPassword(body.password, user.passwordHash))) {
    const failed = (user.failedLogins ?? 0) + 1
    const lock = failed >= MAX_FAILED_LOGINS
    await ctx.cols.users.updateOne({ userId: user.userId }, { $set: { failedLogins: lock ? 0 : failed, lockedUntil: lock ? new Date(now.getTime() + LOCK_MINUTES * 60_000) : null, updatedAt: now } })
    if (lock) await audit(ctx, asPrincipal(user), correlationId, { action: 'account.locked', resourceType: 'user', resourceId: user.userId })
    throw badLogin()
  }
  // The password is right, so it is safe to say why sign-in cannot continue.
  if (user.status !== 'active') throw forbidden('This account is disabled. Ask your company admin to turn it back on.')
  const tenant = await ctx.cols.tenants.findOne({ tenantId: user.tenantId }, { projection: { _id: 0, status: 1 } })
  if (tenant?.status !== 'active') throw forbidden('This company account is suspended. Contact support.')
  if (!user.emailVerifiedAt) {
    const sent = await sendCodeQuietly(ctx, user, 'verify_email', CODE_TTL_S.verify_email)
    throw new AppError(403, 'email_not_verified', 'Confirm your email first. We sent you a new code.', sent)
  }
  await ctx.cols.users.updateOne({ userId: user.userId }, { $set: { failedLogins: 0, lockedUntil: null, lastLoginAt: now, updatedAt: now } })
  await audit(ctx, asPrincipal(user), correlationId, { action: 'account.signed_in', resourceType: 'user', resourceId: user.userId })
  return session(ctx, user)
}

/**
 * "Continue with Google" (sign in and sign up). The ID token is verified on the server.
 *   Account exists (by linked Google account, or same email) → signed in; Google account linked; email confirmed.
 *   No account + sign-up with a company name → company and its admin are created, already verified, no password
 *     ("Forgot password" adds one later). An email in PLATFORM_ADMIN_EMAILS becomes the product admin instead.
 *   No account + sign-in → account_not_found (the page offers "Create account").
 */
export async function googleSignIn(ctx: AppContext, correlationId: string, body: { credential: string; mode: 'signin' | 'register'; companyName?: string }) {
  if (!ctx.config.GOOGLE_CLIENT_ID) throw new AppError(503, 'google_not_configured', 'Sign in with Google is not set up yet. Use your email and password.')
  const g = await (ctx.verifyGoogle ?? verifyGoogleIdToken)(body.credential, ctx.config.GOOGLE_CLIENT_ID)
  if (!g.emailVerified) throw new AppError(403, 'google_email_unverified', 'Your Google email is not verified. Verify it with Google, or sign up with email and password.')
  const emailNormalized = normalizeEmail(g.email)
  const now = ctx.now()
  const user = (await ctx.cols.users.findOne({ googleSub: g.sub })) ?? (await findByEmail(ctx, emailNormalized))
  if (user) {
    if (user.googleSub && user.googleSub !== g.sub) throw new AppError(409, 'google_account_mismatch', 'This email is linked to a different Google account. Sign in with your password.')
    if (user.status !== 'active') throw forbidden('This account is disabled. Ask your company admin to turn it back on.')
    const tenant = await ctx.cols.tenants.findOne({ tenantId: user.tenantId }, { projection: { _id: 0, status: 1 } })
    if (tenant?.status !== 'active') throw forbidden('This company account is suspended. Contact support.')
    // Google has confirmed this email: link the account, confirm the email, clear any lock.
    await ctx.cols.users.updateOne({ userId: user.userId }, { $set: { googleSub: g.sub, emailVerifiedAt: user.emailVerifiedAt ?? now, failedLogins: 0, lockedUntil: null, lastLoginAt: now, updatedAt: now } })
    await audit(ctx, asPrincipal(user), correlationId, { action: 'account.signed_in_google', resourceType: 'user', resourceId: user.userId })
    return { ...session(ctx, user), created: false }
  }
  if (body.mode === 'signin') throw new AppError(404, 'account_not_found', 'There is no HIRENZO account for this Google email yet. Choose "Create account" to sign up with Google.')
  const isPlatform = platformAdminEmails(ctx).has(emailNormalized)
  const companyName = body.companyName?.trim()
  if (!isPlatform && !companyName) throw badRequest('Enter your company name, then continue with Google.')
  const tenantId = isPlatform ? PLATFORM_TENANT_ID : newId('tenant')
  const fresh: UserDoc = {
    userId: newId('usr'),
    tenantId,
    email: g.email,
    emailNormalized,
    displayName: g.name,
    role: isPlatform ? 'platform_admin' : 'admin',
    status: 'active',
    passwordHash: null,
    googleSub: g.sub,
    emailVerifiedAt: now,
    tokenVersion: 0,
    failedLogins: 0,
    lockedUntil: null,
    lastLoginAt: now,
    createdAt: now,
    updatedAt: now,
  }
  try {
    await withTransaction(ctx.database.client, async (s) => {
      if (isPlatform) await ctx.cols.tenants.updateOne({ tenantId }, { $setOnInsert: { tenantId, name: `${PRODUCT_NAME} (product admin)`, status: 'active', createdAt: now, updatedAt: now } }, { upsert: true, session: s })
      else await ctx.cols.tenants.insertOne({ tenantId, name: companyName!, status: 'active', createdAt: now, updatedAt: now }, { session: s })
      await ctx.cols.users.insertOne(fresh, { session: s })
    })
  } catch (err) {
    if (isDuplicateKeyError(err)) throw conflict('An account with this email already exists. Sign in instead.')
    throw err
  }
  await audit(ctx, asPrincipal(fresh), correlationId, { action: 'account.registered_google', resourceType: 'user', resourceId: fresh.userId })
  return { ...session(ctx, fresh), created: true }
}

/** "Forgot password": email a reset code if the account exists. The answer never says whether it does. */
export async function forgotPassword(ctx: AppContext, email: string) {
  const user = await findByEmail(ctx, email)
  if (user && user.status === 'active') return { status: 'sent' as const, ...(await sendCodeQuietly(ctx, user, 'set_password', CODE_TTL_S.set_password)) }
  return { status: 'sent' as const, sentTo: maskEmail(normalizeEmail(email)) }
}

/**
 * Set a new password with an emailed code (forgot password, or an invited
 * teammate's first password). Signs out every older session and signs in.
 */
export async function resetPassword(ctx: AppContext, correlationId: string, body: { email: string; code: string; password: string }) {
  const problem = passwordProblem(body.password)
  if (problem) throw badRequest(problem)
  const user = await findByEmail(ctx, body.email)
  if (!user || user.status !== 'active') throw new AppError(400, 'code_expired', 'This code has expired. Request a new one.')
  await consumeCode(ctx, user, 'set_password', body.code)
  const now = ctx.now()
  const tokenVersion = (user.tokenVersion ?? 0) + 1
  await ctx.cols.users.updateOne(
    { userId: user.userId },
    { $set: { passwordHash: await hashPassword(body.password), emailVerifiedAt: user.emailVerifiedAt ?? now, tokenVersion, failedLogins: 0, lockedUntil: null, lastLoginAt: now, updatedAt: now } },
  )
  await audit(ctx, asPrincipal(user), correlationId, { action: 'account.password_set', resourceType: 'user', resourceId: user.userId })
  return session(ctx, { ...user, tokenVersion })
}

/** Change the password while signed in. Other sessions are signed out; this one gets a fresh token. */
export async function changePassword(ctx: AppContext, p: Principal, correlationId: string, body: { currentPassword: string; newPassword: string }) {
  if (p.kind !== 'user') throw forbidden()
  const problem = passwordProblem(body.newPassword)
  if (problem) throw badRequest(problem)
  const user = await ctx.cols.users.findOne({ userId: p.userId })
  if (!user?.passwordHash || !(await verifyPassword(body.currentPassword, user.passwordHash))) throw new AppError(400, 'invalid_credentials', 'Your current password is not right')
  const tokenVersion = (user.tokenVersion ?? 0) + 1
  await ctx.cols.users.updateOne({ userId: user.userId }, { $set: { passwordHash: await hashPassword(body.newPassword), tokenVersion, updatedAt: ctx.now() } })
  await audit(ctx, p, correlationId, { action: 'account.password_changed', resourceType: 'user', resourceId: user.userId })
  return session(ctx, { ...user, tokenVersion })
}

/** Sign out everywhere: bump the session version so every token stops working. */
export async function logoutEverywhere(ctx: AppContext, p: Principal, correlationId: string) {
  if (p.kind !== 'user') throw forbidden()
  await ctx.cols.users.updateOne({ userId: p.userId }, { $inc: { tokenVersion: 1 }, $set: { updatedAt: ctx.now() } })
  await audit(ctx, p, correlationId, { action: 'account.signed_out_everywhere', resourceType: 'user', resourceId: p.userId })
  return { status: 'signed_out' as const }
}

// ---------------------------------------------------------------- Team (company admins)

const memberView = (u: UserDoc) => ({
  userId: u.userId,
  displayName: u.displayName,
  email: u.email,
  role: u.role,
  status: u.status,
  // Pending only until they first get in: a password, a linked Google account or any sign-in makes them active.
  invitePending: !u.passwordHash && !u.googleSub && !u.lastLoginAt,
  emailVerified: Boolean(u.emailVerifiedAt),
  lastLoginAt: u.lastLoginAt ?? null,
  createdAt: u.createdAt,
})

export async function listTeam(ctx: AppContext, p: Principal) {
  requireUser(p, ['admin', 'recruiter', 'reviewer'])
  const users = await ctx.cols.users.find({ tenantId: p.tenantId }, { projection: { _id: 0, passwordHash: 0 } }).sort({ createdAt: 1 }).toArray()
  return users.map((u) => memberView(u as UserDoc))
}

/** Add a teammate: they get an email with a code to set their own password (valid 3 days). */
export async function inviteTeammate(ctx: AppContext, p: Principal, correlationId: string, body: { name: string; email: string; role: Exclude<UserRole, 'platform_admin'> }) {
  requireUser(p, ['admin'])
  const emailNormalized = normalizeEmail(body.email)
  if (platformAdminEmails(ctx).has(emailNormalized)) throw conflict('This email is reserved for the product admin')
  if (await findByEmail(ctx, emailNormalized)) throw conflict('Someone with this email already has an account')
  const now = ctx.now()
  const user: UserDoc = { userId: newId('usr'), tenantId: p.tenantId, email: body.email.trim(), emailNormalized, displayName: body.name, role: body.role, status: 'active', passwordHash: null, emailVerifiedAt: null, tokenVersion: 0, failedLogins: 0, lockedUntil: null, lastLoginAt: null, createdAt: now, updatedAt: now }
  try {
    await ctx.cols.users.insertOne(user)
  } catch (err) {
    if (isDuplicateKeyError(err)) throw conflict('Someone with this email already has an account')
    throw err
  }
  await audit(ctx, p, correlationId, { action: 'team.invited', resourceType: 'user', resourceId: user.userId, metadata: { role: body.role } })
  const sent = await sendInviteCode(ctx, p, user)
  return { member: memberView(user), ...sent }
}

async function sendInviteCode(ctx: AppContext, p: Principal, user: UserDoc) {
  if (p.kind !== 'user') throw forbidden()
  const [inviter, tenant] = await Promise.all([
    ctx.cols.users.findOne({ userId: p.userId }, { projection: { _id: 0, displayName: 1 } }),
    ctx.cols.tenants.findOne({ tenantId: p.tenantId }, { projection: { _id: 0, name: 1 } }),
  ])
  return sendCode(ctx, user, 'set_password', { ttlS: CODE_TTL_S.invite, invitedBy: inviter?.displayName ?? 'Your admin', companyName: tenant?.name })
}

export async function resendTeamInvite(ctx: AppContext, p: Principal, userId: string) {
  requireUser(p, ['admin'])
  const user = await ctx.cols.users.findOne({ tenantId: p.tenantId, userId })
  if (!user) throw notFound('Team member')
  if (user.passwordHash) throw conflict('This person already set a password')
  return sendInviteCode(ctx, p, user)
}

/** Change a teammate's role or turn their access off/on. A company always keeps at least one active admin. */
export async function updateTeammate(ctx: AppContext, p: Principal, correlationId: string, userId: string, body: { role?: Exclude<UserRole, 'platform_admin'>; status?: 'active' | 'disabled' }) {
  requireUser(p, ['admin'])
  if (userId === p.userId) throw badRequest('You cannot change your own role or access. Ask another admin.')
  const user = await ctx.cols.users.findOne({ tenantId: p.tenantId, userId })
  if (!user) throw notFound('Team member')
  const losesAdmin = user.role === 'admin' && ((body.role && body.role !== 'admin') || body.status === 'disabled')
  if (losesAdmin) {
    const admins = await ctx.cols.users.countDocuments({ tenantId: p.tenantId, role: 'admin', status: 'active' })
    if (admins <= 1) throw conflict('A company needs at least one active admin')
  }
  const set: Partial<UserDoc> = { updatedAt: ctx.now() }
  if (body.role) set.role = body.role
  if (body.status) set.status = body.status
  // Turning access off also ends their current sessions straight away.
  await ctx.cols.users.updateOne({ tenantId: p.tenantId, userId }, { $set: set, ...(body.status === 'disabled' ? { $inc: { tokenVersion: 1 } } : {}) })
  await audit(ctx, p, correlationId, { action: 'team.updated', resourceType: 'user', resourceId: userId, metadata: { ...(body.role ? { role: body.role } : {}), ...(body.status ? { status: body.status } : {}) } })
  const updated = await ctx.cols.users.findOne({ tenantId: p.tenantId, userId })
  return memberView(updated!)
}
