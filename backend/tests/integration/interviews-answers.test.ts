import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SEED } from '../../src/db/seed.ts'
import { answerPayload, createTestApp, startFreshInterview, type TestApp } from '../helpers/testApp.ts'

let t: TestApp
beforeAll(async () => {
  t = await createTestApp()
})
afterAll(async () => t.close())

describe('job descriptions and interviews', () => {
  it('creates and retrieves a job description', async () => {
    const h = t.auth(SEED.users.acmeRecruiter)
    const created = await t.app.inject({ method: 'POST', url: '/job-descriptions', headers: h, payload: { title: 'Platform Engineer', description: 'Synthetic JD.', requiredSkills: ['Kubernetes', 'Observability'], seniority: 'mid' } })
    expect(created.statusCode).toBe(201)
    const got = await t.app.inject({ method: 'GET', url: `/job-descriptions/${created.json().jobDescriptionId}`, headers: h })
    expect(got.json()).toMatchObject({ title: 'Platform Engineer', tenantId: SEED.tenants.acme, requiredSkills: ['Kubernetes', 'Observability'] })
  })

  it('creates an interview with a plan derived from the JD and reports progress', async () => {
    const s = await startFreshInterview(t, 3)
    const iv = await t.app.inject({ method: 'GET', url: `/interviews/${s.interviewId}`, headers: s.recruiter })
    expect(iv.json()).toMatchObject({ status: 'in_progress', currentStage: 'awaiting_answer', questionCount: 1, interviewPlan: { maxQuestions: 3 } })
    expect(iv.json().interviewPlan.competencies).toContain(s.question.competency)
    const progress = await t.app.inject({ method: 'GET', url: `/interviews/${s.interviewId}/progress`, headers: s.candidate })
    expect(progress.json()).toMatchObject({ nextAction: 'answer_question', currentQuestion: { questionId: s.question.questionId } })
  })

  it('does not let recruiters create interviews for unknown candidates', async () => {
    const r = await t.app.inject({ method: 'POST', url: '/interviews', headers: t.auth(SEED.users.acmeRecruiter), payload: { candidateId: 'cand_nope', jobDescriptionId: SEED.jd.acme } })
    expect(r.statusCode).toBe(404)
  })
})

describe('adaptive question generation', () => {
  it('a retried "next question" returns the same persisted question instead of generating another', async () => {
    const s = await startFreshInterview(t)
    const again = await t.app.inject({ method: 'POST', url: `/interviews/${s.interviewId}/questions/next`, headers: s.candidate })
    expect(again.statusCode).toBe(200)
    expect(again.json()).toMatchObject({ reused: true, question: { questionId: s.question.questionId } })
    expect(await t.ctx.cols.questions.countDocuments({ interviewId: s.interviewId })).toBe(1)
  })

  it('concurrent "next question" calls persist exactly one question', async () => {
    const s = await startFreshInterview(t)
    await t.app.inject({ method: 'POST', url: `/interviews/${s.interviewId}/answers`, headers: s.candidate, payload: answerPayload(s.question.questionId, 'A reasonable answer about idempotent APIs and retries.') })
    const results = await Promise.all(Array.from({ length: 5 }, () => t.app.inject({ method: 'POST', url: `/interviews/${s.interviewId}/questions/next`, headers: s.candidate })))
    const ids = new Set(results.map((r) => r.json().question.questionId))
    expect(ids.size).toBe(1)
    expect(await t.ctx.cols.questions.countDocuments({ interviewId: s.interviewId, sequenceNumber: 2 })).toBe(1)
  })

  it('adapts the next question after a non-answer, staying inside the plan', async () => {
    const s = await startFreshInterview(t)
    await t.app.inject({ method: 'POST', url: `/interviews/${s.interviewId}/answers`, headers: s.candidate, payload: answerPayload(s.question.questionId, "I don't know") })
    // Evaluation runs asynchronously via the outbox; process it so the non-answer is recorded.
    const { drainOutbox } = await import('../../src/services/outboxWorker.ts')
    await drainOutbox(t.ctx)
    const next = await t.app.inject({ method: 'POST', url: `/interviews/${s.interviewId}/questions/next`, headers: s.candidate })
    expect(next.json().question.questionText).toMatch(/more concrete angle/)
    expect(next.json().question.questionPurpose).toMatch(/non-answer/)
  })

  it('falls back to a labelled template when the model returns an off-plan competency', async () => {
    const rogue = await createTestApp({
      llm: {
        id: 'groq',
        generateQuestion: async () => ({ value: { questionText: 'Tell me about your favourite JavaScript framework?', competency: 'Frontend frameworks', questionPurpose: 'x' }, modelId: 'fake' }),
        evaluateAnswer: async () => ({ value: {}, modelId: 'fake' }),
        health: async () => ({ ok: true, detail: '' }),
      },
    })
    try {
      const s = await startFreshInterview(rogue)
      const q = await rogue.ctx.cols.questions.findOne({ questionId: s.question.questionId })
      expect(q).toMatchObject({ generationStatus: 'fallback_template', modelId: 'stub-deterministic@1' })
      expect(q!.competency).not.toBe('Frontend frameworks')
    } finally {
      await rogue.close()
    }
  })
})

describe('answer persistence and idempotency', () => {
  it('persists before acknowledging (201) with server-side timestamps', async () => {
    const s = await startFreshInterview(t)
    const before = Date.now()
    const p = answerPayload(s.question.questionId, 'Store the idempotency key with a unique index.')
    const r = await t.app.inject({ method: 'POST', url: `/interviews/${s.interviewId}/answers`, headers: s.candidate, payload: { ...p, persistedAt: undefined } })
    expect(r.statusCode).toBe(201)
    expect(r.json().status).toBe('persisted')
    const doc = await t.ctx.cols.answers.findOne({ answerId: p.answerId })
    expect(doc).toMatchObject({ answerStatus: 'persisted', processingStatus: 'pending', idempotencyKey: p.idempotencyKey })
    expect(doc!.persistedAt.getTime()).toBeGreaterThanOrEqual(before)
    expect(await t.ctx.cols.outbox.countDocuments({ aggregateId: p.answerId, eventType: 'answer.persisted' })).toBe(1)
  })

  it('an identical retry returns 200 "duplicate" and creates nothing new', async () => {
    const s = await startFreshInterview(t)
    const p = answerPayload(s.question.questionId, 'Same text, retried after a network drop.')
    const first = await t.app.inject({ method: 'POST', url: `/interviews/${s.interviewId}/answers`, headers: s.candidate, payload: p })
    const retry = await t.app.inject({ method: 'POST', url: `/interviews/${s.interviewId}/answers`, headers: s.candidate, payload: p })
    expect([first.statusCode, retry.statusCode]).toEqual([201, 200])
    expect(retry.json().status).toBe('duplicate')
    expect(await t.ctx.cols.answers.countDocuments({ interviewId: s.interviewId })).toBe(1)
    expect(await t.ctx.cols.outbox.countDocuments({ aggregateId: p.answerId })).toBe(1)
    expect((await t.ctx.cols.interviews.findOne({ interviewId: s.interviewId }))!.answerCount).toBe(1)
  })

  it('concurrent identical submissions store exactly one answer', async () => {
    const s = await startFreshInterview(t)
    const p = answerPayload(s.question.questionId, 'Submitted twice at the same time.')
    const rs = await Promise.all(Array.from({ length: 4 }, () => t.app.inject({ method: 'POST', url: `/interviews/${s.interviewId}/answers`, headers: s.candidate, payload: p })))
    expect(rs.map((r) => r.statusCode).sort()).toEqual([200, 200, 200, 201])
    expect(await t.ctx.cols.answers.countDocuments({ interviewId: s.interviewId })).toBe(1)
  })

  it('a conflicting retry (same key, different content) is rejected and the original kept', async () => {
    const s = await startFreshInterview(t)
    const p = answerPayload(s.question.questionId, 'Original answer.')
    await t.app.inject({ method: 'POST', url: `/interviews/${s.interviewId}/answers`, headers: s.candidate, payload: p })
    const clash = await t.app.inject({ method: 'POST', url: `/interviews/${s.interviewId}/answers`, headers: s.candidate, payload: { ...p, transcript: 'Edited answer.' } })
    expect(clash.statusCode).toBe(409)
    expect(clash.json()).toMatchObject({ code: 'conflict', existingAnswerId: p.answerId })
    expect((await t.ctx.cols.answers.findOne({ answerId: p.answerId }))!.transcript).toBe('Original answer.')
  })

  it('a second answer to the same question under a new key is a conflict, not an overwrite', async () => {
    const s = await startFreshInterview(t)
    await t.app.inject({ method: 'POST', url: `/interviews/${s.interviewId}/answers`, headers: s.candidate, payload: answerPayload(s.question.questionId, 'First.') })
    const second = await t.app.inject({ method: 'POST', url: `/interviews/${s.interviewId}/answers`, headers: s.candidate, payload: answerPayload(s.question.questionId, 'Second.') })
    expect(second.statusCode).toBe(409)
    expect(await t.ctx.cols.answers.countDocuments({ interviewId: s.interviewId })).toBe(1)
  })

  it('returns questions and answers in sequence order', async () => {
    const s = await startFreshInterview(t, 3)
    let q = s.question
    for (let i = 0; i < 3; i++) {
      await t.app.inject({ method: 'POST', url: `/interviews/${s.interviewId}/answers`, headers: s.candidate, payload: answerPayload(q.questionId, `Answer number ${i + 1}.`) })
      const n = await t.app.inject({ method: 'POST', url: `/interviews/${s.interviewId}/questions/next`, headers: s.candidate })
      if (n.json().done) break
      q = n.json().question
    }
    const qs = (await t.app.inject({ method: 'GET', url: `/interviews/${s.interviewId}/questions`, headers: s.recruiter })).json()
    const as = (await t.app.inject({ method: 'GET', url: `/interviews/${s.interviewId}/answers`, headers: s.recruiter })).json()
    expect(qs.map((x: { sequenceNumber: number }) => x.sequenceNumber)).toEqual([1, 2, 3])
    expect(as.map((x: { sequenceNumber: number }) => x.sequenceNumber)).toEqual([1, 2, 3])
  })
})
