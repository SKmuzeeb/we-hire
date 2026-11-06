# Zoho Catalyst deployment status

Updated: 2026-11-06 · Environment: **Development** (free tier only, owner decision) · Layout: one AppSail service, API + website (owner decision)

**URL:** https://vivaxai-50047470751.development.catalystappsail.in · Health: `/api/health` · Project: VIVAXAI (org mohammadmuzeeb24) · AppSail `vivaxai`, Node 24, 256 MB

| Item | Status | Notes |
|---|---|---|
| Repository analysis | PASSED | CATALYST_DEPLOYMENT_ANALYSIS.md |
| CLI installation and login | PASSED | zcatalyst-cli 1.29.1 |
| Catalyst project linked | PASSED | `catalyst.json`, `.catalystrc` (no tokens) |
| Code prepared for AppSail | PASSED | Unit 47/47, API 17/17 |
| Backend + website deployment (Development) | PASSED | `node scripts/catalyst-deploy.mjs` |
| Environment variables | PASSED | 30 values from backend/.env + overrides, via git-ignored `catalyst/appsail/app-config.json` |
| Database connection | PASSED | `/api/health/db`: ok, `wehire`, transactions supported, schema complete |
| Groq connection | PASSED | `/api/health/llm`: ok; gpt-oss-20b, gpt-oss-120b, whisper-large-v3-turbo available |
| Website | PASSED | Pages, deep-link refresh, favicon; no secrets in the JS bundle |
| Security headers | PASSED | CSP, HSTS, X-Frame-Options DENY, nosniff, Referrer-Policy, Permissions-Policy; API `no-store` |
| Auth checks | PASSED | Wrong password 401, forged token 401, candidate route without token 401, invalid body 400, `/internal/tick` hidden (404, no secret set), 2 MB body 413 |
| CORS | PASSED (note) | Foreign origins get no allow-origin. Catalyst's proxy answers cross-origin preflights itself (400); irrelevant because website and API share one origin |
| Email (SMTP from Catalyst) | IN PROGRESS | Needs a real inbox: owner signs up on the Catalyst URL |
| Voice interview | IN PROGRESS | Needs a person with a microphone |
| End-to-end flows (roles, scheduling, OTP, report, billing) | IN PROGRESS | Owner run, checklist in the reply |
| Tenant isolation / roles | PASSED (code) | Same code as Vercel; covered by the backend test suite (140 tests) |
| Usage vs free tier | IN PROGRESS | Check Catalyst console → Usage after a day |
| Production deployment | NOT STARTED | Out of scope: free tier only |

Vercel deployment (https://vivaxai.vercel.app) is untouched and remains available.
