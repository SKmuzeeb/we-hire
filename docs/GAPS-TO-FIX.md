# Gaps: what is fixed and what is not fixed yet

We tested every story one by one and wrote down each problem we found. This page lists them.

- **Part 1** — problems that are **fixed** (with tests).
- **Part 2** — problems that are **not fixed yet**.

---

## Part 1: Fixed

Tests for these are in `backend/tests/api/gaps.test.ts`, plus the "expired link" test in `frontend/src/features/candidate-interview/CandidateInterview.test.tsx`.

| # | The problem | What we changed |
| --- | --- | --- |
| G1 | A candidate who never opened the link could still start after the deadline. | When an interview is scheduled, a timer is set for the deadline. If the candidate has not started by then, the interview **expires**. It is not scored and not charged, and a person can give more time from the Inbox. Starting after the deadline is refused. |
| G2 | An expired link said "Interview complete", which is wrong. | The candidate now sees **"This interview link has expired"** with the date, and "contact the company". The company sees **"Link valid until …"** on the interview page. |
| G3 | The phone channel was not really connected to any phone service. | **Phone was removed.** Interviews are voice or avatar only. Stories 11 and 12 (phone retries) were removed, leaving 28. Old phone data in the database is still valid; nothing was deleted. |
| G4 | If the candidate typed nonsense ("jkqqpp…"), the interviewer repeated it back ("You mentioned jkqq…"). | Nonsense is now detected and marked **"no real answer"**. It is not scored (not counted as 0). The interviewer never repeats it; it just says "Let's move on to the next one." Short technical answers like "JWT" or "HTTP 429" are not treated as nonsense. |
| G5 | If the laptop died or the tab was closed, the server never found out. The interview stayed "in progress" forever. | The interview page now tells the server "I'm still here" every 15 seconds. If the server hears nothing for 2 minutes, it marks the interview as interrupted. Then the normal rules apply: the candidate can come back, or it expires. |
| G6 | The "unclear audio" rule never worked in the real app, because the app did not send how sure the speech recogniser was. | The app now sends the recogniser's confidence with every spoken piece. One unclear word does not spoil a long clear answer (it uses an average weighted by length). |
| G7 | After more than 3 drops, the candidate could keep answering, but none of those answers counted (progress stayed at 2 of 8). And if a reviewer then chose "Reject", the answers were never scored. | The candidate now sees **"Your interview is waiting for review"** and the room closes. When a reviewer chooses advance or reject on an unfinished interview, it is closed, **not charged**, and the answers already given **are scored**, so there is a report. |

---

## Part 2: Not fixed yet

These are known and open. Some need money or a decision first.

| # | What is missing | Why it matters | What to do |
| --- | --- | --- | --- |
| O1 | **No single sign-on or two-step sign-in.** Real accounts now exist (email + password, emailed codes, lockout, password reset, Team page) and the development sign-in was removed. | Large companies usually require SSO (SAML/OIDC) and MFA. | Add OIDC (for example Microsoft Entra ID) and TOTP or passkeys. |
| O2 | **No follow-up questions in the live interview.** The server and test stories support them, but the candidate screen does not ask them. | A weak answer cannot be improved during the interview. | Add a follow-up step to the candidate room. |
| O3 | **Leaving full screen or switching tabs is not saved.** The candidate sees a warning, but the server is not told. | The company cannot see if the candidate left the page. | Send these as events and show them on the interview page. |
| O4 | **Closing the tab is noticed only after 2 minutes.** There is no instant "tab closed" message. | A small delay before the interview is marked interrupted. | Optional: add a "closing" signal. The 2-minute check already covers it. |
| O5 | **The real AI is not used in automatic tests.** Tests use the free built-in scorer. Hindi and Telugu with the real AI, and Whisper with real audio, were not tested. | Scoring quality in those languages is not proven. | Build a small test set of good answers (including Hindi and Telugu) and run it against Groq before changing prompts or models. |
| O6 | **The 3D avatar is for non-commercial use only** (CC BY-NC 4.0). | It cannot be used in a paid product. | Replace `frontend/public/avatars/interviewer.glb` with a model you are allowed to sell. |
| O7 | **Speed limit.** Each event is saved in its own database transaction. This is the slowest part (96% of worker time). | With very many interviews at once, answers wait longer in the queue. | Save several events for one interview together, and split the work by interview. |
| O8 | **Outage mode affects all companies.** Running story 17 from the Simulation Lab (now off unless `SIMULATION_LAB_ENABLED=true`) blocks new interview starts for everyone for a few minutes. | Testing can disturb real users. | Don't run story 17 on a shared database, or make outage mode per company. |
| O9 | **The two Word documents are old.** `docs/We-Hire-Scenarios-and-Test-Cases.docx` and `docs/We-Hire-Feature-Guide.docx` still mention 30 stories and the phone channel. | They don't match the app. | Make them again from the current app. |
| O10 | **The continuation-limit Inbox item doesn't show the answers so far.** The reviewer decides first; the report is made right after. | The reviewer decides with less information. | Show the answers given so far on that Inbox item. |
| O11 | **Passwords and keys must be changed.** The Atlas password, Groq key, Gmail app password and `AUTH_SECRET` are in the git history from development (`backend/.env` is no longer tracked). | Anyone with repository access could misuse them. | Make new ones in Atlas, Groq and Google, and set them only in `backend/.env` and in Vercel. |
| O12 | **Not tested:** Atlas failing over to another server, more than one API server at the same time, and killing the API process (only the worker was killed in tests). | Unknown behaviour in those cases. | Test on a paid Atlas tier or in a staging setup. |
| O13 | **No Docker image.** Setup is `npm run setup` then `npm run dev`. | Slightly more setup on a new computer. | Add a Dockerfile if needed. |
