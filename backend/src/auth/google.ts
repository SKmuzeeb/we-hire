import { OAuth2Client } from 'google-auth-library'
import { AppError } from '../app/errors.ts'

/**
 * "Continue with Google". The browser shows Google's button (Google Identity Services) and gets an ID token signed
 * by Google; it is verified here — Google's signature, audience = our GOOGLE_CLIENT_ID, expiry — so the browser is
 * never trusted with who the person is.
 */
export interface GoogleIdentity {
  sub: string
  email: string
  name: string
  emailVerified: boolean
}
export type GoogleVerifier = (credential: string, clientId: string) => Promise<GoogleIdentity>

let client: OAuth2Client | null = null

export const verifyGoogleIdToken: GoogleVerifier = async (credential, clientId) => {
  let payload
  try {
    const ticket = await (client ??= new OAuth2Client()).verifyIdToken({ idToken: credential, audience: clientId })
    payload = ticket.getPayload()
  } catch {
    throw new AppError(401, 'google_token_invalid', 'Google sign-in failed. Please try again.')
  }
  if (!payload?.sub || !payload.email) throw new AppError(401, 'google_token_invalid', 'Google sign-in failed. Please try again.')
  return { sub: payload.sub, email: payload.email.trim(), name: (payload.name ?? payload.email.split('@')[0] ?? 'HIRENZO user').slice(0, 120), emailVerified: payload.email_verified === true }
}
