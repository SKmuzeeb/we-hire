import { generateKeyPairSync, sign } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { verifyGoogleIdToken } from '../../src/auth/google.ts'

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const other = generateKeyPairSync('rsa', { modulusLength: 2048 })
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')
function token(payload: Record<string, unknown>, key = privateKey, kid = 'k1') {
  const head = `${b64({ alg: 'RS256', kid, typ: 'JWT' })}.${b64(payload)}`
  return `${head}.${sign('RSA-SHA256', Buffer.from(head), key).toString('base64url')}`
}
const now = () => Math.floor(Date.now() / 1000)
const good = () => ({ iss: 'https://accounts.google.com', aud: 'client-1', sub: '123', email: 'a@x.com', email_verified: true, name: 'A', iat: now(), exp: now() + 600 })

beforeAll(() => {
  // Google's key endpoint, answered with our test key.
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' }] }), { headers: { 'cache-control': 'public, max-age=600' } }))
})
afterAll(() => vi.unstubAllGlobals())

describe('Google ID token check (no library)', () => {
  it('accepts a token signed by Google for our client id', async () => {
    expect(await verifyGoogleIdToken(token(good()), 'client-1')).toEqual({ sub: '123', email: 'a@x.com', name: 'A', emailVerified: true })
  })
  it('refuses another signer, another audience or issuer, an expired token and garbage', async () => {
    await expect(verifyGoogleIdToken(token(good(), other.privateKey), 'client-1')).rejects.toMatchObject({ code: 'google_token_invalid' })
    await expect(verifyGoogleIdToken(token(good()), 'client-2')).rejects.toMatchObject({ code: 'google_token_invalid' })
    await expect(verifyGoogleIdToken(token({ ...good(), iss: 'https://evil.example' }), 'client-1')).rejects.toMatchObject({ code: 'google_token_invalid' })
    await expect(verifyGoogleIdToken(token({ ...good(), exp: now() - 600 }), 'client-1')).rejects.toMatchObject({ code: 'google_token_invalid' })
    await expect(verifyGoogleIdToken(token(good(), privateKey, 'unknown-kid'), 'client-1')).rejects.toMatchObject({ code: 'google_token_invalid' })
    await expect(verifyGoogleIdToken('not.a.jwt', 'client-1')).rejects.toMatchObject({ code: 'google_token_invalid' })
  })
})
