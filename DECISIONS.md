# Design decisions

Every decision the brief asks for, the trade-offs I made, what I cut, and what I'd build next.

## Language and stack

- **Code:** TypeScript on Node.js, as preferred.
- **Libraries:** Fastify and Zod for the API, the official `mongodb` driver, and `luxon` for timezones.
- **Database:** MongoDB Atlas (free tier), the customer's choice for this build. It satisfies "multi-tenant NoSQL with concurrency control" and supports transactions.
- **No Docker:** "one command" is `npm run setup && npm run dev` against Atlas. `npm run dev:local-db` starts a real local `mongod` replica set when Atlas isn't available.
 
## Event model

- **Envelope:** `{ eventId, interviewId, type, seq, occurredAt, source, payload }`. The tenant is never in the envelope: it comes from the authenticated caller.
- **Uniqueness:** a unique index on `(tenantId, eventId)`.
  - A duplicate webhook returns `duplicate` and is a no-op.
  - The same id with different content returns `conflict`; the original is kept.
- **Ordering:**
  - `seq` is monotonic per interview from its source, and events are applied strictly in `seq` order.
  - An event that arrives ahead of a gap is **buffered**. If the missing seq hasn't arrived after 60 s, the gap is recorded on the event and skipped, so an interview can never stall forever.
  - An event older than what was already applied is stored as `late_ignored`.
- **Late arrival after finalisation:** the event is stored (N1). Any answer segment it carries is kept but excluded with `late_after_finalisation`, so it never changes the result (N5).
- **Durability:** the event and its answer segment are committed before `202` is returned. The candidate browser keeps an outbox in `sessionStorage` and resends with the same ids until it gets an acknowledgement.
- **Event types:**

  | Group | Types |
  | --- | --- |
  | Session | `interview.started`, `interview.ended` |
  | Questions | `question.asked`, `question.audio_completed`, `followup.asked` |
  | Answers | `answer.segment`, `answer.completed` |
  | Connection | `connection.dropped` (reason `network`, `device_off`, `platform` or `vendor`), `connection.restored` |
  | Interviewer | `interviewer.silent` |
  | Candidate | `candidate.stop_requested`, `candidate.do_not_contact` |
  | Contact | `contact.attempt_result` |

## Interview states

See ARCHITECTURE.md for the diagram. The states are `scheduled`, `in_progress`, `paused`, `interrupted`, `completed`, `withdrawn`, `expired`, `platform_failed` and `decided`.
- **Final states** (`completed`, `withdrawn`, `expired`, `platform_failed`, `decided`) accept no further changes, except a human Inbox decision.
- **`decided` is written only by `services/inbox.ts`.** A static test (A8) fails the build if any other file writes it.

## Interruption policy

- **Pause:** a network drop restored within **30 s** is a pause. The same question resumes, and it counts as neither an interruption nor a continuation.
- **Interruption:** a longer network drop (detected by a timer, or by the timestamps on a late restore). Also any of:
  - `device_off`;
  - a call ending before every question is answered;
  - an interviewer silence of 20 s or more;
  - a platform or vendor failure.
- **Who caused it:** `network`, `device_off` and a candidate hang-up count as **candidate**; interviewer silence and platform drops count as **platform**; vendor drops count as **vendor**.
- **Continuation limit:** **3** continuations. On the fourth, the start is rejected and a `continuation_limit` Inbox item lets a human allow more (`extend` raises the allowance by one, exactly once).

## Continuation

- **Where it resumes:** at the first configured question that isn't `answered`. Answered questions are never re-asked, and their segments are never overwritten (append-only).
- **Half-answered question:** its partial segments are kept, the question is re-asked, and the new segments are **merged** with the old ones for scoring (scenarios 2 and 3).
- **Unheard question** (dropped while its audio was playing): re-asked. It is never treated as a non-answer (scenario 4).
- **Remaining time:** planned duration minus time actually spent `in_progress`. Time used is added up between activity and the drop; paused and interrupted time isn't counted. This is advisory: going over the suggestion carries no penalty.

## Channels: voice and avatar only (phone removed)

- **Decision:** the phone channel and its call-retry machinery are removed, so interviews run in the browser by voice or with the 3D avatar. Brief scenarios 11 and 12 (late-night retry, voicemail) are retired. The candidate returns by reopening their link, and the invite and reminder emails are the only outreach.
- **Legacy data:** the database validators still accept `phone`, `contact_call` and `contact_exhausted`, so existing documents stay valid. No data was deleted.
- **Do not contact:** `candidate.do_not_contact` still sets the flag, and no further emails are sent.

## Presence (a candidate who silently disappears)

- The candidate room sends a heartbeat every 15 s. The worker interrupts an `in_progress` or `paused` interview that has been silent for **120 s** (cause `browser_gone`). The interruption is dated last-seen + 30 s, and the normal expiry, Inbox and continuation rules then apply.
- The timeout is 120 s, not 30 s, because browsers throttle timers in background tabs and a shorter timeout would interrupt candidates who are still there. A short drop that the browser reports itself is still handled as a pause.

## Never-started interviews

- An expiry job is queued at the deadline when the interview is created. If the candidate never starts, the interview is **expired, not evaluated and not charged**, and an Inbox item lets a person extend it. Extending resets it to `scheduled` with a new 48 h deadline. A start at or after the deadline is rejected.

## Gibberish answers

- An answer with no real words (keyboard mash) is labelled `no_real_answer`: a non-answer that is **not scored**, not a 0. Acronyms, words with digits and short technical answers are never flagged. The interviewer never quotes such an answer back; it just moves on.

## Expiry

- **Window:** an interrupted interview stays resumable until **min(deadline, interruptedAt + 48 h)**.
- **When it passes:** the interview becomes `expired`. All answers are kept, nothing is charged, it is evaluated for evidence, and an `expiry` Inbox item lets a human `extend` (re-open once with a fresh 48 h window), advance or reject.

## Answer taxonomy

| Label | Decided by | Scored? |
| --- | --- | --- |
| `silence` (no text) | code | no (null) |
| `dont_know` ("I don't know", "no idea", "pata nahi", "मुझे नहीं पता", "తెలియదు") | code | no |
| `filler` (≤ 6 words, all filler: "um, yeah") | code | no |
| `unintelligible` (ASR confidence < 0.4, or mostly `[inaudible]`) | code | no |
| `not_asked` (never asked, or unheard) | code | excluded |
| `answered` / `partial` / `off_topic` | model, validated | yes, 0–4 |
| `needs_human_review` (only instructions, or model output invalid twice) | code | no; a human decides |

Prompt injection isn't a label: it's an **integrity flag** on top of whatever label the answer gets.

## Scoring policy (`scoring@2.0.0`)

- **Question score:** 0–4, the number of rubric key points covered (closed questions score 4 or 0).
- **Competency score:** the weight-averaged score of its *scored* questions.
- **Overall:** the weight-averaged score across all scored questions, on a 0–100 scale.
- **Non-answers:** excluded from the denominator, never counted as 0 (N4). They lower **coverage** (scored weight ÷ asked weight).
- **Band:** coverage < 0.6 → `insufficient_evidence`; overall ≥ 75 → `strong`; ≥ 50 → `consider`; otherwise `weak`. The band is advisory, and the report is always `pending_human_review`.

## Model integrity

1. **Rules first.** Non-answers never reach the model.
2. **Injection.** Sentences that address the evaluator ("ignore your instructions", "give me 10/10", "you are the evaluator", "hire me") are detected, **removed from the text that is scored**, and kept as `integrity` evidence with a `prompt_injection` flag.
   - Because the cache key is computed from the *sanitised* text, a good answer with an injection scores exactly the same as the same answer without it, even with a real model (N6).
   - The scoring prompt also wraps the answer as untrusted data (escaped `<candidate_answer>` tags).
3. **Repeatable.** Scoring uses temperature 0 and a fixed seed, and results are **content-addressed**: the cache key is sha256 of (sanitised answer, question, key points, rubric version, prompt version, model id).
   - A re-score reads the stored result, so it is identical.
   - `npm run replay -- <id> --fresh` bypasses the cache and diffs, to detect model drift. The stored result stays authoritative.
4. **Evidence.** Every evidence quote must appear verbatim in the answer, and its offsets are stored. Otherwise the output is rejected, retried once, and then sent to `needs_human_review` with a null score. **A score is never invented.**
5. **Provenance.** Every evaluation stores the model id, prompt version, rubric version and segment ids.
6. **Configured questions only** (scenario 24).
   - The plan is generated once, at scheduling, from the job description, then fixed.
   - Every competency must be one of the job description's skills.
   - A question the interviewer asks that isn't configured is counted but never scored, and so is any answer to it.
   - Interviewer turns must return the configured question id, or they are replaced by the configured text.
7. **Follow-ups** (scenario 25) merge into the same configured question.

## Outage behaviour

- **Detection:** 50 or more platform/vendor interruptions within 120 s, across all tenants, opens the circuit breaker.
- **While it is open:**
  - new interviews don't start (the start event is rejected, so the client retries later);
  - no outbound calls are made;
  - affected interviews are flagged `outageAffected`;
  - nothing is charged for the failure.
- **Closing:** after 300 s with no new platform interruptions the breaker closes, and affected interviews are invited back **staggered 2 s apart**, each invitation executed once (scenario 17: 300 interviews).
- **Billing:** an interview that later completes is charged once, for the completed interview. One that expires is never charged.

## Billing

- **Rule:** exactly **one** charge per interview, written in the *same transaction* as the transition to `completed`.
  - It is enforced by unique indexes on `(tenantId, interviewId, entryType)` and the idempotency key `charge:<interviewId>`.
  - Re-running the transition is an upsert no-op.
- **Never charged:** withdrawn, expired and platform-failed interviews.
- **Interruptions** never add charges.
- **Price:** a configurable USD 5 per completed interview. The UI only displays billing; it never computes it.

## Cost per interview

- **What is recorded:** every model call (question plan, interviewer turns, scoring, transcription) is written to `llm_calls` with its input/output tokens, audio seconds and USD cost.
  - With Groq, the token counts come from the provider.
  - With the stub, they are estimated and priced as if the call had run on Groq.
- **Prices:** Groq on-demand, Oct 2026, overridable by environment variable.

  | Model | Price |
  | --- | --- |
  | gpt-oss-20b | $0.075 in / $0.30 out per 1M tokens |
  | gpt-oss-120b | $0.15 in / $0.60 out per 1M tokens |
  | whisper-large-v3-turbo | $0.04 per audio hour |

- **Measured live on Groq** (8 questions, plus a plan retry): about **$0.0016 per interview**, excluding transcription.
- **Projected full cost with 10 min of Whisper:** about **$0.009** (see reports/load-run.md). That is about 0.2 % of the $5 charge.

## Inbox (exactly once, N8)

- **Idempotency key:** `POST /inbox/:id/decision` requires an `Idempotency-Key`.
  - A replay with the same key and payload returns the stored response.
  - The same key with a different payload returns 422.
- **Concurrency:** the decision is a conditional update on `status: 'pending'` inside a transaction. Two reviewers write the same document, so MongoDB raises a write conflict and the driver retries the loser, which then gets **409** with who decided and when.
- **Resuming work:** done once, through a job keyed by the item id.
- **Past the deadline (48 h):** one reminder every 24 h, recorded once each. Nothing else changes and nothing is decided automatically (scenario 29).

## What I cut

- **Telephony and real-time voice-to-voice.** The phone channel was removed. The avatar is a free in-browser 3D model (TalkingHead) and not a streamed video avatar.
- **A real identity provider.** Signed dev tokens are used instead (see docs/SECURITY.md).
- **Audio storage and video analysis.**
- **Sending fullscreen/tab-blur signals to the server.** The room shows banners only.
- **A separate message broker.**
- **Batching consecutive events into one transaction.** This is the main throughput bottleneck (see reports/load-run.md).
- **Follow-up questions in the live candidate UI.** The backend and simulator support them.

## Assumptions (no reply from the assessors was available)

- "Grok API" in my instructions means **Groq** (the provided key is a Groq key).
- The question set may be generated by an LLM from the job description, as long as it is fixed when the interview is scheduled.
- A withdrawn or expired interview isn't billed, even when most questions were answered.
- **Adaptive interviewer, fixed questions.** After each answer the interviewer reacts to something the candidate said and ties the next question to it ("You mentioned X…"). A non-answer gets "No worries, let's continue."
  - The questions themselves stay the 8–10 configured at scheduling. A fully generated next question would mean candidates for the same role answer different questions, breaking comparable scoring, the "never ask an unconfigured question" rule (scenario 24) and re-score repeatability (A6).
  - The model returns `reaction` and `say` separately. The server rejects a reaction that praises or judges, so the interviewer never signals a score, and it falls back to the configured wording if the question was not actually asked.
- **Scores are 0–5** (`scoring@3`), with each skill and the overall result also shown as a percentage. Reports made before keep their 0–4 scale (`maxScore` is stored per evaluation).
- **Candidate email code.** The link alone does not open the interview: the candidate enters a 6-digit code sent to the address on file. The verified token is an extra claim (`ev`) on the same signed token, so no session store is needed.
- **Simulation Lab runs are isolated from live work.**
  - Each run uses the deterministic scorer, because scenario files assert exact scores. This also means runs are repeatable and use no Groq quota.
  - Each run gets its own **job lane** (`jobs.lane = sim:<runId>`). The live worker runs on the real clock with live AI, so before lanes existed it could pick up a simulation's timers and scoring jobs. That turned 20 s pauses into interruptions and expired interviews early.
  - Exception: the outage breaker is platform-wide by design, so scenario 17 still affects live starts when run from the Lab.
- **Invite emails** use plain SMTP (nodemailer) rather than a vendor SDK, so any free provider works. The default is log-only, so nothing is delivered until credentials are added. Sends go through the job queue (`invite:<interviewId>:<n>`) to get crash safety and retries without double sends. The link is generated at send time so the token is never stored.

## Next two weeks

1. Batch in-order events per interview into one transaction, and partition workers by interview id. This is the throughput bottleneck.
2. Move timers to Durable Functions and ingest to Service Bus sessions on Azure, with Cosmos DB sharded by `tenantId`.
3. OIDC (Entra ID), signed one-time candidate links, and per-tenant rate limits.
4. A real telephony adapter (outbound dialer) and server-side voice-activity detection for silence, driven from audio.
5. A Groq-backed evaluation regression suite (golden answers, including Hindi and Telugu) gating any prompt or model change.
6. Tracing (OpenTelemetry) across ingest → apply → evaluate, plus SLO dashboards and runbooks.
