// Vercel build (Build Output API v3): one project, one domain.
//   /api/*  → a Node.js serverless function (the Fastify backend, bundled with esbuild)
//   /*      → the React website (static files, with a single-page-app fallback)
// Same origin, so the browser needs no CORS and the API URL is simply "/api".
// Run by Vercel (see vercel.json); locally: `node scripts/vercel-build.mjs`.
import { execSync } from 'node:child_process'
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const out = '.vercel/output'
const fn = `${out}/functions/api.func`
rmSync(out, { recursive: true, force: true })
mkdirSync(fn, { recursive: true })

// 1. Website. VITE_* values are baked into the bundle at build time.
execSync('npm --prefix frontend run build', { stdio: 'inherit', env: { ...process.env, VITE_API_BASE_URL: process.env.VITE_API_BASE_URL ?? '/api' } })
cpSync('frontend/dist', `${out}/static`, { recursive: true })

// 2. API: bundle the backend and its dependencies into one ES module.
const { build } = createRequire(import.meta.url)('./../backend/node_modules/esbuild/lib/main.js')
await build({
  entryPoints: ['backend/src/vercel.ts'],
  outfile: `${fn}/index.mjs`,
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
writeFileSync(
  `${fn}/.vc-config.json`,
  JSON.stringify({ runtime: 'nodejs22.x', handler: 'index.mjs', launcherType: 'Nodejs', shouldAddHelpers: false, supportsResponseStreaming: false, maxDuration: 60 }, null, 2),
)

// 3. Routing, security headers and the daily background run.
const csp = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval' https://checkout.razorpay.com https://sdk.cashfree.com https://accounts.google.com/gsi/client",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com/gsi/style",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob: https://*.razorpay.com https://*.cashfree.com https://*.googleusercontent.com",
  "media-src 'self' blob:",
  "connect-src 'self' https://api.razorpay.com https://lumberjack.razorpay.com https://*.cashfree.com https://accounts.google.com/gsi/",
  // The product walkthrough video on the welcome and billing screens.
  'frame-src https://accounts.google.com/gsi/ https://www.loom.com https://www.youtube-nocookie.com https://api.razorpay.com https://checkout.razorpay.com https://*.cashfree.com',
  "worker-src 'self' blob:",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self' https://*.cashfree.com",
].join('; ')
const securityHeaders = {
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  // Candidates need the microphone (and camera for video interviews) on this site only.
  'Permissions-Policy': 'camera=(self), microphone=(self), geolocation=(), payment=(self "https://api.razorpay.com" "https://sdk.cashfree.com" "https://sandbox.cashfree.com" "https://api.cashfree.com")',
  'Content-Security-Policy': csp,
}
writeFileSync(
  `${out}/config.json`,
  JSON.stringify(
    {
      version: 3,
      routes: [
        { src: '/(.*)', headers: securityHeaders, continue: true },
        { src: '/assets/(.*)', headers: { 'Cache-Control': 'public, max-age=31536000, immutable' }, continue: true },
        // The camera-check model (versioned folder name): downloaded once per browser.
        { src: '/models/(.*)', headers: { 'Cache-Control': 'public, max-age=31536000, immutable' }, continue: true },
        // The path after /api is passed along so the function can rebuild the original URL.
        { src: '^/api(/.*)?$', dest: '/api?__path=$1' },
        { handle: 'filesystem' },
        { src: '/(.*)', dest: '/index.html' },
      ],
      crons: [{ path: '/api/internal/tick', schedule: '0 6 * * *' }],
    },
    null,
    2,
  ),
)
console.log('Build output ready in .vercel/output (static site + /api function)')
