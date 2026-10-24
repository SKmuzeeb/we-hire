# Testing

## How to run

```bash
cd backend
npm test            # unit + integration (starts a real mongod replica set automatically)
npm run typecheck
npm start           # in another terminal, against MONGODB_URI from backend/.env
npm run smoke       # end-to-end against the running API + its real database
```

- **No Atlas needed:** integration tests use **`mongodb-memory-server`**, which downloads and runs a **real `mongod`** (single-node replica set, `enableTestCommands=1` for failpoints). Each test file gets its own database. No Docker, Atlas or admin rights are needed, though the first run downloads `mongod`, about 100 MB.
- **Stub LLM:** tests always use the deterministic stub, or fake providers for failure cases. They never call Groq.

## Results (run on 25 Oct 2026, Windows 11, Node 24.22.1)

```
✓ tests/unit/domain.test.ts                                (22 tests)
✓ tests/unit/config-and-connection.test.ts                 (7 tests)
✓ tests/integration/setup-seed.test.ts                     (8 tests)
✓ tests/integration/interviews-answers.test.ts             (13 tests)
✓ tests/integration/recovery-failures-billing.test.ts      (9 tests)
✓ tests/integration/decisions-tenancy.test.ts              (14 tests)
✓ tests/integration/evaluation-validation-health.test.ts   (20 tests)
Test Files  7 passed (7)
     Tests  93 passed (93)
```

`tsc --noEmit`: 0 errors.

### Verification against MongoDB Atlas (cluster `cluster1`, database `exterview`)

| Step | Result |
| --- | --- |
| `npm run db:check` on the empty database | Connected in 777 ms, transactions supported, 16 collections missing, so CHECK FAILED as expected |
| `npm run db:setup` | Created 16 collections and 38 indexes |
| `npm run db:check` | CHECK PASSED |
| `npm run db:setup` (second run) | Created 0 collections and 0 indexes; 38 already present; validators refreshed |
| `npm run db:seed` (three runs) | First run inserted the synthetic set; second and third runs inserted **0 new documents** |
| `npm start`, then `GET /health/db` | `{"status":"ok","pingMs":51,"transactionsSupported":true,"missingCollections":[],"missingIndexes":[]}` |
| `npm run smoke`, stub LLM | **21/21 PASS** |
| `npm run smoke`, `LLM_PROVIDER=groq` | **21/21 PASS** |

**What the smoke run covers:**
- persisting an answer, an identical retry returning `200 duplicate`, and a conflicting retry returning `409`;
- generating and reusing questions;
- completion, with a repeated completion returning `200`;
- the outbox worker evaluating both answers, with the "I don't know" getting `score: null`;
- two concurrent reviewers getting one `200` and one `409`;
- a cross-tenant read returning `404`;
- the audit trail being written.

**What the Groq run stored in Atlas:**
- both questions show `generationStatus: generated` from `groq:openai/gpt-oss-20b`;
- the real answer was scored by `groq:openai/gpt-oss-120b`, with evidence quotes verified verbatim (offsets 0–145);
- the non-answer was labelled by `rules@1` without any model call.

## Requirement coverage

| # | Requirement | Where | Status |
| --- | --- | --- | --- |
| 1 | Connection and configuration failures | `unit/config-and-connection` (missing or invalid URI, Groq key, weak secret, production refusal, unreachable server → actionable error, no credentials in messages, redaction) | Passed |
| 2 | Repeatable setup | `integration/setup-seed` (second run creates nothing, data kept, conflicting index reported and not modified, validators reject bad documents, check on an empty database) | Passed |
| 3 | Repeatable seed | `integration/setup-seed` (second run inserts 0, changed documents not overwritten, no seeded scores) | Passed, also on Atlas |
| 4 | Interview creation and retrieval | `interviews-answers` (JD create/get, interview plan, progress, unknown candidate → 404) | Passed |
| 5 | Answer persistence | `interviews-answers` (201 only after commit, server timestamps, outbox event) | Passed |
| 6 | Duplicate submissions | `interviews-answers` (identical retry → 200 and no new documents; 4 concurrent → one 201 and three 200, one stored) | Passed |
| 7 | Conflicting retries | `interviews-answers` (same key with new text → 409 and original kept; new key on an answered question → 409) | Passed |
| 8 | Restart and recovery | `recovery-failures-billing` (new connection and server rebuild progress from the database; a crashed worker's lease is reclaimed and the answer evaluated once; re-delivery doesn't evaluate twice) | Passed |
| 9 | Database write failures | `recovery-failures-billing` (`failCommand` failpoint on the answer insert → 503, nothing saved, interview unchanged, a retry with the same key → 201) | Passed |
| 10 | Duplicate billing | `recovery-failures-billing` (repeated and concurrent completion → one ledger entry; the database rejects a second charge; platform failure → no charge) | Passed |
| 11 | Concurrent decisions | `decisions-tenancy` (2 and 6 concurrent reviewers → exactly one 200; same-key replay → same body; concurrent same-key requests → one attempt; key reused with a new payload → 422; role checks) | Passed |
| 12 | Cross-tenant access | `decisions-tenancy` (reads and writes → 404, inbox scoped to the tenant, spoofed header ignored, forged tenant claim → 401, tampered or foreign-secret token → 401, disabled user → 401, candidate scoped to one interview, audit scoped) | Passed |
| 13 | Malicious or invalid payloads | `evaluation-validation-health` (`$ne` objects, `$where` keys, unknown fields, bad keys, oversized transcript or body, malformed JSON, operator path and query values) | Passed |
| 14 | Prompt injection and output validation | `unit/domain` and `evaluation-validation-health` (same score with and without injection, flag and integrity evidence, the injected sentence never shown to the model, instruction-only answers go to a human, fabricated evidence and invalid output → `needs_human_review` with `score: null` after one retry, model outage → human) | Passed |
| 15 | Non-answer handling | `unit/domain` (English, Hindi, Telugu, filler, silence, low confidence, no false positive) and integration (`score: null`, model not called) | Passed |
| 16 | Health endpoint | `evaluation-validation-health` (ok and no secrets; degraded 503 when the schema is missing; down 503 when the database is closed) | Passed |
| — | No machine path to `decided` | `unit/domain` static scan plus state-machine test | Passed |

## Gaps (not tested or not built)

- **Frontend integration:** the frontend isn't wired to this API, so there are no end-to-end UI tests against it.
- **Load and soak testing:** none done.
- **Real network partitions:** no tests simulate primary failover on Atlas. The write-failure test uses a server failpoint instead.
- **Multiple API instances:** concurrent outbox workers in separate processes aren't tested. Leases make a double claim impossible by design, but that isn't proven in a test.
- **Groq automated tests:** none. Groq was verified manually through the smoke run only.
- **Not built:** contact scheduling, expiry timers, an outage circuit breaker, reviewer reminders, a re-score endpoint and audio storage.
