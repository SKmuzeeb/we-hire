import { z } from 'zod'

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  MONGODB_URI: z
    .string({ required_error: 'MONGODB_URI is required (set it in backend/.env — see .env.example)' })
    .min(1, 'MONGODB_URI is required (set it in backend/.env — see .env.example)'),
  MONGODB_DB_NAME: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,38}$/, 'MONGODB_DB_NAME may contain letters, digits, _ and - only')
    .default('exterview'),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  HOST: z.string().default('127.0.0.1'),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  LLM_PROVIDER: z.enum(['stub', 'groq']).default('stub'),
  GROQ_API_KEY: z.string().default(''),
  GROQ_BASE_URL: z.string().url().default('https://api.groq.com/openai/v1'),
  GROQ_CHAT_MODEL: z.string().default('openai/gpt-oss-20b'),
  GROQ_EVAL_MODEL: z.string().default('openai/gpt-oss-120b'),
  LLM_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).default(20_000),
  DEV_AUTH_SECRET: z.string().default(''),
  BILLING_UNIT_AMOUNT: z.coerce.number().int().min(0).default(100),
  BILLING_CURRENCY: z.string().length(3).default('USD'),
  OUTBOX_POLL_MS: z.coerce.number().int().min(100).default(2000),
  OUTBOX_LEASE_MS: z.coerce.number().int().min(1000).default(60_000),
})

export type AppConfig = z.infer<typeof schema>

export class ConfigError extends Error {
  constructor(readonly issues: string[]) {
    super(`Invalid configuration:\n  - ${issues.join('\n  - ')}`)
    this.name = 'ConfigError'
  }
}

/** Parse and validate configuration. Error messages never include secret values. */
export function loadConfig(source: Record<string, string | undefined> = process.env): AppConfig {
  const parsed = schema.safeParse(source)
  if (!parsed.success) {
    throw new ConfigError(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`))
  }
  const cfg = parsed.data
  const issues: string[] = []
  if (!/^mongodb(\+srv)?:\/\//.test(cfg.MONGODB_URI)) issues.push('MONGODB_URI must start with mongodb:// or mongodb+srv://')
  if (cfg.LLM_PROVIDER === 'groq' && !cfg.GROQ_API_KEY) issues.push('GROQ_API_KEY is required when LLM_PROVIDER=groq')
  if (cfg.NODE_ENV !== 'test' && cfg.DEV_AUTH_SECRET.length < 32) {
    issues.push('DEV_AUTH_SECRET must be at least 32 characters (development auth signing secret)')
  }
  if (cfg.NODE_ENV === 'production') issues.push('Development authentication is not production-ready; refusing to start with NODE_ENV=production')
  if (issues.length) throw new ConfigError(issues)
  return cfg
}
