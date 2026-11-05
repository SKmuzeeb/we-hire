import { Outlet } from 'react-router-dom'
import { LogoMark, Wordmark } from './Logo'

/** Distraction-free layout for candidates: no recruiter navigation or data. */
export function CandidateLayout() {
  return (
    <div className="flex min-h-dvh flex-col bg-canvas">
      <header className="flex h-14 items-center gap-2.5 border-b border-border bg-surface px-4 sm:px-6">
        <LogoMark className="size-6" />
        <Wordmark className="text-sm" />
        <span className="text-sm text-ink-muted">· Technical interview</span>
      </header>
      <main id="main" className="flex flex-1 flex-col">
        <Outlet />
      </main>
    </div>
  )
}
