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
| `main` | production | `hirenzo` | https://hirenzo-50047959890.catalystappsail.in | `wehire` (live data) | Cashfree live |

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

The deploy script reads the selected file in `catalyst/environments/` (or the environment-scoped `HIRENZO_ENV` CI
secret), so each target can have its own credentials and database. Start by copying the committed examples:

```powershell
Copy-Item catalyst/environments/development.env.example catalyst/environments/development.env
Copy-Item catalyst/environments/qa.env.example catalyst/environments/qa.env
Copy-Item catalyst/environments/production.env.example catalyst/environments/production.env
```

Fill each ignored `.env` file with that environment's own values. Never commit them. The deploy script sets
`NODE_ENV=production`, `RUN_WORKER=true`, and `SIMULATION_LAB_ENABLED=false`, and validates SSO, AI, coding, email,
payment mode, database separation and test-vs-live payment keys before deploying.

| Setting | dev / qa | prod |
|---|---|---|
| MongoDB database | Must end in `_dev` / `_qa` | Must not end in `_dev` / `_qa` |
| Cashfree / Razorpay | Sandbox / test keys only | Live keys only |
| `FRONTEND_URL`, `CORS_ORIGIN` | Exact dev / QA origin | Production HTTPS origin |
| Google OAuth | Add the dev / QA origins to the authorized origins list | Add the production origin |

In GitHub, create `development`, `qa`, and `production` environments and add the environment-scoped secrets
`HIRENZO_ENV` (the complete text of that environment's `.env`) and `CATALYST_TOKEN` to each. This avoids sharing
production keys with development deployments.

The generated `catalyst/environments/*.env` files are ignored by Git and contain live secrets. Do not print or commit
them. The `*.env.example` files contain placeholders only.

`node scripts/catalyst-deploy.mjs --env <dev|qa|prod> --write-env` writes the exact selected settings back to the
ignored environment file; it does not deploy.

The old shared `backend/.env` workflow is no longer used for Catalyst deployment.

The deploy script applies these target safety rules:

| Setting | dev / qa | prod |
|---|---|---|
| `MONGODB_DB_NAME` | `wehire_dev` / `wehire_qa` | production database only |
| `CASHFREE_APP_ID`, `CASHFREE_SECRET_KEY`, `CASHFREE_ENV` | Sandbox keys and `sandbox` | Live keys and `production` |
| `RAZORPAY_KEY_ID` | `rzp_test_…` only | `rzp_live_…` only |
| `FRONTEND_URL`, `CORS_ORIGIN` | Environment's HTTPS origin | Production HTTPS origin |
| `NODE_ENV`, `RUN_WORKER`, `SIMULATION_LAB_ENABLED` | `production`, `true`, `false` | same |

The coding round needs `CODE_RUNNER=piston`, `PISTON_URL` and the Piston service's `PISTON_TOKEN` (when required).

## Sign in with Google

`GOOGLE_CLIENT_ID` (same OAuth client as HITA) turns on "Continue with Google" on the sign-in and sign-up pages. In
Google Cloud Console → APIs & Services → Credentials → that OAuth client → **Authorized JavaScript origins**, add every
HIRENZO address (the three AppSail URLs above, the Vercel site, any custom domain). Without it Google shows
"origin_mismatch". New accounts made with Google have no password; "Forgot password" adds one.

## Secrets (GitHub → Settings → Environments)

| Name | Value |
|---|---|
| `HIRENZO_ENV` | Complete text of that GitHub environment's `catalyst/environments/<environment>.env` |
| `CATALYST_TOKEN` | output of `catalyst token:generate` |

```
gh auth login
# Add HIRENZO_ENV and CATALYST_TOKEN under each GitHub Environment's Secrets.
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
