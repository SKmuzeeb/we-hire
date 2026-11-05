import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { EmailSender, OutgoingEmail } from '../../src/email/sender.ts'
import { createTestApp, type TestApp } from '../helpers/testApp.ts'

/** Pretends to be SMTP (so no dev code is returned) and keeps every email for the test to read. */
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
  codeFor(to: string) {
    const mail = [...this.sent].reverse().find((m) => m.to.toLowerCase() === to.toLowerCase())
    return mail?.text.match(/\b(\d{6})\b/)?.[1] ?? ''
  }
}

const inbox = new Inbox()
let t: TestApp
let now = Date.now()
beforeAll(async () => {
  t = await createTestApp({ email: inbox, seed: false, config: { PLATFORM_ADMIN_EMAILS: 'Owner@VivaXAI.example.test' } })
  ;(t.ctx as { now: () => Date }).now = () => new Date(now)
})
afterAll(async () => t.close())

const post = (url: string, payload: unknown, headers: Record<string, string> = {}) => t.app.inject({ method: 'POST', url, payload: payload as object, headers })
const bearer = (token: string) => ({ authorization: `Bearer ${token}` })
const PASSWORD = 'correct-horse-42'
const freshEmail = () => `user-${randomUUID().slice(0, 8)}@company.example.test`

async function registerAndVerify(email = freshEmail(), companyName = 'Synthetic Co') {
  const r = await post('/auth/register', { name: 'Synthetic Admin', email, password: PASSWORD, companyName })
  expect(r.statusCode, r.body).toBe(201)
  now += 31_000
  const v = await post('/auth/verify-email', { email, code: inbox.codeFor(email) })
  expect(v.statusCode, v.body).toBe(200)
  return { email, token: v.json().token as string }
}

describe('register → verify → sign in', () => {
  it('creates a company admin who must confirm the email before signing in', async () => {
    const email = freshEmail()
    const r = await post('/auth/register', { name: 'Asha Admin', email, password: PASSWORD, companyName: 'Asha Talent' })
    expect(r.statusCode, r.body).toBe(201)
    expect(r.json()).toMatchObject({ status: 'verification_required' })
    expect(r.json().devCode).toBeUndefined()

    const early = await post('/auth/login', { email, password: PASSWORD })
    expect(early.statusCode).toBe(403)
    expect(early.json().code).toBe('email_not_verified')

    now += 31_000
    const v = await post('/auth/verify-email', { email, code: inbox.codeFor(email) })
    expect(v.statusCode, v.body).toBe(200)
    const me = (await t.app.inject({ method: 'GET', url: '/me', headers: bearer(v.json().token) })).json()
    expect(me).toMatchObject({ role: 'admin', tenantName: 'Asha Talent', email })

    const login = await post('/auth/login', { email: email.toUpperCase(), password: PASSWORD })
    expect(login.statusCode, login.body).toBe(200)
    expect(login.json().token).toBeTruthy()
  })

  it('rejects weak passwords and a second account with the same email', async () => {
    expect((await post('/auth/register', { name: 'A', email: freshEmail(), password: 'short1', companyName: 'X' })).statusCode).toBe(400)
    expect((await post('/auth/register', { name: 'A', email: freshEmail(), password: 'onlyletterspassword', companyName: 'X' })).statusCode).toBe(400)
    const { email } = await registerAndVerify()
    expect((await post('/auth/register', { name: 'B', email, password: PASSWORD, companyName: 'Y' })).statusCode).toBe(409)
  })

  it('gives the same answer for an unknown email and a wrong password, and locks after 5 failures', async () => {
    const { email } = await registerAndVerify()
    const unknown = await post('/auth/login', { email: freshEmail(), password: PASSWORD })
    const wrong = await post('/auth/login', { email, password: 'wrong-password-1' })
    expect([unknown.statusCode, wrong.statusCode]).toEqual([401, 401])
    expect(unknown.json().title).toBe(wrong.json().title)
    for (let i = 0; i < 4; i++) await post('/auth/login', { email, password: 'wrong-password-1' })
    const locked = await post('/auth/login', { email, password: PASSWORD })
    expect(locked.statusCode).toBe(429)
    expect(locked.json().code).toBe('account_locked')
    now += 16 * 60_000
    expect((await post('/auth/login', { email, password: PASSWORD })).statusCode).toBe(200)
  })

  it('makes the configured email the product admin, with no company created', async () => {
    const { token } = await registerAndVerify('owner@vivaxai.example.test')
    const me = (await t.app.inject({ method: 'GET', url: '/me', headers: bearer(token) })).json()
    expect(me).toMatchObject({ role: 'platform_admin', tenantId: 'tenant_platform' })
  })
})

describe('password reset', () => {
  it('resets with the emailed code and signs out older sessions', async () => {
    const { email, token: oldToken } = await registerAndVerify()
    const f = await post('/auth/forgot-password', { email })
    expect(f.statusCode).toBe(200)
    const bad = await post('/auth/reset-password', { email, code: '000000', password: 'new-password-77' })
    expect(bad.statusCode).toBe(400)
    const r = await post('/auth/reset-password', { email, code: inbox.codeFor(email), password: 'new-password-77' })
    expect(r.statusCode, r.body).toBe(200)
    expect((await t.app.inject({ method: 'GET', url: '/me', headers: bearer(oldToken) })).statusCode).toBe(401)
    expect((await t.app.inject({ method: 'GET', url: '/me', headers: bearer(r.json().token) })).statusCode).toBe(200)
    expect((await post('/auth/login', { email, password: PASSWORD })).statusCode).toBe(401)
    expect((await post('/auth/login', { email, password: 'new-password-77' })).statusCode).toBe(200)
  })

  it('answers the same for an email with no account', async () => {
    const r = await post('/auth/forgot-password', { email: freshEmail() })
    expect(r.statusCode).toBe(200)
    expect(r.json().status).toBe('sent')
  })
})

describe('team', () => {
  it('admin invites a reviewer, who sets a password from the email and signs in to the same company', async () => {
    const { token: admin } = await registerAndVerify(freshEmail(), 'Team Co')
    const email = freshEmail()
    const inv = await post('/team', { name: 'Ravi Reviewer', email, role: 'reviewer' }, bearer(admin))
    expect(inv.statusCode, inv.body).toBe(201)
    expect(inv.json().member).toMatchObject({ role: 'reviewer', invitePending: true })
    expect(inbox.sent.at(-1)!.subject).toContain('invited')

    const set = await post('/auth/reset-password', { email, code: inbox.codeFor(email), password: 'reviewer-pass-9' })
    expect(set.statusCode, set.body).toBe(200)
    const me = (await t.app.inject({ method: 'GET', url: '/me', headers: bearer(set.json().token) })).json()
    expect(me).toMatchObject({ role: 'reviewer', tenantName: 'Team Co' })
    // A reviewer cannot invite.
    expect((await post('/team', { name: 'X', email: freshEmail(), role: 'admin' }, bearer(set.json().token))).statusCode).toBe(403)

    const team = (await t.app.inject({ method: 'GET', url: '/team', headers: bearer(admin) })).json()
    expect(team).toHaveLength(2)
    expect(JSON.stringify(team)).not.toContain('passwordHash')
  })

  it('turning access off ends the session at once; the last admin cannot be removed', async () => {
    const { token: admin } = await registerAndVerify(freshEmail(), 'Access Co')
    const me = (await t.app.inject({ method: 'GET', url: '/me', headers: bearer(admin) })).json()
    expect((await t.app.inject({ method: 'PATCH', url: `/team/${me.userId}`, headers: bearer(admin), payload: { status: 'disabled' } })).statusCode).toBe(400)

    const email = freshEmail()
    const inv = (await post('/team', { name: 'Rita Recruiter', email, role: 'recruiter' }, bearer(admin))).json()
    const rita = (await post('/auth/reset-password', { email, code: inbox.codeFor(email), password: 'recruiter-pass-9' })).json().token
    const off = await t.app.inject({ method: 'PATCH', url: `/team/${inv.member.userId}`, headers: bearer(admin), payload: { status: 'disabled' } })
    expect(off.statusCode, off.body).toBe(200)
    expect((await t.app.inject({ method: 'GET', url: '/me', headers: bearer(rita) })).statusCode).toBe(401)
    expect((await post('/auth/login', { email, password: 'recruiter-pass-9' })).statusCode).toBe(403)
  })

  it('a company admin never sees another company’s team', async () => {
    const { token: a } = await registerAndVerify(freshEmail(), 'Company A')
    const { token: b } = await registerAndVerify(freshEmail(), 'Company B')
    const teamA = (await t.app.inject({ method: 'GET', url: '/team', headers: bearer(a) })).json()
    const teamB = (await t.app.inject({ method: 'GET', url: '/team', headers: bearer(b) })).json()
    expect(teamA).toHaveLength(1)
    expect(teamB).toHaveLength(1)
    expect(teamA[0].userId).not.toBe(teamB[0].userId)
  })
})

describe('no development sign-in', () => {
  it('the old password-less routes are gone', async () => {
    expect((await t.app.inject({ method: 'GET', url: '/dev/users' })).statusCode).toBe(404)
    expect((await post('/dev/login', { userId: 'usr_acme_admin' })).statusCode).toBe(404)
  })
})
