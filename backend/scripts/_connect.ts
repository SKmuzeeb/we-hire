import { z } from 'zod'
import { connectDatabase, DatabaseConnectionError, type Database } from '../src/db/client.ts'
import { redact } from '../src/observability/redact.ts'

/** Shared connection for CLI scripts. Needs only MONGODB_URI / MONGODB_DB_NAME. */
export async function connectFromEnv(): Promise<Database> {
  const env = z
    .object({
      MONGODB_URI: z.string().min(1, 'MONGODB_URI is not set (backend/.env)'),
      MONGODB_DB_NAME: z.string().regex(/^[A-Za-z0-9_-]{1,38}$/).default('resilient_interview_swarm'),
    })
    .safeParse(process.env)
  if (!env.success) {
    console.error(env.error.issues.map((i) => i.message).join('\n'))
    process.exit(1)
  }
  try {
    return await connectDatabase(env.data.MONGODB_URI, env.data.MONGODB_DB_NAME)
  } catch (err) {
    if (err instanceof DatabaseConnectionError) console.error(`${err.message}\n  → ${err.hint}`)
    else console.error(redact(String(err)))
    process.exit(1)
  }
}
