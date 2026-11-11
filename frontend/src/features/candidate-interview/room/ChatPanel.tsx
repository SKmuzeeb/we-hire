import { useEffect, useRef } from 'react'
import { MessagesSquare, X } from 'lucide-react'
import { LogoMark } from '@/components/layout/Logo'
import { cn } from '@/utils/cn'
import type { ChatLine } from './useInterviewSession'

/** The conversation so far: every question the interviewer asked and every answer given, newest at the bottom. */
export function ChatPanel({ open, onClose, history }: { open: boolean; onClose: () => void; history: ChatLine[] }) {
  const end = useRef<HTMLLIElement>(null)
  useEffect(() => {
    // Braces matter: newer browsers return a Promise from scrollIntoView, and an effect must return nothing or a cleanup.
    if (open) end.current?.scrollIntoView({ block: 'end' })
  }, [open, history.length])
  if (!open) return null
  return (
    <aside aria-label="Conversation" className="absolute inset-y-0 right-0 z-20 flex w-full max-w-sm flex-col border-l border-room-border bg-white/95 shadow-[0_0_40px_-12px_rgba(15,23,42,0.35)] backdrop-blur-xl">
      <header className="flex items-center gap-2 border-b border-room-border px-4 py-3">
        <MessagesSquare aria-hidden className="size-4 text-primary" />
        <h2 className="flex-1 text-sm font-semibold text-ink">Conversation</h2>
        <button type="button" onClick={onClose} aria-label="Close conversation" className="rounded-md p-1 text-ink-muted hover:bg-room-raised hover:text-ink">
          <X aria-hidden className="size-4" />
        </button>
      </header>
      <ol className="flex-1 space-y-3 overflow-y-auto px-4 py-4">
        {history.length === 0 && <li className="text-sm text-ink-muted">The questions and your answers will appear here.</li>}
        {history.map((line, i) => (
          <li key={i} className={cn('flex gap-2', line.role === 'candidate' && 'flex-row-reverse')}>
            {line.role === 'interviewer' ? (
              <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-white shadow-sm ring-1 ring-room-border">
                <LogoMark className="size-5" />
              </span>
            ) : (
              <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary text-[11px] font-semibold text-white">You</span>
            )}
            <p className={cn('max-w-[80%] rounded-2xl px-3 py-2 text-sm leading-relaxed', line.role === 'interviewer' ? 'rounded-tl-sm bg-room-raised text-ink' : 'rounded-tr-sm bg-primary-soft text-primary-ink')}>
              {line.text || <span className="italic opacity-70">(no answer)</span>}
            </p>
          </li>
        ))}
        <li ref={end} aria-hidden />
      </ol>
    </aside>
  )
}
