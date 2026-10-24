import { buildServer } from './api/server.ts'
import { createContext } from './app/createContext.ts'
import { ConfigError, loadConfig } from './config/env.ts'
import { connectDatabase, DatabaseConnectionError } from './db/client.ts'
import { checkDatabase } from './db/setup.ts'
import { redact } from './observability/redact.ts'
import { startOutboxWorker } from './services/outboxWorker.ts'

async function main() {
  const cfg = loadConfig()
  const database = await connectDatabase(cfg.MONGODB_URI, cfg.MONGODB_DB_NAME)
  if (!database.transactionsSupported) {
    await database.close()
    throw new DatabaseConnectionError(
      'MongoDB deployment does not support transactions',
      'Use a replica set (every Atlas cluster, including M0 free tier, is one). Standalone mongod is not supported.',
    )
  }
  const schema = await checkDatabase(database.db)
  if (!schema.ok) console.warn(`[startup] Database schema incomplete (${[...schema.missingCollections, ...schema.missingIndexes].length} items). Run: npm run db:setup`)

  const ctx = createContext(cfg, database)
  const app = await buildServer(ctx, { corsOrigin: cfg.CORS_ORIGIN, logger: true })
  const worker = startOutboxWorker(ctx, cfg.OUTBOX_POLL_MS, (err) => app.log.error({ err: redact(String(err)) }, 'outbox worker error'))
  await app.listen({ port: cfg.PORT, host: cfg.HOST })
  app.log.info(`LLM provider: ${ctx.llm.id}; database: ${cfg.MONGODB_DB_NAME}`)

  let shuttingDown = false
  const shutdown = async (signal: string) => {
    if (shuttingDown) return
    shuttingDown = true
    app.log.info(`${signal} received — shutting down gracefully`)
    await worker.stop()
    await app.close()
    await database.close()
    process.exit(0)
  }
  process.on('SIGINT', () => void shutdown('SIGINT'))
  process.on('SIGTERM', () => void shutdown('SIGTERM'))
}

main().catch((err) => {
  if (err instanceof ConfigError) console.error(err.message)
  else if (err instanceof DatabaseConnectionError) console.error(`${err.message}\n  → ${err.hint}`)
  else console.error(redact(err instanceof Error ? (err.stack ?? err.message) : String(err)))
  process.exit(1)
})
