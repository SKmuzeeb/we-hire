import { describe, expect, it } from 'vitest'
import { GroqProvider } from '../../src/llm/GroqProvider.ts'

const ok = () =>
  new Response(JSON.stringify({ choices: [{ message: { content: '{"say":"Hello","questionId":null}' } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }), { status: 200 })
const err = (status: number, code: string, headers: Record<string, string> = {}) => new Response(JSON.stringify({ error: { code, message: 'x' } }), { status, headers })

function provider(responses: (() => Response)[]) {
  const calls: number[] = []
  const fetchImpl = (async () => {
    calls.push(Date.now())
    return responses.shift()!()
  }) as unknown as typeof fetch
  return { calls, groq: new GroqProvider({ apiKey: 'test', baseUrl: 'https://groq.test', chatModel: 'openai/gpt-oss-20b', evalModel: 'openai/gpt-oss-120b', sttModel: 'w', timeoutMs: 5000, fetchImpl }) }
}
const turn = { kind: 'greeting', title: 'T', questionCount: 8, language: 'en', resumed: false } as const

describe('Groq client resilience', () => {
  it('waits as long as retry-after asks on a 429, then succeeds', async () => {
    const { calls, groq } = provider([() => err(429, 'rate_limit_exceeded', { 'retry-after': '1.2' }), ok])
    const r = await groq.interviewerTurn(turn)
    expect(r.value).toEqual({ say: 'Hello', questionId: null })
    expect(calls[1]! - calls[0]!).toBeGreaterThanOrEqual(1150)
  })

  it('retries malformed model JSON (400 json_validate_failed)', async () => {
    const { calls, groq } = provider([() => err(400, 'json_validate_failed'), ok])
    await expect(groq.interviewerTurn(turn)).resolves.toBeTruthy()
    expect(calls).toHaveLength(2)
  })

  it('does not retry other 400s and reports Groq’s error code', async () => {
    const { calls, groq } = provider([() => err(400, 'model_decommissioned'), ok])
    await expect(groq.interviewerTurn(turn)).rejects.toThrow('Groq responded 400 (model_decommissioned)')
    expect(calls).toHaveLength(1)
  })
})
