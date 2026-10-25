import { z } from 'zod'

const bool = z
  .enum(['true', 'false', '1', '0'])
  .default('false')
  .transform((v) => v === 'true' || v === '1')

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  MONGODB_URI: z
    .string({ required_error: 'MONGODB_URI is required (set it in backend/.env — see .env.example)' })
    .min(1, 'MONGODB_URI is required (set it in backend/.env — see .env.example)'),
  MONGODB_DB_NAME: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,38}$/, 'MONGODB_DB_NAME may contain letters, digits, _ and - only')
    .default('resilient_interview_swarm'),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  HOST: z.string().default('127.0.0.1'),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  FRONTEND_URL: z.string().url().default('http://localhost:5173'),
  LLM_PROVIDER: z.enum(['stub', 'groq']).default('stub'),
  GROQ_API_KEY: z.string().default(''),
  GROQ_BASE_URL: z.string().url().default('https://api.groq.com/openai/v1'),
  GROQ_CHAT_MODEL: z.string().default('openai/gpt-oss-20b'),
  GROQ_EVAL_MODEL: z.string().default('openai/gpt-oss-120b'),
  GROQ_STT_MODEL: z.string().default('whisper-large-v3-turbo'),
  LLM_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).default(20_000),
  DEV_AUTH_SECRET: z.string().default(''),
  DEV_LOGIN_ENABLED: bool,
  BILLING_UNIT_AMOUNT: z.coerce.number().min(0).default(5),
  BILLING_CURRENCY: z.string().length(3).default('USD'),
  /** "log" records emails without sending (safe default); "smtp" sends via any SMTP server (Gmail app password, Brevo, Mailtrap…). */
  EMAIL_PROVIDER: z.enum(['log', 'smtp']).default('log'),
  SMTP_HOST: z.string().default(''),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  SMTP_SECURE: bool,
  SMTP_USER: z.string().default(''),
  SMTP_PASS: z.string().default(''),
  EMAIL_FROM: z.string().default(''),
  /** Candidates must enter a 6-digit code emailed to them before the interview opens. */
  CANDIDATE_EMAIL_OTP: z
    .enum(['true', 'false', '1', '0'])
    .default('true')
    .transform((v) => v === 'true' || v === '1'),
  RUN_WORKER: bool,
  WORKER_POLL_MS: z.coerce.number().int().min(50).default(500),
  JOB_LEASE_MS: z.coerce.number().int().min(1000).default(30_000),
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
  if (!parsed.success) throw new ConfigError(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`))
  const cfg = parsed.data
  const issues: string[] = []
  if (!/^mongodb(\+srv)?:\/\//.test(cfg.MONGODB_URI)) issues.push('MONGODB_URI must start with mongodb:// or mongodb+srv://')
  if (cfg.LLM_PROVIDER === 'groq' && !cfg.GROQ_API_KEY) issues.push('GROQ_API_KEY is required when LLM_PROVIDER=groq')
  if (cfg.EMAIL_PROVIDER === 'smtp' && (!cfg.SMTP_HOST || !cfg.EMAIL_FROM)) issues.push('SMTP_HOST and EMAIL_FROM are required when EMAIL_PROVIDER=smtp')
  if (cfg.NODE_ENV !== 'test' && cfg.DEV_AUTH_SECRET.length < 32) issues.push('DEV_AUTH_SECRET must be at least 32 characters (development auth signing secret)')
  if (cfg.NODE_ENV === 'production') issues.push('Development authentication is not production-ready; refusing to start with NODE_ENV=production')
  if (issues.length) throw new ConfigError(issues)
  return cfg
}
