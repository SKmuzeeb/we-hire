import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SEED } from '../../src/db/seed.ts'
import type { EmailSender, OutgoingEmail } from '../../src/email/sender.ts'
import { drainAll } from '../../src/services/worker.ts'
import { createTestApp, type TestApp } from '../helpers/testApp.ts'

/** Fake SMTP: fails the first `failures` sends, then records deliveries. */
class FakeSmtp implements EmailSender {
  readonly provider = 'smtp' as const
  readonly sent: OutgoingEmail[] = []
  failures = 0
  async send(mail: OutgoingEmail) {
    if (this.failures > 0) {
      this.failures--
      throw new Error('421 temporary failure')
    }
    this.sent.push(mail)
    return { providerMessageId: `msg-${this.sent.length}` }
  }
  async verify() {
    return { ok: true, detail: 'fake' }
  }
}

const smtp = new FakeSmtp()
let t: TestApp
beforeAll(async () => {
  t = await createTestApp({ email: smtp })
})
afterAll(async () => t.close())

const recruiter = () => t.auth(SEED.users.acmeRecruiter)
async function schedule(sendInvite?: boolean) {
  const email = `invite-${randomUUID()}@candidate.example.test`
  const r = await t.app.inject({ method: 'POST', url: '/interviews', headers: recruiter(), payload: { candidate: { name: 'Invite Synthetic', email }, jobDescriptionId: SEED.jd.acme, ...(sendInvite === undefined ? {} : { sendInvite }) } })
  expect(r.statusCode, r.body).toBe(201)
  return { id: r.json().interview.interviewId as string, body: r.json(), email }
}

describe('candidate invite email', () => {
  it('scheduling queues an invite; the worker delivers it with the candidate link', async () => {
    const before = smtp.sent.length
    const { id, body, email } = await schedule()
    expect(body.invite).toMatchObject({ emailId: `invite:${id}:1`, status: 'queued', to: email })
    await drainAll(t.ctx)
    expect(smtp.sent.length).toBe(before + 1)
    const mail = smtp.sent.at(-1)!
    expect(mail.to).toBe(email)
    expect(mail.text).toContain(`/interview/${id}#token=`)
    expect(mail.html).toContain(`/interview/${id}#token=`)
    const row = await t.ctx.cols.emails.findOne({ emailId: `invite:${id}:1` })
    expect(row).toMatchObject({ status: 'sent', attempts: 1, provider: 'smtp', providerMessageId: expect.any(String) })
    // The token lives only in the delivered email, never in the database.
    expect(JSON.stringify(row)).not.toContain('token=')
    // Draining again does not send twice.
    await drainAll(t.ctx)
    expect(smtp.sent.length).toBe(before + 1)
  })

  it('sendInvite:false skips the email; the invite endpoint sends and resends', async () => {
    const { id, body } = await schedule(false)
    expect(body.invite).toBeNull()
    expect(await t.ctx.cols.emails.countDocuments({ interviewId: id })).toBe(0)
    const a = await t.app.inject({ method: 'POST', url: `/interviews/${id}/invite`, headers: recruiter() })
    expect(a.statusCode, a.body).toBe(200)
    const b = await t.app.inject({ method: 'POST', url: `/interviews/${id}/invite`, headers: recruiter() })
    expect(b.json().invite.emailId).toBe(`invite:${id}:2`)
    await drainAll(t.ctx)
    const list = await t.app.inject({ method: 'GET', url: `/interviews/${id}/emails`, headers: recruiter() })
    expect(list.json().emails.map((e: { status: string }) => e.status)).toEqual(['sent', 'sent'])
    const detail = await t.app.inject({ method: 'GET', url: `/interviews/${id}`, headers: recruiter() })
    expect(detail.json().emails).toHaveLength(2)
  })

  it('a failed SMTP send is retried by the job queue and then marked sent', async () => {
    const { id } = await schedule(false)
    smtp.failures = 1
    await t.app.inject({ method: 'POST', url: `/interviews/${id}/invite`, headers: recruiter() })
    await drainAll(t.ctx)
    expect(await t.ctx.cols.emails.findOne({ emailId: `invite:${id}:1` })).toMatchObject({ status: 'queued', attempts: 1, error: '421 temporary failure' })
    // Jump past the back-off.
    await drainAll({ ...t.ctx, now: () => new Date(Date.now() + 120_000) })
    expect(await t.ctx.cols.emails.findOne({ emailId: `invite:${id}:1` })).toMatchObject({ status: 'sent', attempts: 2, error: null })
  })

  it('marks an invite failed only after the final SMTP retry', async () => {
    const { id } = await schedule(false)
    smtp.failures = 6
    await t.app.inject({ method: 'POST', url: `/interviews/${id}/invite`, headers: recruiter() })

    for (let attempt = 1; attempt <= 6; attempt++) {
      await drainAll({ ...t.ctx, now: () => new Date(Date.now() + attempt * 120_000) })
      const email = await t.ctx.cols.emails.findOne({ emailId: `invite:${id}:1` })
      expect(email).toMatchObject({
        status: attempt === 6 ? 'failed' : 'queued',
        attempts: attempt,
        error: '421 temporary failure',
      })
    }
  })

  it('a do-not-contact candidate is never emailed', async () => {
    const { id } = await schedule(false)
    const iv = await t.ctx.cols.interviews.findOne({ interviewId: id })
    await t.ctx.cols.candidates.updateOne({ candidateId: iv!.candidateId }, { $set: { doNotContact: true } })
    const before = smtp.sent.length
    const r = await t.app.inject({ method: 'POST', url: `/interviews/${id}/invite`, headers: recruiter() })
    expect(r.json().invite.status).toBe('skipped')
    await drainAll(t.ctx)
    expect(smtp.sent.length).toBe(before)
  })

  it('other tenants and reviewers cannot send invites', async () => {
    const { id } = await schedule(false)
    const other = await t.app.inject({ method: 'POST', url: `/interviews/${id}/invite`, headers: t.auth(SEED.users.globexAdmin) })
    expect(other.statusCode).toBe(404)
    const reviewer = await t.app.inject({ method: 'POST', url: `/interviews/${id}/invite`, headers: t.auth(SEED.users.acmeReviewer) })
    expect(reviewer.statusCode).toBe(403)
  })
})
