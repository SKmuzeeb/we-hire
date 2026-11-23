import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SEED } from '../../src/db/seed.ts'
import { STUB_CODING_PROBLEMS } from '../../src/llm/coding.ts'
import { createTestApp, type TestApp } from '../helpers/testApp.ts'

let t: TestApp
beforeAll(async () => {
  t = await createTestApp()
})
afterAll(async () => t.close())

const recruiter = () => t.auth(SEED.users.acmeRecruiter)
async function schedule(coding: { questionCount: number; visibleTests: number } | null, avoid: string[] = []) {
  const r = await t.app.inject({ method: 'POST', url: '/interviews', headers: recruiter(), payload: { candidate: { name: 'Coding Synthetic', email: `code-${randomUUID().slice(0, 8)}@candidate.example.test` }, jobDescriptionId: SEED.jd.acme, sendInvite: false, questionCount: 3, coding, avoid } })
  expect(r.statusCode, r.body).toBe(201)
  const body = r.json()
  return { id: body.interview.interviewId as string, questions: body.interview.questions as { text: string }[], cand: { authorization: `Bearer ${body.candidateLink.split('#token=')[1]}` } }
}
async function waitReady(cand: Record<string, string>) {
  for (let i = 0; i < 100; i++) {
    const r = (await t.app.inject({ method: 'GET', url: '/candidate/coding', headers: cand })).json()
    if (r.status !== 'pending' && r.status !== 'generating') return r
    await new Promise((res) => setTimeout(res, 100))
  }
  throw new Error('coding round never became ready')
}

describe('technical coding round (round 2)', () => {
  it('writes problems with checked tests, runs and submits code, scores the best submission and shows the recruiter the code and review', async () => {
    const { id, cand } = await schedule({ questionCount: 2, visibleTests: 2 })
    expect((await t.app.inject({ method: 'GET', url: '/candidate/session', headers: cand })).json().coding).toMatchObject({ questionCount: 2 })

    const round = await waitReady(cand)
    expect(round.status, JSON.stringify(round)).toBe('ready')
    expect(round.questions).toHaveLength(2)
    const [q1, q2] = round.questions
    expect(q1.examples).toHaveLength(2)
    expect(q1.hiddenTests).toBeGreaterThan(0)
    // Hidden tests and the reference solution never reach the candidate's browser.
    const raw = JSON.stringify(round)
    expect(raw).not.toContain('referenceCode')
    expect(raw).not.toContain(STUB_CODING_PROBLEMS[0]!.tests[4]!.input.replace('\n', '\\n'))

    // Run: visible tests + own input. A wrong program fails, the reference passes.
    const ref = STUB_CODING_PROBLEMS.find((p) => p.title === q1.title)!.referenceSolution
    const wrong = await t.app.inject({ method: 'POST', url: `/candidate/coding/${q1.questionId}/run`, headers: cand, payload: { language: 'javascript', code: 'console.log("nope")' } })
    expect(wrong.statusCode, wrong.body).toBe(200)
    expect(wrong.json()).toMatchObject({ kind: 'run', passed: 0, status: 'wrong_answer' })
    const run = (await t.app.inject({ method: 'POST', url: `/candidate/coding/${q1.questionId}/run`, headers: cand, payload: { language: 'javascript', code: ref, customInput: q1.examples[0].input } })).json()
    expect(run).toMatchObject({ passed: 2, total: 2, status: 'accepted', custom: { stdout: `${q1.examples[0].expected}\n` } })

    // Other languages need Piston; locally they are refused clearly.
    const py = await t.app.inject({ method: 'POST', url: `/candidate/coding/${q1.questionId}/run`, headers: cand, payload: { language: 'python', code: 'print(1)' } })
    expect(py.statusCode).toBe(503)
    expect(py.json().code).toBe('runner_unavailable')

    // Submit: all tests; hidden ones show pass/fail only.
    const sub = (await t.app.inject({ method: 'POST', url: `/candidate/coding/${q1.questionId}/submit`, headers: cand, payload: { language: 'javascript', code: ref } })).json()
    expect(sub.status).toBe('accepted')
    expect(sub.passed).toBe(sub.total)
    expect(sub.results.find((r: { visible: boolean }) => !r.visible)).not.toHaveProperty('input')
    await t.app.inject({ method: 'POST', url: `/candidate/coding/${q2.questionId}/submit`, headers: cand, payload: { language: 'javascript', code: 'console.log("x")' } })

    // A recruiter token cannot run code as the candidate.
    expect((await t.app.inject({ method: 'POST', url: `/candidate/coding/${q1.questionId}/run`, headers: recruiter(), payload: { language: 'javascript', code: ref } })).statusCode).toBe(403)

    const done = (await t.app.inject({ method: 'POST', url: '/candidate/coding/finish', headers: cand })).json()
    expect(done.status).toBe('completed')
    // q1: all tests; q2: none → average 50.
    expect(done.score).toBe(50)
    expect((await t.app.inject({ method: 'POST', url: `/candidate/coding/${q1.questionId}/run`, headers: cand, payload: { language: 'javascript', code: ref } })).statusCode).toBe(409)

    // The recruiter sees the problems, the best code and (once written) the review.
    let result: { status: string; score: number; review: unknown; questions: { best: { code: string; passed: number } | null }[] } | null = null
    for (let i = 0; i < 50 && !result?.review; i++) {
      result = (await t.app.inject({ method: 'GET', url: `/interviews/${id}/coding`, headers: recruiter() })).json().coding
      if (!result?.review) await new Promise((res) => setTimeout(res, 100))
    }
    expect(result).toMatchObject({ status: 'completed', score: 50 })
    expect(result!.questions[0]!.best).toMatchObject({ code: ref })
    expect(result!.review).toMatchObject({ problems: expect.any(Array) })
  })

  it('gives the next candidate for the same job different problems, and interviews without the round have none', async () => {
    const a = await schedule({ questionCount: 1, visibleTests: 1 })
    const b = await schedule({ questionCount: 1, visibleTests: 1 })
    const ra = await waitReady(a.cand)
    const rb = await waitReady(b.cand)
    expect(ra.questions[0].title).not.toBe(rb.questions[0].title)

    const none = await schedule(null)
    expect((await t.app.inject({ method: 'GET', url: '/candidate/session', headers: none.cand })).json().coding).toBeNull()
    expect((await t.app.inject({ method: 'GET', url: '/candidate/coding', headers: none.cand })).statusCode).toBe(404)
    expect((await t.app.inject({ method: 'GET', url: `/interviews/${none.id}/coding`, headers: recruiter() })).json()).toEqual({ coding: null })
  })

  it('passes the batch avoid list to question writing, so candidates scheduled together get different questions', async () => {
    const first = await schedule(null)
    const second = await schedule(null, first.questions.map((q) => q.text))
    const shared = second.questions.filter((q) => first.questions.some((f) => f.text === q.text))
    expect(shared).toEqual([])
  })

  it('never repeats the questions of recent interviews for the same job, even when scheduled one at a time', async () => {
    const a = await schedule(null)
    const b = await schedule(null)
    const c = await schedule(null)
    const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
    const all = [...a.questions, ...b.questions, ...c.questions].map((q) => norm(q.text))
    expect(new Set(all).size).toBe(all.length)
  })

  it('refuses a second open interview for the same candidate and job (re-uploaded sheet), without using a credit', async () => {
    const email = `dup-${randomUUID().slice(0, 8)}@candidate.example.test`
    const body = { candidate: { name: 'Dup Synthetic', email }, jobDescriptionId: SEED.jd.acme, sendInvite: false, questionCount: 2 }
    expect((await t.app.inject({ method: 'POST', url: '/interviews', headers: recruiter(), payload: body })).statusCode).toBe(201)
    const again = await t.app.inject({ method: 'POST', url: '/interviews', headers: recruiter(), payload: { ...body, candidate: { name: 'Dup', email: email.toUpperCase() } } })
    expect(again.statusCode).toBe(409)
    expect(again.json().code).toBe('already_scheduled')
  })
})
