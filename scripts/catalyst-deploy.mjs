// Build and deploy VivaXAI to Zoho Catalyst AppSail (Development environment).
//
//   node scripts/catalyst-deploy.mjs                 build + deploy
//   node scripts/catalyst-deploy.mjs --url <https>   also set FRONTEND_URL/CORS_ORIGIN to the AppSail URL
//   CATALYST_TOKEN=<token> node scripts/...          deploy without a logged-in CLI (Bitbucket Pipelines)
//
// Environment values come from backend/.env with the production overrides below and are written
// into catalyst/appsail/app-config.json, which is git-ignored (it holds secrets, like .env).
// The committed shape is catalyst/appsail/app-config.template.json. Values are never printed.
import { execSync, spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'

const urlArg = process.argv.includes('--url') ? process.argv[process.argv.indexOf('--url') + 1] : null
const configPath = 'catalyst/appsail/app-config.json'

function readEnv(file) {
  const out = {}
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
    if (!m) continue
    let v = m[2]
    if (/^".*"$|^'.*'$/.test(v)) v = v.slice(1, -1)
    out[m[1]] = v
  }
  return out
}

const env = readEnv('backend/.env')
// Catalyst provides the port (X_ZOHO_CATALYST_LISTEN_PORT) and the app listens on 0.0.0.0.
delete env.PORT
delete env.HOST
Object.assign(env, {
  NODE_ENV: 'production',
  RUN_WORKER: 'true',
  SIMULATION_LAB_ENABLED: 'false',
})
let previous = {}
try {
  previous = JSON.parse(readFileSync(configPath, 'utf8')).env_variables ?? {}
} catch {}
// The AppSail URL is known after the first deploy; keep it once set.
const appUrl = urlArg ?? previous.FRONTEND_URL
if (appUrl) {
  if (!/^https:\/\//.test(appUrl)) throw new Error('--url must be the https:// AppSail URL')
  env.FRONTEND_URL = appUrl.replace(/\/$/, '')
  env.CORS_ORIGIN = env.FRONTEND_URL
}

const missing = ['MONGODB_URI', 'AUTH_SECRET', 'GROQ_API_KEY', 'SMTP_HOST', 'EMAIL_FROM'].filter((k) => !env[k])
if (missing.length) throw new Error(`backend/.env is missing: ${missing.join(', ')}`)
if (!env.FRONTEND_URL?.startsWith('https://')) {
  // Production mode needs an https FRONTEND_URL; until the AppSail URL is known, use the Vercel site.
  env.FRONTEND_URL = 'https://vivaxai.vercel.app'
  env.CORS_ORIGIN = env.FRONTEND_URL
  console.log('FRONTEND_URL not known yet: using the Vercel address for this first deploy. Re-run with --url <AppSail URL>.')
}

const template = JSON.parse(readFileSync('catalyst/appsail/app-config.template.json', 'utf8'))
writeFileSync(configPath, JSON.stringify({ ...template, env_variables: env }, null, '\t') + '\n')
console.log(`Wrote ${configPath} with ${Object.keys(env).length} environment variables (values not shown).`)

execSync('node scripts/catalyst-build.mjs', { stdio: 'inherit' })

const cli = process.platform === 'win32' ? 'catalyst.cmd' : 'catalyst'
// In CI there is no logged-in CLI: CATALYST_TOKEN comes from `catalyst token:generate`. On CI the CLI also
// ignores .catalystrc and needs --project and --org, where "org" is really the environment ID (see
// zcatalyst-cli lib/command_needs/rc.js), so both are taken from .catalystrc's default project.
const rc = JSON.parse(readFileSync('.catalystrc', 'utf8'))
const project = rc.projects.find((p) => p.idx === rc.defaults.project)
const target = project?.env.find((e) => e.idx === rc.defaults.env)
const auth = process.env.CATALYST_TOKEN
  ? ['--token', process.env.CATALYST_TOKEN, '--project', project.id, '--org', target.id, '--dc', process.env.CATALYST_DC ?? 'in']
  : []
const r = spawnSync(cli, ['deploy', '--only', 'appsail:vivaxai', ...auth], { stdio: ['inherit', 'pipe', 'pipe'], encoding: 'utf8', shell: process.platform === 'win32' })
process.stdout.write(r.stdout ?? '')
process.stderr.write(r.stderr ?? '')
// The CLI exits 0 even when it skipped the AppSail ("No components deployed!"): treat that as a failure.
if (r.status === 0 && /No components deployed|deploy skipped/i.test(`${r.stdout}${r.stderr}`)) {
  console.error('Catalyst deployed nothing (see above).')
  process.exit(1)
}
process.exit(r.status ?? 1)
