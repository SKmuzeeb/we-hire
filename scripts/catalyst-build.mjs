// Zoho Catalyst AppSail build: one Node.js service that serves the API (/api/*) and the website.
//   catalyst/appsail/build/server.mjs   the Fastify backend + its dependencies, bundled with esbuild
//   catalyst/appsail/build/website/     the React website (Vite build), API base URL "/api"
// AppSail runs `node server.mjs` from the build folder (see catalyst/appsail/app-config.json).
// Run from the repository root: `node scripts/catalyst-build.mjs`, then `catalyst deploy appsail`.
import { execSync } from 'node:child_process'
import { cpSync, mkdirSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'

const out = 'catalyst/appsail/build'
rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })

// 1. Website. VITE_* values are baked into the bundle at build time.
execSync('npm --prefix frontend run build', { stdio: 'inherit', env: { ...process.env, VITE_API_BASE_URL: process.env.VITE_API_BASE_URL ?? '/api' } })
cpSync('frontend/dist', `${out}/website`, { recursive: true })

// 2. API: same bundling as the Vercel build, from the Catalyst entry point.
const { build } = createRequire(import.meta.url)('./../backend/node_modules/esbuild/lib/main.js')
await build({
  entryPoints: ['backend/src/catalyst.ts'],
  outfile: `${out}/server.mjs`,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  // Optional MongoDB driver add-ons we do not use; the driver handles them being absent.
  external: ['kerberos', '@mongodb-js/zstd', '@aws-sdk/credential-providers', 'gcp-metadata', 'snappy', 'socks', 'aws4', 'mongodb-client-encryption'],
  // Some dependencies are CommonJS and call require(); give the ES module one.
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  legalComments: 'none',
  logLevel: 'warning',
})
console.log(`Catalyst AppSail build ready in ${out} (server.mjs + website/)`)
