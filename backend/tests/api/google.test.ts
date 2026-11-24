import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AppError } from '../../src/app/errors.ts'
import { createTestApp, type TestApp } from '../helpers/testApp.ts'

let t: TestApp
// The fake Google check: "ok:<sub>:<email>" is a valid token, "unverified:…" has an unconfirmed email.
beforeAll(async () => {
  t = await createTestApp({ config: { GOOGLE_CLIENT_ID: 'test-client.apps.googleusercontent.com', PLATFORM_ADMIN_EMAILS: 'owner@hirenzo.example.test' } })
  t.ctx.verifyGoogle = async (credential, clientId) => {
    expect(clientId).toBe('test-client.apps.googleusercontent.com')
    const [kind, sub, email] = credential.split(':')
    if (kind !== 'ok' && kind !== 'unverified') throw new AppError(401, 'google_token_invalid', 'Google sign-in failed. Please try again.')
    return { sub: sub!, email: email!, name: 'Google Person', emailVerified: kind === 'ok' }
  }
})
afterAll(async () => t.close())

const google = (body: Record<string, unknown>) => t.app.inject({ method: 'POST', url: '/auth/google', payload: body })

describe('Continue with Google', () => {
  it('shows the button only when a client id is set', async () => {
    expect((await t.app.inject({ method: 'GET', url: '/auth/google/config' })).json()).toEqual({ clientId: 'test-client.apps.googleusercontent.com' })
  })

  it('creates a company account on sign-up (already verified, no password), then signs in with the same Google account', async () => {
    const cred = 'ok:google-sub-1:asha@newco.example.test'
    expect((await google({ credential: cred, mode: 'signin' })).json().code).toBe('account_not_found')
    expect((await google({ credential: cred, mode: 'register' })).statusCode).toBe(400)
    const created = await google({ credential: cred, mode: 'register', companyName: 'NewCo Hiring' })
    expect(created.statusCode, created.body).toBe(200)
    expect(created.json()).toMatchObject({ created: true, token: expect.any(String) })
    const me = (await t.app.inject({ method: 'GET', url: '/me', headers: { authorization: `Bearer ${created.json().token}` } })).json()
    expect(me).toMatchObject({ role: 'admin', tenantName: 'NewCo Hiring', email: 'asha@newco.example.test' })
    // Signing in again finds the same account (no second company).
    const again = (await google({ credential: cred, mode: 'signin' })).json()
    expect(again.created).toBe(false)
    expect(await t.ctx.cols.tenants.countDocuments({ name: 'NewCo Hiring' })).toBe(1)
    // No password was set: email + password sign-in is refused like any wrong password.
    expect((await t.app.inject({ method: 'POST', url: '/auth/login', payload: { email: 'asha@newco.example.test', password: 'whatever-long-1' } })).statusCode).toBe(401)
  })

  it('links an existing password account, refuses unverified emails, bad tokens and a different Google account', async () => {
    const seededEmail = (await t.ctx.cols.users.findOne({ role: 'recruiter' }))!.email
    const r = (await google({ credential: `ok:google-sub-2:${seededEmail}`, mode: 'signin' })).json()
    expect(r).toMatchObject({ created: false, token: expect.any(String) })
    expect((await t.ctx.cols.users.findOne({ email: seededEmail }))!.googleSub).toBe('google-sub-2')
    expect((await google({ credential: `ok:google-sub-OTHER:${seededEmail}`, mode: 'signin' })).statusCode).toBe(409)
    expect((await google({ credential: 'unverified:google-sub-3:new@x.example.test', mode: 'register', companyName: 'X' })).statusCode).toBe(403)
    expect((await google({ credential: 'forged-token-value-here-123', mode: 'signin' })).statusCode).toBe(401)
  })

  it('makes a product-admin email the product admin, with no company', async () => {
    const r = await google({ credential: 'ok:google-sub-4:owner@hirenzo.example.test', mode: 'register' })
    expect(r.statusCode, r.body).toBe(200)
    expect((await t.ctx.cols.users.findOne({ googleSub: 'google-sub-4' }))!.role).toBe('platform_admin')
  })
})
