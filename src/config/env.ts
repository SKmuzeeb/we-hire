/**
 * Typed, validated access to non-secret build-time configuration.
 * Anything read here ships in the browser bundle — never add secrets.
 */
export type ApiMode = 'demo' | 'http'
export type AIProviderId = 'mock' | 'ollama'

function pick<T extends string>(value: string | undefined, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback
}

export const env = {
  apiMode: pick<ApiMode>(import.meta.env.VITE_API_MODE, ['demo', 'http'], 'demo'),
  apiBaseUrl: import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:4000/api',
  aiProvider: pick<AIProviderId>(import.meta.env.VITE_AI_PROVIDER, ['mock', 'ollama'], 'mock'),
  ollamaUrl: import.meta.env.VITE_OLLAMA_URL ?? 'http://localhost:11434',
  ollamaModel: import.meta.env.VITE_OLLAMA_MODEL ?? 'llama3.2',
} as const
