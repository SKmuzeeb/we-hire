# Zoho Catalyst deployment: repository analysis

Phase 1 output. Nothing has been changed for Catalyst yet. Date: 2026-11-06.

## 1. Corrections to the brief

The deployment brief assumes a few things that are not true of this repository. The plan below follows the code, not the brief.

| Brief says | Repository actually has |
|---|---|
| Product "We Hire" | Product is **HIRENZO** (renamed from We Hire, then VivaXAI). Catalyst names below still use `vivaxai`. |
| Backend: Express.js | Backend is **Fastify 5** (`backend/src/api/server.ts`). No Express. |
| Database: unknown, maybe PostgreSQL | **MongoDB Atlas** (official `mongodb` driver 6.x), database `wehire`. No SQL, no migrations; collections and indexes come from `backend/src/db/schema.ts` via `npm run db:setup` (non-destructive). |
| JWT_SECRET, DATABASE_URL, SMTP_PASSWORD | Real names: `AUTH_SECRET`, `MONGODB_URI`, `SMTP_PASS` (full list in section 6). |
| "Follow-up question generation" | Exists as part of the interview flow (follow-up answers merge into the question). Kept as is. |

## 2. Structure

```
/                    root package.json (scripts: setup, build, dev, test), vercel.json, scripts/
/backend             Fastify API + job worker, TypeScript run with tsx (no compile step), ESM
/frontend            React 19 + TypeScript + Vite SPA (react-router)
/scripts             vercel-build.mjs (Vercel build), dev.mjs (local)
```

- Package manager: **npm** (a `package-lock.json` in `backend/` and `frontend/`).
- Node: `backend` requires `>=20.19`. Local machine: Node 24.22.1, npm 11.19.1. Catalyst AppSail supports **Node 24 and Node 22** (Node 20 deprecated, Node 18 retiring Dec 11, 2026). Target: **Node 24**.
- Backend entry: `backend/src/index.ts` (`npm start` = `tsx --env-file-if-exists=.env src/index.ts`). It connects to MongoDB, checks the schema, starts Fastify, and with `RUN_WORKER=true` runs the background job worker in the same process.
- Vercel entry: `backend/src/vercel.ts` (serverless wrapper; not used on Catalyst).
- Frontend entry: `frontend/src/main.tsx`; build `npm --prefix frontend run build` → `frontend/dist`.

## 3. Features and how they are served

| Area | Implementation | Catalyst impact |
|---|---|---|
| Auth | Email + password (scrypt), HMAC-signed bearer tokens in `localStorage`, email codes for verify/reset, account lockout, roles admin/recruiter/reviewer/platform_admin, tenant isolation on every query | No cookies, so cross-origin works with a bearer header. No change. |
| Candidate access | Signed link token + optional emailed 6-digit OTP (`CANDIDATE_EMAIL_OTP`) | No change. |
| Email | Nodemailer SMTP (Gmail app password) | Outbound SMTP on port 587 must be allowed from AppSail (to verify). |
| AI | Groq REST via `fetch` (`backend/src/llm/GroqProvider.ts`): `openai/gpt-oss-20b` (plan/turns), `openai/gpt-oss-120b` (scoring), `whisper-large-v3-turbo` (transcription). Scoring runs as a LangGraph graph; Langfuse tracing | No change. Models unchanged. |
| Voice | Browser `MediaRecorder` → HTTP POST of audio chunks to `/candidate/transcribe` (body limit 10 MB). Browser speech recognition fallback. TTS in browser. No WebSockets, no SSE | Plain HTTP; fits AppSail. |
| Background work | MongoDB-backed job queue (invites, evaluation, expiry, retries). On Vercel: run after each response + a daily cron calling `POST /internal/tick` | **Better on AppSail**: a long-running process can run the worker in-process (`RUN_WORKER=true`). If AppSail scales instances to zero when idle, jobs wait until the next request; a Catalyst Cron hitting `/internal/tick` covers that. |
| Billing | Prepaid credits; UPI QR; manual approval | No change. |
| Security headers | CSP, HSTS, X-Frame-Options, etc. set by the Vercel build config (`scripts/vercel-build.mjs`); API also sets its own headers | On Catalyst, page headers depend on where the website is served (see section 5). |

## 4. Compatibility issues found

1. **Listen address and port.** `HOST` defaults to `127.0.0.1` and `PORT` to 8080. AppSail gives the port in `X_ZOHO_CATALYST_LISTEN_PORT` (default 9000) and needs the server reachable from outside the container (`0.0.0.0`). Fix: two-line change in `backend/src/config/env.ts` defaults, no second server.
2. **TypeScript at runtime.** `npm start` uses `tsx` (a devDependency). Fix: bundle the backend with esbuild into one `server.mjs` (the same approach already used for Vercel), so AppSail runs `node server.mjs` with no dev tools.
3. **Frontend API URL.** Built with `VITE_API_BASE_URL` (Vercel sets `/api`, same origin). A separately hosted frontend needs the absolute AppSail URL, and the backend `CORS_ORIGIN` must list the frontend origin (`@fastify/cors` already reads a comma-separated list).
4. **Security headers and SPA fallback** are Vercel config today. Catalyst Web Client Hosting docs do not document custom headers or SPA fallback for nested routes (unverified).
5. **Production environment variables** in Catalyst exist only after the project is deployed to Production (Catalyst docs).
6. **MongoDB Atlas network access.** Atlas must accept connections from AppSail. Vercel has no fixed IPs, so Atlas is probably open to `0.0.0.0/0` already; to confirm in Atlas → Network Access.
7. **Secrets in git history.** `backend/.env` was committed in early history (commits `388e00b`, `dd22a58`, removed in `15dac36`). Those Atlas, Groq and Gmail credentials should be rotated before or during this migration. No `.env` file is tracked now.
8. **Hardcoded URLs.** None in production paths. Only dev defaults (`localhost:5173`, `127.0.0.1:8080`) that are overridden by env variables.

## 5. Deployment options

**Option A (recommended): one AppSail service serves the API and the website.**
Fastify also serves `frontend/dist` with an SPA fallback and the same security headers as Vercel; the API stays under `/api`. This mirrors the current Vercel setup (one origin): no CORS change, CSP kept, refresh on nested URLs works, one URL, one deploy. Change: a small static-file block in the Catalyst entry file only.

**Option B: website on Catalyst Web Client Hosting, API on AppSail (what the brief describes).**
Two URLs. Needs CORS changes, the absolute API URL baked in, and depends on undocumented SPA fallback and header support in Web Client Hosting. The Catalyst docs also say each project hosts one web client, which can only be hosted in Development until the project is deployed to Production.

Both keep all business logic. The choice needs the owner's decision.

## 6. Environment variables (backend; names only)

`NODE_ENV, MONGODB_URI*, MONGODB_DB_NAME, PORT, HOST, CORS_ORIGIN, FRONTEND_URL, LLM_PROVIDER, GROQ_API_KEY*, GROQ_BASE_URL, GROQ_CHAT_MODEL, GROQ_EVAL_MODEL, GROQ_STT_MODEL, LLM_TIMEOUT_MS, AUTH_SECRET*, PLATFORM_ADMIN_EMAILS, CRON_SECRET*, BILLING_UNIT_AMOUNT, BILLING_CURRENCY, EMAIL_PROVIDER, SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS*, EMAIL_FROM, CANDIDATE_EMAIL_OTP, SIMULATION_LAB_ENABLED, RUN_WORKER, WORKER_POLL_MS, JOB_LEASE_MS, LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY*, LANGFUSE_BASE_URL, UPI_PAYEE_VPA, UPI_PAYEE_NAME, CREDITS_REQUIRED` (* = secret).

Frontend (build time, public): `VITE_API_BASE_URL, VITE_SPEECH_INPUT, VITE_SILENCE_SECONDS, VITE_DEMO_VIDEO_URL`.

## 7. Proposed changes (minimal, Catalyst-only)

1. `backend/src/config/env.ts`: read `X_ZOHO_CATALYST_LISTEN_PORT` before `PORT`; when it is set, default `HOST` to `0.0.0.0`.
2. `scripts/catalyst-build.mjs`: build the website and bundle the backend into `catalyst/appsail/` (`server.mjs` + static files) with `app-config.json` (stack Node 24, command `node server.mjs`, memory 512 MB).
3. (Option A only) `backend/src/catalyst.ts`: same startup as `index.ts`, plus static website serving with SPA fallback and security headers.
4. `catalyst.json` and `.catalystrc` from `catalyst init` (generated by the CLI, not hand-written).
5. Documentation files listed in the brief.

No route, response, schema, auth, AI model or business-logic changes. Vercel stays deployed.

## 8. What needs the owner

- `catalyst login` (browser sign-in to Zoho) and creating the Catalyst project.
- Option A or B.
- Billing: AppSail's free tier is 900 GB-minutes per month on the pay-as-you-go plan (512 MB always on ≈ 22,000 GB-minutes per month, so above the free tier unless instances sleep). Owner decision: free tier only, Development environment, 256 MB, no Production or billing.
- Checking Atlas Network Access allows AppSail.
- Rotating the credentials that were in git history.
