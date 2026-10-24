import { describe, expect, it, vi } from 'vitest'
import { getDemoSessionConfig } from '@/data/demo/sessions'
import { ProviderError } from './errors'
import { MockConversationProvider } from './MockConversationProvider'
import { guardTurn, parseTurn } from './prompt'
import { ProviderChain, type ChainEvent } from './ProviderChain'
import type { AIConversationProvider, InterviewerTurnRequest } from './types'

const config = getDemoSessionConfig('qs-node-senior-v3--chain')
const q1 = config.questions[0]!
const presentQ1: InterviewerTurnRequest = { kind: 'present_question', config, language: 'en', question: q1 }

const opts = { timeoutMs: 50, retries: 1, baseDelayMs: 1, cooldownMs: 60_000, sleep: async () => {} }

function fake(id: 'proxy' | 'ollama', impl: AIConversationProvider['generateTurn']): AIConversationProvider {
  return { id, label: id, generative: true, healthCheck: vi.fn(), generateTurn: vi.fn(impl) }
}

describe('ProviderChain', () => {
  it('falls back to the mock provider when the primary times out', async () => {
    const hang = fake('proxy', () => new Promise(() => {}))
    const chain = new ProviderChain([hang, new MockConversationProvider(0)], opts)
    const events: ChainEvent[] = []
    chain.onEvent((e) => events.push(e))

    const turn = await chain.generateTurn(presentQ1)
    expect(turn.providerId).toBe('mock')
    expect(turn.questionId).toBe('q1')
    expect(hang.generateTurn).toHaveBeenCalledTimes(2) // 1 try + 1 retry
    expect(events.map((e) => e.type)).toEqual(['provider.error', 'provider.fallback'])
    expect((events[0] as { error: ProviderError }).error.code).toBe('timeout')
  })

  it('discards a turn that introduces an unconfigured question and logs it', async () => {
    const rogue = fake('proxy', async () => ({ say: 'Tell me about Kubernetes.', questionId: 'q-k8s', providerId: 'proxy' }))
    const chain = new ProviderChain([rogue, new MockConversationProvider(0)], opts)
    const events: ChainEvent[] = []
    chain.onEvent((e) => events.push(e))

    const turn = await chain.generateTurn(presentQ1)
    expect(turn.providerId).toBe('mock')
    expect(turn.say).toContain(q1.prompt)
    expect(events[0]?.type).toBe('unconfigured_question')
  })

  it('skips a provider during cooldown after it is unavailable', async () => {
    let now = 0
    const down = fake('ollama', async () => {
      throw new ProviderError('ollama', 'unavailable', 'connection refused')
    })
    const chain = new ProviderChain([down, new MockConversationProvider(0)], { ...opts, retries: 0, now: () => now })
    await chain.generateTurn(presentQ1)
    await chain.generateTurn(presentQ1)
    expect(down.generateTurn).toHaveBeenCalledTimes(1)
    now = 61_000
    await chain.generateTurn(presentQ1)
    expect(down.generateTurn).toHaveBeenCalledTimes(2)
  })

  it('propagates caller aborts without falling back', async () => {
    const slow = fake('proxy', () => new Promise(() => {}))
    const chain = new ProviderChain([slow, new MockConversationProvider(0)], { ...opts, timeoutMs: 5_000 })
    const ac = new AbortController()
    const p = chain.generateTurn(presentQ1, ac.signal)
    ac.abort()
    await expect(p).rejects.toMatchObject({ code: 'aborted' })
  })
})

describe('prompt guards', () => {
  it('parses JSON wrapped in prose', () => {
    expect(parseTurn('proxy', 'Sure! {"say":"Hi","questionId":null}')).toEqual({ say: 'Hi', questionId: null, providerId: 'proxy' })
  })

  it('rejects non-JSON replies', () => {
    expect(() => parseTurn('proxy', 'hello')).toThrow(ProviderError)
  })

  it('rejects an acknowledgement that sneaks in a new question id', () => {
    const req: InterviewerTurnRequest = { kind: 'acknowledge', config, language: 'en', question: q1, candidateAnswer: 'x' }
    expect(() => guardTurn({ say: 'ok', questionId: 'q99', providerId: 'proxy' }, req)).toThrow(/unconfigured/)
  })
})
