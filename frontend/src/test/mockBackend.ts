import { vi } from 'vitest'
import { ApiClient } from '@/api/client'
import { createServices, type Services } from '@/app/providers/ServicesContext'
import type { TextToSpeechProvider } from '@/services/speech/types'

export type Handler = (req: { method: string; path: string; query: URLSearchParams; body: unknown; headers: Record<string, string> }) => { status?: number; body?: unknown } | unknown

/**
 * A fake HTTP backend for UI tests: routes "METHOD /path" to handlers and
 * records every call. Only the network boundary is mocked — the UI code under
 * test is the real code.
 */
export function mockBackend(routes: Record<string, Handler>) {
  const calls: { method: string; path: string; body: unknown; headers: Record<string, string> }[] = []
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    const method = (init?.method ?? 'GET').toUpperCase()
    const headers = Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]))
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body
    calls.push({ method, path: url.pathname, body, headers })
    const key = `${method} ${url.pathname}`
    const handler = routes[key] ?? Object.entries(routes).find(([k]) => {
      const [m, p] = k.split(' ')
      return m === method && new RegExp(`^${p!.replace(/:[^/]+/g, '[^/]+')}$`).test(url.pathname)
    })?.[1]
    if (!handler) return new Response(JSON.stringify({ title: `No mock for ${key}`, status: 404 }), { status: 404 })
    const out = handler({ method, path: url.pathname, query: url.searchParams, body, headers }) as { status?: number; body?: unknown }
    const status = out && typeof out === 'object' && 'status' in out && typeof out.status === 'number' ? out.status : 200
    const payload = out && typeof out === 'object' && 'body' in out ? out.body : out
    return new Response(payload === undefined ? '' : JSON.stringify(payload), { status, headers: { 'X-Correlation-Id': 'test-correlation-id' } })
  })
  return { fetchImpl, calls }
}

export const silentTts: TextToSpeechProvider = { isSupported: () => false, speak: async () => {}, cancel: () => {} }

export function testServices(fetchImpl: typeof fetch, token = 'staff-token'): Services {
  return createServices({
    api: new ApiClient(() => token, 'http://api.test', fetchImpl),
    candidateApi: (t) => new ApiClient(() => t, 'http://api.test', fetchImpl),
    speechInputs: () => [],
    speechOutput: silentTts,
    // No TensorFlow in tests: the camera check is exercised with a fake detector where needed.
    cameraDetector: () => Promise.reject(new Error('no detector in tests')),
  })
}

export const ME = { kind: 'user', userId: 'usr_acme_reviewer', tenantId: 'tenant_acme', role: 'reviewer', displayName: 'Acme Reviewer One', email: 'reviewer@acme.example.test', tenantName: 'Acme Talent (synthetic)' }
export const ADMIN = { ...ME, userId: 'usr_acme_admin', role: 'admin', displayName: 'Acme Admin' }
