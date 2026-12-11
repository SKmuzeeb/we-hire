import { NodeTracerProvider } from '@opentelemetry/sdk-trace-node'
import { LangfuseSpanProcessor } from '@langfuse/otel'
import { propagateAttributes, setLangfuseTracerProvider, startActiveObservation } from '@langfuse/tracing'
import { CallbackHandler } from '@langfuse/langchain'
import type { AppConfig } from '../config/env.ts'
import { redact } from './redact.ts'

/**
 * Langfuse tracing (SDK v6, OpenTelemetry based). Every AI call becomes a
 * "generation" (model, input, output, tokens, latency) and every LangGraph
 * step a span, grouped per interview as a Langfuse session.
 *
 * Off unless both keys are set. Tracing is best effort: a Langfuse error is
 * logged and ignored, it never fails an interview or a request.
 */
let provider: NodeTracerProvider | null = null

const maskText = (s: string) =>
  redact(s)
    .replace(/\b(sk|pk)-lf-[A-Za-z0-9-]{8,}/g, '<redacted-key>')
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '<email>')
    .replace(/(?<!\d)(?:\+?91[ -]?)?[6-9]\d{9}(?!\d)/g, '<phone>')

/** Secrets, emails and phone numbers never leave the server, even inside a candidate's answer. */
export function maskForLangfuse({ data }: { data: unknown }): unknown {
  if (typeof data === 'string') return maskText(data)
  if (data && typeof data === 'object') {
    try {
      return JSON.parse(maskText(JSON.stringify(data)))
    } catch {
      return '<unserialisable>'
    }
  }
  return data
}

export function initLangfuse(cfg: Pick<AppConfig, 'LANGFUSE_PUBLIC_KEY' | 'LANGFUSE_SECRET_KEY' | 'LANGFUSE_BASE_URL' | 'NODE_ENV'>): boolean {
  if (provider) return true
  if (!cfg.LANGFUSE_PUBLIC_KEY || !cfg.LANGFUSE_SECRET_KEY) return false
  try {
    const processor = new LangfuseSpanProcessor({
      publicKey: cfg.LANGFUSE_PUBLIC_KEY,
      secretKey: cfg.LANGFUSE_SECRET_KEY,
      baseUrl: cfg.LANGFUSE_BASE_URL,
      environment: cfg.NODE_ENV,
      mask: maskForLangfuse,
    })
    provider = new NodeTracerProvider({ spanProcessors: [processor] })
    // register() installs the async context manager, so LangGraph spans and generations nest under the active trace.
    provider.register()
    setLangfuseTracerProvider(provider)
    return true
  } catch (err) {
    console.warn('[langfuse] setup failed, tracing off:', err instanceof Error ? err.message : String(err))
    provider = null
    return false
  }
}

export const langfuseEnabled = () => provider !== null

/** Send queued traces. Serverless instances call this after each response (waitUntil). */
export async function flushLangfuse(): Promise<void> {
  if (!provider) return
  await Promise.race([provider.forceFlush().catch(() => undefined), new Promise((r) => setTimeout(r, 4000))])
}

export async function shutdownLangfuse(): Promise<void> {
  if (!provider) return
  await flushLangfuse()
  await provider.shutdown().catch(() => undefined)
}

export interface TraceInfo {
  /** Stable, verb-first name, e.g. "evaluate-interview". */
  name: string
  /** Groups traces in Langfuse "Sessions": the interview id. */
  sessionId?: string
  /** The company (tenant) id; never a person's name or email. */
  userId?: string
  input?: unknown
}

/** Run `work` inside a trace (a child span when a trace is already active). Without Langfuse it just runs `work`. */
export async function withTrace<T>(info: TraceInfo, work: () => Promise<T>, output?: (r: T) => unknown): Promise<T> {
  if (!provider) return work()
  return propagateAttributes({ traceName: info.name, sessionId: info.sessionId, userId: info.userId, tags: ['vivaxai'] }, () =>
    startActiveObservation(
      info.name,
      async (span) => {
        safe(() => span.update({ input: info.input }))
        try {
          const r = await work()
          if (output) safe(() => span.update({ output: output(r) }))
          return r
        } catch (err) {
          safe(() => span.update({ level: 'ERROR', statusMessage: err instanceof Error ? err.message : String(err) }))
          throw err
        }
      },
      { asType: 'chain' },
    ),
  )
}

export interface GenerationResult {
  value: unknown
  modelId: string
  usage: { inputTokens: number; outputTokens: number; audioSeconds: number }
  latencyMs: number
}

/** Record one model call as a Langfuse generation. */
export async function traceGeneration<R extends GenerationResult>(name: string, model: string, input: unknown, call: () => Promise<R>): Promise<R> {
  if (!provider) return call()
  return startActiveObservation(
    name,
    async (gen) => {
      safe(() => gen.update({ model, input }))
      try {
        const r = await call()
        safe(() =>
          gen.update({
            model: r.modelId.replace(/^(?:groq|gemini|openrouter):/, ''),
            output: r.value,
            usageDetails: { input: r.usage.inputTokens, output: r.usage.outputTokens, ...(r.usage.audioSeconds ? { audio_seconds: Math.round(r.usage.audioSeconds) } : {}) },
            metadata: { latencyMs: r.latencyMs },
          }),
        )
        return r
      } catch (err) {
        safe(() => gen.update({ level: 'ERROR', statusMessage: err instanceof Error ? err.message : String(err) }))
        throw err
      }
    },
    { asType: 'generation' },
  )
}

/** LangChain/LangGraph callbacks that record each graph step as a span. Empty when tracing is off. */
export function graphCallbacks(info: { sessionId?: string; userId?: string }): CallbackHandler[] {
  if (!provider) return []
  try {
    return [new CallbackHandler({ sessionId: info.sessionId, userId: info.userId, tags: ['vivaxai'] })]
  } catch (err) {
    console.warn('[langfuse] callback handler failed (ignored):', err instanceof Error ? err.message : String(err))
    return []
  }
}

function safe(fn: () => void) {
  try {
    fn()
  } catch (err) {
    console.warn('[langfuse] telemetry error (ignored):', err instanceof Error ? err.message : String(err))
  }
}
