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
import { ChatPanel } from './ChatPanel'
import { LiveCaptions } from './LiveCaptions'
import { BottomBar } from './BottomBar'
import { withAvatarLips, type AvatarDriver } from './avatar3d/talkingAvatar'
import { InterviewClock, useInterviewClock } from './InterviewClock'
import { InterviewerPanel } from './InterviewerPanel'
import { RoomBanners, type BannerSpec } from './RoomBanners'
import { SelfViewTile } from './SelfViewTile'
import { useEnvironmentMonitor } from './useEnvironmentMonitor'
import { useIntegrityReporter } from './useIntegrityReporter'
import { useInterviewSession, type Finish } from './useInterviewSession'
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
  const [answerError, setAnswerError] = useState<string | null>(null)
  const [hiddenDismissed, setHiddenDismissed] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const level = useAudioLevel(media.stream, micOn)
  const questionId = s.current?.questionId ?? ''
  // Counts from the time used in earlier sittings, so a resumed interview carries on instead of restarting at 0.
  const elapsed = useInterviewClock(session.timeUsedS, monitor.online && !exitOpen)
  const questionSeconds = useSecondsSince(questionId)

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

  return (
    <div className="fixed inset-0 z-40 flex h-dvh w-screen flex-col overflow-hidden bg-room text-room-ink" data-testid="interview-room">
      {/* Soft brand-colour orbs drifting behind everything, as on the sign-in screen */}
      <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute -top-48 -left-40 size-[34rem] rounded-full bg-primary/15 blur-3xl" style={{ animation: 'wh-drift 22s ease-in-out infinite' }} />
        <div className="absolute -right-48 -bottom-48 size-[32rem] rounded-full bg-accent/15 blur-3xl" style={{ animation: 'wh-drift 28s ease-in-out -8s infinite' }} />
        <div className="absolute top-1/3 left-1/2 size-[22rem] -translate-x-1/2 rounded-full bg-cyan-300/15 blur-3xl" style={{ animation: 'wh-drift 34s ease-in-out -14s infinite' }} />
      </div>
      <div className="relative z-[1] flex min-h-0 flex-1 flex-col lg:flex-row">
        <div className="relative flex min-h-0 flex-1 flex-col">
          <RoomBanners banners={banners} />
          <InterviewClock seconds={elapsed} plannedS={session.plannedDurationS} running={monitor.online && !exitOpen} />
          <SelfViewTile stream={media.stream} cameraOn={cameraOn} micOn={micOn} level={level} />
          <InterviewerPanel turn={s.turn} question={s.current} total={s.total} thinking={s.thinking} speaking={s.speaking} onReplay={s.replay} channel={session.channel} onAvatarDriver={(d) => (avatarDriver.current = d)} />
        </div>
        <ChatPanel open={chatOpen} onClose={() => setChatOpen(false)} history={s.history} />
      </div>
      <LiveCaptions
        captured={s.captured}
        interim={speech.interim}
        micOn={micOn}
        listening={Boolean(speech.activeProvider) && settled}
        waitingForInterviewer={!settled}
        unavailable={speech.unavailable}
        problem={speech.lastError?.message ?? null}
        onRetryVoice={speech.retry}
        silence={silence.phase}
        onKeepThinking={silence.dismiss}
        onMoveOn={() => void submit(true)}
        onSkip={() => void submit(true)}
        error={answerError}
        disabled={submitting || interviewerBusy}
        followUp={Boolean(s.followUp)}
      />
      <BottomBar
        question={s.current}
        total={s.total}
        elapsedSeconds={elapsed}
        questionSeconds={questionSeconds}
        online={monitor.online}
        save={s.save}
        pending={s.pendingEvents}
        micOn={micOn}
        cameraOn={cameraOn}
        interviewerVoice={s.interviewerVoice}
        submitting={submitting}
        interviewerBusy={interviewerBusy || !settled}
        onToggleMic={() => setMicOn((v) => !v)}
        onToggleCamera={() => setCameraOn((v) => !v)}
        onToggleVoice={() => s.setInterviewerVoice(!s.interviewerVoice)}
        onSubmit={() => void submit()}
        onStop={() => setStopOpen(true)}
        onExit={() => setExitOpen(true)}
        chatOpen={chatOpen}
        chatCount={s.history.length}
        onToggleChat={() => setChatOpen((v) => !v)}
      />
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
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="secondary">Keep going</Button>
            </DialogClose>
            <Button variant="danger" onClick={() => void s.stop()}>
              I want to stop
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
