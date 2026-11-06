# Catalyst troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| `catalyst` fails in Git Bash with `Cannot find module 'C:\Program Files\Git\Users\...'` | Git Bash rewrites the launcher path | Use PowerShell or Command Prompt |
| `catalyst --version` takes a minute | First run of the CLI | Wait; later runs are faster |
| Deploy works but the URL gives 502/503 | The server did not start or listens on the wrong port | Open AppSail logs in the console. Startup errors are printed plainly (missing variable, database unreachable). Do not set `PORT`/`HOST`. |
| Log says `Invalid configuration: ... AUTH_SECRET` / `EMAIL_PROVIDER must be smtp in production` / `FRONTEND_URL must be the https://` | Missing or wrong environment variable | Set it in AppSail → Environment Variables, redeploy |
| Log says `MongoDB ... could not connect` / server selection timeout | Atlas Network Access blocks AppSail, or wrong `MONGODB_URI` | Atlas → Network Access: allow the AppSail egress (the Vercel entry `0.0.0.0/0` already does) |
| `/api/health/db` shows `missingCollections` or `missingIndexes` | Schema not applied | `npm --prefix backend run db:setup` (non-destructive) |
| `/api/health/llm` shows `ok: false` | Groq key wrong, or a model not available to the key | Check `GROQ_API_KEY`; the message names the missing model. Do not switch models without approval. |
| Sign-up codes / invites never arrive | SMTP blocked or wrong app password | Check AppSail logs for `email` errors; confirm `SMTP_*`, Gmail app password, and that outbound port 587 is allowed |
| Pages load but say "Cannot reach VivaXAI" | Website built with the wrong `VITE_API_BASE_URL` | Rebuild with the default (`/api`) and redeploy |
| Refreshing `/interviews/...` gives 404 | Website files missing from the build | Re-run `node scripts/catalyst-build.mjs`; check `catalyst/appsail/build/website/index.html` exists |
| Microphone does not work | Page not on https | Use the AppSail https URL (Catalyst serves https) |
| Invites/evaluations are late after a quiet period | Instance was idle or scaled down, so the worker was not running | They run on the next request. For a fixed schedule, add a Catalyst cron that calls `POST <url>/api/internal/tick` with `Authorization: Bearer <CRON_SECRET>` |
| Audio upload fails with 413 | Chunk over 10 MB | Normal recordings are sent in small chunks; check for a very long single chunk |
| Production variables not available | Catalyst only exposes them after the project is deployed to Production | Deploy to Production first (needs approval), then set variables |

Logs never contain passwords, tokens, OTPs or candidate answers. Request bodies are not logged and `Authorization` headers are redacted.
