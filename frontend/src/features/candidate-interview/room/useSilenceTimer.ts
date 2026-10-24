import { useCallback, useEffect, useRef, useState } from 'react'

export type SilencePhase = 'none' | 'prompt' | 'recorded'

/**
 * Silence handling (N4): after `seconds` without activity show a gentle
 * "Take your time" prompt; after twice that, report a silence non-answer
 * event once. Silence is never treated as a wrong answer.
 */
export function useSilenceTimer({
  seconds,
  enabled,
  resetKey,
  onSilenceRecorded,
}: {
  seconds: number
  enabled: boolean
  /** Changes whenever the question changes. */
  resetKey: string
  onSilenceRecorded: () => void
}) {
  const [phase, setPhase] = useState<SilencePhase>('none')
  const lastActivity = useRef(Date.now())
  const recorded = useRef(false)
  const callback = useRef(onSilenceRecorded)
  callback.current = onSilenceRecorded

  const activity = useCallback(() => {
    lastActivity.current = Date.now()
    setPhase((p) => (p === 'prompt' ? 'none' : p))
  }, [])

  useEffect(() => {
    lastActivity.current = Date.now()
    recorded.current = false
    setPhase('none')
  }, [resetKey])

  useEffect(() => {
    if (!enabled) {
      lastActivity.current = Date.now()
      return
    }
    const t = setInterval(() => {
      const idle = (Date.now() - lastActivity.current) / 1000
      if (idle >= seconds * 2 && !recorded.current) {
        recorded.current = true
        setPhase('recorded')
        callback.current()
      } else if (idle >= seconds) {
        setPhase((p) => (p === 'none' ? 'prompt' : p))
      }
    }, 1000)
    return () => clearInterval(t)
  }, [enabled, seconds])

  const dismiss = useCallback(() => {
    lastActivity.current = Date.now()
    setPhase('none')
  }, [])

  return { phase, activity, dismiss }
}
