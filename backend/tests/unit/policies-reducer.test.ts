import { DateTime } from 'luxon'
import { describe, expect, it } from 'vitest'
import type { InterviewDoc } from '../../src/db/types.ts'
import { expiryAt, isBillable, nextContactTime, POLICY, withinContactWindow } from '../../src/domain/policies.ts'
import { reduce } from '../../src/domain/reducer.ts'
import { costUsd } from '../../src/llm/pricing.ts'

const T = (s: number) => new Date(Date.UTC(2026, 9, 20, 4, 0, s))

function iv(over: Partial<InterviewDoc> = {}): InterviewDoc {
  const questions = [1, 2].map((n) => ({ questionId: `iv_q${n}`, ordinal: n, competency: 'X', weight: 1, answerType: 'open' as const, text: 'q', keyPoints: ['a', 'b'], expectedSeconds: 60 }))
  return {
    interviewId: 'iv', tenantId: 't', candidateId: 'c', jobDescriptionId: 'jd', title: 'T', channel: 'voice', timezone: 'Asia/Kolkata', plannedDurationS: 600, deadlineAt: T(72 * 3600),
    status: 'scheduled', questions, progress: questions.map((q) => ({ questionId: q.questionId, status: 'not_asked', attempts: 0, audioCompleted: false, followUps: 0, answeredAt: null })),
    currentQuestionId: null, questionPlanSource: { provider: 'x', modelId: 'x', promptVersion: 'x' }, rubricVersion: 'r', lastAppliedSeq: 0, stateVersion: 0, startedAt: null, lastActiveAt: null, timeUsedS: 0,
    droppedAt: null, dropReason: null, interruptedAt: null, interruptionCause: null, interruptionCount: 0, continuationCount: 0, continuationAllowance: 0, platformFaultCount: 0, unconfiguredQuestionCount: 0,
    outageAffected: false, contactAttempts: 0, outcome: null, finalisedAt: null, billable: null, evaluationStatus: 'not_started', decision: null, decidedBy: null, decidedAt: null, createdBy: 'u', createdAt: T(0), updatedAt: T(0),
    ...over,
  }
}
let seq = 0
const ev = (type: string, at: number, payload: Record<string, unknown> = {}) => ({ type: type as never, seq: ++seq, occurredAt: T(at), payload })

describe('policies', () => {
  it('contact window: inside stays; late evening moves to 09:00 next day; early morning moves to 09:00 same day', () => {
    const tz = 'Asia/Kolkata'
    const inside = nextContactTime(new Date('2026-10-20T06:00:00Z'), tz) // 11:30 IST
    expect(inside.moved).toBe(false)
    const late = nextContactTime(new Date('2026-10-20T14:40:00Z'), tz) // 20:10 IST
    expect(DateTime.fromJSDate(late.at, { zone: tz }).toFormat('yyyy-LL-dd HH:mm')).toBe('2026-10-21 09:00')
    const early = nextContactTime(new Date('2026-10-20T00:30:00Z'), tz) // 06:00 IST
    expect(DateTime.fromJSDate(early.at, { zone: tz }).toFormat('HH:mm')).toBe('09:00')
    expect(withinContactWindow(late.at, tz)).toBe(true)
    // A different timezone gives a different UTC time for the same local window.
    const ny = nextContactTime(new Date('2026-10-21T01:00:00Z'), 'America/New_York') // 21:00 EDT
    expect(DateTime.fromJSDate(ny.at, { zone: 'America/New_York' }).toFormat('HH:mm')).toBe('09:00')
  })

  it('expiry is the earlier of the deadline and interruption + 48 h', () => {
    expect(expiryAt(T(3600), T(0)).getTime()).toBe(T(3600).getTime())
    expect(expiryAt(T(100 * 3600), T(0)).getTime()).toBe(T(48 * 3600).getTime())
  })

  it('billing: only completed interviews are billable', () => {
    expect(isBillable('completed')).toBe(true)
    for (const o of ['withdrawn', 'expired', 'platform_failed'] as const) expect(isBillable(o)).toBe(false)
  })

  it('cost per call uses provider token counts and Groq prices', () => {
    expect(costUsd('openai/gpt-oss-120b', { inputTokens: 1_000_000, outputTokens: 1_000_000, audioSeconds: 0 })).toBeCloseTo(0.75, 6)
    expect(costUsd('groq:openai/gpt-oss-20b', { inputTokens: 2_000_000, outputTokens: 0, audioSeconds: 0 })).toBeCloseTo(0.15, 6)
    expect(costUsd('whisper-large-v3-turbo', { inputTokens: 0, outputTokens: 0, audioSeconds: 3600 })).toBeCloseTo(0.04, 6)
  })
})

describe('reducer', () => {
  it('a network drop under the threshold is a pause; over it is an interruption followed by a continuation', () => {
    let s = reduce(iv(), ev('interview.started', 0)).iv
    s = reduce(s, ev('question.asked', 1, { questionId: 'iv_q1' })).iv
    s = reduce(s, ev('connection.dropped', 10, { reason: 'network' })).iv
    expect(s.status).toBe('paused')
    const short = reduce(s, ev('connection.restored', 10 + POLICY.pauseThresholdS - 1)).iv
    expect([short.status, short.interruptionCount, short.continuationCount]).toEqual(['in_progress', 0, 0])
    const long = reduce(s, ev('connection.restored', 10 + POLICY.pauseThresholdS + 5))
    expect([long.iv.status, long.iv.interruptionCount, long.iv.continuationCount]).toEqual(['in_progress', 1, 1])
    expect(long.effects.some((e) => e.kind === 'job' && e.jobKind === 'expiry')).toBe(true)
  })

  it('an answered question is never re-asked or overwritten (N2)', () => {
    let s = reduce(iv(), ev('interview.started', 0)).iv
    s = reduce(s, ev('question.asked', 1, { questionId: 'iv_q1' })).iv
    s = reduce(s, ev('answer.completed', 5, { questionId: 'iv_q1' })).iv
    const again = reduce(s, ev('question.asked', 6, { questionId: 'iv_q1' }))
    expect(again.iv.progress[0]).toMatchObject({ status: 'answered', attempts: 1 })
  })

  it('completing the last question finalises with one charge and an evaluation job', () => {
    let s = reduce(iv(), ev('interview.started', 0)).iv
    s = reduce(s, ev('answer.completed', 5, { questionId: 'iv_q1' })).iv
    const r = reduce(s, ev('answer.completed', 9, { questionId: 'iv_q2' }))
    expect(r.iv.status).toBe('completed')
    expect(r.effects.filter((e) => e.kind === 'charge')).toHaveLength(1)
    expect(r.effects.some((e) => e.kind === 'job' && e.jobKind === 'evaluate')).toBe(true)
  })

  it('a stop request withdraws without any decision or charge (N7)', () => {
    const s = reduce(iv(), ev('interview.started', 0)).iv
    const r = reduce(s, ev('candidate.stop_requested', 3))
    expect(r.iv).toMatchObject({ status: 'withdrawn', decision: null, billable: false })
    expect(r.effects.some((e) => e.kind === 'charge')).toBe(false)
    expect(r.effects.some((e) => e.kind === 'inbox' && e.inboxKind === 'withdrawal')).toBe(true)
  })

  it('events after finalisation are late_ignored and their segments excluded', () => {
    const done = iv({ status: 'completed', outcome: 'completed' })
    const r = reduce(done, ev('answer.segment', 99, { questionId: 'iv_q1', transcript: 'late' }))
    expect([r.status, r.segmentExclusion]).toEqual(['late_ignored', 'late_after_finalisation'])
  })

  it('an unconfigured question is counted and changes no progress', () => {
    const s = reduce(iv(), ev('interview.started', 0)).iv
    const r = reduce(s, ev('question.asked', 2, { questionId: 'invented' }))
    expect(r.iv.unconfiguredQuestionCount).toBe(1)
    expect(r.iv.progress.every((p) => p.status === 'not_asked')).toBe(true)
  })

  it('interviewer silence at the threshold is a platform interruption that signals the outage monitor', () => {
    const s = reduce(iv(), ev('interview.started', 0)).iv
    const r = reduce(s, ev('interviewer.silent', 5, { seconds: POLICY.interviewerSilenceFaultS }))
    expect(r.iv).toMatchObject({ status: 'interrupted', interruptionCause: 'platform' })
    expect(r.effects.some((e) => e.kind === 'outage_signal')).toBe(true)
  })

  it('never produces status decided for any event type', () => {
    const types = ['interview.started', 'question.asked', 'answer.completed', 'candidate.stop_requested', 'interview.ended', 'connection.dropped', 'interviewer.silent']
    let s = iv()
    for (const [i, type] of types.entries()) {
      s = reduce(s, ev(type, i, { questionId: 'iv_q1', reason: 'network', seconds: 30 })).iv
      expect(s.status).not.toBe('decided')
    }
  })
})
