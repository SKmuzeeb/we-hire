import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ApiClient } from '@/api/client'
import type { CandidateSession, FollowUpDecision, InterviewerTurn, Language } from '@/api/types'
import type { TextToSpeechProvider } from '@/services/speech/types'
import { isEcho, isThinkingRequest } from './echo'
import { EventOutbox } from './eventOutbox'

/** One line of the conversation shown in the chat panel. */
export interface ChatLine {
  role: 'interviewer' | 'candidate'
  text: string
  questionId: string | null
}

const greetingFor = (s: CandidateSession) =>
  s.status === 'interrupted' || s.status === 'paused' || s.status === 'in_progress'
    ? 'Welcome back. Your earlier answers are kept, so let us continue where you left off.'
    : `Welcome to the ${s.title} interview. There are ${s.questions.length} questions. Take your time, and it is fine to say you don't know.`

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
  const [candidateThinking, setCandidateThinking] = useState(false)
  const [speaking, setSpeaking] = useState(false)
  const [save, setSave] = useState<SaveState>({ kind: 'idle' })
  const [decisionError, setDecisionError] = useState<string | null>(null)
  const [speechError, setSpeechError] = useState<string | null>(null)
  const [pendingEvents, setPendingEvents] = useState(0)
  const [interviewerVoice, setInterviewerVoice] = useState(() => tts.isSupported())
  const voiceRef = useRef(interviewerVoice)
  voiceRef.current = interviewerVoice
  const busy = useRef(false)
  const started = useRef(false)
  // The conversation so far, for the chat panel: what the interviewer said and what the candidate answered.
  const [history, setHistory] = useState<ChatLine[]>([])
  const lastSaid = useRef<string | null>(null)
  // Set while the candidate answers a follow-up to the current question (`round` 1, 2: the server's graph decides how many).
  const [followUp, setFollowUpState] = useState<{ questionId: string; say: string; round: number } | null>(null)
  const followUpRef = useRef(followUp)
  const setFollowUp = (f: { questionId: string; say: string; round: number } | null) => {
    followUpRef.current = f
    setFollowUpState(f)
  }
  /** Drafts and captured speech for each follow-up are kept apart from the main answer and from each other. */
  const partKey = (questionId: string) => {
    const f = followUpRef.current
    return f?.questionId === questionId ? `${questionId}.fu${f.round}` : questionId
  }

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

  const speakAloud = useCallback(
    async (text: string) => {
      if (!voiceRef.current || !tts.isSupported()) return
      setSpeaking(true)
      try {
        await tts.speak(text, language)
        setSpeechError(null)
      } catch (error) {
        console.error('Interviewer speech playback failed.', error)
        setSpeechError('Audio could not be played. The interviewer’s words remain on screen; you can continue by reading them.')
      } finally {
        setSpeaking(false)
      }
    },
    [language, tts],
  )

  const voice = useCallback(
    async (t: InterviewerTurn) => {
      setTurn(t)
      lastSaid.current = t.say
      setHistory((h) => [...h, { role: 'interviewer', text: t.say, questionId: t.questionId }])
      await speakAloud(t.say)
    },
    [speakAloud],
  )

  const acknowledgeThinking = useCallback(
    async (questionId: string) => {
      const say = 'Of course. Take your time; I’ll wait.'
      lastSaid.current = say
      setHistory((h) => [...h, { role: 'interviewer', text: say, questionId }])
      await speakAloud(say)
    },
    [speakAloud],
  )

  const speak = useCallback(
    async (req: Parameters<ApiClient['turn']>[0]) => {
      setThinking(true)
      let t: InterviewerTurn
      try {
        t = await withTimeout(api.turn(req), 12_000)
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
    async (i: number, afterAnswer = false, line?: InterviewerTurn) => {
      const q = session.questions[i]
      if (!q) return
      void outbox.send([{ type: 'question.asked', payload: { questionId: q.questionId } }]).catch(() => {})
      // After an answer the server reacts to it and links this question to it (or says "no worries" for a non-answer).
      // The line may already have come back with the follow-up decision: then no extra request.
      if (line?.questionId === q.questionId) await voice(line)
      else await speak({ kind: 'present_question', questionId: q.questionId, language, afterAnswer })
      // Only once the question has been fully presented is it "heard" (else a drop makes it `unheard` and it is re-asked).
      void outbox.send([{ type: 'question.audio_completed', payload: { questionId: q.questionId } }]).catch(() => {})
    },
    [language, outbox, session.questions, speak, voice],
  )

  // Start or continue once. The server decides whether this is a first start or a continuation.
  useEffect(() => {
    if (started.current) return
    started.current = true
    void (async () => {
      await outbox.send([{ type: 'interview.started' }]).catch(() => {})
      // The first question is fetched while the greeting plays, so it follows straight away.
      const first = firstOpen() === -1 ? undefined : session.questions[index]
      const firstLine = first ? api.turn({ kind: 'present_question', questionId: first.questionId, language }).catch(() => undefined) : Promise.resolve(undefined)
      // English greeting is fixed text (no AI call, nothing to wait for); other languages are phrased by the server.
      if (language === 'en') await voice({ say: greetingFor(session), questionId: null, source: 'configured_text' })
      else await speak({ kind: 'greeting', language })
      if (!first) {
        onFinished('completed')
        return
      }
      setThinking(true)
      const line = await firstLine
      setThinking(false)
      await present(index, false, line)
    })()
    return () => {
      if (tts.dispose) tts.dispose()
      else tts.cancel()
    }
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
      // The interviewer's own voice coming back through the speakers is not an answer.
      if (isEcho(text, lastSaid.current)) return
      if (isThinkingRequest(text)) {
        setCandidateThinking(true)
        setHistory((h) => [...h, { role: 'candidate', text, questionId: current.questionId }])
        void acknowledgeThinking(current.questionId)
        return
      }
      setCandidateThinking(false)
      const key = partKey(current.questionId)
      const kind = key === current.questionId ? 'answer' : 'follow_up'
      setCaptured((c) => ({ ...c, [key]: `${c[key] ?? ''} ${text}`.trim() }))
      setSave({ kind: 'saving' })
      void outbox
        .send([{ type: 'answer.segment', payload: { questionId: current.questionId, transcript: text, final: true, kind, language, asrConfidence: confidence } }])
        .then(() => setSave({ kind: 'saved' }))
        .catch(() => {})
    },
    [acknowledgeThinking, current, language, outbox],
  )

  /**
   * Submit the typed remainder (if any). Every answer — the main one and each answer to a follow-up — is saved
   * and then sent through the server's LangGraph follow-up graph, which decides from what the candidate said
   * whether another question is needed (up to two per question). The question is completed only when the graph
   * finishes, so all parts are scored together. Returns false when there is nothing to submit.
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
      setDecisionError(null)
      setCandidateThinking(false)
      const said = opts.nonAnswer ? '(skipped)' : `${captured[key] ?? ''} ${text}`.trim()
      let lineAfter: FollowUpDecision['next']
      try {
        const events: { type: string; payload: Record<string, unknown> }[] = []
        if (text || opts.nonAnswer) events.push({ type: 'answer.segment', payload: { questionId: q.questionId, transcript: opts.nonAnswer ? '' : text, final: true, kind: inFollowUp ? 'follow_up' : 'answer', language } })
        // "Skip" / "I don't know" completes the question at once; any other answer goes through the graph.
        if (!opts.nonAnswer) {
          // Save the answer first: the server decides from what it has stored, never from text sent with the request.
          if (events.length) await outbox.send(events.splice(0))
          writeDraft(draftKey(session.interviewId, key), '')
          setDraftState('')
          setThinking(true)
          let d: FollowUpDecision
          try {
            d = await withTimeout(api.followUp({ questionId: q.questionId, language }), 15_000)
          } catch {
            setThinking(false)
            setSave({ kind: 'saved' })
            setDecisionError('The interviewer could not assess your answer right now. Your answer is saved; press Next to retry. The interview will not advance until the check succeeds.')
            return false
          }
          setThinking(false)
          setHistory((h) => [...h, { role: 'candidate', text: said, questionId: q.questionId }])
          lineAfter = d.next
          if (d.ask && d.say) {
            const prev = followUpRef.current?.questionId === q.questionId ? followUpRef.current : null
            // The same question again means it is still waiting for its answer (a retry): not a new round.
            if (prev?.say !== d.say) await outbox.send([{ type: 'followup.asked', payload: { questionId: q.questionId } }])
            setSave({ kind: 'saved' })
            setFollowUp({ questionId: q.questionId, say: d.say, round: prev?.say === d.say ? prev.round : (prev?.round ?? 0) + 1 })
            setDraftState(readDraft(draftKey(session.interviewId, partKey(q.questionId))))
            await voice({ say: d.say, questionId: q.questionId, source: 'follow_up' })
            return true
          }
        } else {
          setHistory((h) => [...h, { role: 'candidate', text: said, questionId: q.questionId }])
        }
        events.push({ type: 'answer.completed', payload: { questionId: q.questionId } })
        // The next line arrives with the follow-up decision; skips and older servers fetch it as before.
        const line = lineAfter
        // Saving the completion and speaking the next question run side by side (the outbox keeps their order and
        // retries until saved), instead of one after the other.
        const saved = outbox.send(events).then(() => setSave({ kind: 'saved' }))
        writeDraft(draftKey(session.interviewId, key), '')
        setFollowUp(null)
        answered.current.add(q.questionId)
        setDraftState('')
        const next = firstOpen()
        if (next === -1) {
          await Promise.all([saved, line?.kind === 'closing' ? voice(line) : speak({ kind: 'closing', language, afterAnswer: true })])
          onFinished('completed')
          return true
        }
        setIndex(next)
        setDraftState(readDraft(draftKey(session.interviewId, session.questions[next]!.questionId)))
        void saved.catch(() => {}) // a failure shows in the save banner; the outbox retries with the same event ids
        await present(next, true, line)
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
    history,
    captureSpeech,
    turn,
    thinking,
    candidateThinking,
    speaking,
    save,
    decisionError,
    speechError,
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

/** An AI call that takes too long is treated as failed, so the room falls back instead of waiting forever. */
function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms)
    p.then((v) => { clearTimeout(t); resolve(v) }, (e) => { clearTimeout(t); reject(e) })
  })
}
