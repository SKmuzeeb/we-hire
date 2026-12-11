import { randomUUID } from 'node:crypto'
import { inject } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildServer } from '../../src/api/server.ts'
import { createContext } from '../../src/app/createContext.ts'
import type { AppContext } from '../../src/app/context.ts'
import { issueToken } from '../../src/auth/auth.ts'
import type { AppConfig } from '../../src/config/env.ts'
import { connectDatabase, type Database } from '../../src/db/client.ts'
import { SEED, seedDatabase } from '../../src/db/seed.ts'
import { setupDatabase } from '../../src/db/setup.ts'
import { LogEmailSender, type EmailSender } from '../../src/email/sender.ts'
import { StubProvider } from '../../src/llm/StubProvider.ts'
import type { LLMProvider } from '../../src/llm/types.ts'

export const TEST_SECRET = 'test-secret-'.padEnd(48, 'x')

export const testConfig = {
  NODE_ENV: 'test',
  MONGODB_URI: 'unused',
  MONGODB_DB_NAME: 'unused',
  PORT: 0,
  HOST: '127.0.0.1',
  CORS_ORIGIN: 'http://localhost:5173',
  FRONTEND_URL: 'http://localhost:5173',
  LLM_PROVIDER: 'stub',
  GROQ_API_KEY: '',
  GROQ_BASE_URL: 'https://api.groq.com/openai/v1',
  GROQ_CHAT_MODEL: 'openai/gpt-oss-20b',
  GROQ_EVAL_MODEL: 'openai/gpt-oss-120b',
  GROQ_STT_MODEL: 'whisper-large-v3-turbo',
  LLM_TIMEOUT_MS: 20_000,
  AUTH_SECRET: TEST_SECRET,
  PLATFORM_ADMIN_EMAILS: '',
  CRON_SECRET: '',
  LANGFUSE_PUBLIC_KEY: '',
  LANGFUSE_SECRET_KEY: '',
  LANGFUSE_BASE_URL: 'https://cloud.langfuse.com',
  UPI_PAYEE_VPA: 'payee@upi.example',
  UPI_PAYEE_NAME: 'HIRENZO',
  RAZORPAY_KEY_ID: '',
  RAZORPAY_KEY_SECRET: '',
  RAZORPAY_WEBHOOK_SECRET: '',
  CASHFREE_APP_ID: '',
  CASHFREE_SECRET_KEY: '',
  CASHFREE_ENV: 'sandbox',
  TWILIO_ACCOUNT_SID: '',
  TWILIO_AUTH_TOKEN: '',
  TWILIO_FROM_NUMBER: '',
  GEMINI_API_KEY: '',
  GEMINI_MODEL: 'gemini-flash-latest',
  GEMINI_TIMEOUT_MS: 8000,
  OPENROUTER_API_KEY: '',
  OPENROUTER_SMART_MODEL: 'openai/gpt-oss-120b',
  OPENROUTER_FAST_MODEL: 'openai/gpt-oss-120b:nitro',
  STRATUS_BUCKET_URL: '',
  ZOHO_CLIENT_ID: '',
  ZOHO_CLIENT_SECRET: '',
  ZOHO_REFRESH_TOKEN: '',
  ZOHO_ACCOUNTS_URL: 'https://accounts.zoho.in',
  // Coding round: candidates' JavaScript runs on this machine in tests (other languages need Piston).
  CODE_RUNNER: 'local',
  PISTON_URL: '',
  PISTON_TOKEN: '',
  GOOGLE_CLIENT_ID: '',
  // Off for the general suites; tests/api/billing.test.ts turns it on.
  CREDITS_REQUIRED: false,
  BILLING_UNIT_AMOUNT: 5,
  BILLING_CURRENCY: 'USD',
  EMAIL_PROVIDER: 'log',
  SMTP_HOST: '',
  SMTP_PORT: 587,
  SMTP_SECURE: false,
  SMTP_USER: '',
  SMTP_PASS: '',
  EMAIL_FROM: '',
  // Off for the general suites (they hold link tokens directly); tests/api/verification.test.ts turns it on.
  CANDIDATE_EMAIL_OTP: false,
  SIMULATION_LAB_ENABLED: true,
  RUN_WORKER: false,
  WORKER_POLL_MS: 50,
  JOB_LEASE_MS: 30_000,
} satisfies AppConfig

export const tenantOfUser: Record<string, string> = {
  [SEED.users.platformAdmin]: SEED.tenants.platform,
  [SEED.users.acmeAdmin]: SEED.tenants.acme,
  [SEED.users.acmeRecruiter]: SEED.tenants.acme,
  [SEED.users.acmeReviewer]: SEED.tenants.acme,
  [SEED.users.acmeReviewer2]: SEED.tenants.acme,
  [SEED.users.globexAdmin]: SEED.tenants.globex,
  [SEED.users.globexReviewer]: SEED.tenants.globex,
}

export interface TestApp {
  ctx: AppContext
  app: FastifyInstance
  database: Database
  dbName: string
  /** Open a fresh connection to the same database (emulates a process restart). */
  reconnect(): Promise<Database>
  auth(userId: string): { authorization: string }
  candidateAuth(candidateId: string, interviewId: string, tenantId?: string): { authorization: string }
  close(): Promise<void>
}

export async function connectTestDb(dbName = `t_${randomUUID().slice(0, 12)}`) {
  return { database: await connectDatabase(inject('mongoUri'), dbName), dbName }
}

/** Fresh database: schema + synthetic identities + in-process API with the deterministic stub LLM. */
export async function createTestApp(opts: { llm?: LLMProvider; email?: EmailSender; seed?: boolean; config?: Partial<AppConfig> } = {}): Promise<TestApp> {
  const { database, dbName } = await connectTestDb()
  await setupDatabase(database.db)
  if (opts.seed !== false) await seedDatabase(database.db)
  const ctx = createContext({ ...testConfig, ...opts.config }, database, opts.llm ?? new StubProvider(), opts.email ?? new LogEmailSender())
  const app = await buildServer(ctx, { corsOrigin: testConfig.CORS_ORIGIN, logger: false })
  const extra: Database[] = []
  return {
    ctx,
    app,
    database,
    dbName,
    async reconnect() {
      const d = await connectDatabase(inject('mongoUri'), dbName)
      extra.push(d)
      return d
    },
    auth: (userId) => ({ authorization: `Bearer ${issueToken(TEST_SECRET, { kind: 'user', sub: userId, tid: tenantOfUser[userId] ?? 'unknown' })}` }),
    candidateAuth: (candidateId, interviewId, tenantId = SEED.tenants.acme) => ({
      authorization: `Bearer ${issueToken(TEST_SECRET, { kind: 'candidate', sub: candidateId, tid: tenantId, iid: interviewId })}`,
    }),
    async close() {
      await app.close()
      for (const d of extra) await d.close()
      await database.close()
    },
  }
}
