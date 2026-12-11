// Build and deploy HIRENZO (website + API in one AppSail service) to one environment of the HIRENZO Catalyst project.
//
//   node scripts/catalyst-deploy.mjs --env dev     → AppSail "hirenzo-dev"   (branch dev)
//   node scripts/catalyst-deploy.mjs --env qa      → AppSail "hirenzo-qa"    (branch qa)
//   Production deploys are performed in Catalyst Console; the Catalyst CLI deploy command targets Development only.
//   --url <https://…>   the environment's address (FRONTEND_URL / CORS_ORIGIN); otherwise catalyst/urls.json
//   --skip-build        reuse catalyst/appsail/build
//   --write-env         only write catalyst/environments/<development|qa|production>.env (the exact settings that
//                       environment gets — e.g. to paste into the Catalyst console for Production) and stop
//   CATALYST_TOKEN=<token>  deploy without a logged-in CLI (CI)
//
// Settings come from HIRENZO_ENV (CI) or catalyst/environments/<development|qa|production>.env,
// then are written into catalyst/appsail/app-config.json (git-ignored: it holds secrets). Values are never printed.
// After a deploy the AppSail address the CLI prints is saved in catalyst/urls.json (committed; not secret).
import { execSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'

const arg = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined)
const target = arg('--env') ?? 'dev'
const writeEnvOnly = process.argv.includes('--write-env')
if (target === 'prod' && !writeEnvOnly) {
  console.error('Production deployment is not supported by the Catalyst CLI (it targets Development only). Deploy Production from Catalyst Console.')
  process.exit(2)
}
const ENVIRONMENTS = { dev: 'hirenzo-dev', qa: 'hirenzo-qa' }
const appName = ENVIRONMENTS[target]
if (!appName && !(target === 'prod' && writeEnvOnly)) {
  console.error('Usage: node scripts/catalyst-deploy.mjs --env <dev|qa> [--url https://…] [--skip-build]')
  process.exit(2)
}
// The HIRENZO project; "org" is the Catalyst environment/organisation id the CLI needs with a token.
const PROJECT_ID = process.env.CATALYST_PROJECT_ID || '102781000000146003'
const ORG_ID = process.env.CATALYST_ORG_ID || '60094972413'
const configPath = 'catalyst/appsail/app-config.json'
const urlsPath = 'catalyst/urls.json'
const localEnvFile = `catalyst/environments/${{ dev: 'development', qa: 'qa', prod: 'production' }[target]}.env`

function readEnvText(text) {
  const out = {}
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
    if (!m) continue
    let v = m[2]
    if (/^".*"$|^'.*'$/.test(v)) v = v.slice(1, -1)
    out[m[1]] = v
  }
  return out
}

let env
if (process.env.HIRENZO_ENV && process.env.HIRENZO_ENV.trim()) env = readEnvText(process.env.HIRENZO_ENV)
else if (existsSync(localEnvFile)) env = readEnvText(readFileSync(localEnvFile, 'utf8'))
else throw new Error(`No settings for "${target}". Create ${localEnvFile} from its .env.example or set HIRENZO_ENV in CI.`)
// Catalyst provides the port (X_ZOHO_CATALYST_LISTEN_PORT) and the app listens on 0.0.0.0.
delete env.PORT
delete env.HOST
Object.assign(env, { NODE_ENV: 'production', HIRENZO_STAGE: target, RUN_WORKER: 'true', SIMULATION_LAB_ENABLED: 'false' })

const urls = existsSync(urlsPath) ? JSON.parse(readFileSync(urlsPath, 'utf8')) : {}
const urlArg = arg('--url')
const appUrl = (urlArg || env.FRONTEND_URL || urls[target] || '').replace(/\/$/, '')
if (appUrl && !/^https:\/\//.test(appUrl)) throw new Error('--url must be an https:// address')
if (appUrl) {
  env.FRONTEND_URL = appUrl
  env.CORS_ORIGIN = appUrl
} else {
  throw new Error(`No HTTPS URL for "${target}". Set FRONTEND_URL in ${localEnvFile}, update catalyst/urls.json, or pass --url.`)
}

const missing = ['MONGODB_URI', 'MONGODB_DB_NAME', 'AUTH_SECRET', 'GROQ_API_KEY', 'GOOGLE_CLIENT_ID', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASS', 'EMAIL_FROM', 'PISTON_URL'].filter((k) => !env[k])
if (missing.length) throw new Error(`${localEnvFile} is missing: ${missing.join(', ')}`)
if (env.LLM_PROVIDER !== 'groq') throw new Error('Catalyst environments require LLM_PROVIDER=groq.')
if (env.EMAIL_PROVIDER !== 'smtp') throw new Error('Catalyst environments require EMAIL_PROVIDER=smtp.')
if (env.CODE_RUNNER !== 'piston') throw new Error('Catalyst environments require CODE_RUNNER=piston.')
if (!(env.CASHFREE_APP_ID && env.CASHFREE_SECRET_KEY) && !(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET) && !env.UPI_PAYEE_VPA) {
  throw new Error('Configure Cashfree, Razorpay or UPI payments before deploying.')
}
if (Boolean(env.CASHFREE_APP_ID) !== Boolean(env.CASHFREE_SECRET_KEY)) throw new Error('CASHFREE_APP_ID and CASHFREE_SECRET_KEY must be configured together.')
if (Boolean(env.RAZORPAY_KEY_ID) !== Boolean(env.RAZORPAY_KEY_SECRET)) throw new Error('RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET must be configured together.')
if (target !== 'prod' && env.CASHFREE_APP_ID && env.CASHFREE_ENV !== 'sandbox') {
  throw new Error(`${target} must use Cashfree sandbox credentials. Refusing to deploy live payment credentials.`)
}
if (target !== 'prod' && env.RAZORPAY_KEY_ID && !env.RAZORPAY_KEY_ID.startsWith('rzp_test_')) {
  throw new Error(`${target} must use a Razorpay test key. Refusing to deploy live payment credentials.`)
}
if (target === 'dev' && !/_dev$/i.test(env.MONGODB_DB_NAME)) throw new Error('Development must use a dedicated database ending in _dev.')
if (target === 'qa' && !/_qa$/i.test(env.MONGODB_DB_NAME)) throw new Error('QA must use a dedicated database ending in _qa.')
if (target === 'prod' && /_(dev|qa)$/i.test(env.MONGODB_DB_NAME)) throw new Error('Production must not use a dev/qa database.')
if (target === 'prod' && env.CASHFREE_APP_ID && env.CASHFREE_ENV !== 'production') throw new Error('Production must use Cashfree production credentials.')
if (target === 'prod' && env.RAZORPAY_KEY_ID && !env.RAZORPAY_KEY_ID.startsWith('rzp_live_')) throw new Error('Production must use a Razorpay live key.')
if (target === 'prod' && env.RAZORPAY_KEY_ID && !env.RAZORPAY_WEBHOOK_SECRET) throw new Error('Production requires RAZORPAY_WEBHOOK_SECRET when Razorpay is enabled.')
console.log(`[${target}] database configured · Cashfree ${env.CASHFREE_APP_ID ? env.CASHFREE_ENV : 'off'}`)

if (process.argv.includes('--write-env')) {
  mkdirSync('catalyst/environments', { recursive: true })
  // Plain KEY=value lines (the Catalyst console and HITA's files use this form); values with spaces or # are quoted.
  const lines = Object.keys(env).sort().map((k) => `${k}=${/[\s#"']/.test(env[k]) ? JSON.stringify(env[k]) : env[k]}`)
  writeFileSync(localEnvFile, `# HIRENZO ${target} settings, written by scripts/catalyst-deploy.mjs --write-env (git-ignored: secrets).\n${lines.join('\n')}\n`)
  console.log(`[${target}] wrote ${localEnvFile}: ${lines.length} settings (values not shown)`)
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
