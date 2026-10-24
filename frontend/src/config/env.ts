/**
 * Typed, validated access to non-secret build-time configuration.
 * Anything read here ships in the browser bundle — never add secrets.
 */
export type ApiMode = 'demo' | 'http'
export type AIProviderId = 'mock' | 'proxy' | 'ollama'
export type SpeechInputId = 'whisper' | 'browser' | 'none'

function pick<T extends string>(value: string | undefined, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback
}

function num(value: string | undefined, fallback: number, min: number, max: number) {
  const n = Number(value)
  return Number.isFinite(n) && n >= min && n <= max ? n : fallback
}

const providerIds: readonly AIProviderId[] = ['mock', 'proxy', 'ollama']

/** Ordered provider chain, always ending in mock so the interview can continue. */
function parseChain(value: string | undefined): AIProviderId[] {
  const ids = (value ?? 'mock')
    .split(',')
    .map((s) => s.trim())
    .filter((s): s is AIProviderId => providerIds.includes(s as AIProviderId))
  const unique = [...new Set(ids)].filter((id) => id !== 'mock')
  return [...unique, 'mock']
}

export const env = {
  apiMode: pick<ApiMode>(import.meta.env.VITE_API_MODE, ['demo', 'http'], 'demo'),
  apiBaseUrl: import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:4000/api',
  /** Kept for backwards compatibility; VITE_AI_PROVIDER_CHAIN takes precedence. */
  aiProviderChain: parseChain(import.meta.env.VITE_AI_PROVIDER_CHAIN ?? import.meta.env.VITE_AI_PROVIDER),
  aiProxyUrl: import.meta.env.VITE_AI_PROXY_URL ?? 'http://localhost:8787',
  aiTimeoutMs: num(import.meta.env.VITE_AI_TIMEOUT_MS, 12_000, 1_000, 120_000),
  ollamaUrl: import.meta.env.VITE_OLLAMA_URL ?? 'http://localhost:11434',
  ollamaModel: import.meta.env.VITE_OLLAMA_MODEL ?? 'llama3.2',
  speechInput: pick<SpeechInputId>(import.meta.env.VITE_SPEECH_INPUT, ['whisper', 'browser', 'none'], 'browser'),
  silenceSeconds: num(import.meta.env.VITE_SILENCE_SECONDS, 20, 5, 300),
} as const

/** Primary (first) configured AI provider. */
export const primaryProvider: AIProviderId = env.aiProviderChain[0] ?? 'mock'
