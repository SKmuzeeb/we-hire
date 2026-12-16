import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SEED } from '../../src/db/seed.ts'
import { createTestApp, type TestApp } from '../helpers/testApp.ts'

let t: TestApp
beforeAll(async () => {
  t = await createTestApp()
})
afterAll(async () => t.close())

const recruiter = () => t.auth(SEED.users.acmeRecruiter)
const draft = (body: object, headers = recruiter()) => t.app.inject({ method: 'POST', url: `/job-descriptions/${SEED.jd.acme}/questions/draft`, headers, payload: body })
type Q = { text: string; competency: string; weight: number; answerType: 'open' | 'closed'; keyPoints: string[] }

describe('reviewing and editing interview questions', () => {
  it('drafts any number of questions from the job description without scheduling anything, and never repeats the ones already listed', async () => {
    const before = await t.ctx.cols.interviews.countDocuments({})
    const a = await draft({ count: 3 })
    expect(a.statusCode, a.body).toBe(200)
    const first = a.json().questions as Q[]
    expect(first).toHaveLength(3)
    expect(a.json().skills.length).toBeGreaterThan(0)
    for (const q of first) expect(a.json().skills).toContain(q.competency)
    // "Generate more": the questions already in the list are passed as avoid.
    const more = (await draft({ count: 4, avoid: first.map((q) => q.text) })).json().questions as Q[]
    expect(more).toHaveLength(4)
    expect(more.filter((q) => first.some((f) => f.text === q.text))).toEqual([])
    expect(await t.ctx.cols.interviews.countDocuments({})).toBe(before)
    expect((await draft({ count: 0 })).statusCode).toBe(400)
    expect((await draft({ count: 21 })).statusCode).toBe(400)
    expect((await draft({ count: 3 }, t.auth(SEED.users.acmeReviewer))).statusCode).toBe(403)
  })

  it('schedules with an edited list (including a hand-written question with no key points), then edits it until the candidate starts', async () => {
    const generated = (await draft({ count: 2 })).json().questions as Q[]
    const own: Q = { text: 'Tell me about the last production incident you handled end to end.', competency: generated[0]!.competency, weight: 3, answerType: 'open', keyPoints: [] }
    const edited = [{ ...generated[0]!, text: `${generated[0]!.text} Give one concrete example.` }, own]
    const r = await t.app.inject({ method: 'POST', url: '/interviews', headers: recruiter(), payload: { candidate: { name: 'Edit Synthetic', email: `edit-${randomUUID().slice(0, 8)}@candidate.example.test` }, jobDescriptionId: SEED.jd.acme, sendInvite: false, questions: edited } })
    expect(r.statusCode, r.body).toBe(201)
    const iv = r.json().interview
    expect(iv.questions.map((q: Q & { ordinal: number }) => [q.ordinal, q.text, q.keyPoints.length])).toEqual([
      [1, edited[0]!.text, generated[0]!.keyPoints.length],
      [2, own.text, 0],
    ])
    expect(iv.questionPlanSource).toBeUndefined() // AI details are never sent to the browser

    // Before the candidate starts: delete the first, add two new, reorder — renumbered and saved.
    const put = (questions: Q[], headers = recruiter()) => t.app.inject({ method: 'PUT', url: `/interviews/${iv.interviewId}/questions`, headers, payload: { questions } })
    const added: Q = { text: 'How would you roll back a bad database migration safely?', competency: own.competency, weight: 2, answerType: 'open', keyPoints: ['backup', 'down migration'] }
    const u = await put([added, own, generated[1]!])
    expect(u.statusCode, u.body).toBe(200)
    expect(u.json().questions.map((q: { questionId: string; text: string }) => [q.questionId, q.text])).toEqual([
      [`${iv.interviewId}_q1`, added.text],
      [`${iv.interviewId}_q2`, own.text],
      [`${iv.interviewId}_q3`, generated[1]!.text],
    ])
    const stored = await t.ctx.cols.interviews.findOne({ interviewId: iv.interviewId })
    expect(stored!.progress).toHaveLength(3)
    expect(stored!.questionPlanSource.modelId).toBe('edited after scheduling')

    // Validation and roles.
    expect((await put([])).statusCode).toBe(400)
    expect((await put([{ ...own, text: 'short' }])).statusCode).toBe(400)
    expect((await put([own], t.auth(SEED.users.acmeReviewer))).statusCode).toBe(403)
    expect((await put([own], t.auth(SEED.users.globexAdmin))).statusCode).toBe(404)

    // Once the candidate starts, the questions are locked.
    const cand = { authorization: `Bearer ${r.json().candidateLink.split('#token=')[1]}` }
    await t.app.inject({ method: 'POST', url: '/events', headers: cand, payload: { events: [{ eventId: `${iv.interviewId}-s1`, interviewId: iv.interviewId, seq: 1, type: 'interview.started', occurredAt: new Date().toISOString(), source: 'client', payload: {} }] } })
    const late = await put([own])
    expect(late.statusCode).toBe(409)
    expect(late.json().code).toBe('questions_locked')
  })

  it('still generates the questions when scheduling without a list, now with any count from 1 to 20', async () => {
    const r = await t.app.inject({ method: 'POST', url: '/interviews', headers: recruiter(), payload: { candidate: { name: 'Count Synthetic', email: `count-${randomUUID().slice(0, 8)}@candidate.example.test` }, jobDescriptionId: SEED.jd.acme, sendInvite: false, questionCount: 4 } })
    expect(r.statusCode, r.body).toBe(201)
    expect(r.json().interview.questions).toHaveLength(4)
  })
})
