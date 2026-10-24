# Architecture — Resilient Interview Swarm

## Components

```mermaid
flowchart LR
  subgraph Clients
    CR[Candidate room<br/>React, camera, voice/text]
    RW[Recruiter workspace<br/>React]
    SIM[Simulator<br/>30 scenario files]
    VEN[Vendor webhooks<br/>phone / voice / avatar]
  end
  subgraph API["Backend API (Fastify)"]
    ING[POST /events<br/>store-first ingest]
    Q[Queries: interviews, reports,<br/>inbox, costs, reliability]
    DEC[POST /inbox/:id/decision<br/>exactly-once]
    AI[/candidate/turn, /transcribe/]
  end
  subgraph Worker["Worker (same or separate process)"]
    APPLY[apply_events<br/>pure reducer, seq order]
    TIMERS[timers: pause, expiry,<br/>contact, reminders, outage]
    EVAL[evaluate<br/>rules → injection strip → LLM → validate → aggregate]
  end
  DB[(MongoDB Atlas<br/>replica set)]
  LLM[Groq<br/>gpt-oss-20b / 120b / whisper]

  CR --> ING
  VEN --> ING
  SIM --> ING
  RW --> Q
  RW --> DEC
  CR --> AI --> LLM
  ING -- "txn: event + answer segment + job" --> DB
  DB -- "claim job (lease)" --> APPLY
  APPLY -- "txn: state + effects (charge, inbox, jobs)" --> DB
  TIMERS --> DB
  EVAL --> LLM
  EVAL -- "txn: evaluations + report + inbox item" --> DB
  DEC -- "txn: conditional update + attempt" --> DB
```

- **Store first, process later.** `POST /events` writes the event **and the answer segment it carries** in one MongoDB transaction, together with an `apply_events` job. Once that commits, the answer can never be lost (N1), whatever happens to the API or worker afterwards.
- **One pure state machine.** `domain/reducer.ts` takes the interview document and one event and returns the next state plus effects. It does no I/O and reads no clock: all time comes from the event's `occurredAt`. The same events in the same order always produce the same state, which is what A2 relies on.
- **Durable jobs** (`jobs` collection = transactional outbox):
  - each job id is a deterministic effect key, so the same job can never be enqueued twice;
  - workers claim jobs atomically with a lease, so a worker killed with `kill -9` simply loses its lease and the job is reclaimed;
  - failures retry with exponential back-off, and a job is dead-lettered after 6 attempts.
- **Side effects run once.** Calls, reminders, resumes, charges and Inbox items each have a unique key enforced by a MongoDB unique index. A re-run is a no-op, which is how A1 gets "0 side effects executed twice".
- **The LLM is outside transactions.** It is only called from the backend, with the key on the server; the browser never sees it. Its output is validated before it is persisted.

## Interview state machine

```mermaid
stateDiagram-v2
  [*] --> scheduled
  scheduled --> in_progress: interview.started
  in_progress --> paused: connection.dropped (network)
  paused --> in_progress: restored < 30 s (same question)
  paused --> interrupted: no restore within 30 s (timer)
  in_progress --> interrupted: device_off / platform / vendor drop,<br/>interviewer silent ≥ 20 s, call ended early
  interrupted --> in_progress: continuation (≤ 3, then Inbox)
  in_progress --> completed: last configured question answered<br/>→ 1 charge, evaluate, report_review item
  in_progress --> withdrawn: candidate.stop_requested<br/>→ withdrawal item (no charge)
  paused --> withdrawn
  interrupted --> withdrawn
  interrupted --> expired: min(deadline, interruptedAt + 48 h)<br/>→ expiry item (no charge)
  interrupted --> platform_failed: admin action (no charge)
  expired --> interrupted: human "extend" (resume once)
  completed --> decided: HUMAN decision only
  withdrawn --> decided: HUMAN decision only
  expired --> decided: HUMAN decision only
```

**Per-question progress** is embedded in the interview (bounded: 8–10). Each question moves through `not_asked → asked → (unheard) → partially_answered → answered`.
- An `unheard` question (dropped while its audio was playing) is re-asked and never treated as a non-answer.
- An `answered` question is never re-asked or overwritten (N2).

**Stored at each step:**
- the interview document: status, progress, `lastAppliedSeq`, `stateVersion`, time used, interruption and continuation counters, outcome, billable flag;
- the `events` row with its apply status and note;
- the append-only `answer_segments`;
- the effects: `billing_ledger`, `inbox_items`, `jobs`, `side_effects`, `audit_logs`.

## Data flow of one answer

```mermaid
sequenceDiagram
  participant C as Candidate browser
  participant O as Client outbox (sessionStorage)
  participant A as API
  participant M as MongoDB
  participant W as Worker
  participant L as Groq
  C->>O: answer.segment + answer.completed (seq n, n+1; ids iv-c<n>)
  O->>A: POST /events (retry with back-off until acknowledged)
  A->>M: TXN insert event + segment + apply job (dup id → no-op)
  M-->>A: committed (majority)
  A-->>O: 202 stored → UI shows "Saved to server"
  W->>M: claim apply job (lease)
  W->>W: reduce(interview, event) — in seq order, gaps buffered
  W->>M: TXN interview vN+1 + event applied + effects (charge, evaluate job, inbox)
  W->>M: claim evaluate job
  W->>W: classify by rules → strip injection → cache lookup
  W->>L: score sanitized answer (temp 0, seed, rubric key points)
  L-->>W: JSON → Zod + verbatim-evidence check
  W->>M: TXN evaluations + report + report_review item + audit
```

## Why these storage and messaging choices

| Need | Choice | Why it fits |
| --- | --- | --- |
| Durable state that survives restarts | **MongoDB Atlas** (replica set, majority writes, multi-document transactions) | Free M0 tier. Transactions make "state + journal + effects" atomic. The documents (interview with embedded plan and progress) match the access pattern. |
| Exactly-once effects | **Unique indexes** on effect keys (`tenantId+interviewId+entryType` for charges, `tenantId+interviewId+kind` for Inbox items, `effectKey`, `jobId`, `tenantId+eventId`) | The database, not the code, rejects the second copy. This holds under crashes and concurrency. |
| Queue / durable workflow | **Transactional outbox in MongoDB** (`jobs`) with leases | A job is committed in the same transaction as the state that produced it, so it can't be lost or duplicated. No second system is needed for the prototype. |
| Ordering and deduplication | Per-interview `seq` plus unique `eventId`; gaps buffered with a 60 s timeout | Vendors retry and reorder; the reducer only ever sees a clean, ordered stream. |
| Time | Event `occurredAt` drives policies; a virtual clock drives the simulator | Deterministic replays and tests. |

**Azure mapping** (the job description's environment):

| This prototype | Azure equivalent |
| --- | --- |
| Jobs and leases | Durable Functions orchestrations (timers, retries) |
| Ingest | Service Bus with duplicate detection and sessions keyed by `interviewId`, for ordered per-interview processing |
| Database | Cosmos DB for MongoDB vCore, with `tenantId` as the shard key |
| API | App Service or Container Apps |
| Secrets | Key Vault, accessed with managed identity |

## Tenant isolation

- **Where the tenant comes from:** the signed token, checked against the user or candidate record in the database. A client header can never set it.
- **Every query** on tenant data includes `tenantId`.
- **Every reference** (job description, candidate, interview, Inbox item) is checked inside the same tenant.
- **Other tenants' data returns 404**, so its existence isn't revealed.
- **Database-level enforcement:** MongoDB has no row-level security, so this is enforced in code and proven by tests: A9, scenario 30, and the API tests.
