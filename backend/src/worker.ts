import { createContext } from './app/createContext.ts'
import { ConfigError, loadConfig } from './config/env.ts'
import { connectDatabase, DatabaseConnectionError } from './db/client.ts'
import { redact } from './observability/redact.ts'
import { startWorker } from './services/worker.ts'

/** Stand-alone worker process (`npm run worker`). Safe to kill -9 at any moment: leases expire and jobs are reclaimed. */
async function main() {
  const cfg = loadConfig()
  const database = await connectDatabase(cfg.MONGODB_URI, cfg.MONGODB_DB_NAME)
  const ctx = createContext(cfg, database)
  const concurrency = Number(process.env.WORKER_CONCURRENCY ?? 8)
  const worker = startWorker(ctx, { pollMs: cfg.WORKER_POLL_MS, concurrency, onError: (err) => console.error(`[worker] ${redact(String(err))}`) })
  console.log(`[worker] started pid=${process.pid} concurrency=${concurrency} llm=${ctx.llm.id}`)
  const stop = async () => {
    await worker.stop()
    await database.close()
    process.exit(0)
  }
  process.on('SIGINT', () => void stop())
  process.on('SIGTERM', () => void stop())
}

main().catch((err) => {
  if (err instanceof ConfigError) console.error(err.message)
  else if (err instanceof DatabaseConnectionError) console.error(`${err.message}\n  → ${err.hint}`)
  else console.error(redact(String(err)))
  process.exit(1)
})
