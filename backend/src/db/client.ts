import { MongoClient, MongoServerError, type Db } from 'mongodb'
import { redact } from '../observability/redact.ts'

export class DatabaseConnectionError extends Error {
  constructor(
    message: string,
    readonly hint: string,
  ) {
    super(message)
    this.name = 'DatabaseConnectionError'
  }
}

/** Translate driver errors into actionable messages that never contain the connection string. */
export function explainConnectionError(err: unknown): DatabaseConnectionError {
  const raw = err instanceof Error ? `${err.name}: ${err.message}` : String(err)
  const msg = redact(raw)
  if (err instanceof MongoServerError && (err.code === 18 || /auth/i.test(err.message))) {
    return new DatabaseConnectionError('MongoDB authentication failed', 'Check the database username/password in MONGODB_URI (Atlas → Database Access).')
  }
  if (/querySrv|ENOTFOUND|EAI_AGAIN/i.test(raw)) {
    return new DatabaseConnectionError('MongoDB host could not be resolved', 'Check the cluster hostname in MONGODB_URI and your DNS/network connection.')
  }
  if (/Server selection timed out|ECONNREFUSED|ETIMEDOUT|ReplicaSetNoPrimary/i.test(raw)) {
    return new DatabaseConnectionError(
      'MongoDB server could not be reached',
      'Check that the cluster is running and that your current IP is allowed in Atlas → Network Access.',
    )
  }
  return new DatabaseConnectionError(`MongoDB connection failed (${msg.slice(0, 200)})`, 'Verify MONGODB_URI and network access.')
}

export interface Database {
  client: MongoClient
  db: Db
  /** True when the deployment supports multi-document transactions (replica set / Atlas). */
  transactionsSupported: boolean
  close(): Promise<void>
}

/**
 * Connect once and return a reusable handle. Fails loudly — there is no
 * in-memory fallback. Writes default to majority write concern so an
 * acknowledged write survives a primary failover.
 */
export async function connectDatabase(uri: string, dbName: string, opts: { serverSelectionTimeoutMS?: number; maxPoolSize?: number } = {}): Promise<Database> {
  const client = new MongoClient(uri, {
    serverSelectionTimeoutMS: opts.serverSelectionTimeoutMS ?? 8_000,
    ...(opts.maxPoolSize ? { maxPoolSize: opts.maxPoolSize } : {}),
    retryWrites: true,
    retryReads: true,
    writeConcern: { w: 'majority' },
    readConcern: { level: 'majority' },
    appName: 'vivaxai-backend',
  })
  try {
    await client.connect()
    const db = client.db(dbName)
    await db.command({ ping: 1 })
    const hello = (await db.admin().command({ hello: 1 })) as { setName?: string; msg?: string }
    const transactionsSupported = Boolean(hello.setName) || hello.msg === 'isdbgrid'
    let closed = false
    return {
      client,
      db,
      transactionsSupported,
      async close() {
        if (closed) return
        closed = true
        await client.close()
      },
    }
  } catch (err) {
    await client.close().catch(() => {})
    throw explainConnectionError(err)
  }
}

export interface DbHealth {
  status: 'ok' | 'degraded' | 'down'
  database: string
  pingMs: number | null
  transactionsSupported: boolean
  missingCollections: string[]
  error?: string
}
