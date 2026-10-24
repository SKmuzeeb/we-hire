# Exterview — Resilient AI Interview Platform

**Reliable AI interviews. Transparent evaluation. Human decisions.**

Exterview is a multi-tenant B2B platform for AI-run technical interviews. Interview questions are generated from a job description and adapt to the candidate's answers. Answers are stored durably and evaluated with evidence. **Every hire or reject decision is made by a human reviewer.**

| Folder | What it is | Status |
| --- | --- | --- |
| [`backend/`](backend/) | Node.js + TypeScript + Fastify + MongoDB Atlas. Groq LLM (server-side only), idempotent answers, exactly-once decisions, one charge per interview, tenant isolation | **93 tests passing**; verified against Atlas |
| [`frontend/`](frontend/README.md) | React app: recruiter workspace and full-screen candidate interview room | Working prototype (55 tests); **not yet wired to the backend** |
| [`docs/`](docs/) | [Architecture](docs/ARCHITECTURE.md) · [Database design](docs/DATABASE_DESIGN.md) · [Decisions](docs/DECISIONS.md) · [Security](docs/SECURITY.md) · [Testing](docs/TESTING.md) | |

## Backend: setup

Prerequisites: Node.js 22.9 or newer, and a MongoDB Atlas cluster. The free M0 tier works. Every Atlas cluster is a replica set, which the backend needs for transactions.

```bash
cd backend
npm install
cp .env.example .env
```

Then edit `.env`:
- `MONGODB_URI`: your Atlas connection string;
- `DEV_AUTH_SECRET`: 32 or more random characters;
- optionally `LLM_PROVIDER=groq` and `GROQ_API_KEY`.

Next:
1. In Atlas, go to **Network Access** and allow your current IP.
2. Run the setup commands:

```bash
npm run db:check      # verify connectivity, transactions, schema (read-only)
npm run db:setup      # create missing collections, validators, indexes — never drops data
npm run db:seed       # deterministic synthetic tenants/users/JDs/interviews — safe to re-run
npm start             # API on http://127.0.0.1:8080 (+ in-process outbox worker)
npm run smoke         # end-to-end check against the running API and database
```

No Atlas yet? `npm run dev:local-db` starts a real local `mongod` replica set and prints a `MONGODB_URI` to use. The backend never falls back to in-memory storage by itself.

| Command | Purpose |
| --- | --- |
| `npm start` / `npm run dev` | Run the API (dev mode watches for changes) |
| `npm test` | Unit and integration tests against a real `mongod`, started automatically |
| `npm run typecheck` | TypeScript, strict |
| `npm run db:setup` / `db:check` / `db:seed` | Database initialisation, verification and synthetic seed |
| `npm run dev:token -- --user usr_acme_reviewer` | Mint a **development-only** bearer token for a user. For a candidate: `-- --candidate cand_acme_001 --interview int_acme_demo_001` |
| `npm run db:reset:DANGEROUS -- --confirm=<db>` | **Destructive.** Drops Exterview's collections. Never run automatically |

## API

All endpoints except `/health*` need `Authorization: Bearer <dev token>`. The tenant comes from the verified token and the database record; client headers never decide it.

| Method and path | Who | Notes |
| --- | --- | --- |
| `GET /health`, `/health/db`, `/health/llm` | anyone | No secrets in the response |
| `POST /job-descriptions`, `GET /job-descriptions/:id` | recruiter, admin | |
| `POST /candidates` | recruiter, admin | |
| `POST /interviews`, `GET /interviews/:id`, `GET /interviews/:id/progress` | staff; a candidate for their own interview | `progress` rebuilds the state from the database after any crash |
| `POST /interviews/:id/start`, `/interrupt`, `/complete` | candidate, staff | `complete` writes one charge and one review item, atomically |
| `POST /interviews/:id/platform-failure` | admin | Never charged |
| `POST /interviews/:id/questions/next` | candidate, staff | Adaptive. A retry returns the same unanswered question |
| `POST /interviews/:id/answers` | candidate | `201` only after commit; identical retry → `200 duplicate`; different content → `409`, original kept |
| `GET /interviews/:id/questions`, `/answers`, `/evaluations` | staff | Evaluations include their evidence and provenance |
| `GET /review-inbox`, `GET /review-inbox/:id` | staff | |
| `POST /review-inbox/:id/decision` | reviewer, admin | Requires an `Idempotency-Key` header; exactly once; `409` with `decidedBy` for the loser |
| `GET /audit-logs?interviewId=` | reviewer, admin | IDs and statuses only |

Errors use `application/problem+json`.

## Status and limitations

See [docs/TESTING.md](docs/TESTING.md) for what was verified and what is still missing. In summary:
- the frontend still uses its own demo persistence;
- authentication is a development-only stand-in;
- contact scheduling, expiry and outage handling, and reminders are not built.
