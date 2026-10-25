# Security

## Passwords and keys

- **They live only in `backend/.env`.** This file is not in the repository. Only `.env.example` (with empty values) is in the repository.
  - On a new computer, copy `backend/.env` yourself (for example from a password manager).
- **The website has no secrets.** Every AI call goes through the server.
- **Never shown in logs or errors:** database connection strings, Groq keys, login tokens and passwords are removed from logs (`backend/src/observability/redact.ts`). The `Authorization` header is hidden. Answers are never logged.
- **Health pages** never show secrets.
- **Change these now:** the Atlas password, the Groq key and the Gmail app password were shared during development. Make new ones and put them in `backend/.env`.

## Sign-in (DEVELOPMENT ONLY — not ready for real users)

- **Staff:** a signed token (HMAC-SHA256 with `DEV_AUTH_SECRET`). The user and company in the token must match an **active** user in the database.
- **Demo sign-in page:** only works when `DEV_LOGIN_ENABLED=true`. Anyone who can reach it can pick any demo user.
- **Candidates:** their token works for **one interview only**. It is in the part of the link after `#`, which browsers never send to servers, so it never appears in server logs. The page then hides it from the address bar.
- **Email code:** the link alone is not enough. The candidate must type a 6-digit code from their email. Only a scrambled copy (HMAC) of the code is stored. It works for 10 minutes and allows 5 tries.
- **Production is blocked:** the server refuses to start with `NODE_ENV=production`.
- **Needed before real use:** a real login (for example Microsoft Entra ID), two-step login for reviewers, one-time candidate links, and limits per company.

## Companies can't see each other

- The company comes from the checked token and the database. Headers like `X-Tenant-Id` are ignored.
- Every query filters by company, and every id is checked inside that company.
- Another company's data returns **"not found"**.
- **Checked by tests:** A9, story 30, and the API tests (a candidate can only see their own interview; fake company claims are refused). The product admin sees counts, costs and payments only, never names or answers.
- **Remaining risk:** MongoDB has no built-in row security, so this depends on the code. For more safety: one database per company, or Cosmos DB split by company.

## Checking input

- Every body, query, path and header is checked with **strict** rules (Zod). Unknown fields are refused.
- Field names starting with `$` or containing `.` are refused, so nobody can send database commands.
- Size limits: 1 MB for normal requests, 10 MB for audio.
- Errors never show code details (no stack traces).
- Only the website's own address may call the API from a browser (CORS).
- **Candidate answers are not trusted:**
  - sentences that try to instruct the AI are removed before scoring and flagged;
  - answers are wrapped as plain data in the AI prompt;
  - the AI's reply is checked, and every proof sentence must appear word for word in the answer.

## Data

- Only fake data is used, with `*.example.test` email addresses.
- No audio or video is stored.
- Audit logs hold ids and statuses only.
- Groq is an outside company, so only fake data is sent to it.
