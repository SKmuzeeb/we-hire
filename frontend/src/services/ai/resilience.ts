import { ProviderError, toProviderError } from './errors'

/**
 * Run `fn` with a timeout. The inner signal aborts on timeout or when the
 * caller's signal aborts, so in-flight fetches are cancelled.
 */
export async function withTimeout<T>(
  providerId: string,
  ms: number,
  fn: (signal: AbortSignal) => Promise<T>,
  outer?: AbortSignal,
): Promise<T> {
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, ms)
  const onOuterAbort = () => controller.abort()
  outer?.addEventListener('abort', onOuterAbort, { once: true })
  try {
    if (outer?.aborted) throw new ProviderError(providerId, 'aborted', 'Request aborted')
    return await new Promise<T>((resolve, reject) => {
      controller.signal.addEventListener(
        'abort',
        () =>
          reject(
            timedOut
              ? new ProviderError(providerId, 'timeout', `No response within ${ms} ms`)
              : new ProviderError(providerId, 'aborted', 'Request aborted'),
          ),
        { once: true },
      )
      fn(controller.signal).then(resolve, reject)
    })
  } catch (err) {
    throw toProviderError(providerId, err)
  } finally {
    clearTimeout(timer)
    outer?.removeEventListener('abort', onOuterAbort)
  }
}

export interface RetryOptions {
  retries: number
  baseDelayMs: number
  signal?: AbortSignal
  sleep?: (ms: number) => Promise<void>
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/** Retry retryable ProviderErrors with exponential back-off (base, 2×base, 4×base…). */
export async function withRetry<T>(fn: (attempt: number) => Promise<T>, opts: RetryOptions): Promise<T> {
  const sleep = opts.sleep ?? defaultSleep
  let lastError: unknown
  for (let attempt = 0; attempt <= opts.retries; attempt++) {
    if (opts.signal?.aborted) throw lastError ?? new DOMException('Aborted', 'AbortError')
    try {
      return await fn(attempt)
    } catch (err) {
      lastError = err
      const retryable = err instanceof ProviderError && err.retryable
      if (!retryable || attempt === opts.retries) throw err
      await sleep(opts.baseDelayMs * 2 ** attempt)
    }
  }
  throw lastError
}
