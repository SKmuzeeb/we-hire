# Testing

## How to run the tests

From the main folder:

```bash
npm test                                   # all backend tests, then all website tests
npm --prefix backend run test:scenarios    # only the 28 test stories
npm --prefix backend run test:acceptance   # only the acceptance tests A1–A9
npm run sim:all                            # run the 28 stories and write reports/scenario-run.md
npm run load                               # load test: 1,000 interviews
npm run demo:crash                         # crash test: kill the worker 3 times
npm run build                              # build exactly as Vercel does (website + bundled API)
```

**Important:**
- `npm test` uses its **own temporary database** (a real MongoDB started automatically by `mongodb-memory-server`). It does **not** touch Atlas. No Docker is needed.
- `npm run sim:all`, `npm run load` and `npm run demo:crash` **write to the database in `backend/.env`**. Don't run them if you want your Atlas data to stay empty.
- Tests always use the free built-in scorer, never Groq.
- Website tests run the real screens against a pretend backend (only `fetch` is faked).

## Latest results (25 Oct 2026, Windows 11, Node 24.22.1)

Full output: `reports/test-run-backend.txt` and `reports/test-run-frontend.txt`.

**Backend: 13 files, 124 tests, all pass.**

| File | Tests | What it checks |
| --- | --- | --- |
| `tests/scenarios/scenarios.test.ts` | 29 | One test per story (1–30 without the removed phone stories 11 and 12), plus "all 28 files exist" |
| `tests/acceptance/a01-crash-recovery.test.ts` | 1 | **A1:** the worker process is killed 3 times in the middle of work; nothing is lost or doubled |
| `tests/acceptance/a02-a09-acceptance.test.ts` | 10 | A2–A9: repeats and wrong order, coming back, non-answers, tricks, same score every time, exactly-once decisions, only people decide, companies separated |
| `tests/api/accounts.test.ts` | 10 | Register, email code, sign-in, lockout, password reset, team invites, turning access off, no old dev routes |
| `tests/api/api.test.ts` | 17 | Setup and test data, tokens, health, a full interview through the API, repeated events, input checks, costs, Simulation Lab, Reliability |
| `tests/api/gaps.test.ts` | 9 | The fixed gaps G1–G7 (see docs/GAPS-TO-FIX.md) |
| `tests/api/platform.test.ts` | 4 | Product admin: sees counts and payments, never names or answers |
| `tests/api/verification.test.ts` | 4 | Candidate email code |
| `tests/api/invites.test.ts` | 5 | Invite emails: sent once, retried, limits |
| `tests/api/job-lanes.test.ts` | 1 | Simulation Lab jobs never mix with live jobs |
| `tests/unit/policies-reducer.test.ts` | 12 | Interview rules: pause vs interruption, deadline, expiry, billing, stop, late events |
| `tests/unit/evaluation.test.ts` | 22 | Non-answers (English, Hindi, Telugu), trick removal, scoring, checks on the AI reply, totals |
| `tests/unit/groq-provider.test.ts` | 3 | Groq client: waits when rate-limited, retries a bad reply |
| `tests/unit/config-and-connection.test.ts` | 7 | Settings errors never show secrets; database unreachable |

**Website: 6 files, 34 tests, all pass.**
- **Company screens:** sign-in, overview, interview list filters, reports, Inbox (a retried decision is sent once), costs.
- **Candidate room:** missing link token, expired link, email code, "Saved to server" only after the server confirms, server down → the answer is kept and sent again, coming back continues where it stopped, stop and exit.
- **Paging:** 10 rows per page and "show more" on scroll.
- **Silence timer**, **avatar lip timing**, and the plain-language names of Simulation Lab checks.

Type checks (`tsc`) pass with 0 errors in both apps, and the website builds.

## Reports made by the scripts

| Report | Result |
| --- | --- |
| `reports/scenario-run.md` | **28 of 28 stories pass**, each with an expected-vs-actual table |
| `reports/crash-demo.md` | 60 interviews; the worker was killed 3 times; **nothing lost, nothing doubled**; 60 completed, 60 charges |
| `reports/load-run.md` | **1,000 interviews**, 33,000 events (details below) |

These report files are written by the scripts, so they use more technical wording.

**Load test details:**
- About 305 interviews per minute.
- Saving an event: 28 ms (95% of the time faster than this).
- All checks: 0 problems.
- AI cost: about $0.0088 per interview (estimated).
- The slowest part is applying events (96% of worker time). Most of the end-to-end wait is time spent in the queue.

## Live check on MongoDB Atlas + Groq

With the real database and `LLM_PROVIDER=groq`, the end-to-end script (since removed, because it used the old development sign-in) passed **17 of 17** checks:
- Groq made the questions and the interviewer's wording.
- A network retry of 6 events was saved only once.
- The interview was completed, scored by Groq, and charged exactly once (USD 5).
- "I don't know" got no score; the trick sentence was flagged; proof sentences were checked word for word.
- Re-scoring gave the same result.
- Two reviewers at once: one won, the other was told who decided.
- Another company got "not found".
- Measured AI cost: **$0.0016 per interview** (question plan $0.00036, interviewer $0.000046, scoring $0.00118). The "I don't know" answer cost nothing because it never went to the AI.

## Not tested yet

- Groq in automatic tests. Hindi and Telugu with Groq. Whisper with real audio.
- Real camera, microphone, speech and full screen (only tested with fakes and by hand; no browser robot).
- Killing the API process (only the worker was killed). Answers are confirmed only after saving, and the browser retries with the same ids, so this should be safe.
- Atlas switching to another server, and several API servers at once.
- The assessors' own unseen stories (A11).

See [GAPS-TO-FIX.md](GAPS-TO-FIX.md) for the full open list.
