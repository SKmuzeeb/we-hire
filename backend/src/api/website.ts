import { readFile, stat } from 'node:fs/promises'
import { extname, join, normalize, sep } from 'node:path'
import type { FastifyInstance } from 'fastify'

/**
 * Serves the built React website from the API process (Zoho Catalyst AppSail), so the
 * website and the API share one origin exactly as on Vercel: the API lives under /api,
 * everything else is the single-page app.
 *
 * The URL split happens in buildServer's rewriteUrl: "/api/x" → "/x" (API routes are
 * unchanged), any other path → WEBSITE_PREFIX + path, handled here.
 */
export const WEBSITE_PREFIX = '/__website'

// Same policy as the Vercel build (scripts/vercel-build.mjs); keep the two in sync.
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval' https://checkout.razorpay.com https://sdk.cashfree.com https://accounts.google.com/gsi/client",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com/gsi/style",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob: https://*.razorpay.com https://*.cashfree.com https://*.googleusercontent.com",
  "media-src 'self' blob:",
  "connect-src 'self' https://api.razorpay.com https://lumberjack.razorpay.com https://*.cashfree.com https://accounts.google.com/gsi/",
  'frame-src https://accounts.google.com/gsi/ https://www.loom.com https://www.youtube-nocookie.com https://api.razorpay.com https://checkout.razorpay.com https://*.cashfree.com',
  "worker-src 'self' blob:",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self' https://*.cashfree.com",
].join('; ')

const PAGE_HEADERS: Record<string, string> = {
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  // Candidates need the microphone (and camera for video interviews) on this site only.
  'Permissions-Policy': 'camera=(self), microphone=(self), geolocation=(), payment=(self "https://api.razorpay.com" "https://sdk.cashfree.com" "https://sandbox.cashfree.com" "https://api.cashfree.com")',
  'Content-Security-Policy': CSP,
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.glb': 'model/gltf-binary',
  '.wasm': 'application/wasm',
  '.mp3': 'audio/mpeg',
  '.txt': 'text/plain; charset=utf-8',
}

/**
 * Search engines. Only the live site is indexed. Non-production hosts receive noindex headers while their
 * robots.txt stays crawlable so search engines can see the directive; private API and interview routes remain blocked.
 */
const LIVE_ORIGIN = 'https://hirenzo.hiretarget.in'
export const isNonProductionHost = (host: string) => {
  const normalized = host.toLowerCase().replace(/:\d+$/, '')
  return /(^|[-.])(dev|qa|staging)([-.]|$)/.test(normalized) ||
    normalized === 'localhost' ||
    normalized.startsWith('127.') ||
    normalized.endsWith('.catalystappsail.in') ||
    normalized.endsWith('.vercel.app')
}
const robotsTxt = () =>
  `User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /interview/\n\nSitemap: ${LIVE_ORIGIN}/sitemap.xml\n`
const noindexHtml = (html: string) =>
  html.replace(/<meta\s+name=["']robots["'][^>]*>\s*/gi, '')
    .replace('</head>', '<meta name="robots" content="noindex, nofollow" />\n  </head>')
// Public pages only: everything else needs a login, and candidate interview links are private.
const sitemapXml = () =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>${LIVE_ORIGIN}/</loc><lastmod>${new Date().toISOString().slice(0, 10)}</lastmod><changefreq>weekly</changefreq><priority>1.0</priority></url>\n</urlset>\n`

/** "/api/..." goes to the API; everything else to the website. */
export function splitUrl(url: string): string {
  if (url === '/api' || url.startsWith('/api/') || url.startsWith('/api?')) return url.slice(4) || '/'
  return `${WEBSITE_PREFIX}${url}`
}

export function registerWebsite(app: FastifyInstance, dir: string) {
  const root = normalize(dir.endsWith(sep) ? dir : dir + sep)

  const send = async (path: string) => {
    const file = normalize(join(root, path))
    if (!file.startsWith(root)) return null // no "../" escapes
    try {
      if (!(await stat(file)).isFile()) return null
      return { file, body: await readFile(file) }
    } catch {
      return null
    }
  }

  app.get(`${WEBSITE_PREFIX}/*`, async (req, reply) => {
    const path = decodeURIComponent((req.params as { '*': string })['*'].split('?')[0] ?? '')
    const host = (String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '').split(',')[0] ?? '').trim()
    if (host.toLowerCase().replace(/:\d+$/, '') === 'www.hirenzo.hiretarget.in') {
      const target = new URL(req.url, LIVE_ORIGIN)
      target.pathname = target.pathname.replace(/^\/__website(?=\/|$)/, '') || '/'
      return reply.code(301).header('Location', target.toString()).send()
    }
    const indexable = !isNonProductionHost(host)
    reply.headers(PAGE_HEADERS)
    if (!indexable) reply.header('X-Robots-Tag', 'noindex, nofollow')
    if (path === 'robots.txt') return reply.header('Cache-Control', 'public, max-age=3600').type('text/plain; charset=utf-8').send(robotsTxt())
    if (path === 'sitemap.xml') return reply.header('Cache-Control', 'public, max-age=3600').type('application/xml; charset=utf-8').send(sitemapXml())
    const asset = path ? await send(path) : null
    if (asset) {
      // Vite file names carry a content hash, so assets can be cached for a year.
      reply.header('Cache-Control', path.startsWith('assets/') || path.startsWith('models/') ? 'public, max-age=31536000, immutable' : 'public, max-age=300')
      const body = !indexable && extname(asset.file).toLowerCase() === '.html'
        ? Buffer.from(noindexHtml(asset.body.toString('utf8')))
        : asset.body
      return reply.type(TYPES[extname(asset.file).toLowerCase()] ?? 'application/octet-stream').send(body)
    }
    // A missing file with an extension is a real 404; anything else is an app route (SPA fallback).
    if (extname(path)) return reply.status(404).type('text/plain; charset=utf-8').send('Not found')
    const index = await send('index.html')
    if (!index) return reply.status(503).type('text/plain; charset=utf-8').send('Website build missing')
    reply.header('Cache-Control', 'no-cache')
    const body = indexable ? index.body : Buffer.from(noindexHtml(index.body.toString('utf8')))
    return reply.type('text/html; charset=utf-8').send(body)
  })
}
