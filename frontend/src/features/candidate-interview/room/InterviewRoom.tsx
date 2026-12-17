import { useCallback, useEffect, useRef, useState } from 'react'
import type { ApiClient } from '@/api/client'
import type { CandidateSession, Language } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useServices } from '@/app/providers/ServicesContext'
import { env } from '@/config/env'
import { enterFullscreen } from '../media/fullscreen'
import { useAudioLevel } from '../media/useAudioLevel'
import type { MediaSession } from '../media/useMediaSession'
import { Camera, CameraOff, Check, CheckCircle2, CircleAlert, Clock, Hand, Loader2, MessageSquareText, Mic, MicOff, PhoneOff, RotateCcw, SkipForward, Volume2, VolumeX } from 'lucide-react'
import { LogoMark } from '@/components/layout/Logo'
import { cn } from '@/utils/cn'
import { VideoPreview } from '../media/VideoPreview'
import { ChatPanel } from './ChatPanel'
import { Avatar3D } from './avatar3d/Avatar3D'
import { InterviewerStage } from './InterviewerStage'
import { withAvatarLips, type AvatarDriver } from './avatar3d/talkingAvatar'
import { useInterviewClock } from './InterviewClock'
import { usePresenceTracker } from '../presence/usePresenceTracker'
import { RoomBanners, type BannerSpec } from './RoomBanners'
import { useEnvironmentMonitor } from './useEnvironmentMonitor'
import { useIntegrityReporter } from './useIntegrityReporter'
import { useInterviewSession, type Finish } from './useInterviewSession'
import { useSilenceTimer } from './useSilenceTimer'
import { useSpeechInput } from './useSpeechInput'

function setTracksEnabled(stream: MediaStream | null, kind: 'audio' | 'video', enabled: boolean) {
  const tracks = kind === 'audio' ? stream?.getAudioTracks() : stream?.getVideoTracks()
  tracks?.forEach((t) => (t.enabled = enabled))
}

/** Fullscreen, distraction-free interview room backed by the server. */
export function InterviewRoom({ api, session, language, media, onFinished, onNotLive }: { api: ApiClient; session: CandidateSession; language: Language; media: MediaSession; onFinished: (f: Finish) => void; onNotLive?: () => void }) {
  const services = useServices()
  const [speechInputs] = useState(() => services.speechInputs(api))
  // Avatar interviews: the same free browser voice, wrapped so each spoken line also moves the 3D avatar's lips.
  const avatarDriver = useRef<AvatarDriver | null>(null)
  const [tts] = useState(() => (session.channel === 'avatar' ? withAvatarLips(services.speechOutput, () => avatarDriver.current) : services.speechOutput))
  const s = useInterviewSession({ api, session, language, tts, onFinished })
  const [cameraOn, setCameraOn] = useState(true)
  const integrity = useIntegrityReporter({ api, stream: media.stream, questionId: s.current?.questionId ?? null, cameraOn, detector: services.cameraDetector })
  const monitor = useEnvironmentMonitor({ stream: media.stream, log: integrity.log })
  const [micOn, setMicOn] = useState(true)
  const [chatOpen, setChatOpen] = useState(false)
  const [exitOpen, setExitOpen] = useState(false)
  const [stopOpen, setStopOpen] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [stopError, setStopError] = useState<string | null>(null)
  const [answerError, setAnswerError] = useState<string | null>(null)
  const [hiddenDismissed, setHiddenDismissed] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const level = useAudioLevel(media.stream, micOn)
  // HITA's on-device face check: "Look at the camera" / "Good eye contact" on the candidate's tile.
  const presence = usePresenceTracker({ stream: media.stream, enabled: cameraOn && Boolean(media.stream) && typeof MediaStream !== 'undefined', measuring: false })
  const questionId = s.current?.questionId ?? ''
  // Counts from the time used in earlier sittings, so a resumed interview carries on instead of restarting at 0.
  const elapsed = useInterviewClock(session.timeUsedS, monitor.online && !exitOpen)

  // Offline periods are reported after reconnecting, with real timestamps; the server decides pause vs interruption.
  const offlineSince = useRef<Date | null>(null)
  useEffect(() => {
    if (!monitor.online && !offlineSince.current) offlineSince.current = new Date()
    if (monitor.online && offlineSince.current) {
      s.reportOfflinePeriod(offlineSince.current, new Date())
      offlineSince.current = null
    }
  }, [monitor.online, s])

  // G5: tell the server this room is still open (every 15 s while online). If the tab is closed or the
  // device dies, the heartbeats stop and the server interrupts the interview after a short grace period.
  // The reply also says whether the server still has the interview running. Two "not live" replies in a row
  // (about 15 s apart, so a just-sent start or reconnect has been applied) mean the server refused to
  // continue — e.g. too many drops, waiting for a person — so the room closes instead of collecting answers
  // that can no longer count.
  const notLive = useRef(onNotLive)
  notLive.current = onNotLive
  useEffect(() => {
    if (!monitor.online) return
    let misses = 0
    const beat = () =>
      void api
        .heartbeat()
        .then((r) => {
          misses = r.live ? 0 : misses + 1
          if (misses >= 2) notLive.current?.()
        })
        .catch(() => {})
    beat()
    const timer = setInterval(beat, 15_000)
    return () => clearInterval(timer)
  }, [api, monitor.online])

  const silence = useSilenceTimer({ seconds: env.silenceSeconds, enabled: !s.speaking && !s.thinking && !submitting && !exitOpen, resetKey: questionId, onSilenceRecorded: () => {} })
  // Never listen while the interviewer is preparing or speaking, and wait a moment after it stops: otherwise its
  // voice coming out of the speakers is recorded as the answer.
  const interviewerBusy = s.speaking || s.thinking
  const [settled, setSettled] = useState(false)
  useEffect(() => {
    if (interviewerBusy) return setSettled(false)
    const t = setTimeout(() => setSettled(true), 700)
    return () => clearTimeout(t)
  }, [interviewerBusy])
  const speech = useSpeechInput({ providers: speechInputs, stream: media.stream, language, enabled: settled && micOn && !submitting && !exitOpen, onFinal: s.captureSpeech, onActivity: silence.activity })
  useEffect(() => setTracksEnabled(media.stream, 'audio', micOn), [media.stream, micOn])
  useEffect(() => setTracksEnabled(media.stream, 'video', cameraOn), [media.stream, cameraOn])
  useEffect(() => setAnswerError(null), [questionId])
  useEffect(() => {
    if (!monitor.wasHidden) setHiddenDismissed(false)
  }, [monitor.wasHidden])

  const submit = useCallback(
    async (nonAnswer = false) => {
      if (!nonAnswer && !s.captured) {
        setAnswerError('Nothing recorded yet. Speak your answer, or use “Skip question”. Saying “I don’t know” is fine.')
        return
      }
      setAnswerError(null)
      silence.dismiss()
      setSubmitting(true)
      // The spinner covers sending the answer only; once the interviewer starts preparing or speaking the
      // button just waits greyed out (see the effect below), and it never spins for more than 20 s.
      const limit = setTimeout(() => setSubmitting(false), 20_000)
      try {
        await s.submit({ nonAnswer })
      } finally {
        clearTimeout(limit)
        setSubmitting(false)
      }
    },
    [s, silence],
  )

  const confirmStop = async () => {
    setStopping(true)
    setStopError(null)
    try {
      await s.stop()
    } catch {
      setStopError('The stop request could not be saved. Your interview is still open; check your connection and try again.')
    } finally {
      setStopping(false)
    }
  }

  useEffect(() => {
    if (s.thinking || s.speaking) setSubmitting(false)
  }, [s.thinking, s.speaking])

  const handlers = { submit, toggleMic: () => setMicOn((v) => !v), toggleCam: () => setCameraOn((v) => !v) }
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
        else if (k === 'f') void enterFullscreen()
        else return
        e.preventDefault()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const banners: BannerSpec[] = []
  if (!monitor.online) banners.push({ id: 'offline', tone: 'warning', text: 'You are offline. Keep going — your answers are queued in this browser and sent automatically when you reconnect.' })
  if (s.save.kind === 'failed') banners.push({ id: 'save', tone: 'danger', text: `Not saved yet (${s.save.message}). Your answer is kept and will be retried.`, action: { label: 'Retry now', onClick: s.retrySave, icon: 'retry' } })
  if (monitor.deviceLost)
    banners.push({ id: 'device', tone: 'danger', text: `${monitor.deviceLost} disconnected or permission was revoked. Reconnect it to keep answering.`, action: { label: 'Reconnect devices', onClick: () => void media.request().then((x) => x && monitor.clearDeviceLost()), icon: 'retry' } })
  if (monitor.leftFullscreen) banners.push({ id: 'fullscreen', tone: 'info', text: 'You left full screen. The interview is still running.', action: { label: 'Return to full screen', onClick: () => void enterFullscreen(), icon: 'fullscreen' } })
  if (monitor.wasHidden && !hiddenDismissed) banners.push({ id: 'hidden', tone: 'info', text: 'Welcome back. Please keep this window in focus during the interview.', onDismiss: () => setHiddenDismissed(true) })

  if (!s.current) return null

  const question = s.current
  const answerText = `${s.captured}${speech.interim ? ` ${speech.interim}` : ''}`.trim()
  const listening = Boolean(speech.activeProvider) && settled && micOn
  const hearing = micOn && level > 0.06
  const stageState = s.thinking || submitting ? 'thinking' : s.speaking ? 'speaking' : listening ? 'listening' : 'idle'
  const status = submitting || s.thinking
    ? 'Noted — one moment…'
    : s.speaking
      ? 'HIRENZO is speaking'
      : s.candidateThinking
        ? 'Take your time — I’m listening'
      : !micOn
        ? 'Your mic is muted — unmute to answer'
        : listening
          ? answerText ? 'Listening… press Next when you finish' : 'Listening — just speak'
          : 'Starting the microphone…'
  const caption = s.turn?.say ?? question.text
  const mmss = (t: number) => `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`

  return (
    <div className="fixed inset-0 z-40 flex h-dvh w-screen flex-col overflow-hidden bg-canvas text-ink" data-testid="interview-room">
      {/* Same room as HITA: a plain header, the video call, what the interviewer says, then the controls. Nothing overlaps. */}
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-border bg-surface px-4 sm:px-6">
        <LogoMark className="size-7" />
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{session.title}</p>
          <p className="text-[11px] text-ink-muted">HIRENZO interview · Question {question.ordinal} of {s.total}</p>
        </div>
        <div className="ml-auto flex items-center gap-2 sm:gap-3">
          <span role="timer" aria-label={`Interview time ${mmss(elapsed)}`} className={cn('flex items-center gap-1.5 text-xs tabular-nums', session.plannedDurationS > 0 && elapsed > session.plannedDurationS ? 'text-warning' : 'text-ink-muted')}>
            <Clock aria-hidden className="size-3.5" />
            {mmss(elapsed)}
            {session.plannedDurationS > 0 && <span className="hidden sm:inline">/ {Math.round(session.plannedDurationS / 60)} min</span>}
          </span>
          <SaveDot save={s.save} pending={s.pendingEvents} />
          <Button size="sm" variant="secondary" onClick={() => setChatOpen((v) => !v)} aria-label="Show the conversation" aria-pressed={chatOpen}>
            <MessageSquareText aria-hidden />
            {s.history.length > 0 && <span className="rounded-full bg-primary px-1.5 text-[10px] leading-4 text-white">{s.history.length}</span>}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setStopOpen(true)} aria-label="I want to stop">
            <Hand aria-hidden />
          </Button>
          <Button size="sm" variant="danger" onClick={() => setExitOpen(true)} aria-label="Exit interview">
            <PhoneOff aria-hidden />
            <span className="hidden sm:inline">End</span>
          </Button>
        </div>
      </header>

      <RoomBanners banners={banners} />

      <div className="flex min-h-0 flex-1">
        <main className="min-h-0 flex-1 overflow-hidden p-2 sm:p-3" data-testid="interview-main">
          <section className="flex h-full min-h-0 w-full flex-col items-center overflow-hidden rounded-3xl bg-surface p-2 text-center shadow-sm ring-1 ring-border">
            {/* The video call: the interviewer and you, split by a thin white line. */}
            <div className="grid h-[min(25rem,calc(100dvh-20rem))] w-full max-w-[min(50rem,calc(200dvh-40rem))] grid-cols-2 gap-3" data-testid="participant-grid">
              {session.channel === 'avatar' ? (
                <div className="relative h-full min-h-0 w-full overflow-hidden rounded-2xl bg-[#1a1a1a]">
                  <Avatar3D state={s.speaking ? 'speaking' : s.thinking ? 'thinking' : 'listening'} onDriver={(d) => (avatarDriver.current = d)} fallback={<InterviewerStage state={stageState} stage className="h-full" />} />
                </div>
              ) : (
                <InterviewerStage
                  state={stageState}
                  level={level}
                  words={s.speaking ? caption.split(/\s+/).filter(Boolean).length : 0}
                  speechText={s.speaking ? caption : ''}
                  stage
                  className="h-full w-full rounded-2xl shadow-none"
                />
              )}

              {/* You. */}
              <div className="relative h-full min-h-0 w-full overflow-hidden rounded-2xl bg-[#1a1a1a]" data-testid="camera-tile">
                {cameraOn && media.stream ? (
                  <VideoPreview stream={media.stream} className="absolute inset-0" />
                ) : (
                  <div className="flex h-full flex-col items-center justify-center gap-2 text-white/50">
                    <CameraOff aria-hidden className="size-8" />
                    <span className="text-xs">Camera off</span>
                  </div>
                )}
                {presence.live && cameraOn && (
                  <div className="absolute top-3 left-3 flex items-center gap-1.5 rounded-full bg-black/55 px-3 py-1.5 text-xs font-medium text-white ring-1 ring-white/15 backdrop-blur-md" aria-live="polite">
                    <span className={cn('size-2 rounded-full', presence.live.lookingAtCamera ? 'bg-emerald-400' : 'bg-amber-400')} />
                    {!presence.live.faceVisible ? 'Move into the frame' : presence.live.lookingAtCamera ? 'Good eye contact' : 'Look at the camera'}
                  </div>
                )}
                <div className="absolute bottom-3 left-3 flex max-w-[calc(100%-4.5rem)] items-center gap-2 rounded-full bg-black/55 px-3 py-1.5 text-white ring-1 ring-white/15 backdrop-blur-md">
                  {micOn ? <Mic aria-hidden className={cn('size-3.5 shrink-0', hearing ? 'text-emerald-400' : 'text-white')} /> : <MicOff aria-hidden className="size-3.5 shrink-0 text-amber-300" />}
                  <span className="flex h-3 items-end gap-[2px]" aria-hidden>
                    {[0.35, 0.6, 1, 0.6, 0.35].map((k, i) => (
                      <span key={i} className="w-[3px] rounded-full bg-emerald-400 transition-[height] duration-100" style={{ height: `${Math.max(3, Math.min(12, (micOn ? level : 0) * 40 * k))}px` }} />
                    ))}
                  </span>
                  <span className="truncate text-[13px] font-medium">You</span>
                </div>
                <button type="button" onClick={() => setCameraOn((v) => !v)} className="absolute right-3 bottom-3 rounded-full bg-black/55 p-2 text-white ring-1 ring-white/15 backdrop-blur-md hover:bg-black/70" aria-label={cameraOn ? 'Turn camera off' : 'Turn camera on'}>
                  {cameraOn ? <Camera aria-hidden className="size-4" /> : <CameraOff aria-hidden className="size-4" />}
                </button>
              </div>
            </div>

            {/* What the interviewer says; the question stays on screen once asked. */}
            <p className="mt-2 max-h-20 max-w-5xl shrink-0 overflow-y-auto overscroll-contain px-2 text-lg leading-snug font-medium text-pretty break-words text-ink sm:text-[1.35rem]" data-testid="question-text" data-question-id={question.questionId}>
              {s.thinking && !s.speaking ? 'Noted — one moment…' : caption}
              {s.speaking && <span className="ml-0.5 inline-block h-[1.05em] w-0.5 translate-y-[0.15em] animate-pulse bg-ink align-baseline" aria-hidden />}
            </p>
            <p className="sr-only">Question {question.ordinal} of {s.total}: {question.text}</p>

            <div className="mt-2.5 flex flex-wrap items-center justify-center gap-x-5 gap-y-1">
              <p className={cn('flex items-center gap-2 text-xs font-medium', hearing ? 'text-success' : micOn ? 'text-ink-muted' : 'text-amber-700')}>
                {micOn ? <Mic aria-hidden className="size-3.5" /> : <MicOff aria-hidden className="size-3.5" />}
                {!micOn ? 'Mic muted' : hearing ? 'Mic working' : 'Mic on'}
              </p>
              <p className={cn('flex items-center gap-2 text-xs font-medium tracking-wide uppercase', listening && !s.speaking ? 'text-success' : 'text-ink-muted')} aria-live="polite">
                {listening && !s.speaking && !submitting && <span className="size-2 animate-pulse rounded-full bg-live" />}
                {status}
              </p>
            </div>

            {speech.unavailable && (
              <p className="mt-2 rounded-full bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-800 ring-1 ring-amber-200" role="status">
                We can’t use your microphone here.{' '}
                <button type="button" onClick={speech.retry} className="font-semibold underline">Try again</button>
              </p>
            )}
            {silence.phase !== 'none' && (
              <p className="mt-2 flex flex-wrap items-center justify-center gap-2 rounded-full bg-surface-muted px-3 py-1.5 text-xs text-ink-secondary" role="status">
                {silence.phase === 'recorded' ? 'No answer yet. Moving on records “no answer” — never a wrong answer.' : 'Take your time. Think it through, then answer when you’re ready.'}
                <button type="button" onClick={silence.dismiss} className="font-semibold text-link hover:underline">Keep thinking</button>
                <button type="button" onClick={() => void submit(true)} className="font-semibold text-link hover:underline">Skip question</button>
              </p>
            )}
            {(answerError || s.decisionError || s.speechError) && (
              <p role="alert" className="mt-2 rounded-full bg-danger-soft px-3 py-1.5 text-xs font-medium text-danger">{answerError ?? s.decisionError ?? s.speechError}</p>
            )}

            {/* What HIRENZO heard — read-only, voice only. */}
            <div
              role="region"
              aria-label={s.followUp ? 'Your answer to the follow-up' : 'Recorded answer'}
              className="mt-2 flex w-full max-w-3xl shrink-0 items-center gap-3 rounded-full bg-surface-muted px-4 py-1.5 text-left text-[13px] leading-snug"
              data-testid="live-transcript"
            >
              {answerText ? (
                <p className="min-w-0 flex-1 truncate">
                  {s.captured}
                  {speech.interim && <span className="text-ink-muted italic"> {speech.interim}</span>}
                </p>
              ) : (
                <p className="text-ink-muted">{s.speaking ? 'Your answer will appear here as you speak.' : micOn ? 'Go ahead — speak your answer, I’m listening.' : 'Unmute your mic to answer.'}</p>
              )}
            </div>

          </section>
        </main>
        <ChatPanel open={chatOpen} onClose={() => setChatOpen(false)} history={s.history} />
      </div>
      <footer className="z-10 flex shrink-0 justify-center border-t border-border bg-surface/95 px-3 py-2 shadow-[0_-8px_24px_-20px_rgba(0,0,0,0.5)] backdrop-blur-xl sm:px-6">
        <div className="flex w-full max-w-3xl flex-wrap items-center justify-center gap-2">
          <Button variant={micOn ? 'secondary' : 'danger'} onClick={() => setMicOn((m) => !m)} aria-pressed={!micOn}>
            {micOn ? <Mic aria-hidden /> : <MicOff aria-hidden />}
            {micOn ? 'Mute' : 'Unmute'}
          </Button>
          {s.speaking ? (
            <Button variant="ghost" onClick={() => tts.cancel()}>
              <SkipForward aria-hidden />
              Answer now
            </Button>
          ) : (
            <Button variant="ghost" onClick={s.replay} disabled={submitting || s.thinking}>
              <RotateCcw aria-hidden />
              Repeat
            </Button>
          )}
          <Button variant="ghost" onClick={() => s.setInterviewerVoice(!s.interviewerVoice)} aria-label={s.interviewerVoice ? 'Turn interviewer voice off' : 'Turn interviewer voice on'}>
            {s.interviewerVoice ? <Volume2 aria-hidden /> : <VolumeX aria-hidden />}
          </Button>
          <Button onClick={() => void submit()} disabled={submitting || interviewerBusy || !settled} aria-label={question.ordinal === s.total ? 'Submit final answer' : 'Submit answer'} aria-keyshortcuts="Control+Enter">
            {submitting ? <Loader2 aria-hidden className="animate-spin" /> : <Check aria-hidden />}
            Next
          </Button>
        </div>
      </footer>
      <Dialog open={exitOpen} onOpenChange={setExitOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Exit the interview?</DialogTitle>
            <DialogDescription>Exiting pauses the interview — it does not complete it. Everything you have answered is saved on the server. Reopen your link to continue where you left off.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="secondary">Continue interview</Button>
            </DialogClose>
            <Button variant="danger" onClick={() => void s.exit()}>
              Exit interview
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={stopOpen} onOpenChange={setStopOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Stop the interview?</DialogTitle>
            <DialogDescription>Your answers so far are kept. Stopping is not a rejection — a person at the company will review and decide the next step.</DialogDescription>
          </DialogHeader>
          {stopError && <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{stopError}</p>}
          {stopping && (
            <div role="status" className="flex items-center justify-between gap-3 text-sm text-ink-muted">
              <span>{s.save.kind === 'failed' ? 'Connection issue. Your stop request is queued and will retry automatically.' : 'Saving your stop request…'}</span>
              {s.save.kind === 'failed' && <Button size="sm" variant="secondary" onClick={s.retrySave}>Retry now</Button>}
            </div>
          )}
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="secondary" disabled={stopping}>Keep going</Button>
            </DialogClose>
            <Button variant="danger" disabled={stopping} onClick={() => void confirmStop()}>
              {stopping ? <><Loader2 aria-hidden className="animate-spin" />Saving…</> : stopError ? 'Try again' : 'I want to stop'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

/** Whether answers have reached the server: a small note in the header instead of a bar over the room. */
function SaveDot({ save, pending }: { save: ReturnType<typeof useInterviewSession>['save']; pending: number }) {
  if (save.kind === 'failed') return <span className="flex items-center gap-1 text-xs text-danger"><CircleAlert aria-hidden className="size-3.5" />Not saved — retrying</span>
  if (save.kind === 'saving' || pending > 0) return <span className="flex items-center gap-1 text-xs text-ink-muted"><Loader2 aria-hidden className="size-3.5 animate-spin" />Saving…</span>
  if (save.kind === 'saved') return <span className="hidden items-center gap-1 text-xs text-success sm:flex"><CheckCircle2 aria-hidden className="size-3.5" />Saved to server</span>
  return null
}
