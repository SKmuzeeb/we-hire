import { DateTime } from 'luxon'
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
  /** Phone contact window in the candidate's local time, [start, end). */
  contactWindow: { startHour: 9, endHour: 20 },
  firstContactDelayMin: 15,
  contactRetryDelayMin: 120,
  maxContactAttempts: 3,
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

/**
 * Contact policy: phone calls only inside 09:00–20:00 in the candidate's IANA
 * timezone. A proposed time outside the window moves to the next window opening.
 */
export function nextContactTime(proposed: Date, timezone: string): { at: Date; local: string; moved: boolean } {
  let local = DateTime.fromJSDate(proposed, { zone: timezone })
  if (!local.isValid) local = DateTime.fromJSDate(proposed, { zone: 'UTC' })
  const { startHour, endHour } = POLICY.contactWindow
  let moved = false
  if (local.hour < startHour) {
    local = local.set({ hour: startHour, minute: 0, second: 0, millisecond: 0 })
    moved = true
  } else if (local.hour >= endHour) {
    local = local.plus({ days: 1 }).set({ hour: startHour, minute: 0, second: 0, millisecond: 0 })
    moved = true
  }
  return { at: local.toUTC().toJSDate(), local: local.toFormat("yyyy-LL-dd HH:mm ZZZZ"), moved }
}

export function withinContactWindow(at: Date, timezone: string): boolean {
  const h = DateTime.fromJSDate(at, { zone: timezone }).hour
  return h >= POLICY.contactWindow.startHour && h < POLICY.contactWindow.endHour
}
