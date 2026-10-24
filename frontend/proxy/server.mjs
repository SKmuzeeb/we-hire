// Exterview local AI dev proxy.
//
// Keeps provider API keys OUT of the browser. The frontend calls this proxy;
// the proxy forwards to Groq (or Gemini) using keys from proxy/.env.
// Development helper only: binds to 127.0.0.1, allows only configured origins,
// validates request shape, and applies a simple rate limit. Not a production backend.
//
// Run: npm run proxy   (Node 22.9+ for --env-file-if-exists)

import http from 'node:http'

const PORT = Number(process.env.PROXY_PORT ?? 8787)
const HOST = '127.0.0.1'
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS ?? 'http://localhost:5173,http://127.0.0.1:5173')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)

const GROQ_API_KEY = process.env.GROQ_API_KEY ?? ''
const GEMINI_API_KEY = process.env.GEMINI_API_KEY ?? ''
const LLM_PROVIDER = process.env.LLM_PROVIDER ?? (GROQ_API_KEY ? 'groq' : GEMINI_API_KEY ? 'gemini' : 'groq')

const LLM = {
  groq: {
    url: 'https://api.groq.com/openai/v1/chat/completions',
    key: GROQ_API_KEY,
    model: process.env.GROQ_MODEL ?? 'openai/gpt-oss-20b',
  },
  gemini: {
    // Gemini's OpenAI-compatible endpoint.
    url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    key: GEMINI_API_KEY,
    model: process.env.GEMINI_MODEL ?? 'gemini-2.5-flash',
  },
}[LLM_PROVIDER]

if (!LLM) {
  console.error(`Unknown LLM_PROVIDER "${LLM_PROVIDER}". Use "groq" or "gemini".`)
  process.exit(1)
}

const WHISPER = {
  url: 'https://api.groq.com/openai/v1/audio/transcriptions',
  key: GROQ_API_KEY,
  model: process.env.WHISPER_MODEL ?? 'whisper-large-v3-turbo',
}

const UPSTREAM_TIMEOUT_MS = 20_000
const MAX_JSON_BYTES = 64 * 1024
const MAX_AUDIO_BYTES = 10 * 1024 * 1024
const LANGUAGES = new Set(['en', 'hi', 'te'])

// Simple fixed-window rate limit for the whole process.
const RATE_LIMIT = Number(process.env.RATE_LIMIT_PER_MIN ?? 60)
let windowStart = Date.now()
let windowCount = 0
function rateLimited() {
  const now = Date.now()
  if (now - windowStart > 60_000) {
    windowStart = now
    windowCount = 0
  }
  return ++windowCount > RATE_LIMIT
}

function corsHeaders(origin) {
  if (!origin || !ALLOWED_ORIGINS.includes(origin)) return {}
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Tenant-Id',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  }
}

function send(res, status, body, origin) {
  res.writeHead(status, { 'Content-Type': 'application/json', ...corsHeaders(origin) })
  res.end(JSON.stringify(body))
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (c) => {
      size += c.length
      if (size > limit) {
        reject(Object.assign(new Error('Payload too large'), { status: 413 }))
        req.destroy()
      } else chunks.push(c)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

function validMessages(messages) {
  return (
    Array.isArray(messages) &&
    messages.length > 0 &&
    messages.length <= 4 &&
    messages.every((m) => (m.role === 'system' || m.role === 'user') && typeof m.content === 'string' && m.content.length <= 8000)
  )
}

async function handleChat(req, res, origin) {
  if (!LLM.key) return send(res, 503, { error: `No API key configured for ${LLM_PROVIDER}` }, origin)
  let payload
  try {
    payload = JSON.parse((await readBody(req, MAX_JSON_BYTES)).toString('utf8'))
  } catch (e) {
    return send(res, e.status ?? 400, { error: e.status ? e.message : 'Invalid JSON' }, origin)
  }
  if (!validMessages(payload.messages)) return send(res, 400, { error: 'Invalid messages' }, origin)

  const upstream = await fetch(LLM.url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${LLM.key}` },
    body: JSON.stringify({
      model: LLM.model,
      messages: payload.messages,
      temperature: 0.3,
      max_tokens: 800,
      response_format: { type: 'json_object' },
      // gpt-oss models reason before answering; keep it short for conversational turns.
      ...(LLM.model.startsWith('openai/gpt-oss') ? { reasoning_effort: 'low' } : {}),
    }),
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
  })
  if (!upstream.ok) {
    const detail = (await upstream.text()).slice(0, 300)
    console.warn(`[chat] upstream ${upstream.status}: ${detail}`)
    return send(res, upstream.status === 429 ? 429 : upstream.status === 401 ? 401 : 502, { error: `Upstream ${upstream.status}` }, origin)
  }
  const data = await upstream.json()
  send(res, 200, { content: data.choices?.[0]?.message?.content ?? '' }, origin)
}

async function handleTranscribe(req, res, origin, url) {
  if (!WHISPER.key) return send(res, 503, { error: 'Transcription needs GROQ_API_KEY' }, origin)
  const language = url.searchParams.get('language') ?? 'en'
  if (!LANGUAGES.has(language)) return send(res, 400, { error: 'Unsupported language' }, origin)
  const contentType = (req.headers['content-type'] ?? 'audio/webm').split(';')[0]
  if (!contentType.startsWith('audio/')) return send(res, 415, { error: 'Expected audio/*' }, origin)
  let audio
  try {
    audio = await readBody(req, MAX_AUDIO_BYTES)
  } catch (e) {
    return send(res, e.status ?? 400, { error: e.message }, origin)
  }
  if (audio.length === 0) return send(res, 400, { error: 'Empty audio' }, origin)

  const ext = contentType.includes('ogg') ? 'ogg' : contentType.includes('mp4') ? 'm4a' : 'webm'
  const form = new FormData()
  form.append('file', new Blob([audio], { type: contentType }), `chunk.${ext}`)
  form.append('model', WHISPER.model)
  form.append('language', language)
  form.append('response_format', 'json')

  const upstream = await fetch(WHISPER.url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${WHISPER.key}` },
    body: form,
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
  })
  if (!upstream.ok) {
    console.warn(`[transcribe] upstream ${upstream.status}: ${(await upstream.text()).slice(0, 300)}`)
    return send(res, upstream.status === 429 ? 429 : 502, { error: `Upstream ${upstream.status}` }, origin)
  }
  const data = await upstream.json()
  send(res, 200, { text: data.text ?? '' }, origin)
}

const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin
  const url = new URL(req.url ?? '/', `http://${HOST}:${PORT}`)

  if (origin && !ALLOWED_ORIGINS.includes(origin)) return send(res, 403, { error: 'Origin not allowed' })
  if (req.method === 'OPTIONS') {
    res.writeHead(204, corsHeaders(origin))
    return res.end()
  }

  try {
    if (req.method === 'GET' && url.pathname === '/api/health') {
      return send(
        res,
        200,
        {
          ok: true,
          llm: { provider: LLM_PROVIDER, model: LLM.model, configured: Boolean(LLM.key) },
          transcription: { configured: Boolean(WHISPER.key), model: WHISPER.model },
        },
        origin,
      )
    }
    if (req.method === 'POST' && (url.pathname === '/api/ai/chat' || url.pathname === '/api/ai/transcribe')) {
      if (rateLimited()) return send(res, 429, { error: 'Proxy rate limit reached' }, origin)
      return url.pathname === '/api/ai/chat' ? await handleChat(req, res, origin) : await handleTranscribe(req, res, origin, url)
    }
    send(res, 404, { error: 'Not found' }, origin)
  } catch (err) {
    const timeout = err?.name === 'TimeoutError'
    console.warn(`[proxy] ${timeout ? 'upstream timeout' : err?.message ?? err}`)
    if (!res.headersSent) send(res, timeout ? 504 : 502, { error: timeout ? 'Upstream timeout' : 'Proxy error' }, origin)
  }
})

server.listen(PORT, HOST, () => {
  console.log(`Exterview AI proxy on http://${HOST}:${PORT}`)
  console.log(`  LLM: ${LLM_PROVIDER} · ${LLM.model} · key ${LLM.key ? 'configured' : 'MISSING'}`)
  console.log(`  Transcription: ${WHISPER.model} · key ${WHISPER.key ? 'configured' : 'MISSING (needs GROQ_API_KEY)'}`)
  console.log(`  Allowed origins: ${ALLOWED_ORIGINS.join(', ')}`)
})
