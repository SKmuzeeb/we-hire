import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ApiClient } from '@/api/client'
import type { CandidateSession, InterviewerTurn, Language } from '@/api/types'
import type { TextToSpeechProvider } from '@/services/speech/types'
import { EventOutbox } from './eventOutbox'

export type SaveState = { kind: 'idle' } | { kind: 'saving' } | { kind: 'saved' } | { kind: 'failed'; message: string }
export type Finish = 'completed' | 'withdrawn' | 'interrupted'

const draftKey = (interviewId: string, questionId: string) => `vivaxai.draft.${interviewId}.${questionId}`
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
  const [save, setSave] = useState<SaveState>({ kind: 'idle' })
  const [pendingEvents, setPendingEvents] = useState(0)
  const [interviewerVoice, setInterviewerVoice] = useState(() => tts.isSupported())
  const voiceRef = useRef(interviewerVoice)
  voiceRef.current = interviewerVoice
  const busy = useRef(false)
  const started = useRef(false)
  // Set while the candidate answers the interviewer's follow-up to the current question (at most one per question).
  const [followUp, setFollowUpState] = useState<{ questionId: string; say: string } | null>(null)
  const followUpRef = useRef(followUp)
  const setFollowUp = (f: { questionId: string; say: string } | null) => {
    followUpRef.current = f
    setFollowUpState(f)
  }
  /** Drafts and captured speech for a follow-up are kept apart from the main answer. */
  const partKey = (questionId: string) => (followUpRef.current?.questionId === questionId ? `${questionId}.fu` : questionId)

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

  const voice = useCallback(
    async (t: InterviewerTurn) => {
      setTurn(t)
      if (voiceRef.current && tts.isSupported()) {
        setSpeaking(true)
        await tts.speak(t.say, language)
        setSpeaking(false)
      }
    },
    [language, tts],
  )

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
      await voice(t)
    },
    [api, session.questions, voice],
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
        if (current) writeDraft(draftKey(session.interviewId, partKey(current.questionId)), next)
        return next
      })
    },
    [current, session.interviewId],
  )

  /** A finalised speech chunk is sent immediately as its own segment: captured speech is durable at once (N1). */
  const captureSpeech = useCallback(
    (text: string, confidence: number | null = null) => {
      if (!current || !text.trim()) return
      const key = partKey(current.questionId)
      const kind = key === current.questionId ? 'answer' : 'follow_up'
      setCaptured((c) => ({ ...c, [key]: `${c[key] ?? ''} ${text}`.trim() }))
      setSave({ kind: 'saving' })
      void outbox
        .send([{ type: 'answer.segment', payload: { questionId: current.questionId, transcript: text, final: true, kind, language, asrConfidence: confidence } }])
        .then(() => setSave({ kind: 'saved' }))
        .catch(() => {})
    },
    [current, language, outbox],
  )

  /**
   * Submit the typed remainder (if any). After a main answer the server may ask ONE follow-up question
   * (LangGraph decides: partial, wrong or off-topic answers get one); the answer is completed only after
   * the follow-up is answered, so both parts are scored together. Returns false when there is nothing to submit.
   */
  const submit = useCallback(
    async (opts: { nonAnswer?: boolean } = {}) => {
      if (!current || busy.current) return false
      const q = current
      const key = partKey(q.questionId)
      const inFollowUp = key !== q.questionId
      const text = draft.trim()
      if (!opts.nonAnswer && !text && !captured[key]) return false
      busy.current = true
      setSave({ kind: 'saving' })
      try {
        const events: { type: string; payload: Record<string, unknown> }[] = []
        if (text || opts.nonAnswer) events.push({ type: 'answer.segment', payload: { questionId: q.questionId, transcript: opts.nonAnswer ? '' : text, final: true, kind: inFollowUp ? 'follow_up' : 'answer', language } })
        if (!inFollowUp && !opts.nonAnswer) {
          // Save the answer first: the server decides on a follow-up from what it has stored.
          if (events.length) await outbox.send(events.splice(0))
          writeDraft(draftKey(session.interviewId, key), '')
          setDraftState('')
          setThinking(true)
          const d = await api.followUp({ questionId: q.questionId, language }).catch(() => ({ ask: false, say: null }))
          setThinking(false)
          if (d.ask && d.say) {
            await outbox.send([{ type: 'followup.asked', payload: { questionId: q.questionId } }])
            setSave({ kind: 'saved' })
            setFollowUp({ questionId: q.questionId, say: d.say })
            setDraftState(readDraft(draftKey(session.interviewId, partKey(q.questionId))))
            await voice({ say: d.say, questionId: q.questionId, source: 'follow_up' })
            return true
          }
        }
        events.push({ type: 'answer.completed', payload: { questionId: q.questionId } })
        await outbox.send(events)
        setSave({ kind: 'saved' })
        writeDraft(draftKey(session.interviewId, key), '')
        setFollowUp(null)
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
    [api, captured, current, draft, language, onFinished, outbox, present, session, speak, voice],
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
    const f = followUpRef.current
    if (current && f?.questionId === current.questionId) void voice({ say: f.say, questionId: current.questionId, source: 'follow_up' })
    else if (current) void speak({ kind: 'present_question', questionId: current.questionId, language })
  }, [current, language, speak, voice])

  return {
    current,
    index,
    total: session.questions.length,
    answeredCount: answered.current.size,
    draft,
    setDraft,
    captured: current ? (captured[partKey(current.questionId)] ?? '') : '',
    /** The follow-up question being answered, if any (shown above the answer box). */
    followUp: followUp && current && followUp.questionId === current.questionId ? { say: followUp.say } : null,
    captureSpeech,
    turn,
    thinking,
    speaking,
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
