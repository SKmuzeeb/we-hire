# API documentation — VivaXAI

This page lists every API call, module by module.

- **Part 1 — Frontend:** which screen calls which API, and why.
- **Part 2 — Backend:** what each API does, who may call it, and **exactly which database queries it runs**.

---

## Before you start

**Address:** the backend runs at `http://127.0.0.1:8080`. All paths below start there, for example `GET http://127.0.0.1:8080/me`.

**The sign-in ticket (token).** Almost every call must send the header:

```
Authorization: Bearer <ticket>
```

- **Staff** (admin, recruiter, reviewer, product admin) get their ticket by signing in with email and password (`POST /auth/login`), or after entering an emailed code (`POST /auth/verify-email`, `POST /auth/reset-password`).
- On Vercel every path below starts with `/api` (for example `/api/auth/login`). Locally the backend has no prefix.
- **Candidates** get theirs inside the interview link (`/interview/<id>#token=<ticket>`). A candidate ticket works for **one interview only**.
- The server checks the ticket on every call (`authenticate` in `backend/src/auth/auth.ts`). No ticket, or a bad one → **401**.

**Roles.** Each API says who may call it. Anyone else gets **403**.

| Role | Who |
| --- | --- |
| `admin` | Company admin (everything for their company) |
| `recruiter` | Job descriptions, scheduling interviews |
| `reviewer` | Reports and Inbox decisions |
| `platform_admin` | Product admin (all companies, numbers only) |
| candidate | The person taking the interview (candidate ticket) |

**One company never sees another.** Every database query below includes `tenantId` (the company id from the ticket). Data from another company comes back as **404 (not found)**.

**Errors** look like this (`application/problem+json`):

```json
{ "type": "https://vivaxai.dev/problems/not_found", "title": "Interview not found", "status": 404, "code": "not_found", "correlationId": "…" }
```

| Code | Meaning |
| --- | --- |
| 400 | The input is wrong (unknown field, bad value) |
| 401 | Not signed in, or the ticket is bad or expired |
| 403 | Signed in, but your role may not do this |
| 404 | Not found (or it belongs to another company) |
| 409 | Conflict, for example the Inbox item was already decided |
| 503 | The database is not reachable. Nothing was saved, so try again |

**Words used below:**
- **Collection** = a table in MongoDB (for example `interviews`).
- **find / findOne** = read rows. **insertOne** = add a row. **updateOne** = change a row.
- **aggregate** = count or add up rows inside the database.
- **Transaction** = several writes that all happen together, or none of them.

---

# Part 1 — Frontend (which screen calls what)

All calls go through `frontend/src/api/client.ts` (the `request` function adds the ticket).

## 1. Login module

**Screens:** `features/auth/LoginPage.tsx`, `app/providers/AuthContext.tsx`, `components/layout/AppShell.tsx`

| When | API | Why |
| --- | --- | --- |
| You click "Sign in" | `POST /auth/login` | Email + password → ticket. If the email is not confirmed yet → 403 `email_not_verified` and the screen moves to the code step |
| You click "Create account" | `POST /auth/register` | New company + you as its admin; a code is emailed |
| You enter the code | `POST /auth/verify-email` | Confirms the email and signs you in |
| "Send a new code" | `POST /auth/resend-verification` or `POST /auth/forgot-password` | Email a new code |
| "Forgot password?" → new password | `POST /auth/forgot-password`, then `POST /auth/reset-password` | Reset with the emailed code; signs out other devices |
| Right after sign-in, and on every page refresh | `GET /me` | Find out who is signed in (name, role, company) |
| You click "Sign out" | — (no API) | The ticket is deleted from the browser |

## 1b. Team module

**Screen:** `features/team/TeamPage.tsx`

| When | API | Why |
| --- | --- | --- |
| Page opens | `GET /team` | List the company's staff |
| Admin clicks "Send invite" | `POST /team` | Create the account; the person gets an email with a code to set a password |
| "Resend" | `POST /team/:id/resend-invite` | Email a new invite code |
| Change role / "Turn off access" | `PATCH /team/:id` | Update role or status |

## 2. Overview module

**Screen:** `features/dashboard/OverviewPage.tsx`, plus the menu (`Sidebar.tsx`, `Topbar.tsx`)

| When | API | Why |
| --- | --- | --- |
| Overview page opens | `GET /dashboard` | Interviews by status, pending Inbox count, the last 14 days chart, recent interviews and events |
| Every page (menu badge) | `GET /inbox?status=pending` | Show how many Inbox items wait for a person |

## 3. Job Descriptions module

**Screen:** `features/job-descriptions/JobDescriptionsPage.tsx`

| When | API | Why |
| --- | --- | --- |
| Page opens | `GET /job-descriptions` | List the saved jobs |
| You click "Create" | `POST /job-descriptions` | Save a new job and its skills |

## 4. AI Interview Room module (scheduling)

**Screens:** `features/interview-room/InterviewRoomPage.tsx`, `features/interviews/InviteEmails.tsx`

| When | API | Why |
| --- | --- | --- |
| Page opens | `GET /job-descriptions` | Fill the "Job description" dropdown |
| You click "Schedule & email invite" | `POST /interviews` | The AI makes the questions, the interview is saved, and the invite email is queued |
| After scheduling | `GET /interviews/:id/emails` | Show whether the invite email was sent |
| You click "Send invite email" | `POST /interviews/:id/invite` | Send the invite again |

## 5. Interviews module

**Screens:** `features/interviews/InterviewsPage.tsx`, `features/interviews/InterviewDetailPage.tsx`

| When | API | Why |
| --- | --- | --- |
| List page opens, or you search, filter or change page | `GET /interviews?status=&q=&page=&pageSize=10` | One page of interviews (10 per page) |
| You open one interview | `GET /interviews/:id` | Everything about it: questions, progress, answers, events, Inbox, report, emails, cost |
| You click "Copy candidate link" | `POST /interviews/:id/candidate-link` | Make a fresh link for the candidate |
| Admin clicks "Mark platform failure" | `POST /interviews/:id/platform-failure` | Close it as our fault (never charged) |

## 6. Candidate interview module (the candidate's side)

**Screens:** `features/candidate-interview/` (`CandidateInterviewRoute.tsx`, `VerifyEmailScreen.tsx`, `preflight/PreflightScreen.tsx`, `room/…`)

| When | API | Why |
| --- | --- | --- |
| The candidate opens the link | `GET /candidate/session` | Load the interview, or show "expired", "waiting for review" or "closed" |
| They click "Send code" | `POST /candidate/verify/start` | Email a 6-digit code |
| They type the code | `POST /candidate/verify/confirm` | Check the code and get a "verified" ticket |
| Device check | `GET /health/db`, `GET /health/llm` | Is the server and AI working? |
| Before each question | `POST /candidate/turn` | The AI words the question and reacts briefly to the last answer |
| **Every action** (start, question asked, each answer piece, answer done, internet drop, stop) | `POST /events` | Save it on the server. Retried until the server says "saved" |
| Every 15 seconds | `POST /candidate/heartbeat` | "I'm still here". If it says "not live" twice, the room closes |
| Only with Whisper speech | `POST /candidate/transcribe` | Turn recorded audio into text on the server |

## 7. Evaluation Reports module

**Screens:** `features/evaluation/ReportsPage.tsx`, `features/evaluation/ReportDetailPage.tsx`

| When | API | Why |
| --- | --- | --- |
| List page opens | `GET /reports` | All reports |
| You open one report | `GET /reports/:id` | Scores per question, proof sentences, overall % |
| You click "Re-score" | `POST /reports/:id/rescore?mode=cached` or `mode=replay` | Check the score is the same every time |

## 8. Review Inbox module

**Screen:** `features/inbox/InboxPage.tsx`

| When | API | Why |
| --- | --- | --- |
| Page opens, or you switch tabs | `GET /inbox?status=pending` (or `resolved`, or all) | List the items |
| You click an item | `GET /inbox/:id` | The item and its decision history |
| You click "Record decision" | `POST /inbox/:id/decision` (+ `Idempotency-Key` header) | Save the decision exactly once |

## 9. Costs module

**Screen:** `features/costs/CostsPage.tsx`

| When | API | Why |
| --- | --- | --- |
| Page opens | `GET /costs` | AI cost by purpose and model, charges, the most expensive interviews |

## 10. Product admin module

**Screens:** `features/platform/PlatformOverviewPage.tsx`, `features/platform/PlatformCompanyPage.tsx`

| When | API | Why |
| --- | --- | --- |
| Companies page opens | `GET /platform/overview` | Every company: interviews, AI cost, billed, paid, owed |
| You open one company | `GET /platform/companies/:id/interviews?page=&status=` | That company's interviews (10 per page) and payments |
| You click "Record payment" | `POST /platform/companies/:id/payments` (+ `Idempotency-Key`) | Save a payment once |

## 11. Reliability Center module

**Screen:** `features/reliability/ReliabilityPage.tsx`

| When | API | Why |
| --- | --- | --- |
| Page opens, or you filter | `GET /reliability/events?interviewId=&type=&status=&limit=200` | The latest saved events |
| Page opens (admin and reviewer) | `GET /reliability/jobs` | The job queue, things done once, and outage on/off |
| Page opens (admin) | `GET /admin/invariants` | Checks: nothing lost, nothing charged twice |

## 12. Simulation Lab module

**Screen:** `features/simulation/SimulationLabPage.tsx`

| When | API | Why |
| --- | --- | --- |
| Page opens | `GET /simulations` | The 28 test stories |
| Admin clicks "Run scenario" | `POST /simulations/:number/run` | Run one story against the real backend (it writes to the database) |

## 13. Settings module

**Screen:** `features/settings/SettingsPage.tsx`

| When | API | Why |
| --- | --- | --- |
| Page opens | `GET /health/db`, `GET /health/llm` | Show database and AI status |
| "Change password" | `POST /auth/change-password` | New password; you get a fresh ticket, other devices are signed out |
| "Sign out on all devices" | `POST /auth/logout-everywhere` | Every ticket for your account stops working |

---

# Part 2 — Backend (what each API does and its database queries)

Routes live in `backend/src/api/server.ts` (health, sign-up and sign-in) and `backend/src/api/routes.ts` (everything else). The real work is in `backend/src/services/`.

For each API: **who** may call it, **what** it does, **input**, **output**, and **database** (the exact queries).

## 1. Login module

All sign-up and sign-in rules live in `services/accounts.ts`. These routes need no ticket and are limited to 30 calls per 10 minutes per IP address.

### `POST /auth/register`
- **What:** creates a company and its first admin. An email in `PLATFORM_ADMIN_EMAILS` becomes the product admin instead (no company).
- **Input:** `{ name, email, password, companyName }`. Password: 10–128 characters with a letter and a digit.
- **Output (201):** `{ status: 'verification_required', sentTo }` (`devCode` too, only in email log mode). Email already used → 409.
- **Database:** `users.findOne({ emailNormalized })`; then in one transaction `tenants.insertOne` and `users.insertOne` (password as an scrypt hash); then `auth_codes.insertOne` (HMAC of the code) and an `audit_logs` row.

### `POST /auth/verify-email`
- **Input:** `{ email, code }` → **Output:** `{ token, expiresInS }` (signed in).
- **Database:** `users.findOne({ emailNormalized })`; `auth_codes.findOne({ userId, purpose: 'verify_email', usedAt: null })` newest first; wrong code → `$inc attempts`; right code → `updateOne usedAt`; `users.updateOne` sets `emailVerifiedAt`.

### `POST /auth/login`
- **Input:** `{ email, password }` → **Output:** `{ token, expiresInS }` (12 hours).
- **Errors:** wrong email or password → 401 (same message); locked → 429 `account_locked`; not confirmed → 403 `email_not_verified` (a new code is sent); disabled → 403.
- **Database:** `users.findOne({ emailNormalized })`; on a wrong password `users.updateOne` (`failedLogins`, `lockedUntil` after 5); on success `tenants.findOne` (must be active) and `users.updateOne` (`lastLoginAt`, reset counters).

### `POST /auth/resend-verification`, `POST /auth/forgot-password`
- **Input:** `{ email }` → **Output:** `{ status: 'sent', sentTo }` — the same answer whether or not the account exists.
- **Database:** `users.findOne`; if it exists, `auth_codes.find` (limits: 1 per 30 s, 5 per hour) and `auth_codes.insertOne`.

### `POST /auth/reset-password`
- **Input:** `{ email, code, password }` → **Output:** `{ token, expiresInS }`.
- **Database:** checks the `set_password` code as above; `users.updateOne` sets the new hash, confirms the email and bumps `tokenVersion` (older tickets stop working).

### `POST /auth/change-password` (signed in), `POST /auth/logout-everywhere` (signed in)
- Change: `{ currentPassword, newPassword }` → new `{ token }`. Both bump `users.tokenVersion`.

### Team: `GET /team`, `POST /team`, `POST /team/:id/resend-invite`, `PATCH /team/:id`
- **Who:** any staff may list; only **admin** may invite or change.
- **Database:** `users.find({ tenantId })` (never returns the password hash); invite = `users.insertOne` with no password + `auth_codes.insertOne` (valid 3 days); change = `users.updateOne({ tenantId, userId })`. You cannot change yourself, and the last active admin cannot be removed. Turning access off bumps `tokenVersion`.

### Ticket check (runs before every API below)
- **Code:** the `preHandler` hook in `api/server.ts` → `authenticate` in `auth/auth.ts`
- **Database (every request):**
  1. `tenants.findOne({ tenantId: <from ticket>, status: 'active' })`
  2. Staff: `users.findOne({ userId })`. It must be active, in the same company, and its `tokenVersion` must match the ticket's. The role is read from here.
     Candidate: `interviews.findOne({ tenantId, interviewId, candidateId })`. The ticket must match that interview.
  3. Candidate, when email codes are on, and not yet verified: `candidates.findOne` (for the masked email) and `interviews.findOne` (deadline). Only `/candidate/verify/*` is allowed until the code is entered.

### `GET /me`
- **Who:** anyone signed in.
- **What:** "who am I?"
- **Code:** `api/routes.ts`
- **Output:** `{ kind, userId, tenantId, role, displayName, email, tenantName }`
- **Database (run at the same time):** `users.findOne({ userId })` and `tenants.findOne({ tenantId })`.

## 2. Overview module

### `GET /dashboard`
- **Who:** admin, recruiter, reviewer.
- **Code:** `services/dashboard.ts`
- **Output:** counts per status, pending Inbox, queued evaluations, a 14-day chart, the 6 latest interviews, the 8 latest events, and job queue status.
- **Database (run at the same time, all filtered by `tenantId`):**
  1. `interviews.aggregate`: group by `status` and count.
  2. `inbox_items.countDocuments({ status: 'pending' })`
  3. `interviews.countDocuments({ evaluationStatus: 'queued' })`
  4. `interviews.aggregate`: completed and interrupted per day for the last 14 days (`finalisedAt` / `interruptedAt`, grouped by date).
  5. `interviews.find`, sorted by `updatedAt` (newest first), limit 6.
  6. `events.find`, sorted by `receivedAt` (newest first), limit 8.
  7. `jobs.countDocuments({ status: pending or processing })` and `jobs.countDocuments({ status: 'failed' })`
  8. `system_state`: is outage mode on?

## 3. Job Descriptions module

### `GET /job-descriptions`
- **Who:** admin, recruiter, reviewer. **Code:** `services/catalog.ts`
- **Database:** `job_descriptions.find({ tenantId })`, newest first, limit 200.

### `POST /job-descriptions`
- **Who:** admin, recruiter.
- **Input:** `{ title, description, requiredSkills: [..], seniority }`
- **Database:** `job_descriptions.insertOne(...)`, plus `audit_logs.insertOne` ("who created it").

### `GET /job-descriptions/:id`
- **Who:** admin, recruiter, reviewer.
- **Database:** `job_descriptions.findOne({ tenantId, jobDescriptionId })`.

## 4. AI Interview Room module (scheduling)

### `POST /interviews`
- **Who:** admin, recruiter.
- **What:** schedules an interview: makes the questions with AI, saves everything, sets the deadline timer, and (optionally) queues the invite email.
- **Code:** `createInterview` in `services/interviews.ts`, then `queueInvite` in `services/invites.ts`
- **Input:** `{ candidate: { name, email }, jobDescriptionId, channel: 'voice' | 'avatar', timezone, plannedDurationMin, deadlineHours, questionCount, sendInvite }`
- **Output:** `{ interview, candidateLink, invite, emailProvider }`
- **Database, in order:**
  1. `job_descriptions.findOne({ tenantId, jobDescriptionId })`. Not found → 404.
  2. `candidates.findOne({ tenantId, emailNormalized })`. If missing: `candidates.insertOne(...)`. The same email is reused, not duplicated.
  3. **AI call** (Groq or the stub) to make 8–10 questions, then `llm_calls.insertOne` (cost record).
  4. **Transaction:** `interviews.insertOne(...)` (questions, progress, deadline) **and** `jobs.insertOne` for the job `expiry:<id>:not_started` at the deadline.
  5. `audit_logs.insertOne` ("interview.scheduled").
  6. If `sendInvite`: `emails.countDocuments`, then `emails.updateOne(..., upsert)` (create the email row once), then `jobs.insertOne` for the job `invite:<id>:1`. The worker sends the email later.

### `POST /interviews/:id/invite`
- **Who:** admin, recruiter. **What:** sends the invite again (at most 5).
- **Database:** `interviews.findOne`, `candidates.findOne`, `emails.countDocuments({ kind: 'candidate_invite' })`, `emails.updateOne(upsert)`, `jobs.insertOne` (`send_email`; skipped if the candidate asked not to be contacted), `audit_logs.insertOne`.

### `GET /interviews/:id/emails`
- **Who:** admin, recruiter, reviewer.
- **Database:** `emails.find({ tenantId, interviewId })`, newest first.

## 5. Interviews module

### `GET /interviews`
- **Who:** admin, recruiter, reviewer. **Code:** `listInterviews` in `services/interviews.ts`
- **Input (query):** `status`, `q` (search), `page`, `pageSize` (the website sends 10).
- **Output:** `{ items, total, page, pageSize }`
- **Database:**
  1. If searching: `candidates.find({ tenantId, name: matches q })`, limit 200, to find candidate ids by name.
  2. The filter is `{ tenantId, status?, $or: [interviewId matches, title matches, candidateId in those ids] }`.
  3. At the same time: `interviews.countDocuments(filter)` (for the total) and `interviews.find(filter)`, newest `updatedAt` first, `skip((page-1)*pageSize)`, `limit(pageSize)`, without the questions.
  4. `candidates.find({ candidateId in this page })` to add the candidate names.

### `GET /interviews/:id`
- **Who:** admin, recruiter, reviewer. **Code:** `interviewDetail`
- **Database:** `interviews.findOne({ tenantId, interviewId })`, then, at the same time:
  - `candidates.findOne` (name, email, do-not-contact)
  - `answer_segments.find`, by `seq`
  - `events.find`, by `seq`, limit 500 (without the payload)
  - `billing_ledger.findOne` (the charge)
  - `inbox_items.find`
  - `reports.findOne` (band, overall, coverage)
  - `emails.find`
  - `evaluations.find` (scores)
  - `llm_calls.find` (cost)

### `POST /interviews/:id/candidate-link`
- **Who:** admin, recruiter.
- **Database:** `interviews.findOne`. The link is a new signed ticket, so nothing is written.

### `POST /interviews/:id/platform-failure`
- **Who:** admin. **Input:** `{ reason }`
- **Database:** `interviews.findOneAndUpdate({ tenantId, interviewId, status in [scheduled, in_progress, paused, interrupted] })` sets `status: 'platform_failed'` and `billable: false`. Already finished → 409. Then `audit_logs.insertOne`.

### `GET /interviews/:id/cost` *(not used by the website)*
- **Who:** admin, recruiter, reviewer.
- **Database:** `interviews.findOne`, then `llm_calls.find({ tenantId, interviewId })`, added up by purpose and model.

## 6. Candidate interview module

All `/candidate/*` APIs need a **candidate ticket**. Only `/candidate/verify/*` works before the email code is entered.

### `GET /candidate/session`
- **What:** everything the candidate's screen needs to start or continue.
- **Code:** `candidateSession` in `services/interviews.ts`
- **Output:** `{ interviewId, title, channel, status, deadlineAt, remainingS, lastSeq, questions, progress, currentQuestionId, drafts, finalised, linkExpired, awaitingReview }`
  - `lastSeq`: the last event number, so the browser continues numbering from there.
  - `drafts`: half-finished answers, shown again after a reconnect.
  - `linkExpired`: the deadline passed, so the screen shows "This interview link has expired".
  - `awaitingReview`: more than 3 drops, so the screen shows "waiting for review".
- **Database:**
  1. `interviews.findOne({ tenantId, interviewId })`
  2. At the same time: `events.find({ tenantId, interviewId })`, highest `seq` first, limit 1 (the last number), and `answer_segments.find({ tenantId, interviewId, excludedReason: null })` by `seq` (to build the drafts).

### `POST /candidate/verify/start`
- **What:** emails a 6-digit code.
- **Code:** `startVerification` in `services/verification.ts`
- **Database:**
  1. `interviews.findOne` and `candidates.findOne`.
  2. `verification_codes.find({ tenantId, interviewId, createdAt in the last hour })`. At most 5 per hour, and 30 s between sends.
  3. `verification_codes.insertOne({ codeHash, expiresAt: +10 min, attempts: 0 })`. Only a scrambled copy (HMAC) of the code is stored.
  4. Sends the email, then `audit_logs.insertOne`.

### `POST /candidate/verify/confirm`
- **Input:** `{ "code": "123456" }`
- **Output:** `{ token }`, a new ticket marked "email verified".
- **Database:**
  1. `verification_codes.findOne({ tenantId, interviewId, usedAt: null })`, the newest one.
  2. Wrong code: `verification_codes.updateOne($inc attempts)`. After 5 tries the code is dead.
  3. Right code: `verification_codes.updateOne({ codeId, usedAt: null } → usedAt: now)`, so it can only be used once.
  4. `interviews.findOne` (the deadline sets how long the new ticket lasts), then `audit_logs.insertOne`.

### `POST /candidate/turn`
- **What:** the AI interviewer's next words: a short reaction plus the question.
- **Code:** `interviewerTurn` in `services/ai.ts`
- **Input:** `{ kind, questionId?, language, afterAnswer? }`
- **Output:** `{ say, questionId, source }`
- **Database:**
  1. `interviews.findOne` (questions and progress).
  2. To react to the last answer: `answer_segments.find` for the newest answered question (limit 1), then `answer_segments.find` for all its pieces.
  3. **AI call**, then `llm_calls.insertOne` (cost).
- **Note:** only questions planned at scheduling can be asked. Nonsense answers are never repeated back.

### `POST /events`
- **Who:** a candidate (own interview only, `source: 'client'`), or an admin.
- **What:** **save first, work later.** Saves each event and replies at once. The worker applies it afterwards.
- **Code:** `ingestEvents` in `services/pipeline.ts`
- **Input:** `{ "events": [{ eventId, interviewId, seq, type, occurredAt, source, payload }] }`
- **Output (202):** `{ results: [{ eventId, status: 'stored' | 'duplicate' | 'conflict' | 'rejected' }] }`
- **Database, for each event:**
  1. `interviews.findOne({ tenantId, interviewId })`. Not found → `rejected`.
  2. **Transaction:**
     - `events.insertOne(...)` with `applyStatus: 'pending'`
     - if it is an answer piece: `answer_segments.insertOne(...)`
     - `jobs.insertOne` for the job `apply:<tenant>:<interview>:<eventId>`
  3. Same `eventId` again → the unique index refuses it, and the reply is `duplicate`. Same id but different content → `conflict`, and the first one is kept.
- **Afterwards (worker, `applyPendingEvents`):** reads pending `events` in `seq` order, runs the rules (`domain/reducer.ts`), then in one transaction: `interviews.replaceOne` (with a version check), `events.updateOne` (applied), and any charge (`billing_ledger`), Inbox item (`inbox_items`), timers and scoring jobs (`jobs`).

### `POST /candidate/heartbeat`
- **What:** "I'm still here" (every 15 s).
- **Code:** `heartbeat` in `services/presence.ts`
- **Output:** `{ ok: true, live: true | false }`
- **Database:** `interviews.updateOne({ tenantId, interviewId, status in [in_progress, paused] }, set lastSeenAt: now)`. `live` is whether a row matched.
- **Note:** every 15 s the worker looks for interviews with no heartbeat for 2 minutes and marks them interrupted.

### `POST /candidate/transcribe?language=en`
- **What:** audio → text with Groq Whisper (only when the website is set to `VITE_SPEECH_INPUT=whisper`).
- **Input:** raw audio (max 10 MB). **Output:** `{ text, confidence, audioSeconds }`
- **Database:** `llm_calls.insertOne` (cost). The audio is **not** stored.

## 7. Evaluation Reports module

### `GET /reports`
- **Who:** admin, recruiter, reviewer. **Code:** `listReports` in `services/evaluation.ts`
- **Database:** `reports.find({ tenantId })`, newest first, limit 200.

### `GET /reports/:id`
- **Who:** admin, recruiter, reviewer.
- **Output:** `{ interview, report, evaluations, questions }`
- **Database:** `interviews.findOne`, then at the same time `reports.findOne({ tenantId, interviewId })` and `evaluations.find({ tenantId, interviewId })`.

### `POST /reports/:id/rescore?mode=cached|replay`
- **Who:** admin, reviewer.
- **What:** scores again to prove the result does not change.
  - `cached`: re-uses the saved results (they must be identical).
  - `replay`: asks the AI again and shows any difference. **Nothing is saved.**
- **Database:** `interviews.findOne`, `evaluations.find`, `reports.findOne`, `answer_segments.find`, then for each question `evaluations.findOne({ cacheKey })`. With `replay`, AI calls are made (`llm_calls.insertOne` for cost only).

## 8. Review Inbox module

### `GET /inbox?status=&kind=`
- **Who:** admin, reviewer, recruiter. **Code:** `listInbox` in `services/inbox.ts`
- **Database:** `inbox_items.find({ tenantId, status?, kind? })`, newest first, limit 200.

### `GET /inbox/:id`
- **Database:** `inbox_items.findOne({ tenantId, itemId })`, then `decision_attempts.find({ tenantId, itemId })` by time (the history).

### `POST /inbox/:id/decision`
- **Who:** admin, reviewer.
- **Header:** `Idempotency-Key: <unique id for this click>`. **Input:** `{ decision: 'advance' | 'reject' | 'hold' | 'extend', reason }`
- **Output:** 200 with the decision; **409** if someone else already decided (it says who and when). Sending the same key again returns the saved answer.
- **Database:**
  1. `decision_attempts.findOne({ tenantId, idempotencyKey })`. Found → return the saved answer (replay).
  2. **Transaction:**
     - `inbox_items.findOne`: is this decision allowed for this kind of item?
     - `inbox_items.findOneAndUpdate({ itemId, status: 'pending' } → resolved)`. **Only one click can win.**
     - Winner, "extend": `jobs.insertOne` for the job `resume:<itemId>` (gives more time or one more comeback).
     - Winner, "advance" or "reject": `interviews.updateOne` (decision; status `decided`). If the interview never finished: it is closed, not charged, and `jobs.insertOne` for `evaluate:<id>` so the answers still get scored.
     - Loser: `inbox_items.findOne` to say who won.
     - `decision_attempts.insertOne` (every click is recorded), then `audit_logs.insertOne`.

## 9. Costs module

### `GET /costs`
- **Who:** admin, recruiter, reviewer. **Code:** `tenantCosts` in `services/costs.ts`
- **Database (run at the same time):**
  1. `llm_calls.find({ tenantId })`: added up by purpose and model.
  2. `interviews.countDocuments({ tenantId, outcome not null })`: finished interviews.
  3. `billing_ledger.aggregate`: number and total of charges.
  4. `interviews.find({ interviewId in the most expensive ones })` for titles and status.

## 10. Product admin module

All three need the `platform_admin` role. They only show **numbers**, never candidate names or answers. Every call is written to `audit_logs`.

### `GET /platform/overview`
- **Code:** `platformOverview` in `services/platform.ts`
- **Database (run at the same time, all companies except the product admin's own):**
  1. `tenants.find`, sorted by name.
  2. `interviews.aggregate`: count per company and status.
  3. `llm_calls.aggregate`: AI cost per company.
  4. `billing_ledger.aggregate`: amount billed per company.
  5. `payments.aggregate`: amount paid and the last payment per company.
  6. `interviews.aggregate`: last activity per company.
- Owed = billed − paid, worked out in code.

### `GET /platform/companies/:id/interviews?status=&page=&pageSize=`
- **Database:**
  1. `tenants.findOne` (the company must exist).
  2. At the same time: `interviews.countDocuments(filter)`, `interviews.find(filter)` newest first with `skip`/`limit` (no names or answers), and `payments.find` newest first, limit 50.
  3. For this page: `llm_calls.aggregate` (cost per interview) and `billing_ledger.find` (charges).

### `POST /platform/companies/:id/payments`
- **Header:** `Idempotency-Key`. **Input:** `{ amount, reference, receivedAt? }`
- **Database:** `tenants.findOne`, then `payments.updateOne({ paymentId: 'pay:<company>:<key>' }, $setOnInsert, upsert)`. The same key never makes a second payment. Then `payments.findOne`, and `audit_logs.insertOne` (only if new).
- **Output:** 201 if new; 200 if it was already recorded.

## 11. Reliability Center module

### `GET /reliability/events?interviewId=&type=&status=&limit=`
- **Who:** admin, recruiter, reviewer.
- **Database:** `events.find({ tenantId, interviewId?, type?, applyStatus? })`, newest `receivedAt` first, limit up to 500 (the website asks for 200).

### `GET /reliability/jobs`
- **Who:** admin, reviewer.
- **Database (run at the same time):** `jobs.find({ tenantId })` newest first, limit 200; `side_effects.find({ tenantId })` newest first, limit 100; `system_state` (outage on/off).

### `GET /admin/invariants`
- **Who:** admin. **Code:** `checkInvariants` in `services/invariants.ts`
- **What:** checks that nothing was lost and nothing happened twice.
- **Database:** reads `events` (answer events), `answer_segments`, `interviews`, `billing_ledger`, and counts `inbox_items` and `side_effects`. `aggregate` groups by the unique keys and finds anything counted more than once.

### `GET /admin/schema` *(not used by the website)*
- **Who:** admin. Checks that every collection, rule and index exists.

### `GET /audit-logs?interviewId=&resourceId=` *(not used by the website)*
- **Who:** admin, reviewer.
- **Database:** `audit_logs.find({ tenantId, interviewId?, resourceId? })`, newest first, limit 100.

## 12. Simulation Lab module

### `GET /simulations`
- **Who:** admin, reviewer, recruiter.
- **Database:** none. Reads the 28 files in `scenarios/`.

### `POST /simulations/:number/run`
- **Who:** admin.
- **What:** runs one test story against the real pipeline in **your** company, with the free built-in scorer and a virtual clock.
- **Database:** **writes a lot**: interviews, events, answers, scores, Inbox items, charges, as a real interview would. Its jobs use their own lane (`jobs.lane = 'sim:<id>'`), so the live worker ignores them. At the end, leftover lane jobs are closed with `jobs.updateMany({ lane })`.
- **Warning:** story 17 turns on outage mode for everyone for a few minutes.

## 13. Health and settings (no ticket needed)

### `GET /health`
- Returns `{ status: 'ok' }` when the server is running. No database.

### `GET /health/db`
- **Database:** `ping`, then a schema check (collections and indexes), then `system_state` (outage).
- **Output:** `{ status, database, pingMs, transactionsSupported, missingCollections, missingIndexes, outageOpen }`. Status 503 if something is wrong.

### `GET /health/llm`
- Which AI is used (Groq or the stub) and whether it answers. No database.

---

## Quick list of all APIs

| Module | Method | Path | Who |
| --- | --- | --- | --- |
| Login | GET | `/dev/users` | anyone (dev only) |
| Login | POST | `/dev/login` | anyone (dev only) |
| Login | GET | `/me` | signed in |
| Overview | GET | `/dashboard` | admin, recruiter, reviewer |
| Job Descriptions | GET | `/job-descriptions` | admin, recruiter, reviewer |
| Job Descriptions | POST | `/job-descriptions` | admin, recruiter |
| Job Descriptions | GET | `/job-descriptions/:id` | admin, recruiter, reviewer |
| Scheduling | POST | `/interviews` | admin, recruiter |
| Scheduling | POST | `/interviews/:id/invite` | admin, recruiter |
| Scheduling | GET | `/interviews/:id/emails` | admin, recruiter, reviewer |
| Interviews | GET | `/interviews` | admin, recruiter, reviewer |
| Interviews | GET | `/interviews/:id` | admin, recruiter, reviewer |
| Interviews | POST | `/interviews/:id/candidate-link` | admin, recruiter |
| Interviews | POST | `/interviews/:id/platform-failure` | admin |
| Interviews | GET | `/interviews/:id/cost` | admin, recruiter, reviewer |
| Candidate | GET | `/candidate/session` | candidate |
| Candidate | POST | `/candidate/verify/start` | candidate |
| Candidate | POST | `/candidate/verify/confirm` | candidate |
| Candidate | POST | `/candidate/turn` | candidate |
| Candidate | POST | `/events` | candidate (own interview) or admin |
| Candidate | POST | `/candidate/heartbeat` | candidate |
| Candidate | POST | `/candidate/transcribe` | candidate |
| Reports | GET | `/reports` | admin, recruiter, reviewer |
| Reports | GET | `/reports/:id` | admin, recruiter, reviewer |
| Reports | POST | `/reports/:id/rescore` | admin, reviewer |
| Inbox | GET | `/inbox` | admin, reviewer, recruiter |
| Inbox | GET | `/inbox/:id` | admin, reviewer, recruiter |
| Inbox | POST | `/inbox/:id/decision` | admin, reviewer |
| Costs | GET | `/costs` | admin, recruiter, reviewer |
| Product admin | GET | `/platform/overview` | platform_admin |
| Product admin | GET | `/platform/companies/:id/interviews` | platform_admin |
| Product admin | POST | `/platform/companies/:id/payments` | platform_admin |
| Reliability | GET | `/reliability/events` | admin, recruiter, reviewer |
| Reliability | GET | `/reliability/jobs` | admin, reviewer |
| Reliability | GET | `/admin/invariants` | admin |
| Reliability | GET | `/admin/schema` | admin |
| Reliability | GET | `/audit-logs` | admin, reviewer |
| Simulation Lab | GET | `/simulations` | admin, reviewer, recruiter |
| Simulation Lab | POST | `/simulations/:number/run` | admin |
| Health | GET | `/health`, `/health/db`, `/health/llm` | anyone |
