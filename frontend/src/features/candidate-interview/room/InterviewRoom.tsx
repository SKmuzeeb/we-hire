import { useCallback, useEffect, useRef, useState } from 'react'
import { useServices } from '@/app/providers/ServicesContext'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { env } from '@/config/env'
import type { InterviewLanguage, NonAnswerKind, SessionSnapshot } from '@/types/session'
import { enterFullscreen } from '../media/fullscreen'
import { useAudioLevel } from '../media/useAudioLevel'
import type { MediaSession } from '../media/useMediaSession'
import { AnswerPanel } from './AnswerPanel'
import { BottomBar } from './BottomBar'
import { InterviewerPanel } from './InterviewerPanel'
import { RoomBanners, type BannerSpec } from './RoomBanners'
import { SelfViewTile } from './SelfViewTile'
import { useEnvironmentMonitor } from './useEnvironmentMonitor'
import { useInterviewSession } from './useInterviewSession'
import { useSilenceTimer } from './useSilenceTimer'
import { useSpeechInput } from './useSpeechInput'

function useSecondsSince(resetKey: string) {
  const [start, setStart] = useState(() => Date.now())
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => setStart(Date.now()), [resetKey])
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  return Math.max(0, Math.round((now - start) / 1000))
}

function setTracksEnabled(stream: MediaStream | null, kind: 'audio' | 'video', enabled: boolean) {
  const tracks = kind === 'audio' ? stream?.getAudioTracks() : stream?.getVideoTracks()
  tracks?.forEach((t) => (t.enabled = enabled))
}

/** Fullscreen, distraction-free interview room. */
export function InterviewRoom({
  initial,
  language,
  media,
  onExited,
  onCompleted,
}: {
  initial: SessionSnapshot
  language: InterviewLanguage
  media: MediaSession
  onExited: () => void
  onCompleted: () => void
}) {
  const services = useServices()
  const session = useInterviewSession({ initial, language, onCompleted })
  const monitor = useEnvironmentMonitor({ stream: media.stream, log: session.logEvent })
  const [micOn, setMicOn] = useState(true)
  const [cameraOn, setCameraOn] = useState(true)
  const [typing, setTyping] = useState(services.speechInputs.length === 0)
  const [exitOpen, setExitOpen] = useState(false)
  const [answerError, setAnswerError] = useState<string | null>(null)
  const [hiddenDismissed, setHiddenDismissed] = useState(false)
  const level = useAudioLevel(media.stream, micOn)
  const questionId = session.current?.id ?? ''
  const elapsed = useSecondsSince('session')
  const questionSeconds = useSecondsSince(questionId)
  const busy = session.save.kind === 'saving'

  const silence = useSilenceTimer({
    seconds: env.silenceSeconds,
    enabled: !session.speaking && !session.thinking && !busy && !exitOpen,
    resetKey: questionId,
    onSilenceRecorded: () => session.logEvent('non_answer.silence', { questionId, detail: `no input for ${env.silenceSeconds * 2}s` }),
  })

  const speech = useSpeechInput({
    providers: services.speechInputs,
    stream: media.stream,
    language,
    enabled: !typing && micOn && !session.speaking && !busy && !exitOpen,
    onFinal: (text) => session.setDraft((d) => (d ? `${d} ${text}` : text)),
    onActivity: silence.activity,
  })

  useEffect(() => {
    if (speech.unavailable && !typing) setTyping(true)
  }, [speech.unavailable, typing])

  useEffect(() => setTracksEnabled(media.stream, 'audio', micOn), [media.stream, micOn])
  useEffect(() => setTracksEnabled(media.stream, 'video', cameraOn), [media.stream, cameraOn])
  useEffect(() => setAnswerError(null), [questionId])

  const submit = useCallback(
    async (nonAnswer?: NonAnswerKind) => {
      if (!nonAnswer && !session.draft.trim()) {
        setAnswerError('Your answer is empty. Speak or type an answer, or use “Skip question”. Saying “I don’t know” is fine.')
        return
      }
      setAnswerError(null)
      silence.dismiss()
      await session.submit({ source: typing ? 'text' : 'voice', nonAnswer })
    },
    [session, silence, typing],
  )

  // Keyboard shortcuts. Alt-combos avoid clashing with typing in the answer box.
  const handlers = { submit, toggleMic: () => setMicOn((v) => !v), toggleCam: () => setCameraOn((v) => !v), toggleType: () => setTyping((v) => !v) }
  const shortcuts = useRef(handlers)
  shortcuts.current = handlers
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault()
        void shortcuts.current.submit()
      } else if (e.altKey && !e.ctrlKey && !e.metaKey) {
        const k = e.key.toLowerCase()
        if (k === 'm') shortcuts.current.toggleMic()
        else if (k === 'v') shortcuts.current.toggleCam()
        else if (k === 't') shortcuts.current.toggleType()
        else if (k === 'f') void enterFullscreen()
        else return
        e.preventDefault()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const confirmExit = async () => {
    setExitOpen(false)
    await session.interrupt()
    onExited()
  }

  const banners: BannerSpec[] = []
  if (!monitor.online) banners.push({ id: 'offline', tone: 'warning', text: 'You are offline. Keep going — your answers are kept in this browser and the interview continues when you reconnect.' })
  if (session.save.kind === 'failed')
    banners.push({ id: 'save', tone: 'danger', text: `Your answer was not saved (${session.save.message}). It is still here.`, action: { label: 'Retry save', onClick: () => void session.retrySave(), icon: 'retry' } })
  if (monitor.deviceLost)
    banners.push({
      id: 'device',
      tone: 'danger',
      text: `${monitor.deviceLost} disconnected or permission was revoked. You can keep answering by typing.`,
      action: { label: 'Reconnect devices', onClick: () => void media.request().then((s) => s && monitor.clearDeviceLost()), icon: 'retry' },
    })
  if (monitor.leftFullscreen) banners.push({ id: 'fullscreen', tone: 'info', text: 'You left full screen. The interview is still running.', action: { label: 'Return to full screen', onClick: () => void enterFullscreen(), icon: 'fullscreen' } })
  if (monitor.wasHidden && !hiddenDismissed)
    banners.push({ id: 'hidden', tone: 'info', text: 'Welcome back. Please keep this window in focus during the interview.', onDismiss: () => setHiddenDismissed(true) })
  if (session.provider.fallbackMessage) banners.push({ id: 'provider', tone: 'info', text: session.provider.fallbackMessage })
  if (speech.unavailable && services.speechInputs.length > 0 && speech.lastError)
    banners.push({ id: 'speech', tone: 'warning', text: `Voice input stopped (${speech.lastError.message}). Type your answer instead.` })

  useEffect(() => {
    if (!monitor.wasHidden) setHiddenDismissed(false)
  }, [monitor.wasHidden])

  if (!session.current) return null

  return (
    <div className="fixed inset-0 z-40 flex h-dvh w-screen flex-col overflow-hidden bg-room text-room-ink" data-testid="interview-room">
      <div className="relative flex min-h-0 flex-1 flex-col lg:flex-row">
        <div className="relative flex min-h-0 flex-1 flex-col">
          <RoomBanners banners={banners} />
          <SelfViewTile stream={media.stream} cameraOn={cameraOn} micOn={micOn} level={level} />
          <InterviewerPanel
            turn={session.turn}
            question={session.current}
            index={session.index}
            total={session.total}
            thinking={session.thinking}
            speaking={session.speaking}
            onReplay={session.replayQuestion}
          />
        </div>
        <AnswerPanel
          draft={session.draft}
          onDraftChange={(t) => {
            session.setDraft(t)
            silence.activity()
            if (answerError) setAnswerError(null)
          }}
          interim={speech.interim}
          typing={typing}
          micOn={micOn}
          listeningWith={speech.activeProvider?.label ?? null}
          voiceUnavailable={speech.unavailable}
          silence={silence.phase}
          onKeepThinking={silence.dismiss}
          onMoveOn={() => void submit('silence')}
          onSkip={() => void submit('skipped')}
          error={answerError}
          disabled={busy}
        />
      </div>
      <BottomBar
        question={session.current}
        index={session.index}
        total={session.total}
        elapsedSeconds={elapsed}
        questionSeconds={questionSeconds}
        online={monitor.online}
        save={session.save}
        micOn={micOn}
        cameraOn={cameraOn}
        typing={typing}
        interviewerVoice={session.interviewerVoice}
        submitting={busy}
        onToggleMic={() => setMicOn((v) => !v)}
        onToggleCamera={() => setCameraOn((v) => !v)}
        onToggleTyping={() => setTyping((v) => !v)}
        onToggleVoice={() => session.setInterviewerVoice(!session.interviewerVoice)}
        onSubmit={() => void submit()}
        onExit={() => setExitOpen(true)}
      />

      <Dialog open={exitOpen} onOpenChange={setExitOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Exit the interview?</DialogTitle>
            <DialogDescription>
              Exiting pauses the interview — it does not complete it. Your {session.answeredCount} submitted answer
              {session.answeredCount === 1 ? ' is' : 's are'} kept, along with what you have typed for this question. Reopen this link to continue where you left off.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="secondary">Continue interview</Button>
            </DialogClose>
            <Button variant="danger" onClick={() => void confirmExit()}>
              Exit interview
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
