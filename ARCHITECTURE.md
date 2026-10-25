# Architecture — how Resilient Interview Swarm is built

## The parts

```mermaid
flowchart LR
  subgraph Clients
    CR[Candidate room<br/>React, camera, voice/text]
    RW[Company screens<br/>React]
    SIM[Simulator<br/>28 test stories]
  end
  subgraph API["Backend API (Fastify)"]
    ING[POST /events<br/>save first]
    Q[Read screens: interviews, reports,<br/>inbox, costs, reliability]
    DEC[POST /inbox/:id/decision<br/>exactly once]
    AI[/candidate/turn, /transcribe/]
  end
  subgraph Worker["Worker (same or separate process)"]
    APPLY[apply_events<br/>rules, in order]
    TIMERS[timers: pause, expiry,<br/>heartbeat check, reminders, outage]
    EVAL[evaluate<br/>rules → remove tricks → AI → check → total]
  end
  DB[(MongoDB Atlas)]
  LLM[Groq AI<br/>gpt-oss-20b / 120b / whisper]

  CR --> ING
  SIM --> ING
  RW --> Q
  RW --> DEC
  CR --> AI --> LLM
  ING -- "one transaction: event + answer + job" --> DB
  DB -- "take a job (with a time lock)" --> APPLY
  APPLY -- "one transaction: new state + charge, inbox, jobs" --> DB
  TIMERS --> DB
  EVAL --> LLM
  EVAL -- "one transaction: scores + report + inbox item" --> DB
  DEC -- "one transaction: decision + record" --> DB
```

In simple words:

- **Save first, work later.** When the candidate's browser sends an answer, the API saves the answer and a "to do" job in **one database transaction**, then replies "saved". From that moment the answer cannot be lost, even if the server crashes.
- **One set of rules.** `backend/src/domain/reducer.ts` decides what happens next (pause, interruption, next question, finished…). It only looks at the interview and the event, and never at the clock or the network. So the same events always give the same result.
- **A job list in the database** (`jobs` collection):
  - every job has a fixed name (for example `evaluate:<interviewId>`), so the same job can't be added twice;
  - a worker takes a job with a time lock. If the worker crashes, the lock runs out and another worker takes the job;
  - a failed job is tried again later, up to 6 times.
- **Things happen only once.** Charges, Inbox items, emails and reminders each have a unique key in the database. A second copy is simply refused by the database.
- **The AI is only called from the server.** The API key never goes to the browser, and the AI's answer is checked before it is saved.

## Interview states

```mermaid
stateDiagram-v2
  [*] --> scheduled
  scheduled --> in_progress: candidate starts
  scheduled --> expired: deadline passed, never started
  in_progress --> paused: internet drop
  paused --> in_progress: back within 30 s (same question)
  paused --> interrupted: not back within 30 s
  in_progress --> interrupted: laptop off, tab closed (no heartbeat 2 min),<br/>AI silent 20 s, platform problem
  interrupted --> in_progress: candidate comes back (up to 3 times)
  interrupted --> interrupted: 4th time → waits for a person (Inbox)
  in_progress --> completed: last question answered<br/>→ charged once, scored, Inbox item
  in_progress --> withdrawn: candidate stops<br/>→ Inbox item, not charged
  interrupted --> expired: deadline or 48 h passed<br/>→ Inbox item, not charged
  expired --> interrupted: person gives more time
  completed --> decided: PERSON decides
  withdrawn --> decided: PERSON decides
  expired --> decided: PERSON decides
  interrupted --> decided: PERSON decides (too many drops)
```

**Each question** goes `not_asked → asked → partially_answered → answered`. If the internet dropped while the question was being read out, it is marked `unheard` and asked again. An answered question is never asked again and never overwritten.

## What happens to one answer

```mermaid
sequenceDiagram
  participant C as Candidate browser
  participant O as Browser outbox
  participant A as API
  participant M as MongoDB
  participant W as Worker
  participant L as Groq AI
  C->>O: answer pieces (numbered 1, 2, 3…)
  O->>A: send (try again until the server says "saved")
  A->>M: one transaction: event + answer + job (a repeat is ignored)
  A-->>O: "saved" → screen shows "Saved to server"
  W->>M: take the job
  W->>W: apply the rules, in number order
  W->>M: one transaction: new interview state + charge / evaluate job / Inbox item
  W->>M: take the evaluate job
  W->>W: check for "I don't know" etc. → remove tricks → look in the cache
  W->>L: score the cleaned answer (same settings every time)
  L-->>W: score + proof sentence → checked word for word
  W->>M: one transaction: scores + report + Inbox item
```

## Why MongoDB and why this design

| Need | What we use | Why |
| --- | --- | --- |
| Data that survives restarts | MongoDB Atlas with transactions | Free tier. A state change and its side effects are saved together or not at all. |
| Do things exactly once | Unique indexes on keys | The database refuses the second copy, even during crashes. |
| A job queue | A `jobs` collection in the same database | A job is saved in the same transaction as the change that made it, so it can't be lost or doubled. No extra system needed. |
| Order and repeats | A number (`seq`) per interview + a unique event id | Events that arrive twice or in the wrong order are fixed before the rules see them. A missing number is waited for up to 60 s. |
| Time | The time written on each event | Replays and tests always give the same result. |

**On Microsoft Azure** the same design would use: Durable Functions for jobs and timers, Service Bus for incoming events, Cosmos DB for MongoDB as the database, App Service for the API, and Key Vault for secrets.

## Companies can't see each other

- The company comes from the signed login token, checked against the database. The browser can't choose it.
- Every database query includes the company id.
- Asking for another company's data returns "not found", so you can't even tell it exists.
- MongoDB has no built-in row security, so this is done in code and checked by tests (A9, story 30, API tests).
