import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { MongoMemoryReplSet } from 'mongodb-memory-server'
import { createContext } from '../src/app/createContext.ts'
import { loadConfig, type AppConfig } from '../src/config/env.ts'
import { connectDatabase, type Database } from '../src/db/client.ts'
import { seedDatabase } from '../src/db/seed.ts'
import { setupDatabase } from '../src/db/setup.ts'
import { StubProvider } from '../src/llm/StubProvider.ts'

export const REPORTS_DIR = fileURLToPath(new URL('../../reports', import.meta.url))
export const BACKEND_DIR = fileURLToPath(new URL('..', import.meta.url))

export function writeReport(name: string, markdown: string, json?: unknown) {
  mkdirSync(REPORTS_DIR, { recursive: true })
  writeFileSync(join(REPORTS_DIR, `${name}.md`), markdown)
  if (json !== undefined) writeFileSync(join(REPORTS_DIR, `${name}.json`), JSON.stringify(json, null, 2))
  console.log(`report written: reports/${name}.md`)
}

/**
 * Where harness scripts run. Default: a throw-away LOCAL replica set (real
 * mongod, no Atlas quota used). `--use-env` targets MONGODB_URI from .env.
 */
export async function harnessDb(dbName: string): Promise<{ uri: string; dbName: string; connect: () => Promise<Database>; stop: () => Promise<void>; where: string }> {
  if (process.argv.includes('--use-env')) {
    const uri = process.env.MONGODB_URI
    if (!uri) throw new Error('MONGODB_URI is not set')
    const name = `${process.env.MONGODB_DB_NAME ?? 'resilient_interview_swarm'}_${dbName}`
    return { uri, dbName: name, connect: () => connectDatabase(uri, name), stop: async () => {}, where: `MONGODB_URI (database ${name})` }
  }
  const rs = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } })
  const uri = rs.getUri()
  return { uri, dbName, connect: () => connectDatabase(uri, dbName), stop: () => rs.stop().then(() => undefined), where: 'local single-node replica set (mongodb-memory-server, real mongod)' }
}

export function harnessConfig(): AppConfig {
  return loadConfig({ ...process.env, NODE_ENV: 'test', MONGODB_URI: 'mongodb://unused', DEV_AUTH_SECRET: process.env.DEV_AUTH_SECRET ?? 'x'.repeat(40), LLM_PROVIDER: 'stub' })
}

export async function freshContext(db: Database) {
  await setupDatabase(db.db)
  await seedDatabase(db.db)
  const cfg = harnessConfig()
  return createContext(cfg, db, new StubProvider(cfg.GROQ_CHAT_MODEL, cfg.GROQ_EVAL_MODEL))
}

export function pct(values: number[], p: number) {
  if (!values.length) return 0
  const s = [...values].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]!
}
