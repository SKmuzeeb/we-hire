import { useEffect, useRef, useState } from 'react'
import { Timer } from 'lucide-react'
import { cn } from '@/utils/cn'
import { formatClock } from './BottomBar'

/**
 * Interview time: starts from the time already used in earlier sittings and counts while the room is open
 * and online, so it carries on after a resume instead of restarting at 0.
 */
export function useInterviewClock(usedBeforeS: number, running: boolean) {
  const [seconds, setSeconds] = useState(usedBeforeS)
  const runningRef = useRef(running)
  runningRef.current = running
  useEffect(() => {
    let last = Date.now()
    const t = setInterval(() => {
      const now = Date.now()
      if (runningRef.current) setSeconds((s) => s + (now - last) / 1000)
      last = now
    }, 1000)
    return () => clearInterval(t)
  }, [])
  return Math.floor(seconds)
}

/** The running interview timer, top-left of the room: time used against the planned length. */
export function InterviewClock({ seconds, plannedS, running }: { seconds: number; plannedS: number; running: boolean }) {
  const pct = plannedS > 0 ? Math.min(100, (seconds / plannedS) * 100) : 0
  const over = plannedS > 0 && seconds > plannedS
  return (
    <div role="timer" aria-label={`Interview time ${formatClock(seconds)} of ${Math.round(plannedS / 60)} minutes`} className="absolute top-4 left-4 z-10 w-44 rounded-2xl border border-white/80 bg-white/80 px-3.5 py-2.5 shadow-[0_10px_30px_-14px_rgba(79,70,229,0.5)] backdrop-blur-xl sm:w-52">
      <div className="flex items-center gap-2">
        <span className={cn('flex size-7 items-center justify-center rounded-lg', over ? 'bg-warning-soft text-warning' : 'bg-primary-soft text-primary')}>
          <Timer aria-hidden className="size-4" />
        </span>
        <div className="min-w-0 leading-tight">
          <p className="font-mono text-lg font-semibold text-ink tabular-nums">{formatClock(seconds)}</p>
          <p className="flex items-center gap-1 text-[11px] text-ink-muted">
            <span className={cn('size-1.5 rounded-full', running ? 'bg-success motion-safe:animate-pulse' : 'bg-ink-muted')} />
            {running ? 'Interview time' : 'Paused'} · {Math.round(plannedS / 60)} min
          </p>
        </div>
      </div>
      <div className="mt-2 h-1 overflow-hidden rounded-full bg-surface-muted" aria-hidden>
        <div className={cn('h-full rounded-full transition-[width] duration-1000', over ? 'bg-warning' : 'bg-gradient-to-r from-primary to-accent')} style={{ width: `${pct}%` }} />
      </div>
      {over && <p className="mt-1 text-[11px] text-warning">Over the planned time — take your time, no penalty.</p>}
    </div>
  )
}
