import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SEED } from '../../src/db/seed.ts'
import type { EmailSender, OutgoingEmail } from '../../src/email/sender.ts'
import { createTestApp, type TestApp } from '../helpers/testApp.ts'

class Inbox implements EmailSender {
  readonly provider = 'smtp' as const
  readonly sent: OutgoingEmail[] = []
  async send(mail: OutgoingEmail) {
    this.sent.push(mail)
    return { providerMessageId: null }
  }
  async verify() {
    return { ok: true, detail: 'fake' }
  }
}

const inbox = new Inbox()
let t: TestApp
let now = Date.now()
beforeAll(async () => {
  t = await createTestApp({ email: inbox, config: { CANDIDATE_EMAIL_OTP: true } })
  // Controllable clock for cooldown/expiry.
  ;(t.ctx as { now: () => Date }).now = () => new Date(now)
})
afterAll(async () => t.close())

async function schedule() {
  const email = `otp-${randomUUID().slice(0, 8)}@candidate.example.test`
  const r = await t.app.inject({ method: 'POST', url: '/interviews', headers: t.auth(SEED.users.acmeRecruiter), payload: { candidate: { name: 'OTP Synthetic', email }, jobDescriptionId: SEED.jd.acme, sendInvite: false } })
  expect(r.statusCode, r.body).toBe(201)
  const token = r.json().candidateLink.split('#token=')[1] as string
  return { email, id: r.json().interview.interviewId as string, link: { authorization: `Bearer ${token}` } }
}
const codeIn = (m: OutgoingEmail) => /\b(\d{6})\b/.exec(m.subject)![1]!

describe('candidate email verification (CANDIDATE_EMAIL_OTP)', () => {
  it('the link alone is refused; the emailed code unlocks the interview', async () => {
    const { email, link } = await schedule()
    const gate = await t.app.inject({ method: 'GET', url: '/candidate/session', headers: link })
    expect(gate.statusCode).toBe(403)
    expect(gate.json()).toMatchObject({ code: 'verification_required', maskedEmail: expect.stringMatching(/^ot•+.*@candidate\.example\.test$/) })
    // Events are gated too, not just the session.
    expect((await t.app.inject({ method: 'POST', url: '/candidate/turn', headers: link, payload: { kind: 'greeting' } })).statusCode).toBe(403)

    const start = await t.app.inject({ method: 'POST', url: '/candidate/verify/start', headers: link })
    expect(start.statusCode, start.body).toBe(200)
    expect(start.json().devCode).toBeUndefined() // never returned when email is really delivered
    const mail = inbox.sent.at(-1)!
    expect(mail.to).toBe(email)
    const ok = await t.app.inject({ method: 'POST', url: '/candidate/verify/confirm', headers: link, payload: { code: codeIn(mail) } })
    expect(ok.statusCode, ok.body).toBe(200)
    const verified = { authorization: `Bearer ${ok.json().token}` }
    expect((await t.app.inject({ method: 'GET', url: '/candidate/session', headers: verified })).statusCode).toBe(200)
    // Single use.
    expect((await t.app.inject({ method: 'POST', url: '/candidate/verify/confirm', headers: link, payload: { code: codeIn(mail) } })).statusCode).toBe(400)
    // The code itself is never stored.
    expect(JSON.stringify(await t.ctx.cols.verificationCodes.find({}).toArray())).not.toContain(codeIn(mail))
  })

  it('wrong codes count down and lock after 5; resends are rate limited', async () => {
    const { link } = await schedule()
    await t.app.inject({ method: 'POST', url: '/candidate/verify/start', headers: link })
    const real = codeIn(inbox.sent.at(-1)!)
    const wrong = real === '000000' ? '111111' : '000000'
    const first = await t.app.inject({ method: 'POST', url: '/candidate/verify/confirm', headers: link, payload: { code: wrong } })
    expect(first.json()).toMatchObject({ code: 'invalid_code', attemptsLeft: 4 })
    for (let i = 0; i < 4; i++) await t.app.inject({ method: 'POST', url: '/candidate/verify/confirm', headers: link, payload: { code: wrong } })
    const locked = await t.app.inject({ method: 'POST', url: '/candidate/verify/confirm', headers: link, payload: { code: real } })
    expect(locked.statusCode).toBe(429)
    const tooSoon = await t.app.inject({ method: 'POST', url: '/candidate/verify/start', headers: link })
    expect(tooSoon.statusCode).toBe(429)
    now += 31_000
    expect((await t.app.inject({ method: 'POST', url: '/candidate/verify/start', headers: link })).statusCode).toBe(200)
  })

  it('codes expire after 10 minutes', async () => {
    const { link } = await schedule()
    await t.app.inject({ method: 'POST', url: '/candidate/verify/start', headers: link })
    const code = codeIn(inbox.sent.at(-1)!)
    now += 601_000
    const r = await t.app.inject({ method: 'POST', url: '/candidate/verify/confirm', headers: link, payload: { code } })
    expect(r.json().code).toBe('code_expired')
  })

  it('the interviewer reacts to the previous answer and says "no worries" after a non-answer', async () => {
    const { link } = await schedule()
    await t.app.inject({ method: 'POST', url: '/candidate/verify/start', headers: link })
    const v = await t.app.inject({ method: 'POST', url: '/candidate/verify/confirm', headers: link, payload: { code: codeIn(inbox.sent.at(-1)!) } })
    const cand = { authorization: `Bearer ${v.json().token}` }
    const s = (await t.app.inject({ method: 'GET', url: '/candidate/session', headers: cand })).json()
    const [q1, q2, q3] = s.questions as { questionId: string }[]
    const send = (events: unknown[]) => t.app.inject({ method: 'POST', url: '/events', headers: cand, payload: { events } })
    let seq = 0
    const ev = (type: string, payload: Record<string, unknown> = {}) => ({ eventId: `${s.interviewId}-c${++seq}`, interviewId: s.interviewId, seq, type, occurredAt: new Date(now + seq).toISOString(), source: 'client', payload })
    expect((await send([ev('interview.started'), ev('question.asked', { questionId: q1!.questionId }), ev('answer.segment', { questionId: q1!.questionId, transcript: "I don't know.", final: true }), ev('answer.completed', { questionId: q1!.questionId })])).statusCode).toBeLessThan(300)
    const afterDontKnow = (await t.app.inject({ method: 'POST', url: '/candidate/turn', headers: cand, payload: { kind: 'present_question', questionId: q2!.questionId, afterAnswer: true } })).json()
    expect(afterDontKnow.say).toMatch(/^No worries/)
    expect(afterDontKnow.questionId).toBe(q2!.questionId)
    await send([ev('question.asked', { questionId: q2!.questionId }), ev('answer.segment', { questionId: q2!.questionId, transcript: 'I used a unique index and retries with idempotency keys.', final: true }), ev('answer.completed', { questionId: q2!.questionId })])
    const afterAnswer = (await t.app.inject({ method: 'POST', url: '/candidate/turn', headers: cand, payload: { kind: 'present_question', questionId: q3!.questionId, afterAnswer: true } })).json()
    expect(afterAnswer.say).not.toMatch(/No worries/)
    expect(afterAnswer.say).toContain(s.questions[2].text) // the next question is always actually asked
    expect(afterAnswer.questionId).toBe(q3!.questionId)
  })
})
