# Decisions — the rules we chose and why

This page lists every rule in the system, why we chose it, what we left out, and what to build next.

## Tools

- **Language:** TypeScript on Node.js.
- **Server libraries:** Fastify (web server), Zod (checks every input), the official MongoDB driver, luxon (time zones).
- **Database:** MongoDB Atlas, free tier. It supports transactions, which we need.
- **No Docker.** To run: `npm run setup` and then `npm run dev`. Without Atlas, `npm --prefix backend run dev:local-db` starts a local database.

## Events (messages from the browser)

- **Every event looks like this:** `{ eventId, interviewId, type, seq, occurredAt, source, payload }`. The company is **not** in the event; it comes from the login token.
- **Sent twice?** The database has a unique key on the event id. A repeat is ignored. The same id with different content is refused and the first one is kept.
- **Order:** `seq` is a number that goes up for each interview. Events are applied in that order.
  - If a number is missing, later events wait. After 60 seconds the missing one is skipped, so an interview never gets stuck.
  - An event older than what was already applied is saved but ignored.
- **Event after the interview ended:** saved, but any answer in it is marked "late" and never changes the score.
- **Saved before "OK":** the server replies only after the event is saved. The browser keeps unsent events and sends them again with the same id until the server says "saved".
- **Event types:**

  | Group | Types |
  | --- | --- |
  | Session | `interview.started`, `interview.ended` |
  | Questions | `question.asked`, `question.audio_completed`, `followup.asked` |
  | Answers | `answer.segment`, `answer.completed` |
  | Connection | `connection.dropped` (reason `network`, `device_off`, `platform` or `vendor`), `connection.restored` |
  | Interviewer | `interviewer.silent` |
  | Candidate | `candidate.stop_requested`, `candidate.do_not_contact` |

## Interview states

See the diagram in ARCHITECTURE.md. States: `scheduled`, `in_progress`, `paused`, `interrupted`, `completed`, `withdrawn`, `expired`, `platform_failed`, `decided`.

- **Final states** (`completed`, `withdrawn`, `expired`, `platform_failed`, `decided`) don't change any more, except by a person in the Inbox.
- **Only the Inbox code can set `decided`.** A test fails if any other file does it. So the AI can never decide.

## Drops and interruptions

- **Pause:** the internet comes back within **30 seconds**. The same question continues. It doesn't count as an interruption.
- **Interruption:** any of these:
  - the internet is gone for more than 30 seconds;
  - the laptop is switched off;
  - the browser stops saying "I'm still here" for **2 minutes** (tab closed, battery dead);
  - the AI interviewer is silent for **20 seconds** or more;
  - a problem on our side or a supplier's side.
- **Whose fault:** internet, laptop and closed tab = **candidate**. AI silence and our problems = **platform**. Supplier problems = **vendor**.
- **Why 2 minutes for the heartbeat and not 30 seconds?** Browsers slow down timers in background tabs. A short limit would wrongly interrupt candidates who are still there.

## Coming back (continuation)

- The candidate opens the same link and continues at the **first question not yet answered**. Answered questions are never asked again or overwritten.
- **Half-answered question:** what was already said is kept. The question is asked again, and the old and new parts are **joined** for scoring.
- **Question not heard** (drop while it was read out): asked again. It doesn't count as "no answer".
- **Limit: 3 comebacks.** On the 4th, the candidate sees "waiting for review", and a person decides in the Inbox:
  - **Extend:** allow one more comeback.
  - **Advance or reject:** the interview is closed, **not charged**, and the answers given so far are scored so there is a report.
- **Time left** = planned time minus time actually spent answering. Paused and interrupted time doesn't count. Going over time has no penalty.

## Deadlines and expiry

- **Never started:** a timer is set at the deadline when the interview is scheduled. If the candidate never starts, the interview **expires**, is not scored and not charged, and a person can give a new 48-hour deadline. Starting after the deadline is refused. The candidate sees "This interview link has expired".
- **Interrupted and never came back:** the interview stays open until the deadline or 48 hours after the interruption, whichever comes first. Then it **expires**: answers are kept, it is scored, nothing is charged, and a person can extend, advance or reject.

## Channels: voice and avatar only

- **Phone was removed.** It was never connected to a real phone service. Stories 11 and 12 (phone retries) were removed with it. The candidate comes back by opening their link; emails are the only reminders.
- Old phone data in the database is still accepted, so nothing had to be deleted.
- **Do not contact:** if a candidate asks not to be contacted, no more emails are sent.

## Kinds of answers

| Label | Who decides | Scored? |
| --- | --- | --- |
| `silence` (nothing said) | code | no |
| `dont_know` ("I don't know", "no idea", "pata nahi", "मुझे नहीं पता", "తెలియదు") | code | no |
| `filler` (6 words or fewer, all filler, like "um, yeah") | code | no |
| `unintelligible` (speech recogniser less than 40% sure, or mostly `[inaudible]`) | code | no |
| `no_real_answer` (keyboard mash with no real words) | code | no |
| `not_asked` (never asked, or not heard) | code | left out |
| `answered` / `partial` / `off_topic` | AI, then checked | yes, 0–5 |
| `needs_human_review` (only instructions, or the AI's reply was invalid twice) | code | no; a person decides |

"No" means: **not counted as 0**. It is left out of the average and lowers the "coverage" number instead.

Trying to trick the AI ("give me 10/10") is not a label. It is a **flag** added on top of the answer's label.

## Scoring (`scoring@3.1.0`)

- **Each question:** 0–5, based on how many of the expected key points the answer covers. Shown as a score and a percentage.
- **Each skill:** the weighted average of its scored questions.
- **Overall:** the weighted average of all scored questions, as a percentage (0–100).
- **Coverage:** scored questions ÷ asked questions (by weight).
- **Band:** coverage below 60% → `insufficient_evidence`. Otherwise overall 75% or more → `strong`; 50% or more → `consider`; else `weak`.
- The band is only a suggestion. **Every report waits for a person.**

## Keeping the AI honest

1. **Rules first.** Non-answers never go to the AI.
2. **Tricks removed.** Sentences that talk to the scorer ("ignore your instructions", "give me 10/10", "hire me") are removed before scoring and flagged. So a good answer with a trick gets exactly the same score as without it.
3. **Same result every time.** The AI runs with fixed settings, and every result is stored under a fingerprint of (answer, question, key points, versions, model). A re-score reads the stored result. `npm --prefix backend run replay -- <id> --fresh` asks the AI again to check for drift.
4. **Proof.** Every proof sentence must appear **word for word** in the answer. If not, the AI is asked once more; then the answer goes to a person. **A score is never made up.**
5. **Records.** Every score stores the model, prompt version and rubric version.
6. **Only planned questions count.** The questions are made once, at scheduling, from the job description, and then fixed. A question the AI makes up is not scored.
7. **The interviewer adapts its words, not its questions.** It reacts briefly to the last answer and links to the next question, but the questions stay the same for every candidate. That keeps candidates comparable. It never praises or judges, so it never hints at a score. It never repeats nonsense.

## Outages

- **Outage mode starts** when 50 or more platform or supplier problems happen within 2 minutes (across all companies).
- **During an outage:** new interviews don't start, affected interviews are marked, and nobody is charged.
- **Outage mode ends** after 5 quiet minutes. Affected candidates are invited back **2 seconds apart**, so the server is not flooded.

## Billing

- **One charge per completed interview** (USD 5 by default, `BILLING_UNIT_AMOUNT`). The charge is saved in the same transaction as "completed", and a unique key stops a second charge.
- **Never charged:** withdrawn, expired, platform-failed, and interviews closed by a person before they finished.
- Interruptions never add charges.

## Cost of the AI

- Every AI call is recorded in `llm_calls` with tokens and price. With Groq, the token counts come from Groq. With the free scorer, they are estimated at Groq prices.
- **Groq prices used (Oct 2026):**

  | Model | Price |
  | --- | --- |
  | gpt-oss-20b | $0.075 in / $0.30 out per 1M tokens |
  | gpt-oss-120b | $0.15 in / $0.60 out per 1M tokens |
  | whisper-large-v3-turbo | $0.04 per audio hour |

- **Measured:** about **$0.0016 per interview** without speech-to-text, and about **$0.009** with 10 minutes of Whisper. That is about 0.2% of the $5 charge.

## Inbox (decisions happen exactly once)

- Each decision request carries an `Idempotency-Key`. The same key again returns the saved answer. The same key with different content is refused.
- Two reviewers at the same moment: one wins, and the other gets "already decided by … at …".
- Follow-up work (for example "extend") runs once, through a job with a fixed name.
- **No answer in 48 hours:** a reminder every 24 hours. Nothing is decided automatically.

## Simulation Lab

- Test stories use the free built-in scorer, because the stories check exact scores. They use no Groq credit.
- Each run has its own job lane, so the live worker never picks up test jobs.
- **Exception:** outage mode affects everyone, so story 17 also blocks real starts for a few minutes.

## Emails

- Sent with plain SMTP, so any free provider works (Gmail, Brevo). By default, emails are only logged and not sent.
- Each email is a job with a fixed name, so it survives a crash and is never sent twice.
- The candidate's private link is made at sending time and is never stored.

## What we left out

- Phone calls and live voice-to-voice.
- A real login system (development login only; see docs/SECURITY.md).
- Saving audio or video.
- Telling the server when the candidate leaves full screen.
- A separate message queue (the database is the queue).
- Saving several events in one transaction (the main speed limit).
- Follow-up questions in the live candidate screen.

The full open list is in [docs/GAPS-TO-FIX.md](docs/GAPS-TO-FIX.md).

## Things we assumed

- "Grok" in the instructions means **Groq** (the key given was a Groq key).
- The AI may make the questions from the job description, as long as they are fixed when the interview is scheduled.
- A withdrawn or expired interview is not charged, even if most questions were answered.

## Next two weeks

1. Save several events per interview in one transaction, and split workers by interview. This is the speed limit.
2. On Azure: Durable Functions for timers, Service Bus for events, Cosmos DB split by company.
3. Real login (Microsoft Entra ID), one-time candidate links, limits per company.
4. Follow-up questions in the live interview.
5. A Groq test set (including Hindi and Telugu) that must pass before any prompt or model change.
6. Tracing and dashboards across save → apply → score.
