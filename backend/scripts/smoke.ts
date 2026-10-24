import { randomUUID } from 'node:crypto'
import { issueDevToken } from '../src/auth/devAuth.ts'
import { SEED } from '../src/db/seed.ts'

/**
 * End-to-end smoke test against a RUNNING backend (npm start) and its real
 * database. Creates synthetic records only. Usage: npm run smoke
 */
const base = process.env.SMOKE_BASE_URL ?? `http://127.0.0.1:${process.env.PORT ?? 8080}`
const secret = process.env.DEV_AUTH_SECRET ?? ''
const userAuth = (sub: string, tid: string) => `Bearer ${issueDevToken(secret, { kind: 'user', sub, tid })}`

async function call(method: string, path: string, auth: string | null, body?: unknown, extra: Record<string, string> = {}) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(auth ? { authorization: auth } : {}), ...extra },
    body: body ? JSON.stringify(body) : undefined,
  })
  const json = res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text()
  return { status: res.status, json: json as Record<string, any> }
}

let failures = 0
function check(label: string, ok: boolean, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures++
}

const recruiter = userAuth(SEED.users.acmeRecruiter, SEED.tenants.acme)
const reviewer = userAuth(SEED.users.acmeReviewer, SEED.tenants.acme)
const reviewer2 = userAuth(SEED.users.acmeReviewer2, SEED.tenants.acme)
const globex = userAuth(SEED.users.globexAdmin, SEED.tenants.globex)

const health = await call('GET', '/health/db', null)
check('GET /health/db', health.status === 200 && health.json.transactionsSupported === true, `db=${health.json.database} ping=${health.json.pingMs}ms`)

const cand = await call('POST', '/candidates', recruiter, { name: 'Smoke Test Candidate (synthetic)', email: `smoke-${randomUUID()}@candidate.example.test` })
check('POST /candidates', cand.status === 201)
const iv = await call('POST', '/interviews', recruiter, { candidateId: cand.json.candidateId, jobDescriptionId: SEED.jd.acme, maxQuestions: 2 })
check('POST /interviews', iv.status === 201, iv.json.interviewId)
const interviewId = iv.json.interviewId as string
const candidate = `Bearer ${issueDevToken(secret, { kind: 'candidate', sub: cand.json.candidateId, tid: SEED.tenants.acme, iid: interviewId })}`

check('POST /start', (await call('POST', `/interviews/${interviewId}/start`, candidate)).json.status === 'in_progress')
let q = await call('POST', `/interviews/${interviewId}/questions/next`, candidate)
check('POST /questions/next (Q1)', q.status === 201, `${q.json.question?.competency}: ${String(q.json.question?.questionText).slice(0, 70)}…`)
const retryQ = await call('POST', `/interviews/${interviewId}/questions/next`, candidate)
check('retried /questions/next reuses Q1', retryQ.json.reused === true && retryQ.json.question.questionId === q.json.question.questionId)

const a1 = { answerId: `ans_${randomUUID().replace(/-/g, '')}`, questionId: q.json.question.questionId, idempotencyKey: `smoke-${randomUUID()}`, transcript: 'I would store an idempotency key with a unique index, retry with exponential backoff and jitter, and return the original response for duplicates.', language: 'en', source: 'text' }
check('POST /answers → 201 persisted', (await call('POST', `/interviews/${interviewId}/answers`, candidate, a1)).status === 201)
const dup = await call('POST', `/interviews/${interviewId}/answers`, candidate, a1)
check('identical retry → 200 duplicate', dup.status === 200 && dup.json.status === 'duplicate')
const clash = await call('POST', `/interviews/${interviewId}/answers`, candidate, { ...a1, transcript: 'changed' })
check('conflicting retry → 409, original kept', clash.status === 409)

q = await call('POST', `/interviews/${interviewId}/questions/next`, candidate)
check('POST /questions/next (Q2, adaptive)', q.status === 201, String(q.json.question?.questionPurpose).slice(0, 80))
const a2 = { ...a1, answerId: `ans_${randomUUID().replace(/-/g, '')}`, questionId: q.json.question.questionId, idempotencyKey: `smoke-${randomUUID()}`, transcript: "I don't know" }
check('POST /answers (non-answer)', (await call('POST', `/interviews/${interviewId}/answers`, candidate, a2)).status === 201)
check('no more questions', (await call('POST', `/interviews/${interviewId}/questions/next`, candidate)).json.done === true)

const done = await call('POST', `/interviews/${interviewId}/complete`, candidate)
check('POST /complete → 201', done.status === 201)
check('repeat /complete → 200 alreadyCompleted', (await call('POST', `/interviews/${interviewId}/complete`, candidate)).json.alreadyCompleted === true)

// Wait for the in-process outbox worker to evaluate both answers.
let evals: Record<string, any>[] = []
for (let i = 0; i < 20 && evals.length < 2; i++) {
  await new Promise((r) => setTimeout(r, 1000))
  evals = (await call('GET', `/interviews/${interviewId}/evaluations`, reviewer)).json as unknown as Record<string, any>[]
}
check('evaluations recorded by outbox worker', evals.length === 2, evals.map((e) => `${e.classification}:${e.score}`).join(', '))
check('non-answer has score null', evals.some((e) => e.classification === 'dont_know' && e.score === null))

const inbox = (await call('GET', '/review-inbox?status=pending', reviewer)).json as unknown as Record<string, any>[]
const item = inbox.find((i) => i.interviewId === interviewId)
check('review item created', Boolean(item))
const [d1, d2] = await Promise.all([
  call('POST', `/review-inbox/${item!.reviewItemId}/decision`, reviewer, { decision: 'advance', reason: 'Smoke test reviewer 1' }, { 'idempotency-key': `smoke-${randomUUID()}` }),
  call('POST', `/review-inbox/${item!.reviewItemId}/decision`, reviewer2, { decision: 'hold', reason: 'Smoke test reviewer 2' }, { 'idempotency-key': `smoke-${randomUUID()}` }),
])
check('concurrent decisions → one 200, one 409', [d1.status, d2.status].sort().join() === '200,409')
check('interview decided once', (await call('GET', `/interviews/${interviewId}`, reviewer)).json.status === 'decided')
check('other tenant gets 404', (await call('GET', `/interviews/${interviewId}`, globex)).status === 404)
const auditLog = (await call('GET', `/audit-logs?interviewId=${interviewId}`, reviewer)).json as unknown as unknown[]
check('audit trail written', auditLog.length >= 8, `${auditLog.length} entries`)

console.log(failures === 0 ? '\nSMOKE PASSED' : `\nSMOKE FAILED (${failures})`)
process.exitCode = failures === 0 ? 0 : 1
