# Architecture

```mermaid
flowchart LR
  subgraph Browser
    FE[React frontend<br/>frontend/]
  end
  subgraph Backend["Node.js backend (backend/)"]
    API[Fastify API<br/>auth · validation · problem+json]
    SVC[Services<br/>interviews · questions · answers<br/>evaluation · review · audit]
    W[Outbox worker<br/>leases · retries · dead-letter]
    LLM[LLMProvider<br/>Stub | Groq]
  end
  DB[(MongoDB Atlas<br/>replica set)]
  GROQ[Groq API<br/>gpt-oss-20b / 120b]

  FE -- "Bearer token, JSON" --> API --> SVC --> DB
  W -- claim/complete --> DB
  W --> SVC
  SVC --> LLM -- server-side key --> GROQ
```

- **Frontend** (`frontend/`): React. Today it uses its own demo persistence adapter. Its `HttpPersistenceAdapter` is the integration point for this backend; the two aren't connected yet, see the gaps in [TESTING.md](TESTING.md).
- **Backend** (`backend/`): a single process running the HTTP API **and** the outbox worker. **No authoritative state lives in memory.** Every decision is made from what's stored in MongoDB, so a restart loses nothing.
- **LLM**: called **only from the backend**, with the key held server-side. `StubProvider` is deterministic and offline, and is the default in tests. `GroqProvider` talks to Groq's OpenAI-compatible API, using temperature 0 and a fixed seed for scoring. Every model output is validated with Zod before it's stored.
- **Database**: MongoDB Atlas. A replica set is required, because multi-document transactions are used.

## Interview state machine

```mermaid
stateDiagram-v2
  [*] --> scheduled
  scheduled --> in_progress: start
  scheduled --> withdrawn
  in_progress --> interrupted: interrupt
  interrupted --> in_progress: start (resume)
  in_progress --> completed: complete (1 charge, 1 review item)
  in_progress --> platform_failed: admin marks platform failure (no charge)
  interrupted --> platform_failed
  in_progress --> withdrawn
  interrupted --> withdrawn
  completed --> decided: human reviewer decision ONLY
```

Within `in_progress`, `currentStage` alternates between `awaiting_question` and `awaiting_answer`. Every transition is a **conditional update** that filters on the allowed source state (and, for completion, on `stateVersion`), so a stale or duplicated request can't apply twice. `decided` is written in exactly one place, `services/review.ts`, and a unit test fails if any other source file writes it.

## Reliability mechanisms

| Concern | Mechanism | Atomic? |
| --- | --- | --- |
| Answer persistence | Insert the answer, advance the interview, add an outbox event and write an audit record in **one transaction**; `201` only after the commit; any failure returns 503 and nothing is saved | Yes (transaction) |
| Duplicate answers | Unique `{tenantId, idempotencyKey}`, `{tenantId, answerId}` and `{tenantId, interviewId, questionId}`. An identical retry returns `200 duplicate`; different content returns `409` and **the original is kept** | Yes (unique indexes) |
| Question generation retries | An unanswered current question is returned as-is. Concurrent requests race on unique `{interviewId, sequenceNumber}` and the loser returns the winner | Yes (unique index + transaction) |
| Evaluation after a crash | The outbox event is committed with the answer. The worker claims it under a lease; an expired lease is reclaimed after a restart; `processed_messages` and a unique evaluation key make the effect happen once | Claim is atomic; the LLM call isn't. The **effect** is exactly-once, **delivery** is at-least-once |
| Billing | The ledger entry is written in the completion transaction, with unique `{tenantId, interviewId, entryType}` and `{tenantId, idempotencyKey}`. `platform_failed` never charges | Yes |
| Human decisions | A transaction does a conditional update on `status: 'pending'` and inserts a `decision_attempts` row (unique Idempotency-Key) with the stored response. Concurrent reviewers cause a write conflict; the driver retries the losing transaction, which then sees `decided` and returns 409 | Yes |
| Tenant isolation | The tenant comes from the verified token **and** the database record; every query filters on `tenantId`; references are checked in the same tenant; cross-tenant access returns 404 | Per query |

## What needs a durable workflow or queue (and what doesn't)

- **Transactions cover:** saving an answer, completion with billing and review item, the decision, and recording an evaluation.
- **Outside any transaction:** **LLM calls.** We never hold a transaction open across a network call. Their *results* are committed atomically and idempotently.
- **The outbox is a minimal durable queue inside MongoDB.** It survives restarts and supports retries with back-off, leases and dead-lettering (`status: failed` after 5 attempts). It is **not** a full workflow engine: there are no timers, sagas or cross-service compensation. For production on Azure, the outbox dispatcher would move to Azure Functions or Service Bus (with duplicate detection), with Durable Functions for timers such as candidate re-contact and review deadlines. See [DECISIONS.md](DECISIONS.md).
- **MongoDB doesn't provide workflow orchestration.** Persistence (MongoDB) and orchestration (the outbox worker here) are separate concerns.

## Request flow: submitting an answer

```mermaid
sequenceDiagram
  participant C as Candidate client
  participant A as API
  participant M as MongoDB
  participant W as Outbox worker
  participant L as LLM
  C->>A: POST /interviews/:id/answers (answerId, idempotencyKey, transcript)
  A->>M: lookup by key / answerId / question (tenant-scoped)
  alt already stored
    A-->>C: 200 duplicate (same) or 409 conflict (different), original kept
  else new
    A->>M: TXN: insert answer + advance interview + outbox + audit
    M-->>A: commit (majority)
    A-->>C: 201 persisted
  end
  W->>M: claim outbox event (lease)
  W->>W: rules (non-answers) → strip injection
  W->>L: score sanitized answer (temp 0)
  L-->>W: JSON → Zod + verbatim-evidence check
  W->>M: TXN: processed_messages + evaluation + evidence + answer status + audit
```
