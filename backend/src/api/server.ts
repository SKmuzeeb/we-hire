import { randomUUID } from 'node:crypto'
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify'
import cors from '@fastify/cors'
import { MongoError } from 'mongodb'
import type { AppContext, Principal } from '../app/context.ts'
import { AppError } from '../app/errors.ts'
import { authenticate } from '../auth/devAuth.ts'
import { checkDatabase } from '../db/setup.ts'
import { redact } from '../observability/redact.ts'
import { registerRoutes } from './routes.ts'
import { assertNoOperators } from './validation.ts'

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
    bodyLimit: 64 * 1024,
    // Request bodies are never logged (they may contain candidate answers); auth headers are redacted.
    logger: opts.logger ? { level: 'info', redact: ['req.headers.authorization', 'req.headers.cookie'] } : false,
    genReqId: () => randomUUID(),
  })
  await app.register(cors, { origin: opts.corsOrigin.split(',').map((s) => s.trim()), allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Correlation-Id'] })

  app.decorateRequest('correlationId', '')
  app.addHook('onRequest', async (req, reply) => {
    const given = req.headers['x-correlation-id']
    req.correlationId = typeof given === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(given) ? given : req.id
    reply.header('X-Correlation-Id', req.correlationId)
  })
  app.addHook('preValidation', async (req) => {
    if (req.body !== undefined) assertNoOperators(req.body)
  })

  app.setErrorHandler((err, req, reply) => {
    const problem = (status: number, code: string, title: string, extra: Record<string, unknown> = {}) =>
      reply.status(status).type('application/problem+json').send({ type: `https://exterview.dev/problems/${code}`, title, status, code, correlationId: req.correlationId, ...extra })

    if (err instanceof AppError) return problem(err.status, err.code, err.message, err.extra)
    if ((err as { statusCode?: number }).statusCode === 413) return problem(413, 'payload_too_large', 'Request body is too large')
    if ((err as { code?: string }).code === 'FST_ERR_CTP_INVALID_JSON_BODY' || err instanceof SyntaxError) return problem(400, 'bad_request', 'Malformed JSON body')
    if (err instanceof MongoError) {
      req.log.error({ err: { name: err.name, code: (err as { code?: unknown }).code, message: redact(err.message) } }, 'database error')
      // Never claim success when the database failed.
      return problem(503, 'database_unavailable', 'The database is unavailable. Nothing was saved; retry with the same idempotency key.')
    }
    req.log.error({ err: { name: (err as Error).name, message: redact((err as Error).message ?? '') } }, 'unhandled error')
    return problem(500, 'internal_error', 'Unexpected server error')
  })

  // ---------- Health (no auth, no secrets) ----------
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
        hint: check.ok ? undefined : 'Run `npm run db:setup`.',
      })
    } catch {
      return reply.status(503).send({ status: 'down', database: ctx.database.db.databaseName, pingMs: null, transactionsSupported: ctx.database.transactionsSupported })
    }
  })

  app.get('/health/llm', async () => ({ provider: ctx.llm.id, ...(await ctx.llm.health()) }))

  // ---------- Authenticated API ----------
  const authed = async (req: FastifyRequest) => {
    req.principal = await authenticate(ctx, req.headers.authorization)
  }
  await app.register(async (scope) => {
    scope.addHook('preHandler', authed)
    registerRoutes(scope, ctx)
  })

  return app
}
