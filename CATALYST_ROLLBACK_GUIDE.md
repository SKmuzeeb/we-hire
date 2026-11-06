# Rollback: back to Vercel

The Vercel deployment (https://vivaxai.vercel.app, project `vivaxai`) is untouched by the Catalyst work. Both use the same MongoDB database, so no data has to move in either direction.

## If the Catalyst deployment fails

Nothing to undo for users. Keep sending people to https://vivaxai.vercel.app.

## If Catalyst was made the main address and must be abandoned

1. Point users back to https://vivaxai.vercel.app. If a custom domain was moved to Catalyst, map it back to Vercel (Vercel project → Settings → Domains) and remove the Catalyst domain mapping.
2. Email links use `FRONTEND_URL`. Vercel's own value was never changed, so links sent from Vercel are correct. Links already emailed from Catalyst point to the Catalyst URL; while it still runs, they keep working.
3. Stop the Catalyst AppSail service (console → AppSail → `vivaxai` → stop or delete) so two copies do not process the same background jobs. The job queue uses leases, so running both briefly is safe, but there is no reason to keep both.
4. Sessions keep working on Vercel when `AUTH_SECRET` is the same on both platforms.

## Rolling back a bad Catalyst release (staying on Catalyst)

Check out the last good commit, rebuild and deploy:

```bash
git checkout <good-commit>
node scripts/catalyst-build.mjs
catalyst deploy appsail
git checkout main
```

## Rolling back a bad Vercel release

Vercel dashboard → Deployments → pick the last good one → **Promote to Production**. Or push a revert commit to `main`.
