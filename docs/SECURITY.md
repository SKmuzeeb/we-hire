# Security

## Credentials

- `backend/.env` and `frontend/proxy/.env` are git-ignored, through the `.env` and `**/.env` patterns, and they hold every secret: `MONGODB_URI`, `GROQ_API_KEY` and `DEV_AUTH_SECRET`. Only `.env.example` files with empty placeholders are committed.
- **Secrets are not committed and not logged.** Git history was checked for `gsk_` keys before each commit.
  - Connection strings, Groq keys, bearer tokens and `password=` values are stripped by `observability/redact.ts` from every logged or returned error.
  - Fastify redacts the `Authorization` and `Cookie` headers.
  - Request bodies, which can contain candidate answers, are never logged.
- **Health endpoints** report status, timings and missing schema items. They never return connection strings or keys.
- **The browser never receives a provider key.** All LLM calls are made from the backend.
- **Credentials shared in chat:** the Atlas password and the Groq key used during development were pasted into a chat. **Rotate both** (Atlas → Database Access → Edit password; Groq console → API Keys).

## Authentication (DEVELOPMENT ONLY — not production-ready)

- **Tokens:** `Authorization: Bearer <payload>.<hmac>`, signed with HMAC-SHA256 using `DEV_AUTH_SECRET` (at least 32 characters). Mint them with `npm run dev:token`.
- **Verification** happens in this order:
  1. the signature is checked in constant time;
  2. the expiry is checked;
  3. the claims are validated;
  4. the tenant must be active;
  5. for staff, the user must exist, be active and belong to the token's tenant;
  6. for candidates, the token is scoped to **one interview**, which must belong to that candidate in that tenant.
- **The client never chooses the tenant.** An `X-Tenant-Id` header is ignored, which a test proves.
- **Production is blocked:** the server refuses to start with `NODE_ENV=production`.
- **Before production you need:**
  - an OIDC identity provider (Entra ID or Auth0) with short-lived access tokens and key rotation;
  - token revocation;
  - MFA for reviewers;
  - signed one-time candidate invite links;
  - per-tenant rate limiting;
  - CSRF protection if cookies are ever used.

## Authorisation and tenant isolation

| Role | Can do |
| --- | --- |
| `admin` | Everything in its own tenant, including marking platform failures |
| `recruiter` | Create job descriptions, candidates and interviews; read interviews and evaluations |
| `reviewer` | Read interviews, evaluations and the inbox; record decisions; read audit logs |
| `candidate` | Their own interview only: start, interrupt, next question, answer, complete |

- **Every query** on tenant-owned data filters on `tenantId` from the authenticated principal. Referenced IDs (candidate, JD, question) are checked inside the same tenant.
- **Other tenants' data returns 404**, so its existence isn't revealed. Tests cover reads, writes, decisions, listings, audit and forged tenant claims.
- **No database-level enforcement.** MongoDB has no row-level security, so isolation depends on application code. That's the main residual risk, and it's mitigated by the tests. A production option is a database per tenant or Atlas App Services rules.

## Input handling

- **Validation:** every body, path parameter, query and header is validated with **strict** Zod schemas, so unknown fields are rejected. IDs must match `^[A-Za-z0-9_-]{1,64}$`.
- **Operator injection:** keys starting with `$` or containing `.` are rejected anywhere in a body, so client objects can never reach MongoDB as query operators.
- **Size limits:** request bodies are limited to 64 KB and transcripts to 20 000 characters.
- **Errors** are returned as `application/problem+json` without stack traces.
- **Candidate answers are untrusted.** They are wrapped in `<candidate_answer>` tags, with tag escaping, inside prompts. Instruction-like sentences are removed before scoring and flagged.

## Data handling

- Only synthetic data is used, with `*.example.test` email addresses.
- Audit metadata holds identifiers and status values only, never answer text or personal data (tested).
- No video or audio is stored.
- Groq is a third-party processor. Use synthetic data on the free tier, and review Groq's data terms before sending real candidate data.

## Deployment considerations

- **Atlas Network Access:** allow only the backend's egress IPs, not `0.0.0.0/0`.
- **Database user:** use a dedicated one with `readWrite` on `exterview` only, and not the Atlas admin.
- **TLS** is always on with Atlas (`mongodb+srv`).
- **Secrets:** in Azure, keep them in Key Vault via App Service or Container Apps settings, never in the image.
