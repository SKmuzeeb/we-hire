import type { IncomingMessage, ServerResponse } from 'node:http'
import { waitUntil } from '@vercel/functions'
import type { FastifyInstance } from 'fastify'
import { buildServer } from './api/server.ts'
import type { AppContext } from './app/context.ts'
import { createContext } from './app/createContext.ts'
import { loadConfig } from './config/env.ts'
import { connectDatabase } from './db/client.ts'
import { flushLangfuse } from './observability/langfuse.ts'
import { redact } from './observability/redact.ts'
import { runBackground } from './services/background.ts'

/**
 * Vercel serverless entry. The website calls /api/*; Vercel routes those here
 * and the /api prefix is removed before Fastify sees the path. The app and the
 * database connection are built once per instance and reused by later requests.
 * After each response the instance keeps running for a while (waitUntil) to work
 * off due jobs — the serverless stand-in for the long-running worker.
 */
let ready: Promise<{ app: FastifyInstance; ctx: AppContext }> | null = null

async function init() {
  const cfg = loadConfig()
  const database = await connectDatabase(cfg.MONGODB_URI, cfg.MONGODB_DB_NAME, { maxPoolSize: 10 })
  const ctx = createContext(cfg, database)
  const app = await buildServer(ctx, { corsOrigin: cfg.CORS_ORIGIN, logger: true, trustProxy: true, cronSecret: cfg.CRON_SECRET, https: true })
  await app.ready()
  return { app, ctx }
}

/**
 * The route sends "/api/x?y=1" here as "/api?__path=/x&y=1" (or, on some runtimes, unchanged).
 * Either way, give Fastify "/x?y=1".
 */
export function originalPath(url: string) {
  const u = new URL(url, 'http://local')
  const given = u.searchParams.get('__path')
  u.searchParams.delete('__path')
  const path = given !== null ? given || '/' : u.pathname.replace(/^\/api(?=\/|$)/, '') || '/'
  const query = u.searchParams.toString()
  return `${path.startsWith('/') ? path : `/${path}`}${query ? `?${query}` : ''}`
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  let booted: { app: FastifyInstance; ctx: AppContext }
  try {
    booted = await (ready ??= init().catch((err) => {
      ready = null
      throw err
    }))
  } catch (err) {
    console.error(`[startup] ${redact(err instanceof Error ? err.message : String(err))}`)
    res.statusCode = 503
    res.setHeader('Content-Type', 'application/problem+json')
    res.end(JSON.stringify({ title: 'The service is starting or misconfigured. Try again shortly.', status: 503, code: 'service_unavailable' }))
    return
  }
  req.url = originalPath(req.url ?? '/')
  // Start the background run once the response is sent, so it sees the jobs this request just stored.
  const sent = new Promise<void>((resolve) => res.once('close', () => resolve()))
  booted.app.server.emit('request', req, res)
  waitUntil(sent.then(() => runBackground(booted.ctx, { budgetMs: 40_000, onError: (err) => console.error(`[background] ${redact(String(err))}`) })).then(flushLangfuse))
}
