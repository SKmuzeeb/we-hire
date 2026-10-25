import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ApiClient } from '@/api/client'
import type { CandidateSession, InterviewerTurn, Language } from '@/api/types'
import type { TextToSpeechProvider } from '@/services/speech/types'
import { EventOutbox } from './eventOutbox'

export type SaveState = { kind: 'idle' } | { kind: 'saving' } | { kind: 'saved' } | { kind: 'failed'; message: string }
export type Finish = 'completed' | 'withdrawn' | 'interrupted'

const draftKey = (interviewId: string, questionId: string) => `exterview.draft.${interviewId}.${questionId}`
const readDraft = (k: string) => {
  try {
    return sessionStorage.getItem(k) ?? ''
  } catch {
    return ''
  }
}
const writeDraft = (k: string, v: string) => {
  try {
    if (v) sessionStorage.setItem(k, v)
    else sessionStorage.removeItem(k)
  } catch {
    /* per-viewer convenience only */
  }
}

/**
 * Drives one candidate interview through the backend. The browser never decides
 * state: it sends events (start, question asked/heard, answer segments, answer
 * completed, drops) and the server applies them in order. An answer counts as
 * saved only after the server acknowledges its events.
 */
export function useInterviewSession({ api, session, language, tts, onFinished }: { api: ApiClient; session: CandidateSession; language: Language; tts: TextToSpeechProvider; onFinished: (f: Finish) => void }) {
  const outbox = useMemo(() => new EventOutbox(api, session.interviewId, session.lastSeq), [api, session.interviewId, session.lastSeq])
  const answered = useRef(new Set(session.progress.filter((p) => p.status === 'answered').map((p) => p.questionId)))
  const firstOpen = () => session.questions.findIndex((q) => !answered.current.has(q.questionId))
  const [index, setIndex] = useState(() => Math.max(0, firstOpen()))
  const current = session.questions[index]
  const [captured, setCaptured] = useState<Record<string, string>>(() => ({ ...session.drafts }))
  const [draft, setDraftState] = useState(() => (current ? readDraft(draftKey(session.interviewId, current.questionId)) : ''))
  const [turn, setTurn] = useState<InterviewerTurn | null>(null)
  const [thinking, setThinking] = useState(false)
  const [speaking, setSpeaking] = useState(false)
  /** Increments at every spoken word (when the voice reports boundaries); drives the avatar's lips. */
  const [wordTick, setWordTick] = useState(0)
  const [save, setSave] = useState<SaveState>({ kind: 'idle' })
  const [pendingEvents, setPendingEvents] = useState(0)
  const [interviewerVoice, setInterviewerVoice] = useState(() => tts.isSupported())
  const voiceRef = useRef(interviewerVoice)
  voiceRef.current = interviewerVoice
  const busy = useRef(false)
  const started = useRef(false)

  useEffect(() => {
    const off = outbox.onChange((s) => {
      setPendingEvents(s.pending)
      setSave((prev) => (s.failing ? { kind: 'failed', message: s.lastError ?? 'Network error' } : prev.kind === 'failed' ? { kind: s.pending ? 'saving' : 'saved' } : prev))
    })
    return () => {
      off()
      outbox.dispose()
    }
  }, [outbox])

  const speak = useCallback(
    async (req: Parameters<ApiClient['turn']>[0]) => {
      setThinking(true)
      let t: InterviewerTurn
      try {
        t = await api.turn(req)
      } catch {
        const q = session.questions.find((x) => x.questionId === req.questionId)
        t = { say: q ? `Question ${q.ordinal} of ${session.questions.length}. ${q.text}` : 'Let us continue.', questionId: q?.questionId ?? null, source: 'configured_text' }
      }
      setThinking(false)
      setTurn(t)
      if (voiceRef.current && tts.isSupported()) {
        setSpeaking(true)
        await tts.speak(t.say, language, { onWord: () => setWordTick((n) => n + 1) })
        setSpeaking(false)
      }
    },
    [api, language, session.questions, tts],
  )

  const present = useCallback(
    async (i: number, afterAnswer = false) => {
      const q = session.questions[i]
      if (!q) return
      void outbox.send([{ type: 'question.asked', payload: { questionId: q.questionId } }]).catch(() => {})
      // After an answer the server reacts to it and links this question to it (or says "no worries" for a non-answer).
      await speak({ kind: 'present_question', questionId: q.questionId, language, afterAnswer })
      // Only once the question has been fully presented is it "heard" (else a drop makes it `unheard` and it is re-asked).
      void outbox.send([{ type: 'question.audio_completed', payload: { questionId: q.questionId } }]).catch(() => {})
    },
    [language, outbox, session.questions, speak],
  )

  // Start or continue once. The server decides whether this is a first start or a continuation.
  useEffect(() => {
    if (started.current) return
    started.current = true
    void (async () => {
      await outbox.send([{ type: 'interview.started' }]).catch(() => {})
      await speak({ kind: 'greeting', language })
      if (firstOpen() === -1) {
        onFinished('completed')
        return
      }
      await present(index)
    })()
    return () => tts.cancel()
    // run once per mount
  }, [])

  const setDraft = useCallback(
    (v: string | ((p: string) => string)) => {
      setDraftState((prev) => {
        const next = typeof v === 'function' ? v(prev) : v
        if (current) writeDraft(draftKey(session.interviewId, current.questionId), next)
        return next
      })
    },
    [current, session.interviewId],
  )

  /** A finalised speech chunk is sent immediately as its own segment: captured speech is durable at once (N1). */
  const captureSpeech = useCallback(
    (text: string) => {
      if (!current || !text.trim()) return
      setCaptured((c) => ({ ...c, [current.questionId]: `${c[current.questionId] ?? ''} ${text}`.trim() }))
      setSave({ kind: 'saving' })
      void outbox
        .send([{ type: 'answer.segment', payload: { questionId: current.questionId, transcript: text, final: true, language } }])
        .then(() => setSave({ kind: 'saved' }))
        .catch(() => {})
    },
    [current, language, outbox],
  )

  /** Submit the typed remainder (if any) and complete the answer. Returns false when there is nothing to submit. */
  const submit = useCallback(
    async (opts: { nonAnswer?: boolean } = {}) => {
      if (!current || busy.current) return false
      const text = draft.trim()
      if (!opts.nonAnswer && !text && !captured[current.questionId]) return false
      busy.current = true
      setSave({ kind: 'saving' })
      const q = current
      try {
        const events: { type: string; payload: Record<string, unknown> }[] = []
        if (text || opts.nonAnswer) events.push({ type: 'answer.segment', payload: { questionId: q.questionId, transcript: opts.nonAnswer ? '' : text, final: true, language } })
        events.push({ type: 'answer.completed', payload: { questionId: q.questionId } })
        await outbox.send(events)
        setSave({ kind: 'saved' })
        writeDraft(draftKey(session.interviewId, q.questionId), '')
        answered.current.add(q.questionId)
        setDraftState('')
        const next = firstOpen()
        if (next === -1) {
          await speak({ kind: 'closing', language, afterAnswer: true })
          onFinished('completed')
          return true
        }
        setIndex(next)
        setDraftState(readDraft(draftKey(session.interviewId, session.questions[next]!.questionId)))
        await present(next, true)
        return true
      } catch (err) {
        setSave({ kind: 'failed', message: err instanceof Error ? err.message : 'Not saved' })
        return false
      } finally {
        busy.current = false
      }
    },
    [captured, current, draft, language, onFinished, outbox, present, session, speak],
  )

  /** Exiting is an interruption, never a completion. */
  const exit = useCallback(async () => {
    tts.cancel()
    await outbox.send([{ type: 'connection.dropped', payload: { reason: 'device_off' } }]).catch(() => {})
    onFinished('interrupted')
  }, [onFinished, outbox, tts])

  /** "I want to stop": a withdrawal. Answers are kept; a human decides (never an automatic rejection). */
  const stop = useCallback(async () => {
    tts.cancel()
    await outbox.send([{ type: 'candidate.stop_requested' }])
    onFinished('withdrawn')
  }, [onFinished, outbox, tts])

  /** Report an offline period after reconnecting; the server classifies it as a pause or an interruption from the timestamps. */
  const reportOfflinePeriod = useCallback(
    (from: Date, to: Date) => {
      void outbox.send([
        { type: 'connection.dropped', payload: { reason: 'network' }, occurredAt: from },
        { type: 'connection.restored', occurredAt: to },
      ]).catch(() => {})
    },
    [outbox],
  )

  const replay = useCallback(() => {
    if (current) void speak({ kind: 'present_question', questionId: current.questionId, language })
  }, [current, language, speak])

  return {
    current,
    index,
    total: session.questions.length,
    answeredCount: answered.current.size,
    draft,
    setDraft,
    captured: current ? (captured[current.questionId] ?? '') : '',
    captureSpeech,
    turn,
    thinking,
    speaking,
    wordTick,
    save,
    pendingEvents,
    interviewerVoice,
    setInterviewerVoice: (on: boolean) => {
      if (!on) tts.cancel()
      setInterviewerVoice(on)
    },
    submit,
    exit,
    stop,
    replay,
    reportOfflinePeriod,
    retrySave: () => outbox.retryNow(),
  }
}

export type InterviewSession = ReturnType<typeof useInterviewSession>
