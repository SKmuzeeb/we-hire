import { describe, expect, it } from 'vitest'
import { getDemoSessionConfig } from '@/data/demo/sessions'
import { firstUnansweredIndex, idempotencyKey } from '@/services/session/sessionRules'
import type { AnswerSubmission } from '@/types/session'
import { LocalDemoPersistenceAdapter, memoryStore } from './LocalDemoPersistenceAdapter'
import { PersistenceError } from './types'

const config = getDemoSessionConfig('qs-node-senior-v3--test')

function submission(questionId: string, attempt = 1, sequence = 1): AnswerSubmission {
  return {
    tenantId: config.tenantId,
    sessionId: config.sessionId,
    questionId,
    attempt,
    idempotencyKey: idempotencyKey(config.sessionId, questionId, attempt),
    sequence,
    text: 'answer',
    nonAnswer: null,
    language: 'en',
    source: 'text',
    submittedAt: '2026-10-24T10:00:00Z',
  }
}

function setup() {
  const store = memoryStore()
  return { store, adapter: new LocalDemoPersistenceAdapter({ store, latencyMs: 0 }) }
}

describe('LocalDemoPersistenceAdapter', () => {
  it('accepts an answer once and reports re-sends of the same idempotency key as duplicates', async () => {
    const { adapter } = setup()
    await adapter.createSession(config, 'en')
    expect((await adapter.submitAnswer(submission('q1'))).status).toBe('accepted')
    expect((await adapter.submitAnswer(submission('q1'))).status).toBe('duplicate')
    const snap = await adapter.loadSession(config.tenantId, config.sessionId)
    expect(Object.keys(snap!.answers)).toEqual(['q1'])
  })

  it('never overwrites an accepted answer with a later attempt', async () => {
    const { adapter } = setup()
    await adapter.createSession(config, 'en')
    await adapter.submitAnswer({ ...submission('q1', 1), text: 'first' })
    const ack = await adapter.submitAnswer({ ...submission('q1', 2), text: 'second' })
    expect(ack.status).toBe('duplicate')
    expect((await adapter.loadSession(config.tenantId, config.sessionId))!.answers.q1!.text).toBe('first')
  })

  it('rejects answers for questions outside the configured session', async () => {
    const { adapter } = setup()
    await adapter.createSession(config, 'en')
    await expect(adapter.submitAnswer(submission('q-invented'))).rejects.toBeInstanceOf(PersistenceError)
  })

  it('resumes at the first unanswered question and keeps drafts', async () => {
    const { store, adapter } = setup()
    await adapter.createSession(config, 'en')
    await adapter.submitAnswer(submission('q1', 1, 1))
    await adapter.submitAnswer(submission('q2', 1, 2))
    await adapter.saveDraft(config.tenantId, config.sessionId, 'q3', 'half an answer')

    const reloaded = new LocalDemoPersistenceAdapter({ store, latencyMs: 0 })
    const snap = (await reloaded.loadSession(config.tenantId, config.sessionId))!
    expect(firstUnansweredIndex(snap)).toBe(2)
    expect(snap.drafts.q3).toBe('half an answer')
    expect(snap.sequence).toBe(2)
  })

  it('isolates tenants', async () => {
    const { adapter } = setup()
    await adapter.createSession(config, 'en')
    expect(await adapter.loadSession('tenant_other', config.sessionId)).toBeNull()
    expect(adapter.listSessions('tenant_other')).toHaveLength(0)
    expect(adapter.listSessions(config.tenantId)).toHaveLength(1)
  })

  it('orders and dedupes events by sequence', async () => {
    const { adapter } = setup()
    await adapter.createSession(config, 'en')
    const ev = (id: string, sequence: number) => ({
      id,
      tenantId: config.tenantId,
      sessionId: config.sessionId,
      sequence,
      type: 'tab_hidden' as const,
      at: '2026-10-24T10:00:00Z',
    })
    await adapter.appendEvents(config.tenantId, config.sessionId, [ev('b', 2), ev('a', 1)])
    await adapter.appendEvents(config.tenantId, config.sessionId, [ev('b', 2)])
    const snap = (await adapter.loadSession(config.tenantId, config.sessionId))!
    expect(snap.events.map((e) => e.id)).toEqual(['a', 'b'])
  })
})
