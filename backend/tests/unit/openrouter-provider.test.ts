import { describe, expect, it, vi } from 'vitest'
import { OpenRouterProvider } from '../../src/llm/OpenRouterProvider.ts'
import { LLMError, type FollowUpContext } from '../../src/llm/types.ts'

const fctx: FollowUpContext = {
  title: 'Backend',
  question: { text: 'How would you make a payment API safe to retry?', competency: 'API', keyPoints: ['idempotency key'] },
  transcript: [{ role: 'candidate', text: 'I would retry it.' }],
  round: 0,
  language: 'en',
  jobSkills: ['API'],
}

function provider(fetchImpl: typeof fetch) {
  return new OpenRouterProvider({
    apiKey: 'test-openrouter-key',
    appUrl: 'https://hirenzo.example.test',
    fastModel: 'openai/gpt-oss-120b:nitro',
    smartModel: 'openai/gpt-oss-120b',
    timeoutMs: 5000,
    fetchImpl,
  })
}

describe('OpenRouterProvider', () => {
  it('sends the fast model request and records the routed model, usage and provider-reported cost', async () => {
    let request: { url: string; headers: Headers; body: Record<string, unknown> } | undefined
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      request = { url: String(url), headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) as Record<string, unknown> }
      return new Response(JSON.stringify({
        model: 'openai/gpt-oss-120b:nitro',
        choices: [{ message: { content: '{"assessment":"partial","progress":"first","gaps":[],"followUp":"Why?","reason":"r"}' } }],
        usage: { prompt_tokens: 120, completion_tokens: 30, cost: 0.00042 },
      }), { status: 200 })
    }) as unknown as typeof fetch

    const result = await provider(fetchImpl).followUp(fctx)

    expect(request?.url).toBe('https://openrouter.ai/api/v1/chat/completions')
    expect(request?.headers.get('authorization')).toBe('Bearer test-openrouter-key')
    expect(request?.headers.get('http-referer')).toBe('https://hirenzo.example.test')
    expect(request?.headers.get('x-title')).toBe('HIRENZO by Hire Target')
    expect(request?.body).toMatchObject({ model: 'openai/gpt-oss-120b:nitro', response_format: { type: 'json_object' }, usage: { include: true } })
    expect(JSON.stringify(request?.body)).not.toContain('test-openrouter-key')
    expect(result).toMatchObject({
      value: { assessment: 'partial' },
      modelId: 'openrouter:openai/gpt-oss-120b:nitro',
      usage: { inputTokens: 120, outputTokens: 30, costUsd: 0.00042, estimated: false },
    })
  })

  it('maps provider errors for fallback without leaking response bodies', async () => {
    let status = 429
    const fetchImpl = vi.fn(async () => new Response('private provider response', { status })) as unknown as typeof fetch
    const llm = provider(fetchImpl)

    await expect(llm.followUp(fctx)).rejects.toMatchObject({ code: 'rate_limited' })
    status = 403
    await expect(llm.followUp(fctx)).rejects.toMatchObject({ code: 'unauthorized' })
    const error = await llm.followUp(fctx).catch((err: unknown) => err)
    expect(error).toBeInstanceOf(LLMError)
    expect((error as Error).message).not.toContain('private provider response')
    await expect(llm.transcribe()).rejects.toMatchObject({ code: 'unsupported' })
  })

  it('marks usage estimated when OpenRouter omits token and cost details', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
      choices: [{ message: { content: '{"assessment":"partial","progress":"first","gaps":[],"followUp":"Why?","reason":"r"}' } }],
    }), { status: 200 })) as unknown as typeof fetch

    await expect(provider(fetchImpl).followUp(fctx)).resolves.toMatchObject({
      usage: { inputTokens: 0, outputTokens: 0, estimated: true },
    })
  })
})
