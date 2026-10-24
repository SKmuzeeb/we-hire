import { useId, useState, type FormEvent, type KeyboardEvent } from 'react'
import { Mic, Send } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/input'
import { Kbd, Tooltip } from '@/components/ui/misc'

export const MAX_ANSWER_LENGTH = 4000

export function AnswerComposer({ onSubmit }: { onSubmit: (text: string) => void }) {
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const id = useId()

  const submit = (e?: FormEvent) => {
    e?.preventDefault()
    const trimmed = text.trim()
    if (!trimmed) {
      setError('Enter an answer before submitting. If you don’t know, you can say so.')
      return
    }
    if (trimmed.length > MAX_ANSWER_LENGTH) {
      setError(`Answers are limited to ${MAX_ANSWER_LENGTH} characters.`)
      return
    }
    setError(null)
    onSubmit(trimmed)
    setText('')
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) submit()
  }

  return (
    <form onSubmit={submit} className="rounded-lg border border-border bg-surface p-4 shadow-[var(--shadow-card)]" noValidate>
      <label htmlFor={id} className="mb-2 block text-sm font-medium text-ink">
        Your answer
      </label>
      <Textarea
        id={id}
        value={text}
        rows={7}
        placeholder="Type your answer here…"
        aria-invalid={error ? true : undefined}
        aria-describedby={`${id}-help ${error ? `${id}-error` : ''}`}
        onChange={(e) => {
          setText(e.target.value)
          if (error) setError(null)
        }}
        onKeyDown={onKeyDown}
      />
      {error && (
        <p id={`${id}-error`} role="alert" className="mt-2 text-sm text-danger">
          {error}
        </p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <p id={`${id}-help`} className="text-xs text-ink-muted">
          <span className="tabular-nums">{text.length}</span>/{MAX_ANSWER_LENGTH} · <Kbd>Ctrl</Kbd> + <Kbd>Enter</Kbd> to submit
        </p>
        <div className="ml-auto flex items-center gap-2">
          <Tooltip content="Voice answers are not configured. Real-time voice needs a server that issues short-lived provider credentials.">
            <span tabIndex={0}>
              <Button variant="secondary" disabled aria-label="Voice answer (not configured)">
                <Mic aria-hidden />
                Voice
              </Button>
            </span>
          </Tooltip>
          <Button type="submit">
            <Send aria-hidden />
            Submit answer
          </Button>
        </div>
      </div>
    </form>
  )
}
