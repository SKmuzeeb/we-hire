import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useLocation, useParams } from 'react-router-dom'
import { AlertTriangle, CheckCircle2, Clock, Hand, PauseCircle, RotateCcw } from 'lucide-react'
import { useServices } from '@/app/providers/ServicesContext'
import { Button } from '@/components/ui/button'
import { ApiError } from '@/api/client'
import type { CandidateSession, Language } from '@/api/types'
import { formatDateTime } from '@/utils/format'
import { enterFullscreen, exitFullscreen } from './media/fullscreen'
import { useMediaSession } from './media/useMediaSession'
import { PreflightScreen } from './preflight/PreflightScreen'
import { VerifyEmailScreen } from './VerifyEmailScreen'
import { AVATAR_URL, supportsWebGL } from './room/avatar3d/talkingAvatar'
import { InterviewRoom } from './room/InterviewRoom'
import type { Finish } from './room/useInterviewSession'

// Round 2 (technical coding): its editor is large, so it loads only for interviews that have the round.
const CodingRound = lazy(() => import('./coding/CodingRound'))

type Stage =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'verify'; maskedEmail: string }
  | { kind: 'expired'; deadlineAt: string }
  | { kind: 'unavailable' }
  | { kind: 'review' }
  | { kind: 'closed' }
  | { kind: 'preflight'; session: CandidateSession } | { kind: 'interview'; session: CandidateSession } | { kind: 'done'; finish: Finish } | { kind: 'coding' }

function Centered({ icon: Icon, tone, title, children }: { icon: typeof CheckCircle2; tone: string; title: string; children?: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-xl px-4 py-16 text-center">
      <div className={`mx-auto flex size-12 items-center justify-center rounded-full ${tone}`}>
        <Icon aria-hidden className="size-6" />
      </div>
      <h1 className="mt-4 text-2xl font-semibold tracking-tight text-ink">{title}</h1>
      {children}
    </div>
  )
}

/** The candidate's signed token arrives in the URL fragment (never sent to servers or logs) and is kept for this tab. */
function useCandidateToken(interviewId: string) {
  const { hash } = useLocation()
  const key = `vivaxai.candidate.${interviewId}`
  const initial = useMemo(() => {
    const fromHash = new URLSearchParams(hash.slice(1)).get('token')
    try {
      if (fromHash) {
        sessionStorage.setItem(key, fromHash)
        // Remove the token from the address bar so it is not shared by copy/paste or screenshots.
        if (window.location.hash.includes('token=')) history.replaceState(null, '', window.location.pathname)
      }
      return fromHash ?? sessionStorage.getItem(key)
    } catch {
      return fromHash
    }
  }, [hash, key])
  const [token, setToken] = useState(initial)
  useEffect(() => setToken(initial), [initial])
  /** After email verification the server issues a verified token that replaces the link token for this tab. */
  const replace = useCallback(
    (next: string) => {
      try {
        sessionStorage.setItem(key, next)
      } catch {
        /* the in-memory token still works for this page */
      }
      setToken(next)
    },
    [key],
  )
  return [token, replace] as const
}

/** `/interview/:sessionId` — pre-flight, fullscreen room, pause and completion; all state lives on the server. */
export function CandidateInterviewRoute() {
  const { sessionId = '' } = useParams()
  const services = useServices()
  const [token, setToken] = useCandidateToken(sessionId)
  const api = useMemo(() => services.candidateApi(token ?? ''), [services, token])
  const media = useMediaSession()
  const [stage, setStage] = useState<Stage>({ kind: 'loading' })
  const [language, setLanguage] = useState<Language>('en')
  const [starting, setStarting] = useState(false)
  // Whether this interview has a coding round still to do (from the session).
  const codingPending = useRef(false)

  const load = useCallback(async () => {
    if (!token) {
      setStage({ kind: 'error', message: 'This link is missing its access token. Please open the full link you were sent.' })
      return
    }
    setStage({ kind: 'loading' })
    try {
      const session = await api.candidateSession()
      if (session.interviewId !== sessionId) throw new Error('This link does not match the interview')
      codingPending.current = Boolean(session.coding && session.coding.status !== 'completed')
      // G2: each final state gets its own honest message (an expired link is not "complete").
      if (session.linkExpired) setStage({ kind: 'expired', deadlineAt: session.deadlineAt })
      else if (session.status === 'platform_failed') setStage({ kind: 'unavailable' })
      else if (session.awaitingReview) setStage({ kind: 'review' })
      else if (session.status === 'decided') setStage({ kind: 'closed' })
      // Voice round done and a coding round still to do: go on to round 2.
      else if (session.finalised && session.status !== 'withdrawn' && codingPending.current && !session.awaitingReview) setStage({ kind: 'coding' })
      else if (session.finalised) setStage({ kind: 'done', finish: session.status === 'withdrawn' ? 'withdrawn' : 'completed' })
      else setStage({ kind: 'preflight', session })
    } catch (err) {
      if (err instanceof ApiError && err.status === 403 && err.body.code === 'verification_required') {
        if (err.body.linkExpired) setStage({ kind: 'expired', deadlineAt: String(err.body.deadlineAt ?? '') })
        else setStage({ kind: 'verify', maskedEmail: String(err.body.maskedEmail ?? 'your email') })
        return
      }
      setStage({ kind: 'error', message: err instanceof ApiError && err.status === 401 ? 'This interview link is invalid or has expired.' : err instanceof Error ? err.message : 'Could not load this interview' })
    }
  }, [api, sessionId, token])

  useEffect(() => {
    void load()
  }, [load])

  // Warm the local English model during device checks so its first spoken response is ready at "Start".
  useEffect(() => {
    if (stage.kind !== 'preflight' || !services.speechOutput.preload) return
    void services.speechOutput.preload(language).catch((error) => {
      console.warn('Enzo local speech preloading failed.', error)
    })
  }, [language, services.speechOutput, stage.kind])

  // Avatar interviews: start downloading the 3D interviewer during the device check so it's ready at "Start".
  const avatarChannel = (stage.kind === 'preflight' || stage.kind === 'interview') && stage.session.channel === 'avatar'
  useEffect(() => {
    if (!avatarChannel || !supportsWebGL()) return
    void fetch(AVATAR_URL, { priority: 'low' } as RequestInit).catch(() => {})
    void import('@met4citizen/talkinghead').catch(() => {})
  }, [avatarChannel])

  const finish = useCallback(
    (f: Finish) => {
      media.stop()
      if (f === 'completed' && codingPending.current) {
        // Round 2 starts from its own screen (full screen again from a click there).
        setStage({ kind: 'coding' })
        return
      }
      void exitFullscreen()
      setStage({ kind: 'done', finish: f })
    },
    [media],
  )

  switch (stage.kind) {
    case 'loading':
      return (
        <p className="p-8 text-center text-sm text-ink-muted" role="status">
          Loading interview…
        </p>
      )
    case 'error':
      return (
        <Centered icon={AlertTriangle} tone="bg-danger-soft text-danger" title="This interview could not be opened">
          <p className="mt-2 text-sm text-ink-secondary">{stage.message}</p>
          <Button variant="secondary" className="mt-6" onClick={() => void load()}>
            <RotateCcw aria-hidden />
            Try again
          </Button>
        </Centered>
      )
    case 'verify':
      return <VerifyEmailScreen api={api} maskedEmail={stage.maskedEmail} onVerified={setToken} />
    case 'expired':
      return (
        <Centered icon={Clock} tone="bg-warning-soft text-warning" title="This interview link has expired">
          <p className="mt-2 text-sm text-ink-secondary">
            The deadline for this interview{stage.deadlineAt ? ` was ${formatDateTime(stage.deadlineAt)}` : ' has passed'}. If you still want to take it, please contact the company that invited you — they can give you more time.
          </p>
          <p className="mt-2 text-xs text-ink-muted">Any answers you already gave are kept.</p>
        </Centered>
      )
    case 'unavailable':
      return (
        <Centered icon={AlertTriangle} tone="bg-surface-muted text-ink-secondary" title="This interview is no longer available">
          <p className="mt-2 text-sm text-ink-secondary">We had a technical problem with this interview. You won’t be penalised for it — the company will contact you about next steps.</p>
        </Centered>
      )
    case 'review':
      return (
        <Centered icon={PauseCircle} tone="bg-warning-soft text-warning" title="Your interview is waiting for review">
          <p className="mt-2 text-sm text-ink-secondary">The connection dropped several times, so a person at the company needs to decide whether you can continue. You’ll get an email if you can — then open this link again to carry on.</p>
          <p className="mt-2 text-xs text-ink-muted">All your answers so far are saved.</p>
        </Centered>
      )
    case 'closed':
      return (
        <Centered icon={CheckCircle2} tone="bg-surface-muted text-ink-secondary" title="This interview is closed">
          <p className="mt-2 text-sm text-ink-secondary">The company has reviewed this interview. They will contact you about next steps.</p>
        </Centered>
      )
    case 'preflight':
      return (
        <PreflightScreen
          api={api}
          session={stage.session}
          media={media}
          language={language}
          onLanguageChange={setLanguage}
          starting={starting}
          onStart={() => {
            setStarting(true)
            // Resume the shared audio context synchronously inside this user gesture.
            void services.speechOutput.unlock?.().catch((error) => {
              console.warn('Could not unlock Enzo audio during interview start.', error)
            })
            // Must run inside the click handler: the Fullscreen API needs a user gesture.
            void enterFullscreen().finally(() => {
              setStarting(false)
              setStage({ kind: 'interview', session: stage.session })
            })
          }}
        />
      )
    case 'interview':
      return (
        <InterviewRoom
          api={api}
          session={stage.session}
          language={language}
          media={media}
          onFinished={finish}
          onNotLive={() => {
            // The server no longer has this interview running (e.g. waiting for review): leave the room and show why.
            media.stop()
            void exitFullscreen()
            void load()
          }}
        />
      )
    case 'coding':
      return (
        <Suspense fallback={<p className="p-8 text-center text-sm text-ink-muted" role="status">Loading the coding round…</p>}>
          <CodingRound
            api={api}
            interviewId={sessionId}
            onDone={() => {
              codingPending.current = false
              setStage({ kind: 'done', finish: 'completed' })
            }}
          />
        </Suspense>
      )
    case 'done':
      return stage.finish === 'completed' ? (
        <Centered icon={CheckCircle2} tone="bg-success-soft text-success" title="Interview complete">
          <p className="mt-2 text-sm text-ink-secondary">Interview complete. A human reviewer will make the decision.</p>
          <p className="mt-2 text-xs text-ink-muted">All your answers are saved on the server.</p>
        </Centered>
      ) : stage.finish === 'withdrawn' ? (
        <Centered icon={Hand} tone="bg-surface-muted text-ink-secondary" title="Interview stopped">
          <p className="mt-2 text-sm text-ink-secondary">You stopped the interview. Your answers are kept, and a person at the company will decide the next step. This is not an automatic rejection.</p>
        </Centered>
      ) : (
        <Centered icon={PauseCircle} tone="bg-warning-soft text-warning" title="Interview paused">
          <p className="mt-2 text-sm text-ink-secondary">Your answers are saved on the server. When you return you continue from the next unanswered question — nothing is asked twice.</p>
          <Button className="mt-6" onClick={() => void load()}>
            <RotateCcw aria-hidden />
            Resume interview
          </Button>
        </Centered>
      )
  }
}
