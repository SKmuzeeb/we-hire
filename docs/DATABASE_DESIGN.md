# Database design (MongoDB, database `wehire`)

- **Where it is defined:** [`backend/src/db/schema.ts`](../backend/src/db/schema.ts). It lists every collection (table), the rules each document must follow, and every index.
- **Commands** (run inside `backend/`, or use `npm run setup` from the main folder):
  - `npm run db:setup` — creates missing collections and indexes. **Never deletes anything.**
  - `npm run db:check` — checks that everything is in place.
  - There are no demo users. People create accounts on the sign-in screen (`POST /auth/register`). Tests add fake companies to their own temporary databases.
  - `npm run db:reset:DANGEROUS -- --confirm=wehire` — **deletes all data.** Only run it by hand.
- **Database name:** `wehire` (set by `MONGODB_DB_NAME`). The older databases (`exterview`, `exterview_v2`, `resilient_interview_swarm`) were deleted.

## Simple rules we follow

- **IDs** are text made by the app: `int_…` (interview), `cand_…` (candidate), `seg_<eventId>` (answer piece), `inb_<interview>_<kind>` (Inbox item).
- **Every company-owned document has `tenantId`** (the company id), and every query filters by it.
- **No endless lists inside a document.** An interview holds its 8–10 questions and their progress. Events, answers, scores, jobs and logs are separate collections.
- **Safe writes:** writes wait for most database servers to confirm. Changes that must happen together use one transaction.
- **Times** are set by the server. The time written on each event is what the rules use.

## Collections

| Collection | What it holds | Unique key (stops duplicates) |
| --- | --- | --- |
| `tenants`, `users`, `candidates`, `job_descriptions` | Companies, staff accounts (scrypt password hash, email-confirmed time, session version, failed sign-ins), candidates, jobs | company id; user id; **email (one account per email)**; company + job id |
| `auth_codes` | 6-digit codes for staff accounts: confirm email, set or reset a password. Only an HMAC is stored; single use; deleted after 7 days | code id |
| `interviews` | The interview: status, the planned questions, progress per question, counters, outcome, billing flag, the person's decision | company + interview id |
| `events` | Every event as received, never changed, plus whether it was applied | **company + event id** — so a repeat is ignored |
| `answer_segments` | Every piece of every answer, never changed. Late or unplanned answers are kept but marked "excluded" | **company + event id** |
| `evaluations` | Score per question: label, 0–5 score (empty for non-answers), proof sentence, flags, versions | **company + interview + question + versions** |
| `reports` | The overall report: skill scores, overall %, band, coverage. Always "waiting for a person" | company + interview |
| `inbox_items` | Questions for a person: what happened, allowed decisions, deadline, reminders, the decision | **company + interview + kind** — one of each kind |
| `decision_attempts` | Every decision click and the answer it got | **company + Idempotency-Key** |
| `billing_ledger` | Charges | **company + interview + type** — one charge per interview |
| `payments` | Payments recorded by the product admin | company + Idempotency-Key |
| `jobs` | The to-do list for the worker: apply events, timers, scoring, emails, reminders | **job id** (a fixed name) |
| `side_effects` | Things done once: emails, reminders, resumes | **effect key** |
| `emails` | Invite emails and their status (queued, sent, logged, failed) | email id |
| `verification_codes` | Email codes for candidates (only a scrambled copy of the code is stored) | code id |
| `llm_calls` | Cost of every AI call: model, tokens, audio seconds, USD | call id |
| `system_state` | Outage mode on or off | key |
| `audit_logs` | Who did what (ids and statuses only, never answer text) | company + log id |

There are **20 collections and 51 indexes**. `schema.ts` explains each index.

**Left out on purpose:**
- Automatic deletion of old events and logs. How long to keep data is a legal decision.
- Text search.

## Life of an interview in the database

1. A recruiter schedules an interview. The server makes 8–10 questions from the job description, saves them on the interview, sets a deadline timer, and emails the candidate a signed link.
2. The candidate's browser sends events. Each event and its answer piece are saved together with an "apply" job (**save first**).
3. The worker applies the events in number order. Each step is one transaction: the new interview state, the event status, and any charge, Inbox item or timer.
4. When the interview ends, the "evaluate" job saves the scores, the report and the Inbox item in one transaction.
5. A person decides once in the Inbox. "Extend" restarts the work once, through a job with a fixed name.
6. Nothing is deleted in normal use. Late or unplanned answers are kept and marked as excluded.
