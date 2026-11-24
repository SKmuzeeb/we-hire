import { createPublicKey, verify, type JsonWebKey } from 'node:crypto'
import { AppError } from '../app/errors.ts'

/**
 * "Continue with Google". The browser shows Google's button (Google Identity Services) and gets an ID token (a JWT
 * signed by Google). It is verified here with Node's crypto, no extra packages: RS256 signature against Google's
 * published keys, issuer, audience = our GOOGLE_CLIENT_ID, and expiry — the browser is never trusted with who the
 * person is.
 */
export interface GoogleIdentity {
  sub: string
  email: string
  name: string
  emailVerified: boolean
}
export type GoogleVerifier = (credential: string, clientId: string) => Promise<GoogleIdentity>

const CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs'
const ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com'])
const SKEW_S = 60
let keys: { byKid: Map<string, JsonWebKey>; until: number } | null = null

/** Google's signing keys, cached for as long as Google says (Cache-Control max-age), refetched for an unknown key id. */
async function googleKey(kid: string): Promise<JsonWebKey | undefined> {
  if (!keys || Date.now() > keys.until || !keys.byKid.has(kid)) {
    const res = await fetch(CERTS_URL, { signal: AbortSignal.timeout(5000) })
    if (!res.ok) throw new AppError(503, 'google_unavailable', 'Google sign-in is unavailable right now. Use your email and password.')
    const body = (await res.json()) as { keys?: (JsonWebKey & { kid?: string })[] }
    const maxAge = Number(/max-age=(\d+)/.exec(res.headers.get('cache-control') ?? '')?.[1] ?? 3600)
    keys = { byKid: new Map((body.keys ?? []).filter((k) => k.kid).map((k) => [k.kid!, k])), until: Date.now() + Math.min(maxAge, 86_400) * 1000 }
  }
  return keys.byKid.get(kid)
}

const invalid = () => new AppError(401, 'google_token_invalid', 'Google sign-in failed. Please try again.')
const json = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>

export const verifyGoogleIdToken: GoogleVerifier = async (credential, clientId) => {
  const parts = credential.split('.')
  if (parts.length !== 3) throw invalid()
  let header: Record<string, unknown>
  let payload: Record<string, unknown>
  try {
    header = json(parts[0]!)
    payload = json(parts[1]!)
  } catch {
    throw invalid()
  }
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') throw invalid()
  const jwk = await googleKey(header.kid)
  if (!jwk) throw invalid()
  const ok = verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(parts[2]!, 'base64url'))
  if (!ok) throw invalid()
  const now = Math.floor(Date.now() / 1000)
  const aud = payload.aud
  if (!ISSUERS.has(String(payload.iss)) || (Array.isArray(aud) ? !aud.includes(clientId) : aud !== clientId)) throw invalid()
  if (typeof payload.exp !== 'number' || payload.exp + SKEW_S < now || (typeof payload.iat === 'number' && payload.iat - SKEW_S > now)) throw invalid()
  if (typeof payload.sub !== 'string' || typeof payload.email !== 'string') throw invalid()
  const email = payload.email.trim()
  return { sub: payload.sub, email, name: String(payload.name ?? email.split('@')[0] ?? 'HIRENZO user').slice(0, 120), emailVerified: payload.email_verified === true || payload.email_verified === 'true' }
}
