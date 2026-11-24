import type { AppConfig } from '../config/env.ts'
import type { Collections } from '../db/collections.ts'
import type { Database } from '../db/client.ts'
import type { EmailSender } from '../email/sender.ts'
import type { LLMProvider } from '../llm/types.ts'
import type { GoogleVerifier } from '../auth/google.ts'

/** Everything a service needs. Nothing authoritative lives in process memory. */
export interface AppContext {
  config: Pick<AppConfig, 'BILLING_UNIT_AMOUNT' | 'BILLING_CURRENCY' | 'JOB_LEASE_MS' | 'AUTH_SECRET' | 'FRONTEND_URL' | 'PLATFORM_ADMIN_EMAILS' | 'CANDIDATE_EMAIL_OTP' | 'SIMULATION_LAB_ENABLED' | 'CREDITS_REQUIRED' | 'UPI_PAYEE_VPA' | 'UPI_PAYEE_NAME' | 'RAZORPAY_KEY_ID' | 'RAZORPAY_KEY_SECRET' | 'RAZORPAY_WEBHOOK_SECRET' | 'CASHFREE_APP_ID' | 'CASHFREE_SECRET_KEY' | 'CASHFREE_ENV' | 'TWILIO_ACCOUNT_SID' | 'TWILIO_AUTH_TOKEN' | 'TWILIO_FROM_NUMBER' | 'STRATUS_BUCKET_URL' | 'ZOHO_CLIENT_ID' | 'ZOHO_CLIENT_SECRET' | 'ZOHO_REFRESH_TOKEN' | 'ZOHO_ACCOUNTS_URL' | 'NODE_ENV' | 'CODE_RUNNER' | 'PISTON_URL' | 'PISTON_TOKEN' | 'GOOGLE_CLIENT_ID'>
  database: Database
  cols: Collections
  llm: LLMProvider
  /** Candidate invite delivery (SMTP, or log-only by default). */
  email: EmailSender
  /**
   * Job lane. Live work uses none; a Simulation Lab run uses its own lane so the live worker
   * (real clock, live AI) never runs the simulation's jobs, and the simulation never runs live ones.
   */
  jobLane?: string
  /** Checks a Google ID token; tests replace it (production: Google's signature check). */
  verifyGoogle?: GoogleVerifier
  /** Injectable clock: real time in production, virtual time in the simulator. */
  now: () => Date
}

export type Principal =
  | { kind: 'user'; userId: string; tenantId: string; role: 'admin' | 'recruiter' | 'reviewer' | 'platform_admin' }
  | { kind: 'candidate'; candidateId: string; tenantId: string; interviewId: string; /** Entered the code emailed to them. */ emailVerified?: boolean }
  | { kind: 'system'; actorId: string; tenantId: string }

export function actorId(p: Principal): string {
  return p.kind === 'user' ? p.userId : p.kind === 'candidate' ? `candidate:${p.candidateId}` : p.actorId
}

export const systemPrincipal = (tenantId: string, actor = 'system:worker'): Principal => ({ kind: 'system', actorId: actor, tenantId })
