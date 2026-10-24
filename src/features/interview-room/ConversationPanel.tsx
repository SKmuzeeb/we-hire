import { useEffect, useRef } from 'react'
import { Bot, Info, User } from 'lucide-react'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/misc'
import { EmptyState } from '@/components/feedback/EmptyState'
import type { QuestionSet } from '@/types/domain'
import { cn } from '@/utils/cn'
import type { Message, PreviewAnswer } from './usePreviewSession'

function Bubble({ m }: { m: Message }) {
  if (m.speaker === 'system') {
    return (
      <li className="flex items-center gap-2 rounded-md bg-surface-muted px-3 py-2 text-xs text-ink-secondary">
        <Info aria-hidden className="size-3.5" />
        {m.text}
      </li>
    )
  }
  const mine = m.speaker === 'candidate'
  return (
    <li className={cn('flex gap-2', mine && 'flex-row-reverse')}>
      <span
        aria-hidden
        className={cn(
          'flex size-7 shrink-0 items-center justify-center rounded-full',
          mine ? 'bg-surface-sunken text-ink-secondary' : 'bg-primary-soft text-primary',
        )}
      >
        {mine ? <User className="size-4" /> : <Bot className="size-4" />}
      </span>
      <div
        className={cn(
          'max-w-[85%] rounded-lg px-3 py-2 text-sm leading-relaxed',
          mine ? 'bg-primary text-ink-inverse' : 'border border-border bg-surface text-ink',
        )}
      >
        <span className="sr-only">{mine ? 'You' : 'Interviewer'}: </span>
        {m.text}
      </div>
    </li>
  )
}

export function ConversationPanel({ messages, answers, set }: { messages: Message[]; answers: PreviewAnswer[]; set: QuestionSet }) {
  const endRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [messages.length])

  return (
    <Tabs defaultValue="conversation" className="flex h-full flex-col rounded-lg border border-border bg-surface shadow-[var(--shadow-card)]">
      <div className="border-b border-border p-2">
        <TabsList aria-label="Interview panels" className="w-full">
          <TabsTrigger value="conversation" className="flex-1">
            Conversation
          </TabsTrigger>
          <TabsTrigger value="history" className="flex-1">
            Answered ({answers.length})
          </TabsTrigger>
        </TabsList>
      </div>
      <TabsContent value="conversation" className="min-h-0 flex-1 overflow-y-auto p-4">
        <ul aria-live="polite" aria-label="Interview conversation" className="space-y-3">
          {messages.map((m) => (
            <Bubble key={m.id} m={m} />
          ))}
        </ul>
        <div ref={endRef} />
      </TabsContent>
      <TabsContent value="history" className="min-h-0 flex-1 overflow-y-auto p-4">
        {answers.length === 0 ? (
          <EmptyState icon={Info} title="No answers yet" description="Questions you answer will appear here." className="py-8" />
        ) : (
          <ol className="space-y-3">
            {answers.map((a) => {
              const q = set.questions.find((x) => x.id === a.questionId)
              return (
                <li key={a.questionId} className="rounded-md border border-border p-3">
                  <p className="text-xs font-medium text-ink-muted">Q{q?.order}</p>
                  <p className="mt-0.5 text-sm text-ink">{q?.prompt}</p>
                  <p className="mt-2 border-l-2 border-primary/30 pl-2 text-sm whitespace-pre-wrap text-ink-secondary">{a.text}</p>
                </li>
              )
            })}
          </ol>
        )}
      </TabsContent>
    </Tabs>
  )
}
