import type { AppConfig } from '../config/env.ts'
import type { Collections } from '../db/collections.ts'
import type { Database } from '../db/client.ts'
import type { LLMProvider } from '../llm/types.ts'

/** Everything a service needs. Built once at startup; nothing authoritative lives in process memory. */
export interface AppContext {
  config: Pick<AppConfig, 'BILLING_UNIT_AMOUNT' | 'BILLING_CURRENCY' | 'OUTBOX_LEASE_MS' | 'DEV_AUTH_SECRET'>
  database: Database
  cols: Collections
  llm: LLMProvider
  now: () => Date
}

export type Principal =
  | { kind: 'user'; userId: string; tenantId: string; role: 'admin' | 'recruiter' | 'reviewer' }
  | { kind: 'candidate'; candidateId: string; tenantId: string; interviewId: string }
  | { kind: 'system'; actorId: string; tenantId: string }

export function actorId(p: Principal): string {
  return p.kind === 'user' ? p.userId : p.kind === 'candidate' ? `candidate:${p.candidateId}` : p.actorId
}
