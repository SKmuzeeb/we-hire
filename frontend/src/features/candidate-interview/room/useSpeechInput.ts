import { useEffect, useRef, useState } from 'react'
import type { SpeechError, SpeechToTextProvider } from '@/services/speech/types'
import type { Language as InterviewLanguage } from '@/api/types'

/**
 * Runs the first supported speech-to-text provider while `enabled`. On a
 * provider failure it falls back to the next one; when none work it reports
 * `unavailable` so the room switches to typed answers.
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
  const [interim, setInterim] = useState('')
  const [lastError, setLastError] = useState<SpeechError | null>(null)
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
        if (text) callbacks.current.onFinal(text, confidence ?? null)
      },
      onActivity: () => callbacks.current.onActivity(),
      onError: (err) => {
        setLastError(err)
        // Permission problems will not be fixed by another provider; others might.
        setProviderIndex((i) => (err.code === 'permission_denied' ? supported.length : i + 1))
      },
    })
    return () => active.stop()
  }, [enabled, active, stream, language, supported.length])

  return { activeProvider: unavailable ? null : active, interim, unavailable, lastError }
}
