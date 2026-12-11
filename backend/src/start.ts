import { buildServer, type ServerOptions } from './api/server.ts'
import { createContext } from './app/createContext.ts'
import { ConfigError, loadConfig } from './config/env.ts'
import { connectDatabase, DatabaseConnectionError } from './db/client.ts'
import { checkDatabase } from './db/setup.ts'
import { redact } from './observability/redact.ts'
import { shutdownLangfuse } from './observability/langfuse.ts'
import { startWorker } from './services/worker.ts'

/**
 * API process. With RUN_WORKER=true it also runs the job worker (single-process setup).
 * `extra` adds hosting options (Zoho Catalyst: serve the website too, see catalyst.ts).
 */
export async function startServer(extra: Partial<ServerOptions> = {}) {
  const cfg = loadConfig()
  const database = await connectDatabase(cfg.MONGODB_URI, cfg.MONGODB_DB_NAME)
  if (!database.transactionsSupported) {
    await database.close()
    throw new DatabaseConnectionError('MongoDB deployment does not support transactions', 'Use a replica set (every Atlas cluster, including M0 free tier, is one).')
  }

  const ctx = createContext(cfg, database)
  const app = await buildServer(ctx, { corsOrigin: cfg.CORS_ORIGIN, logger: true, cronSecret: cfg.CRON_SECRET, ...extra })
  const worker = cfg.RUN_WORKER ? startWorker(ctx, { pollMs: cfg.WORKER_POLL_MS, concurrency: 4, onError: (err) => app.log.error({ err: redact(String(err)) }, 'worker error') }) : null
  await app.listen({ port: cfg.PORT, host: cfg.HOST })
  app.log.info(`LLM: ${ctx.llm.id}; database: ${cfg.MONGODB_DB_NAME}; worker: ${worker ? 'in-process' : 'separate'}; email: ${ctx.email.provider}`)
  void checkDatabase(database.db)
    .then((schema) => {
      if (!schema.ok) app.log.warn(`[startup] Database schema incomplete (${[...schema.missingCollections, ...schema.missingIndexes].length} items). Run: npm run db:setup`)
    })
    .catch((err: unknown) => app.log.error({ err: redact(err instanceof Error ? (err.stack ?? err.message) : String(err)) }, 'startup database check failed'))

  let shuttingDown = false
  const shutdown = async (signal: string) => {
    if (shuttingDown) return
    shuttingDown = true
    app.log.info(`${signal} received — shutting down gracefully`)
    await worker?.stop()
    await app.close()
    await shutdownLangfuse()
    await database.close()
    process.exit(0)
  }
  process.on('SIGINT', () => void shutdown('SIGINT'))
  process.on('SIGTERM', () => void shutdown('SIGTERM'))
}

export function exitOnStartupError(err: unknown): never {
  if (err instanceof ConfigError) console.error(err.message)
  else if (err instanceof DatabaseConnectionError) console.error(`${err.message}\n  → ${err.hint}`)
  else console.error(redact(err instanceof Error ? (err.stack ?? err.message) : String(err)))
  process.exit(1)
}
