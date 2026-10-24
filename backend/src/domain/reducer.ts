import type { HumanDecision, InboxKind, InterviewDoc, InterruptionCause, JobKind, Outcome, SegmentExclusion } from '../db/types.ts'
import { parsePayload, type EventType } from './events.ts'
import { expiryAt, isBillable, isFinal, nextContactTime, POLICY } from './policies.ts'

/**
 * Pure interview state machine. Given the current interview document and ONE
 * event (applied strictly in seq order) it returns the next document and the
 * effects to commit in the same transaction. No I/O, no clock: every time
 * comes from the event, so replaying the same events always gives the same
 * state (A2). The status `decided` is never produced here (N7).
 */

export type Effect =
  | { kind: 'charge' }
  | { kind: 'inbox'; inboxKind: InboxKind; summary: string; allowed: HumanDecision[] }
  | { kind: 'job'; jobKind: JobKind; key: string; runAt: Date; payload: Record<string, string | number | boolean | null> }
  | { kind: 'outage_signal' }

export interface ReducerEvent {
  type: EventType
  seq: number
  occurredAt: Date
  payload: Record<string, unknown>
}

export interface ReduceResult {
  iv: InterviewDoc
  status: 'applied' | 'rejected' | 'late_ignored'
  note: string | null
  segmentExclusion: SegmentExclusion
  effects: Effect[]
}

export const DECISIONS_BY_KIND: Record<InboxKind, HumanDecision[]> = {
  report_review: ['advance', 'reject', 'hold'],
  withdrawal: ['advance', 'reject', 'hold'],
  expiry: ['extend', 'advance', 'reject'],
  continuation_limit: ['extend', 'advance', 'reject'],
  contact_exhausted: ['extend', 'reject', 'hold'],
}

const configured = (iv: InterviewDoc, questionId: unknown) => typeof questionId === 'string' && iv.questions.some((q) => q.questionId === questionId)

export function firstOpenQuestion(iv: Pick<InterviewDoc, 'progress'>): string | null {
  return iv.progress.find((p) => p.status !== 'answered')?.questionId ?? null
}

function clone(iv: InterviewDoc): InterviewDoc {
  return { ...iv, progress: iv.progress.map((p) => ({ ...p })) }
}

/** Add time spent in an active session (remaining time = planned − timeUsed). */
function accrue(iv: InterviewDoc, t: Date) {
  if (iv.status === 'in_progress' && iv.lastActiveAt) iv.timeUsedS += Math.max(0, Math.round((t.getTime() - iv.lastActiveAt.getTime()) / 1000))
  iv.lastActiveAt = iv.status === 'in_progress' ? t : iv.lastActiveAt
}

/** The question being asked when a drop happens: unheard if its audio never finished (re-asked, never a non-answer). */
function markCurrentOnDrop(iv: InterviewDoc) {
  const cur = iv.progress.find((p) => p.questionId === iv.currentQuestionId)
  if (cur && cur.status === 'asked' && !cur.audioCompleted) cur.status = 'unheard'
}

export function interruptEffects(iv: InterviewDoc, t: Date): Effect[] {
  const effects: Effect[] = [
    { kind: 'job', jobKind: 'expiry', key: `expiry:${iv.interviewId}:${iv.interruptionCount}`, runAt: expiryAt(iv.deadlineAt, t), payload: { interruptionNo: iv.interruptionCount } },
  ]
  if (iv.channel === 'phone') {
    const attemptNo = iv.contactAttempts + 1
    effects.push({
      kind: 'job',
      jobKind: 'contact_call',
      key: `contact:${iv.interviewId}:${attemptNo}`,
      runAt: nextContactTime(new Date(t.getTime() + POLICY.firstContactDelayMin * 60_000), iv.timezone).at,
      payload: { attemptNo },
    })
  }
  if (iv.interruptionCause === 'platform' || iv.interruptionCause === 'vendor') effects.push({ kind: 'outage_signal' })
  return effects
}

/** Move to `interrupted`. Exported for the pause-timeout timer, which uses the same rules. */
export function interrupt(iv: InterviewDoc, t: Date, cause: InterruptionCause, reason: string): Effect[] {
  accrue(iv, t)
  markCurrentOnDrop(iv)
  iv.status = 'interrupted'
  iv.interruptedAt = t
  iv.interruptionCause = cause
  iv.dropReason = reason
  iv.droppedAt = null
  iv.interruptionCount += 1
  if (cause !== 'candidate') iv.platformFaultCount += 1
  return interruptEffects(iv, t)
}

/** Finalise the interview with one outcome. Exported for the expiry timer. */
export function finalise(iv: InterviewDoc, t: Date, outcome: Outcome): Effect[] {
  accrue(iv, t)
  iv.status = outcome
  iv.outcome = outcome
  iv.finalisedAt = t
  iv.billable = isBillable(outcome)
  iv.currentQuestionId = null
  iv.evaluationStatus = 'queued'
  const effects: Effect[] = [{ kind: 'job', jobKind: 'evaluate', key: `evaluate:${iv.interviewId}`, runAt: t, payload: {} }]
  if (iv.billable) effects.push({ kind: 'charge' })
  if (outcome === 'withdrawn') effects.push({ kind: 'inbox', inboxKind: 'withdrawal', summary: 'Candidate asked to stop. All answers are kept. Decide the next step.', allowed: DECISIONS_BY_KIND.withdrawal })
  if (outcome === 'expired') effects.push({ kind: 'inbox', inboxKind: 'expiry', summary: 'Interview expired while interrupted. Answers are kept. Extend, advance or reject.', allowed: DECISIONS_BY_KIND.expiry })
  return effects
}

function continueInterview(iv: InterviewDoc, t: Date): { ok: boolean; effects: Effect[]; note: string | null } {
  if (iv.continuationCount >= POLICY.continuationLimit + iv.continuationAllowance) {
    return {
      ok: false,
      note: 'continuation_limit_reached',
      effects: [{ kind: 'inbox', inboxKind: 'continuation_limit', summary: `Interview interrupted ${iv.interruptionCount} times. A human must decide whether to allow another continuation.`, allowed: DECISIONS_BY_KIND.continuation_limit }],
    }
  }
  iv.continuationCount += 1
  iv.status = 'in_progress'
  iv.lastActiveAt = t
  iv.droppedAt = null
  iv.currentQuestionId = firstOpenQuestion(iv)
  return { ok: true, effects: [], note: `continuation ${iv.continuationCount}; resumes at ${iv.currentQuestionId ?? 'end'}` }
}

export function reduce(current: InterviewDoc, ev: ReducerEvent, ctx: { outageOpen: boolean } = { outageOpen: false }): ReduceResult {
  const iv = clone(current)
  const t = ev.occurredAt
  const res = (status: ReduceResult['status'], note: string | null = null, effects: Effect[] = [], segmentExclusion: SegmentExclusion = null): ReduceResult => ({
    iv: status === 'applied' ? { ...iv, lastAppliedSeq: ev.seq } : { ...current, lastAppliedSeq: ev.seq },
    status,
    note,
    segmentExclusion,
    effects,
  })

  // Anything after finalisation is stored but never changes the result (scenario 15).
  if (isFinal(current.status)) {
    return res('late_ignored', `interview already ${current.status}`, [], ev.type === 'answer.segment' ? 'late_after_finalisation' : null)
  }

  switch (ev.type) {
    case 'interview.started': {
      if (iv.status === 'scheduled') {
        if (ctx.outageOpen) return res('rejected', 'outage_circuit_open: new interviews are not started during an outage')
        iv.status = 'in_progress'
        iv.startedAt = t
        iv.lastActiveAt = t
        iv.currentQuestionId = firstOpenQuestion(iv)
        return res('applied', 'started')
      }
      if (iv.status === 'interrupted' || iv.status === 'paused') {
        const c = continueInterview(iv, t)
        return c.ok ? res('applied', c.note) : res('rejected', c.note, c.effects)
      }
      return res('applied', 'already in progress')
    }

    case 'question.asked': {
      const { questionId } = parsePayload<{ questionId: string }>(ev.type, ev.payload)
      if (!configured(iv, questionId)) {
        // Scenario 24: the AI asked something that was not configured. Logged, never scored.
        iv.unconfiguredQuestionCount += 1
        return res('applied', `unconfigured_question:${questionId}`)
      }
      if (iv.status !== 'in_progress') return res('rejected', `question asked while ${iv.status}`)
      const p = iv.progress.find((x) => x.questionId === questionId)!
      if (p.status === 'answered') return res('applied', 'already answered — never re-asked or overwritten (N2)')
      p.status = 'asked'
      p.attempts += 1
      p.audioCompleted = false
      iv.currentQuestionId = questionId
      return res('applied', `asked (attempt ${p.attempts})`)
    }

    case 'question.audio_completed': {
      const { questionId } = parsePayload<{ questionId: string }>(ev.type, ev.payload)
      const p = iv.progress.find((x) => x.questionId === questionId)
      if (p) p.audioCompleted = true
      return res('applied')
    }

    case 'answer.segment': {
      const pl = parsePayload<{ questionId: string; final: boolean }>(ev.type, ev.payload)
      if (!configured(iv, pl.questionId)) return res('applied', 'segment for unconfigured question kept, excluded from scoring', [], 'unconfigured_question')
      if (iv.status !== 'in_progress' && iv.status !== 'paused') return res('applied', `segment received while ${iv.status}; kept, excluded`, [], 'not_in_session')
      const p = iv.progress.find((x) => x.questionId === pl.questionId)!
      if (p.status !== 'answered') p.status = 'partially_answered'
      return res('applied')
    }

    case 'answer.completed': {
      const { questionId } = parsePayload<{ questionId: string }>(ev.type, ev.payload)
      if (!configured(iv, questionId)) return res('applied', 'completion for unconfigured question ignored')
      if (iv.status !== 'in_progress' && iv.status !== 'paused') return res('rejected', `answer completed while ${iv.status}`)
      const p = iv.progress.find((x) => x.questionId === questionId)!
      p.status = 'answered'
      p.answeredAt = p.answeredAt ?? t
      iv.currentQuestionId = firstOpenQuestion(iv)
      if (iv.currentQuestionId === null) return res('applied', 'all questions answered', finalise(iv, t, 'completed'))
      return res('applied')
    }

    case 'followup.asked': {
      const { questionId } = parsePayload<{ questionId: string }>(ev.type, ev.payload)
      if (!configured(iv, questionId)) {
        iv.unconfiguredQuestionCount += 1
        return res('applied', `unconfigured_followup:${questionId}`)
      }
      const p = iv.progress.find((x) => x.questionId === questionId)!
      p.followUps += 1
      return res('applied', 'follow-up merges into the same configured question')
    }

    case 'connection.dropped': {
      const { reason } = parsePayload<{ reason: 'network' | 'device_off' | 'platform' | 'vendor' }>(ev.type, ev.payload)
      if (iv.status !== 'in_progress' && iv.status !== 'paused') return res('applied', `drop ignored while ${iv.status}`)
      if (reason === 'network' && iv.status === 'in_progress') {
        accrue(iv, t)
        markCurrentOnDrop(iv)
        iv.status = 'paused'
        iv.droppedAt = t
        iv.dropReason = reason
        return res('applied', 'paused', [
          { kind: 'job', jobKind: 'pause_timeout', key: `pause:${iv.interviewId}:${ev.seq}`, runAt: new Date(t.getTime() + POLICY.pauseThresholdS * 1000), payload: { droppedAtMs: t.getTime() } },
        ])
      }
      const cause: InterruptionCause = reason === 'platform' ? 'platform' : reason === 'vendor' ? 'vendor' : 'candidate'
      return res('applied', `interrupted (${cause})`, interrupt(iv, t, cause, reason))
    }

    case 'connection.restored': {
      if (iv.status === 'paused' && iv.droppedAt) {
        const gapS = (t.getTime() - iv.droppedAt.getTime()) / 1000
        if (gapS < POLICY.pauseThresholdS) {
          iv.status = 'in_progress'
          iv.lastActiveAt = t
          iv.droppedAt = null
          iv.currentQuestionId = firstOpenQuestion(iv)
          return res('applied', `pause of ${Math.round(gapS)}s: same question resumes`)
        }
        // The drop lasted past the threshold: it was an interruption, then a continuation.
        const effects = interrupt(iv, new Date(iv.droppedAt.getTime() + POLICY.pauseThresholdS * 1000), 'candidate', 'network')
        const c = continueInterview(iv, t)
        return c.ok ? res('applied', c.note, effects) : res('applied', c.note, [...effects, ...c.effects])
      }
      if (iv.status === 'interrupted') {
        const c = continueInterview(iv, t)
        return c.ok ? res('applied', c.note) : res('rejected', c.note, c.effects)
      }
      return res('applied', 'no-op')
    }

    case 'interviewer.silent': {
      const { seconds } = parsePayload<{ seconds: number }>(ev.type, ev.payload)
      if (seconds < POLICY.interviewerSilenceFaultS || iv.status !== 'in_progress') return res('applied', `silence ${seconds}s below fault threshold`)
      // Scenario 7: our interviewer failed — a platform fault, never charged to the customer as a failure.
      return res('applied', `platform fault: interviewer silent ${seconds}s`, interrupt(iv, t, 'platform', 'interviewer_silent'))
    }

    case 'candidate.stop_requested':
      // Scenario 9 / N7: stopping is NOT a rejection. Answers are kept and a human decides.
      return res('applied', 'withdrawn by candidate', finalise(iv, t, 'withdrawn'))

    case 'interview.ended': {
      const { reason } = parsePayload<{ reason: string }>(ev.type, ev.payload)
      if (iv.status !== 'in_progress' && iv.status !== 'paused') return res('applied', `end ignored while ${iv.status}`)
      if (firstOpenQuestion(iv) === null) return res('applied', 'completed', finalise(iv, t, 'completed'))
      const cause: InterruptionCause = reason === 'platform' ? 'platform' : 'candidate'
      return res('applied', `ended early → interrupted (${cause})`, interrupt(iv, t, cause, `ended:${reason}`))
    }

    case 'contact.attempt_result': {
      const { attemptNo, outcome } = parsePayload<{ attemptNo: number; outcome: 'answered' | 'voicemail' | 'no_answer' }>(ev.type, ev.payload)
      iv.contactAttempts = Math.max(iv.contactAttempts, attemptNo)
      if (outcome === 'answered' || iv.status !== 'interrupted') return res('applied', `contact attempt ${attemptNo}: ${outcome}`)
      // Scenario 12: voicemail/no answer — nothing is stored as an answer; retry inside the window.
      if (attemptNo >= POLICY.maxContactAttempts) {
        return res('applied', 'contact attempts exhausted', [
          { kind: 'inbox', inboxKind: 'contact_exhausted', summary: `No answer after ${attemptNo} calls. Decide whether to keep trying.`, allowed: DECISIONS_BY_KIND.contact_exhausted },
        ])
      }
      const next = nextContactTime(new Date(t.getTime() + POLICY.contactRetryDelayMin * 60_000), iv.timezone)
      return res('applied', `retry scheduled for ${next.local}`, [
        { kind: 'job', jobKind: 'contact_call', key: `contact:${iv.interviewId}:${attemptNo + 1}`, runAt: next.at, payload: { attemptNo: attemptNo + 1 } },
      ])
    }

    case 'candidate.do_not_contact':
      return res('applied', 'do-not-contact recorded; all future calls are cancelled')
  }
}
