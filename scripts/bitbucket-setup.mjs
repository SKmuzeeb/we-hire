// One-time (and re-runnable) Bitbucket Pipelines setup for hiretarget/hiretarget.
//
//   node scripts/bitbucket-setup.mjs            enable Pipelines, store deploy variables, push main -> dev + master
//   node scripts/bitbucket-setup.mjs --no-push  only the Pipelines settings and variables
//
// Reads BITBUCKET_EMAIL and BITBUCKET_API_TOKEN from .bitbucket.env (git-ignored). The token needs the
// scopes read/write:repository:bitbucket, read/write:pipeline:bitbucket and admin:pipeline:bitbucket.
// Secret values are sent only to Bitbucket (as secured variables) and are never printed.
import { execSync, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const WORKSPACE = 'hiretarget'
const REPO = 'hiretarget'
const APP_URL = 'https://vivaxai-50047470751.development.catalystappsail.in'

const local = Object.fromEntries(
  readFileSync('.bitbucket.env', 'utf8')
    .split(/\r?\n/)
    .map((l) => l.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/))
    .filter(Boolean)
    .map((m) => [m[1], m[2]]),
)
if (!local.BITBUCKET_EMAIL || !local.BITBUCKET_API_TOKEN) throw new Error('.bitbucket.env needs BITBUCKET_EMAIL and BITBUCKET_API_TOKEN')

const auth = `Basic ${Buffer.from(`${local.BITBUCKET_EMAIL}:${local.BITBUCKET_API_TOKEN}`).toString('base64')}`
const base = `https://api.bitbucket.org/2.0/repositories/${WORKSPACE}/${REPO}`
async function bb(method, path, body) {
  const res = await fetch(`${base}${path}`, { method, headers: { Authorization: auth, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })
  if (!res.ok) throw new Error(`Bitbucket ${method} ${path}: ${res.status} ${(await res.text()).slice(0, 300)}`)
  return res.status === 204 ? null : res.json()
}

await bb('PUT', '/pipelines_config', { enabled: true })
console.log('Pipelines: enabled')

// Catalyst CLI token for CI, generated from the CLI logged in on this PC.
const cli = process.platform === 'win32' ? 'catalyst.cmd' : 'catalyst'
const out = execSync(`${cli} token:generate`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
const token = out.match(/[A-Za-z0-9._-]{40,}/g)?.at(-1)
if (!token) throw new Error('Could not read the token from `catalyst token:generate` (output not shown).')

const variables = {
  BACKEND_ENV_B64: { value: readFileSync('backend/.env').toString('base64'), secured: true },
  CATALYST_TOKEN: { value: token, secured: true },
  CATALYST_APP_URL: { value: APP_URL, secured: false },
}
const existing = (await bb('GET', '/pipelines_config/variables?pagelen=100')).values
for (const [key, v] of Object.entries(variables)) {
  const found = existing.find((e) => e.key === key)
  if (found) await bb('PUT', `/pipelines_config/variables/${encodeURIComponent(found.uuid)}`, { key, ...v })
  else await bb('POST', '/pipelines_config/variables', { key, ...v })
  console.log(`Variable ${key}: ${found ? 'updated' : 'added'}${v.secured ? ' (secured)' : ''}`)
}

if (!process.argv.includes('--no-push')) {
  // The token reaches git through an env-only credential helper, never the URL or git config.
  const helper = '!f() { echo username=x-bitbucket-api-token-auth; echo "password=$BB_TOKEN"; }; f'
  const remote = `https://bitbucket.org/${WORKSPACE}/${REPO}.git`
  for (const branch of ['dev', 'master']) {
    const r = spawnSync('git', ['-c', 'credential.helper=', '-c', `credential.helper=${helper}`, 'push', remote, `main:${branch}`], {
      stdio: 'inherit',
      env: { ...process.env, BB_TOKEN: local.BITBUCKET_API_TOKEN, GIT_TERMINAL_PROMPT: '0' },
    })
    if (r.status !== 0) process.exit(r.status ?? 1)
    console.log(`Pushed main -> ${branch}`)
  }
}
