// Build and deploy HIRENZO (website + API in one AppSail service) to one environment of the HIRENZO Catalyst project.
//
//   node scripts/catalyst-deploy.mjs --env dev     → AppSail "hirenzo-dev"   (branch dev)
//   node scripts/catalyst-deploy.mjs --env qa      → AppSail "hirenzo-qa"    (branch qa)
//   node scripts/catalyst-deploy.mjs --env prod    → AppSail "hirenzo"       (branch main)
//   --url <https://…>   the environment's address (FRONTEND_URL / CORS_ORIGIN); otherwise catalyst/urls.json
//   --skip-build        reuse catalyst/appsail/build
//   --write-env         only write catalyst/environments/<development|qa|production>.env (the exact settings that
//                       environment gets — e.g. to paste into the Catalyst console for Production) and stop
//   CATALYST_TOKEN=<token>  deploy without a logged-in CLI (CI)
//
// Settings come from backend/.env (CI writes it from the BACKEND_ENV_B64 secret) with the overrides below, and are
// written into catalyst/appsail/app-config.json (git-ignored: it holds secrets). Values are never printed.
// After a deploy the AppSail address the CLI prints is saved in catalyst/urls.json (committed; not secret).
import { execSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'

const arg = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined)
const ENVIRONMENTS = { dev: 'hirenzo-dev', qa: 'hirenzo-qa', prod: 'hirenzo' }
const target = arg('--env') ?? 'dev'
const appName = ENVIRONMENTS[target]
if (!appName) {
  console.error('Usage: node scripts/catalyst-deploy.mjs --env <dev|qa|prod> [--url https://…] [--skip-build]')
  process.exit(2)
}
// The HIRENZO project; "org" is the Catalyst environment/organisation id the CLI needs with a token.
const PROJECT_ID = process.env.CATALYST_PROJECT_ID || '102781000000146003'
const ORG_ID = process.env.CATALYST_ORG_ID || '60094972413'
const configPath = 'catalyst/appsail/app-config.json'
const urlsPath = 'catalyst/urls.json'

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
Object.assign(env, { NODE_ENV: 'production', RUN_WORKER: 'true', SIMULATION_LAB_ENABLED: 'false' })

// Each environment has its own database in the same Atlas cluster (like HITA's hita_dev / hita_qa / production):
// production keeps MONGODB_DB_NAME from backend/.env (the live data); dev and qa get <name>_dev / <name>_qa.
const baseDb = env.MONGODB_DB_NAME || 'wehire'
if (target !== 'prod') env.MONGODB_DB_NAME = `${baseDb}_${target}`
// Payments: dev and qa use the Cashfree sandbox (test) keys, so no real money moves there; production the live keys.
const sandbox = { id: env.CASHFREE_SANDBOX_APP_ID, secret: env.CASHFREE_SANDBOX_SECRET_KEY }
delete env.CASHFREE_SANDBOX_APP_ID
delete env.CASHFREE_SANDBOX_SECRET_KEY
if (target !== 'prod') {
  if (sandbox.id && sandbox.secret) Object.assign(env, { CASHFREE_APP_ID: sandbox.id, CASHFREE_SECRET_KEY: sandbox.secret, CASHFREE_ENV: 'sandbox' })
  else if (env.CASHFREE_ENV === 'production') {
    // No sandbox keys: switch payments off rather than take real money in a test environment.
    Object.assign(env, { CASHFREE_APP_ID: '', CASHFREE_SECRET_KEY: '', CASHFREE_ENV: 'sandbox' })
    console.warn(`[${target}] no CASHFREE_SANDBOX_* keys: Cashfree is off in this environment.`)
  }
}
if (target === 'prod' && env.MONGODB_DB_NAME !== baseDb) throw new Error('production must use the main database')
console.log(`[${target}] database ${env.MONGODB_DB_NAME} · Cashfree ${env.CASHFREE_ENV || 'off'}`)

const urls = existsSync(urlsPath) ? JSON.parse(readFileSync(urlsPath, 'utf8')) : {}
const urlArg = arg('--url')
const appUrl = (urlArg || urls[target] || '').replace(/\/$/, '')
if (appUrl && !/^https:\/\//.test(appUrl)) throw new Error('--url must be an https:// address')
if (appUrl) {
  env.FRONTEND_URL = appUrl
  env.CORS_ORIGIN = appUrl
} else {
  // First deploy of this environment: the address is known only afterwards; the script then redeploys with it.
  env.FRONTEND_URL = 'https://vivaxai.vercel.app'
  env.CORS_ORIGIN = env.FRONTEND_URL
}

const missing = ['MONGODB_URI', 'AUTH_SECRET', 'GROQ_API_KEY', 'SMTP_HOST', 'EMAIL_FROM'].filter((k) => !env[k])
if (missing.length) throw new Error(`backend/.env is missing: ${missing.join(', ')}`)
if (target !== 'prod' && env.CASHFREE_ENV === 'production') console.warn(`[${target}] note: Cashfree PRODUCTION keys in a non-production environment (real money).`)

if (process.argv.includes('--write-env')) {
  const file = `catalyst/environments/${{ dev: 'development', qa: 'qa', prod: 'production' }[target]}.env`
  mkdirSync('catalyst/environments', { recursive: true })
  // Plain KEY=value lines (the Catalyst console and HITA's files use this form); values with spaces or # are quoted.
  const lines = Object.keys(env).sort().map((k) => `${k}=${/[\s#"']/.test(env[k]) ? JSON.stringify(env[k]) : env[k]}`)
  writeFileSync(file, `# HIRENZO ${target} settings, written by scripts/catalyst-deploy.mjs --write-env (git-ignored: secrets).\n${lines.join('\n')}\n`)
  console.log(`[${target}] wrote ${file}: ${lines.length} settings (values not shown)`)
  process.exit(0)
}

const template = JSON.parse(readFileSync('catalyst/appsail/app-config.template.json', 'utf8'))
const writeConfig = () => writeFileSync(configPath, JSON.stringify({ ...template, env_variables: env }, null, '\t') + '\n')
writeConfig()
console.log(`[${target}] ${configPath}: ${Object.keys(env).length} settings (values not shown)`)

if (!process.argv.includes('--skip-build')) execSync('node scripts/catalyst-build.mjs', { stdio: 'inherit' })

const cli = process.platform === 'win32' ? 'catalyst.cmd' : 'catalyst'
function deploy() {
  const args = ['deploy', '--only', `appsail:${appName}`, '--project', PROJECT_ID, '--org', ORG_ID]
  if (process.env.CATALYST_TOKEN) args.push('--token', process.env.CATALYST_TOKEN, '--dc', process.env.CATALYST_DC ?? 'in')
  console.log(`[${target}] deploying AppSail "${appName}" to project ${PROJECT_ID}…`)
  const r = spawnSync(cli, args, { stdio: ['inherit', 'pipe', 'pipe'], encoding: 'utf8', shell: process.platform === 'win32' })
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`
  process.stdout.write(r.stdout ?? '')
  process.stderr.write(r.stderr ?? '')
  // The CLI exits 0 even when it skipped the AppSail ("No components deployed!"): treat that as a failure.
  if (r.status === 0 && /No components deployed|deploy skipped/i.test(out)) {
    console.error('Catalyst deployed nothing (see above).')
    process.exit(1)
  }
  if (r.status !== 0) process.exit(r.status ?? 1)
  return out
}

const out = deploy()
const printed = out.match(/https:\/\/[a-z0-9-]+(?:\.development)?\.catalystappsail\.in/i)?.[0]
if (printed && printed !== appUrl) {
  urls[target] = printed
  writeFileSync(urlsPath, JSON.stringify(urls, null, 2) + '\n')
  console.log(`[${target}] address ${printed} saved in ${urlsPath}`)
  if (!appUrl) {
    // Now that the address is known, deploy once more so links in emails and CORS use it.
    env.FRONTEND_URL = printed
    env.CORS_ORIGIN = printed
    writeConfig()
    deploy()
  }
}
const health = (appUrl || printed || '').replace(/\/$/, '')
if (health) console.log(`[${target}] live at ${health}  (health: ${health}/api/health)`)
