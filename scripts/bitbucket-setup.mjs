// One-time (and re-runnable) Bitbucket setup for hiretarget/hiretarget: tests only, no deploys and no
// secrets on Bitbucket (Catalyst deploys run from GitHub Actions).
//
//   node scripts/bitbucket-setup.mjs            enable Pipelines, push main -> dev + master
//   node scripts/bitbucket-setup.mjs --no-push  only enable Pipelines
//
// Reads BITBUCKET_EMAIL and BITBUCKET_API_TOKEN from .bitbucket.env (git-ignored). The token needs the
// scopes read/write:repository:bitbucket and read/write:pipeline:bitbucket. It is never printed.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const WORKSPACE = 'hiretarget'
const REPO = 'hiretarget'

const local = Object.fromEntries(
  readFileSync('.bitbucket.env', 'utf8')
    .split(/\r?\n/)
    .map((l) => l.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/))
    .filter(Boolean)
    .map((m) => [m[1], m[2]]),
)
if (!local.BITBUCKET_EMAIL || !local.BITBUCKET_API_TOKEN) throw new Error('.bitbucket.env needs BITBUCKET_EMAIL and BITBUCKET_API_TOKEN')

const auth = `Basic ${Buffer.from(`${local.BITBUCKET_EMAIL}:${local.BITBUCKET_API_TOKEN}`).toString('base64')}`
const res = await fetch(`https://api.bitbucket.org/2.0/repositories/${WORKSPACE}/${REPO}/pipelines_config`, {
  method: 'PUT',
  headers: { Authorization: auth, 'Content-Type': 'application/json' },
  body: JSON.stringify({ enabled: true }),
})
if (!res.ok) throw new Error(`Bitbucket: ${res.status} ${(await res.text()).slice(0, 300)}`)
console.log('Pipelines: enabled')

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
