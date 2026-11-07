import { useCallback, useEffect, useRef, useState } from 'react'

export interface AsyncState<T> {
  data: T | undefined
  error: Error | null
  loading: boolean
  /** `silent` keeps the current data on screen while it refreshes. */
  reload: (silent?: boolean) => Promise<void>
}

/** Load data from the API; re-runs when `deps` change. Stale responses are ignored. */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[], opts: { pollMs?: number } = {}): AsyncState<T> {
  const [data, setData] = useState<T>()
  const [error, setError] = useState<Error | null>(null)
  const [loading, setLoading] = useState(true)
  const call = useRef(0)
  const fnRef = useRef(fn)
  fnRef.current = fn

  const run = useCallback(async (silent = false) => {
    const id = ++call.current
    if (!silent) setLoading(true)
    try {
      const v = await fnRef.current()
      if (id === call.current) {
        setData(v)
        setError(null)
      }
    } catch (e) {
      if (id === call.current) setError(e instanceof Error ? e : new Error(String(e)))
    } finally {
      if (id === call.current) setLoading(false)
    }
  }, [])

  // Re-run whenever the caller's dependencies change.
  useEffect(() => {
    void run()
  }, deps)

  useEffect(() => {
    if (!opts.pollMs) return
    const t = setInterval(() => void run(true), opts.pollMs)
    return () => clearInterval(t)
  }, [opts.pollMs, run])

  return { data, error, loading, reload: (silent = false) => run(silent) }
}
