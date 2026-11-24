# HIRENZO — branches, CI/CD and environments

Everything runs in the **HIRENZO** Catalyst project (ID `102781000000146003`, India data centre). The website and the
API ship together as one AppSail service per environment. Deploys happen **only from GitHub Actions**
(`.github/workflows/ci-cd.yml`); Bitbucket runs tests only.

## The flow

```
feature/* ──PR──▶ dev ──PR──▶ qa ──PR──▶ main
 (tests on PR)   deploy → DEV   deploy → QA   deploy → PRODUCTION (+ Vercel)
```

| Branch | GitHub environment | AppSail | Address | Database | Payments |
|---|---|---|---|---|---|
| `dev` | development | `hirenzo-dev` | https://hirenzo-dev-50047959890.development.catalystappsail.in | `wehire_dev` | Cashfree sandbox |
| `qa` | qa | `hirenzo-qa` | https://hirenzo-qa-50047959890.development.catalystappsail.in | `wehire_qa` | Cashfree sandbox |
| `main` | production | `hirenzo` | https://hirenzo-50047959890.development.catalystappsail.in | `wehire` (live data) | Cashfree live |

The addresses are kept in `catalyst/urls.json` (written by the deploy script after a first deploy).
All three AppSails run in the project's Development environment until Production is enabled (with billing) in the
Catalyst console.

## What runs

- **Pull request** into `dev`, `qa` or `main`: backend typecheck + unit/API tests, frontend typecheck + tests +
  production build. No deploy.
- **Push / merge** into `dev`, `qa` or `main`: the same checks, then `node scripts/catalyst-deploy.mjs --env <dev|qa|prod>`
  builds the website + API, writes the settings into `catalyst/appsail/app-config.json` (git-ignored), deploys the
  AppSail and checks `/api/health`. Deploys never overlap.

## Settings per environment

The deploy script starts from `backend/.env` (in CI: the secret `BACKEND_ENV_B64`) and changes only:

| Setting | dev / qa | prod |
|---|---|---|
| `MONGODB_DB_NAME` | `<name>_dev` / `<name>_qa` | from `backend/.env` (`wehire`) |
| `CASHFREE_APP_ID`, `CASHFREE_SECRET_KEY`, `CASHFREE_ENV` | `CASHFREE_SANDBOX_*` keys, `sandbox` (off if missing) | live keys |
| `FRONTEND_URL`, `CORS_ORIGIN` | the environment's address | the environment's address |
| `NODE_ENV`, `RUN_WORKER`, `SIMULATION_LAB_ENABLED` | `production`, `true`, `false` | same |

The coding round needs `CODE_RUNNER=piston`, `PISTON_URL` and `PISTON_TOKEN` (same Piston service as HITA).

## Settings files per environment (like HITA)

`node scripts/catalyst-deploy.mjs --env <dev|qa|prod> --write-env` writes `catalyst/environments/development.env`,
`qa.env` or `production.env` (git-ignored): the exact settings that environment gets. Use `production.env` to fill in
the Production environment variables in the Catalyst console.

## Sign in with Google

`GOOGLE_CLIENT_ID` (same OAuth client as HITA) turns on "Continue with Google" on the sign-in and sign-up pages. In
Google Cloud Console → APIs & Services → Credentials → that OAuth client → **Authorized JavaScript origins**, add every
HIRENZO address (the three AppSail URLs above, the Vercel site, any custom domain). Without it Google shows
"origin_mismatch". New accounts made with Google have no password; "Forgot password" adds one.

## Secrets (GitHub → Settings → Secrets and variables → Actions)

| Name | Value |
|---|---|
| `BACKEND_ENV_B64` | `base64 -w0 backend/.env` — re-save it whenever `backend/.env` changes |
| `CATALYST_TOKEN` | output of `catalyst token:generate` |

```
gh auth login
base64 -w0 backend/.env | gh secret set BACKEND_ENV_B64
```

## Databases

New collections or validators: `cd backend && npm run db:setup` (non-destructive) against each database, e.g.
`MONGODB_DB_NAME=wehire_dev npm run db:setup`. The product admin login is copied into dev / qa with
`npx tsx --env-file=.env scripts/copy-platform-admins.ts wehire_dev` (insert-if-missing; production unchanged).

## Manual deploy / rollback

- From this computer (Catalyst CLI logged in): `node scripts/catalyst-deploy.mjs --env dev` (or `qa`, `prod`).
- From GitHub: Actions → **CI/CD** → *Run workflow* on the branch.
- Rollback: `git revert <sha>` and push through the same flow, or redeploy the previous AppSail version in the
  Catalyst console.
