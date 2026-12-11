import { describe, expect, it, vi } from 'vitest'
import { FallbackProvider } from '../../src/llm/FallbackProvider.ts'
import { GeminiProvider } from '../../src/llm/GeminiProvider.ts'
import { GroqProvider } from '../../src/llm/GroqProvider.ts'
import { StubProvider } from '../../src/llm/StubProvider.ts'
import { LLMError, type FollowUpContext } from '../../src/llm/types.ts'

const fctx: FollowUpContext = { title: 'Backend', question: { text: 'How would you make a payment API safe to retry?', competency: 'API', keyPoints: ['idempotency key'] }, transcript: [{ role: 'candidate', text: 'I would retry it.' }], round: 0, language: 'en', jobSkills: ['API'] }

describe('Groq, Gemini, and OpenRouter fallback chain', () => {
  it('a live call whose Groq model is out of quota is answered by the other Groq model at once, without waiting', async () => {
    const models: string[] = []
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const model = JSON.parse(String(init!.body)).model as string
      models.push(model)
      if (model === 'big') return new Response('{}', { status: 429, headers: { 'retry-after': '20' } })
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"assessment":"complete","progress":"first","gaps":[],"followUp":null,"reason":"ok"}' } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }), { status: 200 })
    }) as unknown as typeof fetch
    const groq = new GroqProvider({ apiKey: 'k', baseUrl: 'https://groq.test', chatModel: 'small', evalModel: 'big', sttModel: 'w', timeoutMs: 5000, hasBackup: true, fetchImpl })
    const started = Date.now()
    const r = await groq.followUp(fctx)
    expect(r.modelId).toBe('groq:small')
    expect(models).toEqual(['big', 'small'])
    // No 20 s wait for the retry-after: the candidate is waiting.
    expect(Date.now() - started).toBeLessThan(2000)
  })

  it('hands a rate-limited or failing call to the backup, but not a wrong API key', async () => {
    const primary = new StubProvider()
    const backup = new StubProvider()
    const answer = { value: { ok: 'backup' }, modelId: 'gemini:gemini-flash-latest', usage: { inputTokens: 1, outputTokens: 1, audioSeconds: 0, estimated: false }, latencyMs: 1 }
    vi.spyOn(backup, 'followUp').mockResolvedValue(answer)
    const llm = new FallbackProvider(primary, backup)
    for (const code of ['rate_limited', 'unavailable', 'timeout', 'invalid_output'] as const) {
      vi.spyOn(primary, 'followUp').mockRejectedValueOnce(new LLMError(code, 'x'))
      expect(await llm.followUp(fctx)).toBe(answer)
    }
    vi.spyOn(primary, 'followUp').mockRejectedValueOnce(new LLMError('unauthorized', 'bad key'))
    await expect(llm.followUp(fctx)).rejects.toMatchObject({ code: 'unauthorized' })
    // The healthy path never touches the backup.
    vi.mocked(backup.followUp).mockClear()
    vi.mocked(primary.followUp).mockRestore()
    await llm.followUp(fctx)
    expect(backup.followUp).not.toHaveBeenCalled()
  })

  it('tries OpenRouter after both Groq and Gemini fail', async () => {
    const groq = new StubProvider()
    const gemini = new StubProvider()
    const openrouter = new StubProvider()
    const calls: string[] = []
    const answer = { value: { ok: 'openrouter' }, modelId: 'openrouter:openai/gpt-oss-120b', usage: { inputTokens: 1, outputTokens: 1, audioSeconds: 0, estimated: false }, latencyMs: 1 }
    vi.spyOn(groq, 'followUp').mockImplementation(async () => { calls.push('groq'); throw new LLMError('rate_limited', 'quota') })
    vi.spyOn(gemini, 'followUp').mockImplementation(async () => { calls.push('gemini'); throw new LLMError('unavailable', 'down') })
    vi.spyOn(openrouter, 'followUp').mockImplementation(async () => { calls.push('openrouter'); return answer })

    const llm = new FallbackProvider(groq, new FallbackProvider(gemini, openrouter))
    expect(await llm.followUp(fctx)).toBe(answer)
    expect(calls).toEqual(['groq', 'gemini', 'openrouter'])
  })

  it('Gemini gets the same prompt as JSON with thinking off, and its errors map like Groq\x27s', async () => {
    const calls: { url: string; body: Record<string, unknown>; key: string | null }[] = []
    let status = 200
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), body: JSON.parse(String(init!.body)), key: new Headers(init!.headers).get('x-goog-api-key') })
      return status === 200
        ? new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"assessment":"partial","progress":"first","gaps":[],"followUp":"Why?","reason":"r"}' }] } }], usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 30 } }), { status: 200 })
        : new Response('{}', { status })
    }) as unknown as typeof fetch
    const g = new GeminiProvider({ apiKey: 'gk', model: 'gemini-flash-latest', timeoutMs: 5000, fetchImpl })
    const r = await g.followUp(fctx)
    expect(r).toMatchObject({ value: { assessment: 'partial' }, modelId: 'gemini:gemini-flash-latest', usage: { inputTokens: 120, outputTokens: 30 } })
    expect(calls[0]!.url).toContain('/models/gemini-flash-latest:generateContent')
    expect(calls[0]!.key).toBe('gk')
    expect(calls[0]!.body).toMatchObject({ systemInstruction: { parts: [{ text: expect.stringContaining('follow-up') }] }, generationConfig: { responseMimeType: 'application/json', thinkingConfig: { thinkingBudget: 0 } } })
    status = 429
    await expect(g.followUp(fctx)).rejects.toMatchObject({ code: 'rate_limited' })
    status = 403
    await expect(g.followUp(fctx)).rejects.toMatchObject({ code: 'unauthorized' })
    await expect(g.transcribe()).rejects.toMatchObject({ code: 'unsupported' })
  })
})
