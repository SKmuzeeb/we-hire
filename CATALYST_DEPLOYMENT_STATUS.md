# Zoho Catalyst deployment status

Updated: 2026-11-06 · Target: Development environment only (owner decision) · Layout: one AppSail service (owner decision)

| Item | Status | Notes |
|---|---|---|
| Repository analysis | PASSED | CATALYST_DEPLOYMENT_ANALYSIS.md |
| CLI installation | PASSED | zcatalyst-cli 1.29.1, Node 24.22.1 |
| Code prepared for AppSail | PASSED | Catalyst port + 0.0.0.0, website served with SPA fallback and security headers, `scripts/catalyst-build.mjs`. Unit tests 47/47, API tests 17/17 |
| Local AppSail simulation | PASSED | Bundled `server.mjs` on `X_ZOHO_CATALYST_LISTEN_PORT`: /api/health, /api/health/db (Atlas), /api/health/llm (Groq), website, deep-link refresh, 404 for missing files, CSP/HSTS headers, 401 on protected API |
| Catalyst login | BLOCKED | Owner runs `catalyst login` (browser) |
| Catalyst project | BLOCKED | Owner creates project `vivaxai` in the console; then `catalyst init` |
| Backend + website deployment (AppSail, Development) | NOT STARTED | `catalyst deploy appsail` after init |
| Environment variables in Catalyst | NOT STARTED | List in CATALYST_ENV_VARIABLES.md |
| Database connection (from Catalyst) | NOT STARTED | Atlas Network Access to confirm |
| Groq connection (from Catalyst) | NOT STARTED | |
| Email integration (from Catalyst) | NOT STARTED | SMTP 587 egress to verify |
| Voice interview | NOT STARTED | HTTP audio upload, no WebSockets; fits AppSail |
| End-to-end tests | NOT STARTED | |
| Security testing | NOT STARTED | |
| Production deployment | NOT STARTED | Out of scope until approved |

Vercel deployment (https://vivaxai.vercel.app) is untouched and remains the live site.
