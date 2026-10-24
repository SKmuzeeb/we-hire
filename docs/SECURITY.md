# Security

## Secrets

- **Where secrets live:** only in `backend/.env`, which is git-ignored through `.env` and `**/.env`. That covers `MONGODB_URI`, `GROQ_API_KEY` and `DEV_AUTH_SECRET`. Only `.env.example` files with empty placeholders are committed.
- **The frontend has no secrets.** The old browser-side AI proxy was removed; every LLM call goes through the backend.
- **Before each commit,** git history is checked for key patterns.
- **What is never logged or returned:**
  - Connection strings, Groq keys, bearer tokens and `password=` values are stripped from logs and errors (`observability/redact.ts`).
  - Fastify redacts the `Authorization` header.
  - Request bodies, which hold answers, are never logged.
- **Health endpoints** never return secrets.
- **Rotate the Atlas password and the Groq key**: both were shared in a chat during development.

## Authentication (DEVELOPMENT ONLY — not production-ready)

- **Staff tokens:** HMAC-SHA256-signed tokens (`DEV_AUTH_SECRET`). The subject and tenant must match an **active** user record in the tenant.
- **Dev sign-in:** `/dev/users` and `/dev/login` exist only when `DEV_LOGIN_ENABLED=true`.
- **Candidate tokens:** scoped to **one interview**. They are delivered in the URL **fragment** (`#token=`), so they never reach server logs. The candidate page moves the token into `sessionStorage` and removes it from the address bar.
- **Production is refused:** the server won't start with `NODE_ENV=production`.
- **Needed for production:**
  - OIDC (Entra ID) with short-lived tokens, plus revocation and MFA for reviewers;
  - signed one-time candidate invites;
  - per-tenant rate limits.

## Tenant isolation (N9)

- **Where the tenant comes from:** the verified token and the database record. `X-Tenant-Id` and any client field are ignored.
- **Every query** on tenant data includes `tenantId`, and referenced IDs are validated inside the tenant.
- **Other tenants' resources return 404.**
- **Proven by tests:** A9 (HTTP reads and writes, a spoofed header), scenario 30 (list, read and decision from another tenant), and the API tests (candidate tokens limited to their own interview, forged tenant claims).
- **Residual risk:** MongoDB has no row-level security, so isolation depends on code. The production option is a database per tenant or Cosmos DB partitioned by `tenantId`.

## Input handling

- **Validation:** every body, query, path parameter and header is validated with **strict** Zod schemas, so unknown fields are rejected.
- **Operator injection:** keys starting with `$` or containing `.` are rejected anywhere in a body, so MongoDB operators can never come from clients.
- **Size limits:** 1 MB for JSON bodies, 10 MB for audio.
- **Errors** are returned as `application/problem+json` without stack traces.
- **CORS** is limited to the configured frontend origins (verified: a foreign origin gets no allow header).
- **Candidate answers are untrusted.**
  - Instruction-like sentences are removed before scoring and flagged.
  - Prompts wrap answers as data with escaped tags.
  - Model output is schema-validated, and its evidence is checked verbatim against the answer.

## Data handling

- Only synthetic data is used, with `*.example.test` emails.
- No video or audio is stored.
- Audit metadata holds IDs and statuses only.
- Groq is a third-party processor, so only synthetic data is sent on the free tier.
