import { useCallback, useState } from 'react'
import type { InterviewQuestion, QuestionSet } from '@/types/domain'

/**
 * UI-preview session state. Holds everything in memory only — nothing is
 * persisted. Replaced by the persistence + AI provider adapters in Phase 3/4.
 */
export type Stage = 'intro' | 'active' | 'complete'

export type Speaker = 'interviewer' | 'candidate' | 'system'

export interface Message {
  id: string
  speaker: Speaker
  text: string
  questionId?: string
}

export interface PreviewAnswer {
  questionId: string
  text: string
}

const ack = [
  'Thank you, your answer has been recorded for this preview.',
  'Thanks. Let’s move to the next configured question.',
  'Understood. Here is the next question.',
]

function questionMessage(q: InterviewQuestion, total: number): Message {
  return { id: `m-q-${q.id}`, speaker: 'interviewer', text: `Question ${q.order} of ${total}: ${q.prompt}`, questionId: q.id }
}

export function usePreviewSession(set: QuestionSet, resumeAt = 0) {
  const total = set.questions.length
  const [stage, setStage] = useState<Stage>('intro')
  const [index, setIndex] = useState(resumeAt)
  const [answers, setAnswers] = useState<PreviewAnswer[]>(() =>
    set.questions.slice(0, resumeAt).map((q) => ({ questionId: q.id, text: '[Answer captured in an earlier session — simulated]' })),
  )
  const [messages, setMessages] = useState<Message[]>([])

  const current = set.questions[index]

  const start = useCallback(() => {
    const first = set.questions[resumeAt]
    if (!first) return
    const intro: Message =
      resumeAt > 0
        ? { id: 'm-resume', speaker: 'system', text: `Session resumed. ${resumeAt} earlier answers were restored (simulated).` }
        : { id: 'm-hello', speaker: 'interviewer', text: `Welcome. This interview has ${total} configured questions. Answer in your own words; there is no penalty for saying you don’t know.` }
    setMessages([intro, questionMessage(first, total)])
    setStage('active')
  }, [set, resumeAt, total])

  const submit = useCallback(
    (text: string) => {
      if (!current) return
      const nextIndex = index + 1
      const next = set.questions[nextIndex]
      setAnswers((a) => [...a, { questionId: current.id, text }])
      setMessages((m) => {
        const out: Message[] = [
          ...m,
          { id: `m-a-${current.id}`, speaker: 'candidate', text, questionId: current.id },
          { id: `m-ack-${current.id}`, speaker: 'interviewer', text: ack[index % ack.length] ?? ack[0]! },
        ]
        if (next) out.push(questionMessage(next, total))
        return out
      })
      if (next) setIndex(nextIndex)
      else setStage('complete')
    },
    [current, index, set, total],
  )

  return { stage, current, index, total, answers, messages, start, submit }
}
