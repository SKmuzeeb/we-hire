import { useCallback, useEffect, useRef, useState } from 'react'
import type { ApiClient } from '@/api/client'
import { enterFullscreen, exitFullscreen, isFullscreen } from '../media/fullscreen'

/** Phones and some browsers have no Fullscreen API: never lock the candidate out there. */
const canFullscreen = () => typeof (document.documentElement as { requestFullscreen?: unknown }).requestFullscreen === 'function'

/**
 * Invigilation for the coding round, like the voice room: it runs in full screen. Leaving full screen, hiding the
 * tab and large pastes into the editor are sent to the server as integrity events (they show in the recruiter's
 * integrity card); the candidate must return to full screen to continue. Browsers allow full screen only from a
 * click, so a blocking prompt with a button is shown.
 */
export function useCodingProctor(api: ApiClient, context: () => string) {
  const [fullscreenExits, setFullscreenExits] = useState(0)
  const [tabSwitches, setTabSwitches] = useState(0)
  const [mustReturn, setMustReturn] = useState(() => !isFullscreen() && canFullscreen())
  const stopped = useRef(false)
  const hiddenAt = useRef<number | null>(null)
  const ctx = useRef(context)
  ctx.current = context

  const record = useCallback(
    (kind: 'fullscreen_exited' | 'tab_hidden' | 'answer_pasted', detail: string, extra: { awayMs?: number; chars?: number } = {}) => {
      void api.integrity({ kind, detail: detail.slice(0, 300), ...extra, occurredAt: new Date().toISOString() }).catch(() => undefined)
    },
    [api],
  )

  useEffect(() => {
    const onFullscreen = () => {
      if (stopped.current) return
      if (isFullscreen()) return setMustReturn(false)
      setFullscreenExits((n) => n + 1)
      setMustReturn(true)
      record('fullscreen_exited', `Left full screen during the coding round (${ctx.current()}).`)
    }
    const onVisibility = () => {
      if (stopped.current) return
      if (document.visibilityState === 'hidden') {
        hiddenAt.current = Date.now()
        return
      }
      if (hiddenAt.current === null) return
      const awayMs = Date.now() - hiddenAt.current
      hiddenAt.current = null
      setTabSwitches((n) => n + 1)
      record('tab_hidden', `The coding round tab was hidden for ${Math.max(1, Math.round(awayMs / 1000))} s (${ctx.current()}).`, { awayMs })
      if (!isFullscreen() && canFullscreen()) setMustReturn(true)
    }
    document.addEventListener('fullscreenchange', onFullscreen)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreen)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [record])

  /** Pasting a large block of code into the editor is worth a reviewer's look (typed code is the norm). */
  const onPaste = useCallback(
    (chars: number) => {
      if (!stopped.current && chars >= 80) record('answer_pasted', `Pasted ${chars} characters into the code editor (${ctx.current()}).`, { chars })
    },
    [record],
  )

  /** From the "Return to full screen" button (a click, as browsers require). */
  const returnToFullscreen = useCallback(async () => {
    const ok = await enterFullscreen()
    // Phones / browsers without full screen: don't lock the candidate out.
    if (ok || !canFullscreen()) setMustReturn(false)
  }, [])

  /** Finishing the round: stop watching and leave full screen. */
  const stop = useCallback(() => {
    stopped.current = true
    setMustReturn(false)
    void exitFullscreen()
  }, [])

  return { fullscreenExits, tabSwitches, mustReturn, returnToFullscreen, stop, onPaste }
}
