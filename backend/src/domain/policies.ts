import type { InterviewStatus, Outcome } from '../db/types.ts'

/**
 * Every operational policy in one place. All are pure and unit-tested.
 * See docs/DECISIONS.md for the reasoning behind each number.
 */
export const POLICY = {
  /** A network drop shorter than this is a PAUSE (same question resumes); longer is an INTERRUPTION. */
  pauseThresholdS: 30,
  /** Continuations allowed after interruptions before a human must decide. */
  continuationLimit: 3,
  /** An interrupted interview stays resumable until min(deadline, interruptedAt + this). */
  resumeWindowHours: 48,
  /** AI interviewer silence at or above this is a platform fault. */
  interviewerSilenceFaultS: 20,
  /** Human decisions are due within this many hours; a reminder is sent at the deadline, then every 24 h. */
  inboxDeadlineHours: 48,
  reminderIntervalHours: 24,
  /**
   * Silent-disappearance detection: the candidate room sends a heartbeat every ~15 s. No heartbeat
   * for this long while in progress means the browser is gone (closed tab, dead laptop) and the
   * interview is interrupted as of the last heartbeat + pauseThresholdS. Generous on purpose: browsers
   * throttle timers in background tabs, and a live tab must never be interrupted by mistake.
   */
  presenceTimeoutS: 120,
  /** Outage circuit breaker: this many platform/vendor interruptions within the window opens it. */
  outageThreshold: 50,
  outageWindowS: 120,
  /** Breaker closes after this long with no new platform interruptions. */
  outageQuietS: 300,
  /** Continuations after an outage are staggered to avoid a thundering herd. */
  outageStaggerS: 2,
  /** Buffered out-of-order events are released after this long, recording a gap. */
  gapTimeoutS: 60,
} as const

export const FINAL_STATUSES: ReadonlySet<InterviewStatus> = new Set(['completed', 'withdrawn', 'expired', 'platform_failed', 'decided'])
export const isFinal = (s: InterviewStatus) => FINAL_STATUSES.has(s)

/**
 * Billing (N3): exactly one charge, and only for an interview that reached
 * `completed`. Interruptions — however many — do not add charges.
 * Withdrawn, expired and platform-failed interviews are never charged.
 * The DB enforces "once" with a unique (tenantId, interviewId, entryType) index.
 */
export function isBillable(outcome: Outcome): boolean {
  return outcome === 'completed'
}
export const chargeKey = (interviewId: string) => `charge:${interviewId}`

/** Expiry: resumable until the earlier of the interview deadline and interruptedAt + 48 h. */
export function expiryAt(deadlineAt: Date, interruptedAt: Date): Date {
  const window = interruptedAt.getTime() + POLICY.resumeWindowHours * 3_600_000
  return new Date(Math.min(deadlineAt.getTime(), window))
}
