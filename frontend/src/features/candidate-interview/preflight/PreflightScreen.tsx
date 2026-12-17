import { LobbyWizard } from './LobbyWizard'
import { useEffect, useMemo, useState } from 'react'
import { useServices } from '@/app/providers/ServicesContext'
import type { ApiClient } from '@/api/client'
import type { CandidateSession, HealthLlm, Language } from '@/api/types'
import { hasLiveTrack, type MediaSession } from '../media/useMediaSession'
import { useAudioLevel } from '../media/useAudioLevel'
import type { PreflightCheck } from './PreflightChecks'


function useOnline() {
  const [online, setOnline] = useState(() => navigator.onLine)
  useEffect(() => {
    const up = () => setOnline(true)
    const down = () => setOnline(false)
    window.addEventListener('online', up)
    window.addEventListener('offline', down)
    return () => {
      window.removeEventListener('online', up)
      window.removeEventListener('offline', down)
    }
  }, [])
  return online
}

export function PreflightScreen({ api, session, media, language, onLanguageChange, onStart, starting }: { api: ApiClient; session: CandidateSession; media: MediaSession; language: Language; onLanguageChange: (l: Language) => void; onStart: () => void; starting: boolean }) {
  const services = useServices()
  const online = useOnline()
  const [llm, setLlm] = useState<HealthLlm | null>(null)
  const [backendOk, setBackendOk] = useState<boolean | null>(null)
  const level = useAudioLevel(media.stream)
  const [speechInputs] = useState(() => services.speechInputs(api))
  const speechInput = speechInputs.find((p) => p.isSupported()) ?? null

  const { request, status } = media
  useEffect(() => {
    if (status === 'idle') void request()
  }, [request, status])
  useEffect(() => {
    api.healthLlm().then(setLlm, () => setLlm(null))
    api.healthDb().then((h) => setBackendOk(h.status === 'ok'), () => setBackendOk(false))
  }, [api])

  const answered = session.progress.filter((p) => p.status === 'answered').length
  const resuming = answered > 0 || session.status === 'interrupted' || session.status === 'paused' || Object.keys(session.drafts).length > 0

  const checks = useMemo<PreflightCheck[]>(() => {
    const requesting = media.status === 'requesting' || media.status === 'idle'
    const dev = (k: 'audio' | 'video') => (hasLiveTrack(media.stream, k) ? 'pass' : requesting ? 'pending' : 'fail')
    return [
      { id: 'secure', label: 'Secure connection', state: window.isSecureContext ? 'pass' : 'fail', detail: window.isSecureContext ? 'HTTPS or localhost' : 'Camera and microphone need HTTPS or localhost', required: true },
      { id: 'camera', label: 'Camera', state: dev('video'), detail: hasLiveTrack(media.stream, 'video') ? 'Camera is on' : (media.error?.title ?? 'Waiting for permission…'), required: true },
      { id: 'microphone', label: 'Microphone', state: dev('audio'), detail: hasLiveTrack(media.stream, 'audio') ? 'Microphone is on' : (media.error?.title ?? 'Waiting for permission…'), required: true },
      { id: 'network', label: 'Network and server', state: !online || backendOk === false ? 'fail' : backendOk ? 'pass' : 'pending', detail: !online ? 'You appear to be offline' : backendOk === false ? 'Interview server not reachable' : 'Connected to the interview server', required: true },
      { id: 'speech', label: 'Speech recognition', state: speechInput ? 'pass' : 'warn', detail: speechInput ? `${speechInput.label}. ${speechInput.privacyNote}` : 'Not supported here — you can type your answers instead', required: false },
      { id: 'ai', label: 'AI interviewer', state: !llm ? 'pending' : llm.ok ? 'pass' : 'warn', detail: !llm ? 'Checking…' : llm.ok ? (llm.provider === 'stub' ? 'Ready (scripted phrasing)' : 'Ready') : 'Unavailable — questions are read exactly as configured', required: false },
    ]
  }, [media.status, media.stream, media.error, online, backendOk, speechInput, llm])

  const requiredPass = checks.every((c) => !c.required || c.state === 'pass')

  void onLanguageChange
  // Same lobby as HITA: details → instructions → system check → join, in one pop-up.
  return (
    <LobbyWizard
      roleTitle={session.title}
      language={language}
      questionCount={session.questions.length}
      scheduledFor={null}
      now={Date.now()}
      resuming={resuming}
      media={media}
      level={level}
      ready={requiredPass && !starting}
      onJoin={() => onStart()}
      onCancel={() => window.history.back()}
      formatTime={(d) => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
      timeLeft={(ms) => `${Math.max(1, Math.ceil(ms / 60000))} min`}
    />
  )
}
