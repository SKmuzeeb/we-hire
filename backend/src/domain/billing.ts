import type { InterviewStatus } from '../db/types.ts'

/**
 * Billing rule: exactly one logical charge per interview, and only when the
 * interview reaches `completed`. Interruptions that are later resumed do not
 * add charges. `platform_failed` and `withdrawn` are never charged.
 * The database enforces "once" with a unique index on
 * (tenantId, interviewId, entryType) and the idempotency key below.
 */
export function isBillable(status: InterviewStatus): boolean {
  return status === 'completed'
}

export function chargeIdempotencyKey(interviewId: string): string {
  return `charge:${interviewId}`
}
