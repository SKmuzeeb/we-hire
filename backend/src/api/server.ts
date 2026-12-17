import { randomUUID, timingSafeEqual } from 'node:crypto'
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify'
import cors from '@fastify/cors'
import { MongoError } from 'mongodb'
import type { AppContext, Principal } from '../app/context.ts'
import { AppError } from '../app/errors.ts'
import { authenticate, requireCandidateVerified } from '../auth/auth.ts'
import { checkDatabase } from '../db/setup.ts'
import { redact } from '../observability/redact.ts'
import { forgotPassword, googleSignIn, login, register, resendVerification, resetPassword, verifyEmail } from '../services/accounts.ts'
import { runBackground } from '../services/background.ts'
import { isOutageOpen } from '../services/outage.ts'
import { registerRoutes } from './routes.ts'
import { assertNoOperators, emailOnlyBody, googleBody, loginBody, parse, registerBody, resetPasswordBody, verifyEmailBody } from './validation.ts'
import { registerWebsite, splitUrl } from './website.ts'
import { handleCashfreeWebhook, handleRazorpayWebhook } from '../services/billing.ts'
import { twilioStatus, twilioTurn, twilioVoice } from '../services/sales.ts'

declare module 'fastify' {
  interface FastifyRequest {
    correlationId: string
    principal?: Principal
  }
}

export interface ServerOptions {
  corsOrigin: string
  logger: boolean
  /** Behind a proxy (Vercel), read the client IP from X-Forwarded-For. */
  trustProxy?: boolean
  /** Bearer secret for /internal/tick (Vercel Cron). Empty = the route is off. */
  cronSecret?: string
  /** Send HSTS (only when served over https). */
  https?: boolean
  /** Also serve the built website from this folder, with the API under /api (Zoho Catalyst AppSail). */
  websiteDir?: string
}

/**
 * Small per-IP limit for the sign-in endpoints, on top of the per-account lockout
 * and per-code attempt limits. In memory: each server instance counts on its own.
 */
function ipLimiter(max: number, windowMs: number) {
  const hits = new Map<string, number[]>()
  return (key: string, now = Date.now()) => {
    const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs)
    recent.push(now)
    hits.set(key, recent)
    if (hits.size > 10_000) for (const [k, v] of hits) if (now - v[v.length - 1]! >= windowMs) hits.delete(k)
    if (recent.length > max) throw new AppError(429, 'too_many_requests', 'Too many attempts from this network. Wait a few minutes and try again.', { retryAfterS: Math.ceil(windowMs / 1000) })
  }
}

export async function buildServer(ctx: AppContext, opts: ServerOptions): Promise<FastifyInstance> {
  const app = Fastify({
    bodyLimit: 1024 * 1024,
    // Request bodies are never logged (they contain candidate answers); auth headers are redacted.
    logger: opts.logger ? { level: 'info', redact: ['req.headers.authorization', 'req.headers.cookie'] } : false,
    genReqId: () => randomUUID(),
    trustProxy: opts.trustProxy ?? false,
    ...(opts.websiteDir ? { rewriteUrl: (req: { url?: string }) => splitUrl(req.url ?? '/') } : {}),
  })
  if (opts.websiteDir) registerWebsite(app, opts.websiteDir)
  await app.register(cors, {
    origin: opts.corsOrigin.split(',').map((s) => s.trim()),
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Correlation-Id'],
    exposedHeaders: ['X-Correlation-Id', 'Idempotent-Replayed'],
  })
  // Raw audio for server-side transcription.
  app.addContentTypeParser(/^audio\/.*/, { parseAs: 'buffer' }, (_req, body, done) => done(null, body))
  // Resume uploads: one PDF per request.
  app.addContentTypeParser('application/pdf', { parseAs: 'buffer' }, (_req, body, done) => done(null, body))
  // Interview-room camera snapshots (integrity evidence).
  app.addContentTypeParser(/^image\/(jpeg|png|webp)$/,{ parseAs: 'buffer' }, (_req, body, done) => done(null, body))
  // Any other type: allowed only when the body is empty. Some proxies (Zoho Catalyst AppSail) add a
  // Content-Type to body-less POST/DELETE requests, which must not turn into "415 Unsupported content type".
  app.addContentTypeParser('*', { parseAs: 'buffer' }, (_req, body, done) => (body.length === 0 ? done(null, undefined) : done(Object.assign(new Error('Unsupported content type'), { statusCode: 415 }), undefined)))

  app.decorateRequest('correlationId', '')
  // AI provider and model details never leave the server (they stay in the database, logs and Langfuse).
  app.addHook('preSerialization', async (_req, _reply, payload) => stripAiDetails(payload))
  app.addHook('onRequest', async (req, reply) => {
    const given = req.headers['x-correlation-id']
    req.correlationId = typeof given === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(given) ? given : req.id
    reply.header('X-Correlation-Id', req.correlationId)
    // API responses are private and never framed or sniffed.
    reply.header('Cache-Control', 'no-store')
    reply.header('X-Content-Type-Options', 'nosniff')
    reply.header('X-Frame-Options', 'DENY')
    reply.header('Referrer-Policy', 'no-referrer')
    if (opts.https) reply.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
  })
  app.addHook('preValidation', async (req) => {
    if (req.body !== undefined && !Buffer.isBuffer(req.body)) assertNoOperators(req.body)
  })

  app.setErrorHandler((err, req, reply) => {
    const problem = (status: number, code: string, title: string, extra: Record<string, unknown> = {}) =>
      reply.status(status).type('application/problem+json').send({ type: `https://vivaxai.dev/problems/${code}`, title, status, code, correlationId: req.correlationId, ...extra })
    if (err instanceof AppError) return problem(err.status, err.code, err.message, err.extra)
    const e = err as { statusCode?: number; code?: string; message?: string; name?: string }
    if (e.statusCode === 413) return problem(413, 'payload_too_large', 'Request body is too large')
    if (e.statusCode === 415) return problem(415, 'unsupported_media_type', 'Unsupported content type')
    if (e.code === 'FST_ERR_CTP_INVALID_JSON_BODY' || err instanceof SyntaxError) return problem(400, 'bad_request', 'Malformed JSON body')
    if (err instanceof MongoError) {
      req.log.error({ err: { name: err.name, code: (err as { code?: unknown }).code, message: redact(err.message) } }, 'database error')
      return problem(503, 'database_unavailable', 'The database is unavailable. Nothing was saved; retry with the same idempotency key.')
    }
    req.log.error({ err: { name: e.name, message: redact(e.message ?? '') } }, 'unhandled error')
    return problem(500, 'internal_error', 'Unexpected server error')
  })

  // ---------- Health (no auth, no secrets)
  app.get('/health', async () => ({ status: 'ok' }))
  app.get('/health/db', async (_req, reply) => {
    const started = performance.now()
    try {
      await ctx.database.db.command({ ping: 1 })
      const pingMs = Math.round(performance.now() - started)
      const check = await checkDatabase(ctx.database.db)
      const ok = check.ok && ctx.database.transactionsSupported
      return reply.status(ok ? 200 : 503).send({
        status: ok ? 'ok' : 'degraded',
        database: ctx.database.db.databaseName,
        pingMs,
        transactionsSupported: ctx.database.transactionsSupported,
        missingCollections: check.missingCollections,
        missingIndexes: check.missingIndexes,
        outageOpen: await isOutageOpen(ctx),
        hint: check.ok ? undefined : 'Run `npm run db:setup`.',
      })
    } catch {
      return reply.status(503).send({ status: 'down', database: ctx.database.db.databaseName, pingMs: null, transactionsSupported: ctx.database.transactionsSupported })
    }
  })
  // Public: says only whether the AI is ready. Provider and model names stay on the server (see logs / Langfuse).
  app.get('/health/llm', async () => {
    const { ok } = await ctx.llm.health()
    return { provider: ctx.llm.id === 'stub' ? 'stub' : 'hirenzo', ok, detail: ok ? 'ready' : 'unavailable' }
  })

  // ---------- Sign-up and sign-in (no token needed). Business rules live in services/accounts.ts.
  const authLimit = ipLimiter(30, 10 * 60_000)
  const limited = (req: FastifyRequest) => authLimit(`${req.ip}:${req.routeOptions.url}`)
  /** Create a company and its first admin; a 6-digit code is emailed to confirm the address. */
  app.post('/auth/register', async (req, reply) => {
    limited(req)
    return reply.status(201).send(await register(ctx, req.correlationId, parse(registerBody, req.body)))
  })
  /** Enter the emailed code → email confirmed and signed in. */
  app.post('/auth/verify-email', async (req) => {
    limited(req)
    return verifyEmail(ctx, req.correlationId, parse(verifyEmailBody, req.body))
  })
  app.post('/auth/resend-verification', async (req) => {
    limited(req)
    return resendVerification(ctx, parse(emailOnlyBody, req.body).email)
  })
  /** Email + password → session token. */
  app.post('/auth/login', async (req) => {
    limited(req)
    return login(ctx, req.correlationId, parse(loginBody, req.body))
  })
  /** "Continue with Google": the client id for the button (null = hidden), and the ID token Google gave the browser. */
  app.get('/auth/google/config', async () => ({ clientId: ctx.config.GOOGLE_CLIENT_ID || null }))
  app.post('/auth/google', async (req) => {
    limited(req)
    return googleSignIn(ctx, req.correlationId, parse(googleBody, req.body))
  })
  /** Email a reset code (also used by invited teammates to set their first password). */
  app.post('/auth/forgot-password', async (req) => {
    limited(req)
    return forgotPassword(ctx, parse(emailOnlyBody, req.body).email)
  })
  app.post('/auth/reset-password', async (req) => {
    limited(req)
    return resetPassword(ctx, req.correlationId, parse(resetPasswordBody, req.body))
  })

  // ---------- Scheduled background run (Vercel Cron). Off unless CRON_SECRET is set.
  if (opts.cronSecret) {
    const expected = `Bearer ${opts.cronSecret}`
    app.get('/internal/tick', async (req) => {
      const given = req.headers.authorization ?? ''
      if (given.length !== expected.length || !timingSafeEqual(Buffer.from(given), Buffer.from(expected))) throw new AppError(401, 'unauthorized', 'Missing or invalid credentials')
      const ran = await runBackground(ctx, { budgetMs: 45_000, onError: (err) => req.log.error({ err: redact(String(err)) }, 'background error') })
      return { status: 'ok', jobsRun: ran }
    })
  }

  // ---------- Payment webhooks (no token: trusted only after the signature check over the raw body)
  await app.register(async (scope) => {
    scope.removeContentTypeParser('application/json')
    scope.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => done(null, body))
    scope.post('/billing/razorpay/webhook', async (req) => {
      const sig = req.headers['x-razorpay-signature']
      return handleRazorpayWebhook(ctx, typeof req.body === 'string' ? req.body : '', typeof sig === 'string' ? sig : undefined)
    })
    // Cashfree: x-webhook-signature = base64 HMAC of (x-webhook-timestamp + raw body) with the secret key.
    scope.post('/billing/cashfree/webhook', async (req) => {
      const sig = req.headers['x-webhook-signature']
      const ts = req.headers['x-webhook-timestamp']
      return handleCashfreeWebhook(ctx, typeof req.body === 'string' ? req.body : '', typeof sig === 'string' ? sig : undefined, typeof ts === 'string' ? ts : undefined)
    })
  })

  // ---------- Twilio voice webhooks for AI sales calls (no token: each URL carries a per-call key)
  await app.register(async (scope) => {
    scope.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_req, body, done) => done(null, Object.fromEntries(new URLSearchParams(String(body)))))
    const args = (req: { query: unknown; body: unknown }) => [req.query as { callId?: string; k?: string }, (req.body ?? {}) as Record<string, string>] as const
    const twiml = (reply: { type: (t: string) => { send: (x: string) => unknown } }, x: string) => reply.type('text/xml').send(x)
    scope.post('/sales/twilio/voice', async (req, reply) => twiml(reply, await twilioVoice(ctx, ...args(req))))
    scope.post('/sales/twilio/turn', async (req, reply) => twiml(reply, await twilioTurn(ctx, ...args(req))))
    scope.post('/sales/twilio/status', async (req) => twilioStatus(ctx, ...args(req)))
  })

  // ---------- Authenticated API
  await app.register(async (scope) => {
    // Runs before EVERY route below: read the session token from the Authorization header,
    // check it (backend/src/auth/auth.ts), and remember who is asking as `req.principal`.
    // No ticket, or a bad or expired one → 401, and the route never runs.
    scope.addHook('preHandler', async (req) => {
      req.principal = await authenticate(ctx, req.headers.authorization)
      await requireCandidateVerified(ctx, req.principal, req.url.split('?')[0]!)
    })
    registerRoutes(scope, ctx)
  })
  return app
}

/** Response keys that would name the AI provider or model; removed from every JSON response. */
const AI_DETAIL_KEYS = new Set(['modelId', 'priceTable', 'questionPlanSource', 'chatModel', 'evalModel'])

export function stripAiDetails(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripAiDetails)
  if (!value || typeof value !== 'object' || value instanceof Date || Buffer.isBuffer(value)) return value
  if (typeof (value as { toHexString?: unknown }).toHexString === 'function') return value // ObjectId
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value)) if (!AI_DETAIL_KEYS.has(k)) out[k] = stripAiDetails(v)
  return out
}
