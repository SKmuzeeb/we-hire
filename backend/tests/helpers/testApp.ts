import { randomUUID } from 'node:crypto'
import { inject } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildServer } from '../../src/api/server.ts'
import { createContext } from '../../src/app/createContext.ts'
import type { AppContext } from '../../src/app/context.ts'
import { issueDevToken } from '../../src/auth/devAuth.ts'
import type { AppConfig } from '../../src/config/env.ts'
import { connectDatabase, type Database } from '../../src/db/client.ts'
import { SEED, seedDatabase } from '../../src/db/seed.ts'
import { setupDatabase } from '../../src/db/setup.ts'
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
  LLM_PROVIDER: 'stub',
  GROQ_API_KEY: '',
  GROQ_BASE_URL: 'https://api.groq.com/openai/v1',
  GROQ_CHAT_MODEL: 'openai/gpt-oss-20b',
  GROQ_EVAL_MODEL: 'openai/gpt-oss-120b',
  LLM_TIMEOUT_MS: 20_000,
  DEV_AUTH_SECRET: TEST_SECRET,
  BILLING_UNIT_AMOUNT: 100,
  BILLING_CURRENCY: 'USD',
  OUTBOX_POLL_MS: 1000,
  OUTBOX_LEASE_MS: 60_000,
} satisfies AppConfig

const tenantOfUser: Record<string, string> = {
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
  userToken(userId: string): string
  auth(userId: string): { authorization: string }
  candidateAuth(candidateId: string, interviewId: string, tenantId?: string): { authorization: string }
  close(): Promise<void>
}

export async function connectTestDb(dbName = `t_${randomUUID().slice(0, 12)}`) {
  return { database: await connectDatabase(inject('mongoUri'), dbName), dbName }
}

/** Fresh database per call: schema + synthetic seed + in-process API with the stub LLM. */
export async function createTestApp(opts: { llm?: LLMProvider; dbName?: string; seed?: boolean } = {}): Promise<TestApp> {
  const { database, dbName } = await connectTestDb(opts.dbName)
  await setupDatabase(database.db)
  if (opts.seed !== false) await seedDatabase(database.db)
  const ctx = createContext(testConfig, database, opts.llm ?? new StubProvider())
  const app = await buildServer(ctx, { corsOrigin: testConfig.CORS_ORIGIN, logger: false })
  const userToken = (userId: string) => issueDevToken(TEST_SECRET, { kind: 'user', sub: userId, tid: tenantOfUser[userId] ?? 'unknown' })
  return {
    ctx,
    app,
    database,
    dbName,
    userToken,
    auth: (userId) => ({ authorization: `Bearer ${userToken(userId)}` }),
    candidateAuth: (candidateId, interviewId, tenantId = SEED.tenants.acme) => ({
      authorization: `Bearer ${issueDevToken(TEST_SECRET, { kind: 'candidate', sub: candidateId, tid: tenantId, iid: interviewId })}`,
    }),
    async close() {
      await app.close()
      await database.close()
    },
  }
}

/** Create a candidate + interview on the seeded Acme JD, start it, and generate Q1. */
export async function startFreshInterview(t: TestApp, maxQuestions = 3) {
  const recruiter = t.auth(SEED.users.acmeRecruiter)
  const cand = await t.app.inject({ method: 'POST', url: '/candidates', headers: recruiter, payload: { name: 'Synthetic Candidate', email: `c-${randomUUID()}@candidate.example.test` } })
  const candidateId = cand.json().candidateId as string
  const iv = await t.app.inject({ method: 'POST', url: '/interviews', headers: recruiter, payload: { candidateId, jobDescriptionId: SEED.jd.acme, maxQuestions } })
  const interviewId = iv.json().interviewId as string
  const candidate = t.candidateAuth(candidateId, interviewId)
  await t.app.inject({ method: 'POST', url: `/interviews/${interviewId}/start`, headers: candidate })
  const q = await t.app.inject({ method: 'POST', url: `/interviews/${interviewId}/questions/next`, headers: candidate })
  return { candidateId, interviewId, candidate, recruiter, question: q.json().question as { questionId: string; sequenceNumber: number; competency: string; questionText: string } }
}

export function answerPayload(questionId: string, transcript: string, key = `key-${randomUUID()}`, answerId = `ans_${randomUUID().replace(/-/g, '')}`) {
  return { answerId, questionId, idempotencyKey: key, transcript, language: 'en', source: 'text' }
}

/** Answer every remaining question and complete the interview. */
export async function runToCompletion(t: TestApp, s: Awaited<ReturnType<typeof startFreshInterview>>) {
  let question = s.question
  for (;;) {
    await t.app.inject({
      method: 'POST',
      url: `/interviews/${s.interviewId}/answers`,
      headers: s.candidate,
      payload: answerPayload(question.questionId, 'I would use an idempotency key stored with a unique index, then retry safely with exponential backoff and jitter.'),
    })
    const next = await t.app.inject({ method: 'POST', url: `/interviews/${s.interviewId}/questions/next`, headers: s.candidate })
    if (next.json().done) break
    question = next.json().question
  }
  return t.app.inject({ method: 'POST', url: `/interviews/${s.interviewId}/complete`, headers: s.candidate })
}
