# Decisions and trade-offs

## MongoDB Atlas (free tier) instead of an Azure-native or relational store

- **Why:** the budget is free-tier only. The M0 cluster is free and is a **replica set**, so multi-document transactions work. The data is naturally document-shaped (interviews, questions, answers, evaluations with evidence). The official driver is mature, and setup takes minutes.
- **Azure mapping:** this design maps to Cosmos DB for MongoDB (vCore) with `tenantId` as the partition or shard key, or to Azure-hosted Atlas. In that mapping:
  - the outbox dispatcher would become an Azure Function or Service Bus (with duplicate detection);
  - timers would move to Durable Functions;
  - the API would run on App Service or Container Apps.
- **What we give up compared with PostgreSQL:**
  - no foreign keys, so the services check references and unique indexes enforce the invariants;
  - no row-level security, so tenant isolation is enforced in application code and tested;
  - transactions have 60 s and 16 MB limits, so they must stay short.

## Transactions

- They are **required**. Startup refuses a deployment without replica-set support, and `/health/db` reports `transactionsSupported`.
- They're used only where several documents must change together: saving an answer, completion, recording a decision, recording an evaluation, and saving a generated question.
- They use snapshot read concern and majority write concern. `session.withTransaction` retries on `TransientTransactionError`; that's how two concurrent reviewers end in one success and one 409.
- **Never across network calls.** LLM calls happen before the transaction.

## Idempotency is not "distributed exactly-once"

- **HTTP retries:** an idempotency key plus unique indexes give **at-most-once effects per key**, and a replay gets the stored response.
- **Background work:** delivery is **at-least-once** (an expired lease is reclaimed). The handler is idempotent (`processed_messages` and a unique evaluation key), so the *effect* happens once. The LLM may be called more than once for the same event after a crash; we accept that cost.
- **We do not claim exactly-once across external systems.** No external side effects (payments, email) are made. A future payment processor would need its own idempotency key, which `billing_ledger.idempotencyKey` already provides.

## Adaptive questions vs. configured questions

Questions are generated from the job description and adapt to earlier answers. To keep this auditable:
- each interview stores an **interview plan** (competencies taken from the JD and a question budget);
- every generated question must name a competency in that plan, otherwise a labelled deterministic template is used (`generationStatus: fallback_template`);
- every question is **saved before the candidate can answer it**;
- the prompt version and model ID are stored with each question.

## Non-answers and injection

- **Rules before models.** Silence, filler, "I don't know" (in English, Hindi and Telugu) and low ASR confidence get `score: null` and `status: non_answer`, and are never scored as wrong. The model isn't called for them.
- **Injection.** Instruction-like sentences are detected, removed from the text sent for scoring, and recorded as `integrity` evidence with a `prompt_injection` flag. A test shows the score is identical with and without the injected sentence. The original transcript is never modified.
- **Evidence.** Every quote must appear verbatim in the answer; otherwise the output is rejected, retried once, then routed to `needs_human_review` with `score: null`. **We never invent a score.**

## Billing rule

One `interview_charge` per interview, written only on the transition to `completed`. Interruptions that are resumed don't add charges. `platform_failed` and `withdrawn` are never charged. The amount is a synthetic configuration value; no payment is processed.

## Authentication (development only)

The prototype has no identity provider, so it uses **HMAC-signed dev tokens** whose subject and tenant must match an active database record. The server refuses to start with `NODE_ENV=production`. See [SECURITY.md](SECURITY.md).

## Cuts and limitations

- **No `workflow_instances` collection.** The interview state machine and the outbox cover current needs.
- **Not built:** contact scheduling or time windows, expiry timers, an outage circuit breaker, reviewer reminders, a re-score endpoint, audio storage, or follow-up turns within a question.
- **The frontend isn't wired to this API yet.**
- **The outbox worker runs in the API process.** It's fine for one instance; with several instances, leases already prevent double claims, but throughput tuning isn't done.
- **Load testing:** none done.
