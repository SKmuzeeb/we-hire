import { useEffect, useRef, useState } from 'react'
import { cn } from '@/utils/cn'
import { AvatarInterviewer } from '../AvatarInterviewer'
import { createTalkingAvatar, supportsWebGL, type AvatarDriver, type AvatarMood } from './talkingAvatar'

/**
 * The 3D AI interviewer (free, rendered on this device). While the model loads
 * — and on devices without WebGL, or if loading fails — the illustrated
 * interviewer stands in, so the interview never waits on the avatar.
 */
export function Avatar3D({ state, wordTick, onDriver, name = 'Aria' }: { state: AvatarMood; wordTick: number; onDriver: (d: AvatarDriver | null) => void; name?: string }) {
  const host = useRef<HTMLDivElement>(null)
  const driver = useRef<AvatarDriver | null>(null)
  const [phase, setPhase] = useState<'loading' | 'ready' | 'fallback'>(() => (supportsWebGL() ? 'loading' : 'fallback'))
  const [progress, setProgress] = useState(0)

  useEffect(() => {
    if (phase !== 'loading' || !host.current) return
    let cancelled = false
    // Give up after 45 s on very slow connections; the illustrated interviewer keeps going.
    const timeout = setTimeout(() => !driver.current && !cancelled && setPhase('fallback'), 45_000)
    createTalkingAvatar(host.current, setProgress)
      .then((d) => {
        if (cancelled) return d.dispose()
        driver.current = d
        onDriver(d)
        setPhase('ready')
      })
      .catch(() => !cancelled && setPhase('fallback'))
    return () => {
      cancelled = true
      clearTimeout(timeout)
      driver.current?.dispose()
      driver.current = null
      onDriver(null)
    }
    // load once per mount
  }, [])

  useEffect(() => {
    driver.current?.setMood(state)
  }, [state, phase])

  if (phase === 'fallback') return <AvatarInterviewer state={state} wordTick={wordTick} name={name} />

  return (
    <figure className="flex w-full flex-col items-center gap-3" aria-label={`${name}, AI interviewer — ${state}`} data-testid="avatar-interviewer" data-state={state} data-render={phase === 'ready' ? '3d' : 'illustrated'}>
      <div className="relative aspect-[4/3] w-full max-w-md overflow-hidden rounded-2xl border border-room-border bg-gradient-to-b from-[#232c42] to-room-surface">
        <div ref={host} aria-hidden className={cn('absolute inset-0 transition-opacity duration-700', phase === 'ready' ? 'opacity-100' : 'opacity-0')} />
        {phase === 'loading' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2">
            <AvatarInterviewer state={state} wordTick={wordTick} name={name} decorative />
            <p className="text-xs text-room-muted tabular-nums" role="status">
              Loading 3D interviewer… {progress > 0 ? `${progress}%` : ''}
            </p>
          </div>
        )}
        {phase === 'ready' && (
          <span aria-hidden className={cn('absolute right-3 bottom-3 size-3 rounded-full ring-2 ring-room', state === 'speaking' ? 'bg-primary' : state === 'thinking' ? 'bg-warning' : 'bg-success')} />
        )}
      </div>
      {(
        <figcaption className="text-center">
          <p className="text-sm font-semibold text-room-ink">{name}</p>
          <p className="text-xs text-room-muted">AI interviewer</p>
        </figcaption>
      )}
    </figure>
  )
}
