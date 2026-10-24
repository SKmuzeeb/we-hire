import { useCallback, useEffect, useRef, useState } from 'react'
import { useServices } from '@/app/providers/ServicesContext'
import { providerLabel } from '@/config/labels'
import type { InterviewerTurn, InterviewerTurnRequest } from '@/services/ai/types'
import { firstUnansweredIndex, idempotencyKey, looksLikeDontKnow } from '@/services/session/sessionRules'
import type {
  AnswerSource,
  AnswerSubmission,
  InterviewLanguage,
  NonAnswerKind,
  SessionEvent,
  SessionEventType,
  SessionSnapshot,
  StoredAnswer,
} from '@/types/session'

export type SaveState =
  | { kind: 'idle' }
  | { kind: 'saving' }
  | { kind: 'saved'; label: string }
  | { kind: 'failed'; message: string }

export interface ProviderState {
  activeProviderId: InterviewerTurn['providerId'] | null
  /** Set when the chain fell back from the primary provider. */
  fallbackMessage: string | null
}

const DRAFT_DEBOUNCE_MS = 800

function isAbort(err: unknown) {
  return (err as { code?: string })?.code === 'aborted' || (err as { name?: string })?.name === 'AbortError'
}

/**
 * Drives one candidate interview session against the configured persistence
 * adapter and AI provider chain. Questions come only from `initial.config`.
 */
export function useInterviewSession({
  initial,
  language,
  onCompleted,
}: {
  initial: SessionSnapshot
  language: InterviewLanguage
  onCompleted: () => void
}) {
  const { persistence, conversation, speechOutput } = useServices()
  const config = initial.config
  const { tenantId, sessionId } = config

  const [answers, setAnswers] = useState<Record<string, StoredAnswer>>(initial.answers)
  const [index, setIndex] = useState(() => Math.max(0, firstUnansweredIndex(initial)))
  const [draft, setDraftState] = useState(() => initial.drafts[config.questions[Math.max(0, firstUnansweredIndex(initial))]?.id ?? ''] ?? '')
  const [turn, setTurn] = useState<InterviewerTurn | null>(null)
  const [thinking, setThinking] = useState(false)
  const [speaking, setSpeaking] = useState(false)
  const [save, setSave] = useState<SaveState>({ kind: 'idle' })
  const [provider, setProvider] = useState<ProviderState>({ activeProviderId: null, fallbackMessage: null })
  const [interviewerVoice, setInterviewerVoice] = useState(() => speechOutput.isSupported())

  const seq = useRef(initial.sequence)
  const attempts = useRef<Record<string, number>>({ ...initial.attempts })
  const answersRef = useRef(answers)
  const indexRef = useRef(index)
  const pending = useRef<AnswerSubmission | null>(null)
  const interaction = useRef<AbortController | null>(null)
  const draftTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const draftRef = useRef(draft)
  const voiceRef = useRef(interviewerVoice)
  const started = useRef(false)
  const advancing = useRef(false)
  answersRef.current = answers
  indexRef.current = index
  voiceRef.current = interviewerVoice

  const current = config.questions[index]

  const logEvent = useCallback(
    (type: SessionEventType, extra: { questionId?: string; detail?: string } = {}): SessionEvent => {
      const sequence = ++seq.current
      const event: SessionEvent = { id: `${sessionId}:${sequence}`, tenantId, sessionId, sequence, type, at: new Date().toISOString(), ...extra }
      persistence.appendEvents(tenantId, sessionId, [event]).catch(() => {
        /* event logging is best-effort; answers use their own acknowledged path */
      })
      return event
    },
    [persistence, sessionId, tenantId],
  )

  // Surface provider errors, fallbacks and discarded unconfigured questions.
  useEffect(
    () =>
      conversation.onEvent((e) => {
        const questionId = config.questions[indexRef.current]?.id
        if (e.type === 'provider.fallback') {
          logEvent('provider.fallback', { questionId, detail: `${e.from} → ${e.to}: ${e.reason}` })
          setProvider((p) => ({ ...p, fallbackMessage: `${providerLabel[e.from]} is unavailable — continuing with ${providerLabel[e.to]}.` }))
        } else if (e.type === 'provider.error') {
          logEvent('provider.error', { questionId, detail: `${e.providerId}: ${e.error.code} — ${e.error.message}` })
        } else {
          logEvent('unconfigured_question', { questionId, detail: e.detail })
        }
      }),
    [conversation, config.questions, logEvent],
  )

  const speak = useCallback(
    async (req: InterviewerTurnRequest, signal: AbortSignal) => {
      setThinking(true)
      let next: InterviewerTurn
      try {
        next = await conversation.generateTurn(req, signal)
      } catch (err) {
        if (isAbort(err) || signal.aborted) return
        // Even the mock failed (e.g. simulated): fall back to the configured text verbatim.
        next = { say: req.question?.prompt ?? 'Let’s continue.', questionId: req.question?.id ?? null, providerId: 'mock' }
      } finally {
        if (!signal.aborted) setThinking(false)
      }
      if (signal.aborted) return
      setTurn(next)
      setProvider((p) => ({ activeProviderId: next.providerId, fallbackMessage: next.providerId === conversation.providers[0]!.id ? null : p.fallbackMessage }))
      if (voiceRef.current && speechOutput.isSupported()) {
        setSpeaking(true)
        await speechOutput.speak(next.say, language)
        setSpeaking(false)
      }
    },
    [conversation, language, speechOutput],
  )

  const presentQuestion = useCallback(
    async (i: number, signal: AbortSignal) => {
      const q = config.questions[i]
      if (!q || signal.aborted) return
      const attempt = (attempts.current[q.id] ?? 0) + 1
      attempts.current[q.id] = attempt
      persistence.recordAttempt(tenantId, sessionId, q.id, attempt).catch(() => {})
      logEvent('question.presented', { questionId: q.id, detail: `attempt ${attempt}` })
      await speak({ kind: 'present_question', config, language, question: q }, signal)
    },
    [config, language, logEvent, persistence, sessionId, speak, tenantId],
  )

  /** Cancel any in-flight interviewer turn or speech and start a new one. Touches refs only. */
  const newInteraction = () => {
    interaction.current?.abort()
    speechOutput.cancel()
    const ac = new AbortController()
    interaction.current = ac
    return ac.signal
  }

  // Start or resume once. Turn generation is abortable (and re-run under StrictMode).
  useEffect(() => {
    if (!started.current) {
      started.current = true
      const resumed = Object.keys(initial.answers).length > 0 || initial.status === 'interrupted' || Object.keys(initial.drafts).length > 0
      persistence.setStatus(tenantId, sessionId, 'in_progress').catch(() => {})
      logEvent(resumed ? 'session.resumed' : 'session.started', { detail: resumed ? `resuming at question ${indexRef.current + 1}` : undefined })
    }
    if (firstUnansweredIndex({ config, answers: answersRef.current }) === -1) {
      onCompleted()
      return
    }
    const ac = new AbortController()
    interaction.current = ac
    const resumed = Object.keys(initial.answers).length > 0
    void (async () => {
      await speak({ kind: 'greeting', config, language, resumed }, ac.signal)
      if (!ac.signal.aborted) await presentQuestion(indexRef.current, ac.signal)
    })()
    return () => {
      ac.abort()
      speechOutput.cancel()
    }
    // Run once per mount; later turns are driven by user actions.
  }, [])

  useEffect(
    () => () => {
      interaction.current?.abort()
      if (draftTimer.current) clearTimeout(draftTimer.current)
    },
    [],
  )

  const setDraft = useCallback(
    (text: string | ((prev: string) => string)) => {
      setDraftState((prev) => {
        const value = typeof text === 'function' ? text(prev) : text
        draftRef.current = value
        return value
      })
      if (draftTimer.current) clearTimeout(draftTimer.current)
      const questionId = config.questions[indexRef.current]?.id
      draftTimer.current = setTimeout(() => {
        if (questionId && !answersRef.current[questionId]) {
          persistence.saveDraft(tenantId, sessionId, questionId, draftRef.current).catch(() => {})
        }
      }, DRAFT_DEBOUNCE_MS)
    },
    [config.questions, persistence, sessionId, tenantId],
  )

  const finish = useCallback(async () => {
    await persistence.setStatus(tenantId, sessionId, 'completed').catch(() => {})
    logEvent('session.completed')
    onCompleted()
  }, [logEvent, onCompleted, persistence, sessionId, tenantId])

  const advance = useCallback(
    async (sub: AnswerSubmission) => {
      advancing.current = true
      setDraftState('')
      draftRef.current = ''
      const signal = newInteraction()
      const q = config.questions.find((x) => x.id === sub.questionId)
      if (!sub.nonAnswer && q) {
        await speak({ kind: 'acknowledge', config, language, question: q, candidateAnswer: sub.text }, signal)
      }
      if (signal.aborted) return
      const next = config.questions.findIndex((x) => !answersRef.current[x.id])
      if (next === -1) {
        await finish()
        return
      }
      // Keep the "saved" status visible for the previous answer until the next submission.
      setIndex(next)
      indexRef.current = next
      advancing.current = false
      await presentQuestion(next, signal)
    },
    [config, finish, language, presentQuestion, speak],
  )

  const send = useCallback(
    async (sub: AnswerSubmission) => {
      setSave({ kind: 'saving' })
      try {
        const ack = await persistence.submitAnswer(sub)
        pending.current = null
        const stored: StoredAnswer = { ...sub, acknowledgedAt: ack.acknowledgedAt }
        answersRef.current = { ...answersRef.current, [sub.questionId]: stored }
        setAnswers(answersRef.current)
        setSave({ kind: 'saved', label: persistence.savedLabel })
        logEvent('answer.acknowledged', { questionId: sub.questionId, detail: `${ack.status} ${sub.idempotencyKey}` })
        await advance(sub)
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Could not save your answer'
        setSave({ kind: 'failed', message })
        logEvent('answer.save_failed', { questionId: sub.questionId, detail: message })
      }
    },
    [advance, logEvent, persistence],
  )

  /** Submit the current draft (or a labelled non-answer). Returns false if there was nothing to submit. */
  const submit = useCallback(
    async (opts: { source: AnswerSource; nonAnswer?: NonAnswerKind }) => {
      const q = config.questions[indexRef.current]
      if (!q || pending.current || advancing.current) return false
      const text = draftRef.current.trim()
      if (!opts.nonAnswer && !text) return false
      if (draftTimer.current) clearTimeout(draftTimer.current)
      const attempt = attempts.current[q.id] ?? 1
      const sub: AnswerSubmission = {
        tenantId,
        sessionId,
        questionId: q.id,
        attempt,
        idempotencyKey: idempotencyKey(sessionId, q.id, attempt),
        sequence: ++seq.current,
        text,
        nonAnswer: opts.nonAnswer ?? (looksLikeDontKnow(text) ? 'dont_know' : null),
        language,
        source: opts.source,
        submittedAt: new Date().toISOString(),
      }
      pending.current = sub
      logEvent('answer.submitted', { questionId: q.id, detail: sub.idempotencyKey })
      await send(sub)
      return true
    },
    [config.questions, language, logEvent, send, sessionId, tenantId],
  )

  /** Retry a failed save with the SAME idempotency key so the server can dedupe. */
  const retrySave = useCallback(async () => {
    if (pending.current) await send(pending.current)
  }, [send])

  const interrupt = useCallback(async () => {
    interaction.current?.abort()
    speechOutput.cancel()
    if (draftTimer.current) clearTimeout(draftTimer.current)
    const q = config.questions[indexRef.current]
    if (q && draftRef.current && !answersRef.current[q.id]) {
      await persistence.saveDraft(tenantId, sessionId, q.id, draftRef.current).catch(() => {})
    }
    await persistence.setStatus(tenantId, sessionId, 'interrupted').catch(() => {})
    logEvent('session.interrupted', { questionId: q?.id })
  }, [config.questions, logEvent, persistence, sessionId, speechOutput, tenantId])

  const replayQuestion = useCallback(() => {
    const q = config.questions[indexRef.current]
    if (!q) return
    const signal = newInteraction()
    void speak({ kind: 'present_question', config, language, question: q }, signal)
  }, [config, language, speak])

  return {
    config,
    current,
    index,
    total: config.questions.length,
    answeredCount: Object.keys(answers).length,
    draft,
    setDraft,
    turn,
    thinking,
    speaking,
    save,
    provider,
    interviewerVoice,
    setInterviewerVoice: (on: boolean) => {
      if (!on) speechOutput.cancel()
      setInterviewerVoice(on)
    },
    submit,
    retrySave,
    interrupt,
    replayQuestion,
    logEvent,
  }
}

export type InterviewSession = ReturnType<typeof useInterviewSession>
