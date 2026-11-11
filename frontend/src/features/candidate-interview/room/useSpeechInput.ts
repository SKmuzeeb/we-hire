import { useCallback, useEffect, useRef, useState } from 'react'
import type { SpeechError, SpeechToTextProvider } from '@/services/speech/types'
import type { Language as InterviewLanguage } from '@/api/types'

/** Errors that another try (or another provider) can fix; permission and missing-microphone problems cannot. */
const PERMANENT = new Set<SpeechError['code']>(['permission_denied', 'no_microphone', 'unsupported'])
/** Short-lived errors (network blips, a busy recogniser) are retried this many times before moving on. */
const RETRIES = 3

/**
 * Runs the first supported speech-to-text provider while `enabled`. Short-lived failures are retried; a provider
 * that keeps failing hands over to the next one. `unavailable` means no provider can record (no permission, no
 * microphone, unsupported browser): the room shows how to fix it and `retry()` starts again.
 */
export function useSpeechInput({
  providers,
  stream,
  language,
  enabled,
  onFinal,
  onActivity,
}: {
  providers: SpeechToTextProvider[]
  stream: MediaStream | null
  language: InterviewLanguage
  enabled: boolean
  onFinal: (text: string, confidence: number | null) => void
  onActivity: () => void
}) {
  const supported = providers.filter((p) => p.isSupported())
  const [providerIndex, setProviderIndex] = useState(0)
  const [attempt, setAttempt] = useState(0)
  const [interim, setInterim] = useState('')
  const [lastError, setLastError] = useState<SpeechError | null>(null)
  const failures = useRef(0)
  const callbacks = useRef({ onFinal, onActivity })
  callbacks.current = { onFinal, onActivity }

  const active = supported[providerIndex] ?? null
  const unavailable = supported.length === 0 || providerIndex >= supported.length

  useEffect(() => {
    if (!enabled || !active || !stream) {
      setInterim('')
      return
    }
    active.start({
      language,
      stream,
      onInterim: setInterim,
      onFinal: (text, confidence) => {
        setInterim('')
        failures.current = 0
        if (text) callbacks.current.onFinal(text, confidence ?? null)
      },
      onActivity: () => callbacks.current.onActivity(),
      onError: (err) => {
        setLastError(err)
        if (PERMANENT.has(err.code)) return setProviderIndex(supported.length)
        if (++failures.current <= RETRIES) setTimeout(() => setAttempt((n) => n + 1), 500 * failures.current)
        else {
          failures.current = 0
          setProviderIndex((i) => i + 1)
        }
      },
    })
    return () => active.stop()
  }, [enabled, active, stream, language, supported.length, attempt])

  const retry = useCallback(() => {
    failures.current = 0
    setLastError(null)
    setProviderIndex(0)
    setAttempt((n) => n + 1)
  }, [])

  return { activeProvider: unavailable ? null : active, interim, unavailable, lastError, retry }
}
