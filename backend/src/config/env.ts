import { z } from 'zod'

const bool = z
  .enum(['true', 'false', '1', '0'])
  .default('false')
  .transform((v) => v === 'true' || v === '1')

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HIRENZO_STAGE: z.enum(['dev', 'qa', 'prod']).optional(),
  MONGODB_URI: z
    .string({ required_error: 'MONGODB_URI is required (set it in backend/.env — see .env.example)' })
    .min(1, 'MONGODB_URI is required (set it in backend/.env — see .env.example)'),
  MONGODB_DB_NAME: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,38}$/, 'MONGODB_DB_NAME may contain letters, digits, _ and - only')
    .default('wehire'),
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
  /**
   * Google Gemini as the backup when Groq is rate-limited or down (same prompts). Optional: without a key
   * everything runs on Groq. Gemini is slower (~2.5 s per call), so it is never the first choice.
   */
  GEMINI_API_KEY: z.string().default(''),
  GEMINI_MODEL: z.string().default('gemini-flash-latest'),
  GEMINI_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60_000).default(8_000),
  OPENROUTER_API_KEY: z.string().default(''),
  OPENROUTER_SMART_MODEL: z.string().default('openai/gpt-oss-120b'),
  OPENROUTER_FAST_MODEL: z.string().default('openai/gpt-oss-120b:nitro'),
  /** Signs session tokens and email-code hashes. 32+ random characters; changing it signs everyone out. */
  AUTH_SECRET: z.string().default(''),
  /** Comma-separated emails that become the product admin (cross-company view) when they register. */
  PLATFORM_ADMIN_EMAILS: z.string().default(''),
  /** Google OAuth client id (Web application) for "Continue with Google"; empty = the button is hidden. */
  GOOGLE_CLIENT_ID: z.string().trim().default(''),
  /** Vercel Cron sends it as a Bearer token to /internal/tick. */
  CRON_SECRET: z.string().default(''),
  /** Langfuse tracing of every AI call and LangGraph step. Off when the keys are empty. */
  /**
   * Technical coding round: candidates' code runs in Piston (open source, sandboxed). `local` runs JavaScript on
   * this machine with no sandbox, for development only. Empty = piston when PISTON_URL is set, local outside
   * production, otherwise the coding round is unavailable.
   */
  CODE_RUNNER: z.enum(['', 'piston', 'local', 'off']).default(''),
  PISTON_URL: z.string().default(''),
  /** Sent as the Authorization header (e.g. "Bearer …") when the runner sits behind a proxy. */
  PISTON_TOKEN: z.string().default(''),
  LANGFUSE_PUBLIC_KEY: z.string().default(''),
  LANGFUSE_SECRET_KEY: z.string().default(''),
  LANGFUSE_BASE_URL: z.string().url().default('https://cloud.langfuse.com'),
  /** UPI ID that receives plan payments. It is only placed inside the QR code shown to signed-in admins. */
  UPI_PAYEE_VPA: z.string().default(''),
  /** Name sent in the UPI QR (pn=). The payer's app may still show the bank-verified account name. */
  UPI_PAYEE_NAME: z.string().default('HIRENZO'),
  /**
   * Razorpay payment gateway (UPI QR, cards, net banking). When the key id and secret are set,
   * plans are paid through Razorpay Checkout and credits are added automatically; otherwise the
   * manual UPI QR flow above is used. Test keys (rzp_test_...) work without KYC.
   */
  RAZORPAY_KEY_ID: z.string().default(''),
  RAZORPAY_KEY_SECRET: z.string().default(''),
  /** Secret of the Razorpay webhook (order.paid) — confirms payments even if the buyer closes the tab. */
  RAZORPAY_WEBHOOK_SECRET: z.string().default(''),
  /**
   * Cashfree Payments (UPI QR, UPI apps, cards, net banking). Takes priority over Razorpay when the
   * app id and secret key are set; credits are added automatically. The secret key also signs webhooks.
   * CASHFREE_ENV=sandbox for test keys (TEST…, cfsk_ma_test_…), production for live keys.
   */
  CASHFREE_APP_ID: z.string().default(''),
  CASHFREE_SECRET_KEY: z.string().default(''),
  CASHFREE_ENV: z.enum(['sandbox', 'production']).default('sandbox'),
  /**
   * Twilio, for the product admin's AI sales calls (B2B sales room). Twilio dials and handles the
   * phone audio; Groq decides what the agent says. Off when empty (rehearsal in the browser still works).
   * TWILIO_FROM_NUMBER is your Twilio phone number in E.164 (+1…). Trial accounts can only call verified numbers.
   */
  TWILIO_ACCOUNT_SID: z.string().default(''),
  TWILIO_AUTH_TOKEN: z.string().default(''),
  TWILIO_FROM_NUMBER: z.string().default(''),
  /**
   * Catalyst Stratus, for interview-room camera snapshots taken when something looks like cheating.
   * STRATUS_BUCKET_URL is the bucket URL from the Catalyst console; the ZOHO_* values are a Zoho
   * self-client refresh token with the scopes Stratus.fileop.CREATE and Stratus.fileop.READ.
   * When any is empty, snapshots are kept in MongoDB (integrity_snapshots) instead.
   */
  STRATUS_BUCKET_URL: z.string().default(''),
  ZOHO_CLIENT_ID: z.string().default(''),
  ZOHO_CLIENT_SECRET: z.string().default(''),
  ZOHO_REFRESH_TOKEN: z.string().default(''),
  ZOHO_ACCOUNTS_URL: z.string().url().default('https://accounts.zoho.in'),
  /** Companies must hold interview credits (bought on the Plans page) to schedule an interview. */
  CREDITS_REQUIRED: z
    .enum(['true', 'false', '1', '0'])
    .default('true')
    .transform((v) => v === 'true' || v === '1'),
  BILLING_UNIT_AMOUNT: z.coerce.number().min(0).default(5),
  BILLING_CURRENCY: z.string().length(3).default('USD'),
  /** "log" records emails without sending (safe default); "smtp" sends via any SMTP server (Gmail app password, Brevo, Mailtrap…). */
  // Built in: the Hire Target mailbox on Titan (contact@hiretarget.in); any of these can still be overridden by env
  EMAIL_PROVIDER: z.enum(['log', 'smtp']).default('smtp'),
  SMTP_HOST: z.string().default('smtpout.secureserver.net'),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(465),
  SMTP_SECURE: z.enum(['true', 'false', '1', '0']).default('true').transform((v) => v === 'true' || v === '1'),
  SMTP_USER: z.string().default('contact@hiretarget.in'),
  SMTP_PASS: z.string().default(''),
  EMAIL_FROM: z.string().default('HIRENZO <contact@hiretarget.in>'),
  /** Candidates must enter a 6-digit code emailed to them before the interview opens. */
  CANDIDATE_EMAIL_OTP: z
    .enum(['true', 'false', '1', '0'])
    .default('true')
    .transform((v) => v === 'true' || v === '1'),
  /** Lets admins run the synthetic scenarios in their own company. Off in production. */
  SIMULATION_LAB_ENABLED: bool,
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
  // Zoho Catalyst AppSail gives the port in X_ZOHO_CATALYST_LISTEN_PORT and must reach the server from outside the container.
  if (source.X_ZOHO_CATALYST_LISTEN_PORT) source = { ...source, PORT: source.X_ZOHO_CATALYST_LISTEN_PORT, HOST: '0.0.0.0' }
  const parsed = schema.safeParse(source)
  if (!parsed.success) throw new ConfigError(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`))
  const cfg = parsed.data
  const issues: string[] = []
  const isProductionDeployment = cfg.HIRENZO_STAGE
    ? cfg.HIRENZO_STAGE === 'prod'
    : cfg.NODE_ENV === 'production'
  if (!/^mongodb(\+srv)?:\/\//.test(cfg.MONGODB_URI)) issues.push('MONGODB_URI must start with mongodb:// or mongodb+srv://')
  if (cfg.LLM_PROVIDER === 'groq' && !cfg.GROQ_API_KEY) issues.push('GROQ_API_KEY is required when LLM_PROVIDER=groq')
  if (cfg.EMAIL_PROVIDER === 'smtp' && (!cfg.SMTP_HOST || !cfg.SMTP_USER || !cfg.SMTP_PASS || !cfg.EMAIL_FROM)) {
    issues.push('SMTP_HOST, SMTP_USER, SMTP_PASS and EMAIL_FROM are required when EMAIL_PROVIDER=smtp')
  }
  if (Boolean(cfg.CASHFREE_APP_ID) !== Boolean(cfg.CASHFREE_SECRET_KEY)) issues.push('CASHFREE_APP_ID and CASHFREE_SECRET_KEY must be configured together')
  if (Boolean(cfg.RAZORPAY_KEY_ID) !== Boolean(cfg.RAZORPAY_KEY_SECRET)) issues.push('RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET must be configured together')
  if (cfg.NODE_ENV !== 'test' && cfg.AUTH_SECRET.length < 32) issues.push('AUTH_SECRET must be at least 32 characters (session signing secret)')
  if (cfg.NODE_ENV === 'production') {
    // In production, emails must really be delivered: sign-up codes, password resets and candidate invites depend on it.
    if (cfg.EMAIL_PROVIDER !== 'smtp') issues.push('EMAIL_PROVIDER must be smtp in production')
    if (!/^https:\/\//.test(cfg.FRONTEND_URL)) issues.push('FRONTEND_URL must be the https:// address of the website in production')
    const frontendOrigin = new URL(cfg.FRONTEND_URL).origin
    const allowedOrigins = cfg.CORS_ORIGIN.split(',').map((origin) => origin.trim().replace(/\/$/, ''))
    if (!allowedOrigins.includes(frontendOrigin)) issues.push('CORS_ORIGIN must include the FRONTEND_URL origin in production')
    if (cfg.LLM_PROVIDER !== 'groq' || !cfg.GROQ_API_KEY) issues.push('LLM_PROVIDER=groq and GROQ_API_KEY are required in production')
    if (!cfg.GOOGLE_CLIENT_ID) issues.push('GOOGLE_CLIENT_ID is required in production')
    if (cfg.CODE_RUNNER !== 'piston' || !cfg.PISTON_URL) issues.push('CODE_RUNNER=piston and PISTON_URL are required in production')
    if (!cfg.CASHFREE_APP_ID && !cfg.RAZORPAY_KEY_ID && !cfg.UPI_PAYEE_VPA) issues.push('Configure Cashfree, Razorpay or UPI payments in production')
  }
  if (isProductionDeployment && cfg.CASHFREE_APP_ID && cfg.CASHFREE_ENV !== 'production') {
    issues.push('CASHFREE_ENV must be production when Cashfree is enabled in production')
  }
  if (isProductionDeployment && cfg.RAZORPAY_KEY_ID && !cfg.RAZORPAY_KEY_ID.startsWith('rzp_live_')) {
    issues.push('RAZORPAY_KEY_ID must be a live key in production')
  }
  if (isProductionDeployment && cfg.RAZORPAY_KEY_ID && !cfg.RAZORPAY_WEBHOOK_SECRET) {
    issues.push('RAZORPAY_WEBHOOK_SECRET is required when Razorpay is enabled in production')
  }
  if (issues.length) throw new ConfigError(issues)
  return cfg
}
