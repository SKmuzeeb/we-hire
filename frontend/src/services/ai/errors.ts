export type ProviderErrorCode =
  | 'timeout'
  | 'aborted'
  | 'unavailable'
  | 'unauthorized'
  | 'rate_limited'
  | 'bad_response'
  | 'unconfigured_question'
  | 'unsupported'

const retryable: ReadonlySet<ProviderErrorCode> = new Set(['timeout', 'unavailable', 'rate_limited'])

export class ProviderError extends Error {
  readonly code: ProviderErrorCode
  readonly providerId: string
  constructor(providerId: string, code: ProviderErrorCode, message: string) {
    super(message)
    this.name = 'ProviderError'
    this.providerId = providerId
    this.code = code
  }
  get retryable() {
    return retryable.has(this.code)
  }
}

export function toProviderError(providerId: string, err: unknown): ProviderError {
  if (err instanceof ProviderError) return err
  if (err instanceof DOMException && err.name === 'AbortError') return new ProviderError(providerId, 'aborted', 'Request aborted')
  if (err instanceof TypeError) return new ProviderError(providerId, 'unavailable', 'Network request failed (service down or blocked by CORS)')
  return new ProviderError(providerId, 'bad_response', err instanceof Error ? err.message : String(err))
}

export function errorFromStatus(providerId: string, status: number): ProviderError {
  if (status === 401 || status === 403) return new ProviderError(providerId, 'unauthorized', `Provider rejected credentials (${status})`)
  if (status === 429) return new ProviderError(providerId, 'rate_limited', 'Provider rate limit reached')
  if (status >= 500) return new ProviderError(providerId, 'unavailable', `Provider error ${status}`)
  return new ProviderError(providerId, 'bad_response', `Unexpected status ${status}`)
}
