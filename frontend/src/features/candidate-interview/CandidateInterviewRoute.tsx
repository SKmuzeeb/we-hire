import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useParams } from 'react-router-dom'
import { AlertTriangle, CheckCircle2, PauseCircle, RotateCcw } from 'lucide-react'
import { useServices } from '@/app/providers/ServicesContext'
import { Button } from '@/components/ui/button'
import { Notice } from '@/components/feedback/Notices'
import type { InterviewLanguage, InterviewSessionConfig, SessionSnapshot } from '@/types/session'
import { enterFullscreen, exitFullscreen } from './media/fullscreen'
import { useMediaSession } from './media/useMediaSession'
import { PreflightScreen } from './preflight/PreflightScreen'
import { InterviewRoom } from './room/InterviewRoom'

type Stage =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'preflight' }
  | { kind: 'interview'; snapshot: SessionSnapshot }
  | { kind: 'paused' }
  | { kind: 'complete' }

function CenteredMessage({ icon: Icon, tone, title, children }: { icon: typeof CheckCircle2; tone: string; title: string; children?: ReactNode }) {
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

/** `/interview/:sessionId` — candidate pre-flight, fullscreen room, pause and completion. */
export function CandidateInterviewRoute() {
  const { sessionId = '' } = useParams()
  const { persistence, sessionConfigs } = useServices()
  const media = useMediaSession()
  const [stage, setStage] = useState<Stage>({ kind: 'loading' })
  const [config, setConfig] = useState<InterviewSessionConfig | null>(null)
  const [existing, setExisting] = useState<SessionSnapshot | null>(null)
  const [language, setLanguage] = useState<InterviewLanguage>('en')
  const [starting, setStarting] = useState(false)

  const load = useCallback(async () => {
    setStage({ kind: 'loading' })
    try {
      const cfg = await sessionConfigs.load(sessionId)
      const snap = await persistence.loadSession(cfg.tenantId, sessionId)
      setConfig(cfg)
      setExisting(snap)
      if (snap) setLanguage(snap.language)
      setStage(snap?.status === 'completed' ? { kind: 'complete' } : { kind: 'preflight' })
    } catch (err) {
      setStage({ kind: 'error', message: err instanceof Error ? err.message : 'Could not load this interview' })
    }
  }, [persistence, sessionConfigs, sessionId])

  useEffect(() => {
    void load()
  }, [load])

  const start = async () => {
    if (!config) return
    setStarting(true)
    // Must run inside the click handler: the Fullscreen API needs a user gesture.
    const fullscreenPromise = enterFullscreen()
    try {
      const snapshot = existing ?? (await persistence.createSession(config, language))
      await fullscreenPromise
      setStage({ kind: 'interview', snapshot: { ...snapshot, language } })
    } catch (err) {
      void exitFullscreen()
      setStage({ kind: 'error', message: err instanceof Error ? err.message : 'Could not start the interview' })
    } finally {
      setStarting(false)
    }
  }

  const leave = useCallback(
    (next: Stage) => {
      media.stop()
      void exitFullscreen()
      setStage(next)
    },
    [media],
  )

  switch (stage.kind) {
    case 'loading':
      return <p className="p-8 text-center text-sm text-ink-muted" role="status">Loading interview…</p>
    case 'error':
      return (
        <CenteredMessage icon={AlertTriangle} tone="bg-danger-soft text-danger" title="This interview could not be opened">
          <p className="mt-2 text-sm text-ink-secondary">{stage.message}</p>
          <Button variant="secondary" className="mt-6" onClick={() => void load()}>
            <RotateCcw aria-hidden />
            Try again
          </Button>
        </CenteredMessage>
      )
    case 'preflight':
      return config ? (
        <PreflightScreen config={config} existing={existing} media={media} language={language} onLanguageChange={setLanguage} onStart={() => void start()} starting={starting} />
      ) : null
    case 'interview':
      return (
        <InterviewRoom
          initial={stage.snapshot}
          language={language}
          media={media}
          onExited={() => leave({ kind: 'paused' })}
          onCompleted={() => leave({ kind: 'complete' })}
        />
      )
    case 'paused':
      return (
        <CenteredMessage icon={PauseCircle} tone="bg-warning-soft text-warning" title="Interview paused">
          <p className="mt-2 text-sm text-ink-secondary">
            Your answers are kept. When you return, you will continue from the next unanswered question — nothing is asked twice.
          </p>
          <Button className="mt-6" onClick={() => void load()}>
            <RotateCcw aria-hidden />
            Resume interview
          </Button>
        </CenteredMessage>
      )
    case 'complete':
      return (
        <CenteredMessage icon={CheckCircle2} tone="bg-success-soft text-success" title="Interview complete">
          <p className="mt-2 text-sm text-ink-secondary">Interview complete. A human reviewer will make the decision.</p>
          {!persistence.durable && (
            <Notice tone="warning" title="Demo persistence" className="mt-6 text-left">
              Your answers were saved locally in this browser for the demo. This is not crash-safe storage.
            </Notice>
          )}
        </CenteredMessage>
      )
  }
}
