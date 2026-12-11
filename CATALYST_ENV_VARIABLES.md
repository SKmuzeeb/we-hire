# Catalyst environment variables (HIRENZO AppSail)

Use `catalyst/environments/{development,qa,production}.env.example` to create the ignored per-environment settings files. The deploy script validates and injects the selected file. Values are never written to tracked files. "Secret" means: never paste it into documents, chat or logs.

Cashfree's website allowlist is configured in the Cashfree merchant dashboard, not through an application environment variable. Add each environment's exact `FRONTEND_URL` origin there. For local testing, `http://localhost:5173` and `http://127.0.0.1:5173` are different origins and must be allowed separately. Use sandbox credentials for development/QA and live credentials for production. Do not commit the real credentials; keep them in the ignored environment files or Catalyst AppSail settings.

The checked-in Catalyst templates use separate website URLs: development `https://hirenzo-dev-50047959890.development.catalystappsail.in`, QA `https://hirenzo-qa-50047959890.development.catalystappsail.in`, and production `https://hirenzo.hiretarget.in`. Keep each environment's `FRONTEND_URL` and `CORS_ORIGIN` on its matching URL; the production URL remains the original HIRENZO domain.

For CI deployments, also append the OpenRouter variables to the GitHub `HIRENZO_ENV` environment secret; the deploy workflow uses that multiline value instead of the local ignored environment files.

| Variable | Purpose | Secret | Catalyst value |
|---|---|---|---|
| `NODE_ENV` | Turns on production checks (https URL, real email) | no | `production` |
| `MONGODB_URI` | MongoDB Atlas connection string | **yes** | same cluster as Vercel |
| `MONGODB_DB_NAME` | Database name | no | `wehire` |
| `FRONTEND_URL` | Links in emails and Cashfree return URLs | no | the AppSail https URL; allowlist this exact origin in Cashfree |
| `CORS_ORIGIN` | Allowed browser origins, comma-separated | no | the AppSail https URL |
| `AUTH_SECRET` | Signs session and candidate tokens (32+ chars) | **yes** | same as Vercel to keep sessions valid on both |
| `PLATFORM_ADMIN_EMAILS` | Emails that become product admin on sign-up | no | as on Vercel |
| `CRON_SECRET` | Bearer secret for `POST /api/internal/tick` | **yes** | as on Vercel |
| `RUN_WORKER` | Run the background job worker in the API process | no | `true` |
| `LLM_PROVIDER` | AI provider | no | `groq` |
| `GROQ_API_KEY` | Groq key | **yes** | |
| `GOOGLE_CLIENT_ID` | Google Identity Services client for sign-in and sign-up | no | authorized for each environment's website origin |
| `GROQ_CHAT_MODEL` / `GROQ_EVAL_MODEL` / `GROQ_STT_MODEL` | Models (defaults shown) | no | `openai/gpt-oss-20b` / `openai/gpt-oss-120b` / `whisper-large-v3-turbo` |
| `LLM_TIMEOUT_MS` | Per AI call timeout | no | `20000` |
| `EMAIL_PROVIDER` | `smtp` in production | no | `smtp` |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_SECURE` / `SMTP_USER` | Gmail SMTP | no | `smtp.gmail.com` / `587` / `false` / the Gmail address |
| `SMTP_PASS` | Gmail app password | **yes** | |
| `EMAIL_FROM` | Sender, e.g. `HIRENZO <you@gmail.com>` | no | |
| `CANDIDATE_EMAIL_OTP` | Candidates enter an emailed code before the interview | no | `true` |
| `SIMULATION_LAB_ENABLED` | Synthetic test scenarios | no | `false` |
| `CREDITS_REQUIRED` | Interviews need prepaid credits | no | `true` |
| `UPI_PAYEE_VPA` | UPI ID inside the payment QR | no (not shown in the UI) | |
| `UPI_PAYEE_NAME` | Name in the QR | no | `HIRENZO` |
| `RAZORPAY_KEY_ID` | Razorpay key id (automatic payments) | no | rzp_test_… or rzp_live_… |
| `RAZORPAY_KEY_SECRET` | Razorpay key secret | **yes** | |
| `RAZORPAY_WEBHOOK_SECRET` | Secret of the Razorpay webhook (order.paid) | **yes** | |
| `CASHFREE_APP_ID` | Cashfree app id (automatic payments; takes priority over Razorpay) | no | TEST… or live id; use the matching environment |
| `CASHFREE_SECRET_KEY` | Cashfree secret key (also signs webhooks) | **yes** | |
| `CASHFREE_ENV` | `sandbox` (test keys) or `production` (live keys) | no | sandbox |
| `CODE_RUNNER` / `PISTON_URL` / `PISTON_TOKEN` | Isolated coding interview runner | `PISTON_TOKEN`: **yes** | `piston` / Piston service URL / service token |
| `TWILIO_ACCOUNT_SID` | Twilio account SID (AI sales calls) | no | AC… |
| `TWILIO_AUTH_TOKEN` | Twilio auth token | **yes** | |
| `TWILIO_FROM_NUMBER` | Your Twilio phone number, E.164 | no | +1… |
| `STRATUS_BUCKET_URL` | Catalyst Stratus bucket URL for integrity snapshots (empty = keep them in MongoDB) | no | https://<bucket>-development.zohostratus.in |
| `ZOHO_CLIENT_ID` | Zoho self-client id (Stratus access) | no | 1000.… |
| `ZOHO_CLIENT_SECRET` | Zoho self-client secret | **yes** | |
| `ZOHO_REFRESH_TOKEN` | Refresh token with Stratus.fileop.CREATE + READ | **yes** | |
| `ZOHO_ACCOUNTS_URL` | Zoho accounts server for your data center | no | `https://accounts.zoho.in` |
| `LANGFUSE_PUBLIC_KEY` | Langfuse tracing | no | |
| `LANGFUSE_SECRET_KEY` | Langfuse tracing | **yes** | |
| `LANGFUSE_BASE_URL` | Langfuse region | no | `https://us.cloud.langfuse.com` |
| `GEMINI_API_KEY` | Google Gemini key: backup AI when Groq is rate-limited or down (optional) | **yes** | |
| `GEMINI_MODEL` | Gemini model for the backup | no | `gemini-flash-latest` |
| `OPENROUTER_API_KEY` | Prepaid OpenRouter key: final AI fallback after Groq and Gemini (optional) | **yes** | |
| `OPENROUTER_SMART_MODEL` / `OPENROUTER_FAST_MODEL` | OpenRouter models for planning/scoring and live calls | no | `openai/gpt-oss-120b` / `openai/gpt-oss-120b:nitro` |
| `BILLING_UNIT_AMOUNT` / `BILLING_CURRENCY` | Internal usage meter | no | as on Vercel |

**Do not set** `PORT` or `HOST`. AppSail provides `X_ZOHO_CATALYST_LISTEN_PORT`; the app reads it and listens on `0.0.0.0`.

**Website (build time, public).** These are baked into the website when `node scripts/catalyst-build.mjs` runs and are visible to anyone, so never put keys here:

- `VITE_API_BASE_URL` (default `/api`, correct for Catalyst)
- `VITE_SPEECH_INPUT`
- `VITE_SILENCE_SECONDS`
- `VITE_DEMO_VIDEO_URL`

The app refuses to start with a clear message when a required variable is missing or invalid (`backend/src/config/env.ts`). Secret values are never printed.
