import { describe, expect, it } from 'vitest'
import { ConfigError, loadConfig } from '../../src/config/env.ts'
import { connectDatabase, DatabaseConnectionError } from '../../src/db/client.ts'
import { redact } from '../../src/observability/redact.ts'

const base = { MONGODB_URI: 'mongodb://localhost:27017', AUTH_SECRET: 'x'.repeat(40), EMAIL_PROVIDER: 'log' }

describe('configuration', () => {
  it('requires MONGODB_URI with an actionable message', () => {
    expect(() => loadConfig({ AUTH_SECRET: 'x'.repeat(40) })).toThrow(/MONGODB_URI is required/)
  })

  it('rejects non-MongoDB URIs', () => {
    expect(() => loadConfig({ ...base, MONGODB_URI: 'postgres://x' })).toThrow(ConfigError)
  })

  it('requires a Groq key only when the Groq provider is selected', () => {
    expect(() => loadConfig({ ...base, LLM_PROVIDER: 'groq' })).toThrow(/GROQ_API_KEY is required/)
    expect(loadConfig({ ...base, LLM_PROVIDER: 'stub' }).LLM_PROVIDER).toBe('stub')
  })

  it('requires production integrations, payment safety and the deployed origin', () => {
    expect(() => loadConfig({ ...base, AUTH_SECRET: 'short' })).toThrow(/at least 32/)
    expect(() => loadConfig({ ...base, NODE_ENV: 'production', EMAIL_PROVIDER: 'log' })).toThrow(/EMAIL_PROVIDER must be smtp/)
    const production = {
      ...base,
      NODE_ENV: 'production',
      LLM_PROVIDER: 'groq',
      GROQ_API_KEY: 'test-groq-key',
      GOOGLE_CLIENT_ID: 'test.apps.googleusercontent.com',
      CODE_RUNNER: 'piston',
      PISTON_URL: 'https://piston.example.test',
      EMAIL_PROVIDER: 'smtp',
      SMTP_HOST: 'smtp.example.test',
      SMTP_USER: 'mailer',
      SMTP_PASS: 'test-password',
      EMAIL_FROM: 'a@b.test',
      FRONTEND_URL: 'https://hirenzo.example.test',
      CORS_ORIGIN: 'https://hirenzo.example.test',
      UPI_PAYEE_VPA: 'hiretarget@upi.test',
    }
    expect(() => loadConfig({ ...production, SMTP_PASS: '' })).toThrow(/SMTP_HOST, SMTP_USER, SMTP_PASS and EMAIL_FROM/)
    expect(() => loadConfig({ ...production, GOOGLE_CLIENT_ID: '' })).toThrow(/GOOGLE_CLIENT_ID is required/)
    expect(() => loadConfig({ ...production, UPI_PAYEE_VPA: '', CASHFREE_APP_ID: '', RAZORPAY_KEY_ID: '' })).toThrow(/Configure Cashfree, Razorpay or UPI/)
    expect(() => loadConfig({ ...production, CORS_ORIGIN: 'https://other.example.test' })).toThrow(/CORS_ORIGIN must include the FRONTEND_URL origin/)
    expect(() => loadConfig({ ...production, FRONTEND_URL: 'http://hirenzo.example.test' })).toThrow(/FRONTEND_URL must be the https/)
    const prod = loadConfig(production)
    expect(prod.NODE_ENV).toBe('production')
  })

  it('allows sandbox payment credentials in Dev while enforcing live credentials in Production', () => {
    const deployed = {
      ...base,
      NODE_ENV: 'production',
      LLM_PROVIDER: 'groq',
      GROQ_API_KEY: 'test-groq-key',
      GOOGLE_CLIENT_ID: 'test.apps.googleusercontent.com',
      CODE_RUNNER: 'piston',
      PISTON_URL: 'https://piston.example.test',
      EMAIL_PROVIDER: 'smtp',
      SMTP_HOST: 'smtp.example.test',
      SMTP_USER: 'mailer',
      SMTP_PASS: 'test-password',
      EMAIL_FROM: 'a@b.test',
      FRONTEND_URL: 'https://hirenzo.example.test',
      CORS_ORIGIN: 'https://hirenzo.example.test',
      CASHFREE_APP_ID: 'TEST_APP',
      CASHFREE_SECRET_KEY: 'test-secret',
      CASHFREE_ENV: 'sandbox',
    }

    expect(() => loadConfig({ ...deployed, HIRENZO_STAGE: 'dev' })).not.toThrow()
    expect(() => loadConfig({ ...deployed, HIRENZO_STAGE: 'prod' })).toThrow(/CASHFREE_ENV must be production/)
    expect(() => loadConfig(deployed)).toThrow(/CASHFREE_ENV must be production/)
  })

  it('requires payment gateway credentials in complete pairs', () => {
    expect(() => loadConfig({ ...base, CASHFREE_APP_ID: 'test-app-id' })).toThrow(/CASHFREE_APP_ID and CASHFREE_SECRET_KEY must be configured together/)
    expect(() => loadConfig({ ...base, RAZORPAY_KEY_SECRET: 'test-secret' })).toThrow(/RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET must be configured together/)
  })

  it('never includes secret values in error messages', () => {
    try {
      loadConfig({ MONGODB_URI: 'mongodb+srv://user:SuperSecret1@h/', LLM_PROVIDER: 'groq', AUTH_SECRET: 'tiny' })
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
