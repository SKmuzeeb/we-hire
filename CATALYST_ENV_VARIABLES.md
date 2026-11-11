# Catalyst environment variables (AppSail service `vivaxai`)

Set in the Catalyst console (AppSail → Configuration → Environment Variables). Values are never written in this repository. "Secret" means: never paste it into documents, chat or logs.

| Variable | Purpose | Secret | Catalyst value |
|---|---|---|---|
| `NODE_ENV` | Turns on production checks (https URL, real email) | no | `production` |
| `MONGODB_URI` | MongoDB Atlas connection string | **yes** | same cluster as Vercel |
| `MONGODB_DB_NAME` | Database name | no | `wehire` |
| `FRONTEND_URL` | Links in emails (sign-up codes, candidate invites) | no | the AppSail https URL |
| `CORS_ORIGIN` | Allowed browser origins, comma-separated | no | the AppSail https URL |
| `AUTH_SECRET` | Signs session and candidate tokens (32+ chars) | **yes** | same as Vercel to keep sessions valid on both |
| `PLATFORM_ADMIN_EMAILS` | Emails that become product admin on sign-up | no | as on Vercel |
| `CRON_SECRET` | Bearer secret for `POST /api/internal/tick` | **yes** | as on Vercel |
| `RUN_WORKER` | Run the background job worker in the API process | no | `true` |
| `LLM_PROVIDER` | AI provider | no | `groq` |
| `GROQ_API_KEY` | Groq key | **yes** | |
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
| `CASHFREE_APP_ID` | Cashfree app id (automatic payments; takes priority over Razorpay) | no | TEST… or live id |
| `CASHFREE_SECRET_KEY` | Cashfree secret key (also signs webhooks) | **yes** | |
| `CASHFREE_ENV` | `sandbox` (test keys) or `production` (live keys) | no | sandbox |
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
| `BILLING_UNIT_AMOUNT` / `BILLING_CURRENCY` | Internal usage meter | no | as on Vercel |

**Do not set** `PORT` or `HOST`. AppSail provides `X_ZOHO_CATALYST_LISTEN_PORT`; the app reads it and listens on `0.0.0.0`.

**Website (build time, public).** These are baked into the website when `node scripts/catalyst-build.mjs` runs and are visible to anyone, so never put keys here:

- `VITE_API_BASE_URL` (default `/api`, correct for Catalyst)
- `VITE_SPEECH_INPUT`
- `VITE_SILENCE_SECONDS`
- `VITE_DEMO_VIDEO_URL`

The app refuses to start with a clear message when a required variable is missing or invalid (`backend/src/config/env.ts`). Secret values are never printed.
