# Security

## Passwords and keys

- **They live only in the backend environment:** `backend/.env` on a computer, and **Project → Settings → Environment Variables** on Vercel. `.env` is ignored by git; only `.env.example` (with empty values) is in the repository.
- **The website has no secrets.** Every AI call goes through the server.
- **Never shown in logs or errors:** database connection strings, Groq keys, session tokens and passwords are removed from logs (`backend/src/observability/redact.ts`). The `Authorization` header is hidden. Answers are never logged.
- **Health pages** never show secrets.
- **Change these now:** the Atlas password, the Groq key, the Gmail app password and `AUTH_SECRET` were stored in git history during development. Make new ones and set them only in the environment.

## Sign-in

- **Accounts:** email + password. Registering creates a company and makes you its admin. Admins invite teammates from the **Team** page; each invitee sets their own password from an emailed code.
- **Passwords:** stored as scrypt hashes (N=2^15, r=8, p=1, 16-byte salt) — never as text. At least 10 characters with a letter and a digit.
- **Email proof:** a new account cannot sign in until it enters the 6-digit code sent to its email. Codes are stored only as HMACs, are single use, expire (30 minutes; invites 3 days) and allow 5 tries. At most 5 codes per hour.
- **Guessing is slowed down:** 5 wrong passwords lock the account for 15 minutes; the sign-in endpoints also allow 30 requests per 10 minutes per IP address (per server instance).
- **No account discovery:** a wrong email and a wrong password give the same message in the same time; "forgot password" always answers the same way.
- **Sessions:** a signed token (HMAC-SHA256 with `AUTH_SECRET`), valid 12 hours. On every request the server checks the user is active, belongs to the company in the token, and that the token's session version matches. Resetting or changing a password, "sign out on all devices", and turning a teammate's access off all bump the version, so old tokens stop working at once.
- **Product admin:** only emails listed in `PLATFORM_ADMIN_EMAILS` become the product admin, and only after proving the email with a code.
- **Candidates:** their token works for **one interview only**. It is in the part of the link after `#`, which browsers never send to servers, so it never appears in server logs. The page then hides it from the address bar. To open the interview they must also type a 6-digit code from their email (10 minutes, 5 tries).
- **Production checks:** with `NODE_ENV=production` the server refuses to start unless `AUTH_SECRET` is 32+ characters, emails are really sent (`EMAIL_PROVIDER=smtp`) and `FRONTEND_URL` is https. The Simulation Lab is off unless `SIMULATION_LAB_ENABLED=true`.
- **Web headers:** the site sends HSTS, a Content-Security-Policy (scripts only from the site itself), `X-Frame-Options: DENY`, `nosniff`, and a Permissions-Policy that allows the camera and microphone only on this site. API answers are `Cache-Control: no-store`.
- **Not done yet:** single sign-on (SAML/OIDC, for example Microsoft Entra ID), two-step sign-in (TOTP/passkeys), and a shared rate limit across server instances (for example Redis).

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
