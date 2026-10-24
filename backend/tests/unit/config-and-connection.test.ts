import { describe, expect, it } from 'vitest'
import { ConfigError, loadConfig } from '../../src/config/env.ts'
import { connectDatabase, DatabaseConnectionError } from '../../src/db/client.ts'
import { redact } from '../../src/observability/redact.ts'

const base = { MONGODB_URI: 'mongodb://localhost:27017', DEV_AUTH_SECRET: 'x'.repeat(40) }

describe('configuration', () => {
  it('requires MONGODB_URI with an actionable message', () => {
    expect(() => loadConfig({ DEV_AUTH_SECRET: 'x'.repeat(40) })).toThrow(/MONGODB_URI is required/)
  })

  it('rejects non-MongoDB URIs', () => {
    expect(() => loadConfig({ ...base, MONGODB_URI: 'postgres://x' })).toThrow(ConfigError)
  })

  it('requires a Groq key only when the Groq provider is selected', () => {
    expect(() => loadConfig({ ...base, LLM_PROVIDER: 'groq' })).toThrow(/GROQ_API_KEY is required/)
    expect(loadConfig({ ...base, LLM_PROVIDER: 'stub' }).LLM_PROVIDER).toBe('stub')
  })

  it('requires a strong dev-auth secret and refuses production mode', () => {
    expect(() => loadConfig({ ...base, DEV_AUTH_SECRET: 'short' })).toThrow(/at least 32/)
    expect(() => loadConfig({ ...base, NODE_ENV: 'production' })).toThrow(/not production-ready/)
  })

  it('never includes secret values in error messages', () => {
    try {
      loadConfig({ MONGODB_URI: 'mongodb+srv://user:SuperSecret1@h/', LLM_PROVIDER: 'groq', DEV_AUTH_SECRET: 'tiny' })
    } catch (e) {
      expect(String((e as Error).message)).not.toContain('SuperSecret1')
      expect(String((e as Error).message)).not.toContain('tiny')
    }
  })
})

describe('database connection failures', () => {
  it('fails with an actionable error and no credentials when the server is unreachable', async () => {
    const err = await connectDatabase('mongodb://alice:TopSecretPw@127.0.0.1:1/?directConnection=true', 'x', { serverSelectionTimeoutMS: 500 }).catch((e) => e)
    expect(err).toBeInstanceOf(DatabaseConnectionError)
    expect(err.message).toMatch(/could not be reached/)
    expect(err.hint).toMatch(/Network Access/)
    expect(`${err.message} ${err.hint}`).not.toContain('TopSecretPw')
  })

  it('redacts URIs, Groq keys and bearer tokens', () => {
    const s = redact('mongodb+srv://u:p@c.net/x gsk_abc123 Bearer eyJ.abc password=hunter2')
    expect(s).not.toMatch(/u:p@|gsk_abc123|eyJ\.abc|hunter2/)
  })
})
