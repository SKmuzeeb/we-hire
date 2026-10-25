import { randomUUID } from 'node:crypto'
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify'
import cors from '@fastify/cors'
import { MongoError } from 'mongodb'
import type { AppContext, Principal } from '../app/context.ts'
import { AppError } from '../app/errors.ts'
import { authenticate, issueDevToken, requireCandidateVerified } from '../auth/devAuth.ts'
import { checkDatabase } from '../db/setup.ts'
import { redact } from '../observability/redact.ts'
import { isOutageOpen } from '../services/outage.ts'
import { registerRoutes } from './routes.ts'
import { assertNoOperators, devLoginBody, parse } from './validation.ts'

declare module 'fastify' {
  interface FastifyRequest {
    correlationId: string
    principal?: Principal
  }
}

export interface ServerOptions {
  corsOrigin: string
  logger: boolean
}

export async function buildServer(ctx: AppContext, opts: ServerOptions): Promise<FastifyInstance> {
  const app = Fastify({
    bodyLimit: 1024 * 1024,
    // Request bodies are never logged (they contain candidate answers); auth headers are redacted.
    logger: opts.logger ? { level: 'info', redact: ['req.headers.authorization', 'req.headers.cookie'] } : false,
    genReqId: () => randomUUID(),
  })
  await app.register(cors, {
    origin: opts.corsOrigin.split(',').map((s) => s.trim()),
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Correlation-Id'],
    exposedHeaders: ['X-Correlation-Id', 'Idempotent-Replayed'],
  })
  // Raw audio for server-side transcription.
  app.addContentTypeParser(/^audio\/.*/, { parseAs: 'buffer' }, (_req, body, done) => done(null, body))

  app.decorateRequest('correlationId', '')
  app.addHook('onRequest', async (req, reply) => {
    const given = req.headers['x-correlation-id']
    req.correlationId = typeof given === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(given) ? given : req.id
    reply.header('X-Correlation-Id', req.correlationId)
  })
  app.addHook('preValidation', async (req) => {
    if (req.body !== undefined && !Buffer.isBuffer(req.body)) assertNoOperators(req.body)
  })

  app.setErrorHandler((err, req, reply) => {
    const problem = (status: number, code: string, title: string, extra: Record<string, unknown> = {}) =>
      reply.status(status).type('application/problem+json').send({ type: `https://resilient-interview-swarm.dev/problems/${code}`, title, status, code, correlationId: req.correlationId, ...extra })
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
  app.get('/health/llm', async () => ({ provider: ctx.llm.id, chatModel: ctx.llm.chatModel, evalModel: ctx.llm.evalModel, ...(await ctx.llm.health()) }))

  // ---------- DEVELOPMENT-ONLY sign-in (disabled unless DEV_LOGIN_ENABLED=true)
  if (ctx.config.DEV_LOGIN_ENABLED) {
    app.get('/dev/users', async () => {
      const [users, tenants] = await Promise.all([
        ctx.cols.users.find({ status: 'active' }, { projection: { _id: 0, userId: 1, displayName: 1, role: 1, tenantId: 1 } }).sort({ tenantId: 1, role: 1 }).toArray(),
        ctx.cols.tenants.find({}, { projection: { _id: 0, tenantId: 1, name: 1 } }).toArray(),
      ])
      const names = new Map(tenants.map((t) => [t.tenantId, t.name]))
      return users.map((u) => ({ ...u, tenantName: names.get(u.tenantId) ?? u.tenantId }))
    })
    app.post('/dev/login', async (req: FastifyRequest) => {
      const { userId } = parse(devLoginBody, req.body)
      const user = await ctx.cols.users.findOne({ userId, status: 'active' })
      if (!user) throw new AppError(401, 'unauthorized', 'Unknown or inactive user')
      return { token: issueDevToken(ctx.config.DEV_AUTH_SECRET, { kind: 'user', sub: user.userId, tid: user.tenantId }), userId: user.userId, role: user.role, tenantId: user.tenantId, displayName: user.displayName }
    })
  }

  // ---------- Authenticated API
  await app.register(async (scope) => {
    scope.addHook('preHandler', async (req) => {
      req.principal = await authenticate(ctx, req.headers.authorization)
      await requireCandidateVerified(ctx, req.principal, req.url.split('?')[0]!)
    })
    registerRoutes(scope, ctx)
  })
  return app
}
