import { type ReactNode, useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CalendarClock,
  Camera,
  CameraOff,
  Check,
  Globe,
  Headphones,
  Loader2,
  MessageSquareText,
  Mic,
  ShieldAlert,
  ShieldCheck,
  Video,
  Volume2,
  Wifi,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Select } from '@/components/ui/input'
import { LogoMark, Wordmark } from '@/components/layout/Logo'
import { cn } from '@/utils/cn'
import type { Language as InterviewLanguage } from '@/api/types'
import type { MediaSession } from '../media/useMediaSession'
import { VideoPreview } from '../media/VideoPreview'

const TYPE_LABEL: Record<string, string> = { technical: 'Technical', behavioral: 'Behavioural', hr: 'HR', mixed: 'Mixed (technical + behavioural)' }
const LEVEL_LABEL: Record<string, string> = { fresher: 'Fresher', junior: 'Junior', mid: 'Mid-level', senior: 'Senior' }
const STEPS = ['Details', 'Instructions', 'System check', 'Join'] as const
/** Mic level that counts as "we can hear you". */
const HEARD = 0.06

type Check = 'ok' | 'warn' | 'error' | 'pending'

const legal = (to: string, label: string) => (
  <a href={to} target="_blank" rel="noreferrer" className="font-medium text-link hover:underline">
    {label}
  </a>
)
/** Consent asked before every interview; all must be ticked to join. */
const CONSENTS: Array<{ id: string; text: ReactNode }> = [
  { id: 'terms', text: <>I agree to the {legal('/terms', 'Terms of Use')} and {legal('/privacy', 'Privacy Policy')}.</> },
  { id: 'media', text: 'I allow HIRENZO to use my camera and microphone for this interview. My answers are saved as text for evaluation; my video stays on this device.' },
  { id: 'integrity', text: 'I will answer on my own, without help from other people, notes or AI tools, and I understand tab switches and other people in view are flagged.' },
]

/** Chrome or Edge with speech recognition: the best experience. Other browsers still work (typed answers as a fallback). */
function browserCheck(): { state: Check; label: string } {
  const ua = navigator.userAgent
  const edge = /Edg\//.test(ua)
  const chrome = /Chrome\//.test(ua) && !edge && !/OPR\//.test(ua)
  const speech = 'SpeechRecognition' in window || 'webkitSpeechRecognition' in window
  if ((edge || chrome) && speech) return { state: 'ok', label: edge ? 'Microsoft Edge' : 'Google Chrome' }
  return { state: 'warn', label: 'Works best in Chrome or Edge' }
}

export interface LobbyWizardProps {
  roleTitle: string
  interviewType?: string
  experienceLevel?: string
  language?: InterviewLanguage
  azureSpeechAvailable?: boolean
  questionCount: number
  scheduledFor: Date | null
  now: number
  resuming: boolean
  media: MediaSession
  level: number
  ready: boolean
  onJoin: (useAzureSpeech: boolean) => void
  onCancel: () => void
  formatTime: (d: Date) => string
  timeLeft: (ms: number) => string
}

/**
 * The interview lobby: one white pop-up, four steps (details → instructions → system check → join).
 * The system check shows the camera, a live microphone meter and the browser; the last step joins.
 */
export function LobbyWizard(p: LobbyWizardProps) {
  const [step, setStep] = useState(0)
  // after "Join interview": Not now / Back are disabled and Join can't be pressed twice
  const [joining, setJoining] = useState(false)
  const join = () => {
    if (joining) return
    setJoining(true)
    p.onJoin(azureSpeechConsent)
  }
  const [heard, setHeard] = useState(false)
  const [agreed, setAgreed] = useState(() => CONSENTS.map(() => false))
  const [azureSpeechConsent, setAzureSpeechConsent] = useState(false)
  const allAgreed = agreed.every(Boolean)
  const [online, setOnline] = useState(() => navigator.onLine)
  const browser = useRef(browserCheck()).current

  useEffect(() => {
    if (p.level > HEARD) setHeard(true)
  }, [p.level])
  useEffect(() => {
    const on = () => setOnline(true)
    const off = () => setOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => {
      window.removeEventListener('online', on)
      window.removeEventListener('offline', off)
    }
  }, [])

  const camera: Check = p.media.status === 'ready' ? (p.media.stream?.getVideoTracks().length ? 'ok' : 'warn') : p.media.status === 'error' ? 'error' : 'pending'
  const mic: Check = p.media.status === 'error' ? 'error' : p.media.status !== 'ready' ? 'pending' : heard ? 'ok' : 'warn'
  const net: Check = online ? 'ok' : 'error'
  const checks: Array<{ icon: typeof Mic; name: string; state: Check; detail: string }> = [
    { icon: Globe, name: 'Browser', state: browser.state, detail: browser.label },
    { icon: Camera, name: 'Camera', state: camera, detail: camera === 'ok' ? 'Camera is on' : camera === 'error' ? (p.media.error?.title ?? 'Camera blocked') : camera === 'warn' ? 'No camera found' : 'Turning on…' },
    { icon: Mic, name: 'Microphone', state: mic, detail: mic === 'ok' ? 'We can hear you' : mic === 'error' ? 'Microphone blocked' : mic === 'warn' ? 'Say something to test' : 'Turning on…' },
    { icon: Wifi, name: 'Internet', state: net, detail: online ? 'Connected' : 'You are offline' },
  ]
  // Join is allowed only when the camera shows video, the mic has heard the candidate and they are online.
  const checksPass = camera === 'ok' && mic === 'ok' && online && browser.state !== 'error'
  const blocking = !checksPass
  const fixHint = camera !== 'ok' ? 'Your camera must be on.' : mic !== 'ok' ? 'Say "Hello HIRENZO" in the System check so we know your microphone works.' : !online ? 'You are offline — reconnect to the internet.' : 'Use Chrome or Edge on this device.'
  const last = step === STEPS.length - 1

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-surface-muted/40 text-ink">
      <header className="flex h-12 shrink-0 sm:h-14 items-center gap-2.5 px-5 sm:px-8">
        <Wordmark className="text-sm" />
        <span className="text-xs text-ink-muted">· AI Interview</span>
        <button type="button" onClick={p.onCancel} disabled={joining} className="ml-auto text-[13px] font-medium text-ink-muted hover:text-ink disabled:pointer-events-none disabled:opacity-40">
          Not now
        </button>
      </header>

      <main className="flex min-h-0 flex-1 items-center justify-center px-3 pb-3 sm:px-4 sm:pb-6">
        <div className="flex max-h-full w-full max-w-[480px] flex-col overflow-hidden rounded-xl bg-surface shadow-[var(--shadow-elevated)] ring-1 ring-border/80" role="dialog" aria-modal="true" aria-labelledby="lobby-title" data-testid="lobby-wizard">
          {/* stepper */}
          <ol className="flex shrink-0 gap-1.5 px-5 pt-4 sm:px-7 sm:pt-5" aria-label="Steps">
            {STEPS.map((name, i) => (
              <li key={name} className="flex-1" aria-current={i === step ? 'step' : undefined}>
                <div className={cn('h-[3px] rounded-full transition-colors duration-300', i <= step ? 'bg-primary' : 'bg-border')} />
                <p className={cn('mt-2 hidden text-[11px] font-medium sm:block', i === step ? 'text-primary' : i < step ? 'text-ink-secondary' : 'text-ink-muted')}>
                  <span className="tabular-nums">{i + 1}.</span> {name}
                </p>
              </li>
            ))}
          </ol>

          <div key={step} className="min-h-0 flex-1 overflow-y-auto overscroll-contain [scrollbar-color:rgb(0_0_0/0.15)_transparent] [scrollbar-width:thin] px-5 py-5 motion-safe:animate-[fade-in_0.25s_ease-out] sm:px-7 sm:py-6" data-testid={`lobby-step-${step + 1}`}>
            {step === 0 && (
              <>
                <div className="flex items-center gap-3.5">
                  <span className="flex size-11 shrink-0 items-center justify-center rounded-full ring-1 ring-border">
                    <LogoMark className="size-5" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold tracking-wider text-primary uppercase">{p.resuming ? 'Continue your interview' : 'Interview invitation'}</p>
                    <h1 id="lobby-title" className="truncate text-xl font-bold tracking-tight text-navy">{p.roleTitle || 'Mock interview'}</h1>
                  </div>
                </div>
                <p className="mt-3 text-sm leading-relaxed text-ink-secondary">
                  You're invited to an <b className="text-ink">AI voice interview</b> with the HIRENZO Interviewer. It works like a real video call: HIRENZO asks each question aloud and you answer by speaking.
                </p>
                <dl className="mt-5 divide-y divide-border border-y border-border text-[13px]" data-testid="lobby-details">
                  {[
                    ['Company', 'HIRENZO by HireTarget'],
                    ['Role', p.roleTitle || '—'],
                    ['Interview type', `${TYPE_LABEL[p.interviewType ?? ''] ?? p.interviewType ?? '—'} · AI voice`],
                    ['Language', p.language === 'te' ? 'తెలుగు (Telugu)' : p.language === 'hi' ? 'हिन्दी (Hindi)' : 'English'],
                    ['Level', LEVEL_LABEL[p.experienceLevel ?? ''] ?? p.experienceLevel ?? '—'],
                    ['Duration', `${p.questionCount} questions · about ${Math.max(p.questionCount * 2, 5)} minutes`],
                    ...(p.scheduledFor ? [['Scheduled for', p.formatTime(p.scheduledFor)]] : []),
                  ].map(([k, v]) => (
                    <div key={k} className="flex items-baseline justify-between gap-4 py-2.5">
                      <dt className="shrink-0 text-ink-muted">{k}</dt>
                      <dd className="min-w-0 text-right font-medium text-navy">{v}</dd>
                    </div>
                  ))}
                </dl>
                {p.scheduledFor && (
                  <p className="mt-3 flex items-center gap-1.5 text-xs font-medium text-primary">
                    <CalendarClock className="size-3.5" />
                    {p.scheduledFor.getTime() > p.now ? `Starts in ${p.timeLeft(p.scheduledFor.getTime() - p.now)} · you can join early` : "It's time · join when you're ready"}
                  </p>
                )}
              </>
            )}

            {step === 1 && (
              <>
                <h1 id="lobby-title" className="text-xl font-bold tracking-tight text-navy">Instructions</h1>
                <p className="mt-1 text-sm text-ink-secondary">Read these once. They take about 30 seconds.</p>
                <p className="mt-5 text-[11px] font-semibold tracking-wider text-ink-muted uppercase">Before you start</p>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <Tile icon={Headphones} title="Quiet, lit room" text="Sit alone, face the light" />
                  <Tile icon={Volume2} title="Volume up" text="HIRENZO asks aloud" />
                </div>
                <p className="mt-5 text-[11px] font-semibold tracking-wider text-ink-muted uppercase">During the interview</p>
                <ul className="mt-1 divide-y divide-border">
                  <Point icon={Mic} title="Just speak" text="Pause when you're done, or press Done." />
                  <Point icon={MessageSquareText} title="Take your time" text="Long answers are fine." />
                  <Point icon={ShieldAlert} title="Fair play" text="Phones, other people and tab switches are flagged." />
                  <Point icon={ShieldCheck} title="Private" text="Video stays on your device; answers are scored as text." />
                </ul>
              </>
            )}

            {step === 2 && (
              <>
                <h1 id="lobby-title" className="text-xl font-bold tracking-tight text-navy">System check</h1>
                <p className="mt-1 text-sm text-ink-secondary">Let's make sure HIRENZO can see and hear you.</p>
                <div className="mt-4">
                  <div className="relative h-[clamp(120px,24dvh,212px)] overflow-hidden rounded-lg bg-navy-deep" data-testid="lobby-camera">
                    {p.media.status === 'ready' ? (
                      <VideoPreview stream={p.media.stream} />
                    ) : (
                      <div className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center text-soft-blue">
                        {p.media.status === 'error' ? (
                          <>
                            <CameraOff className="size-6" />
                            <p className="text-[13px] font-medium text-white">{p.media.error?.title}</p>
                            <p className="text-xs">{p.media.error?.help}</p>
                            <Button size="sm" variant="secondary" className="mt-1" onClick={() => void p.media.request()}>
                              Try again
                            </Button>
                          </>
                        ) : (
                          <>
                            <Loader2 className="size-5 animate-spin" />
                            <p className="text-xs">Turning on your camera and microphone…</p>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                  <ul className="mt-3 grid grid-cols-2 gap-x-5 border-y border-border py-1" data-testid="lobby-checks">
                    {checks.map((c) => (
                      <CheckRow key={c.name} {...c} />
                    ))}
                  </ul>
                </div>

                <div className="mt-3">
                  <div className="flex items-center gap-2 text-[13px] font-semibold text-ink">
                    Microphone test
                    <span className={cn('ml-auto text-xs font-medium', heard ? 'text-success' : 'text-ink-muted')}>{heard ? 'We can hear you' : 'Say "Hello HIRENZO"'}</span>
                  </div>
                  <Meter level={p.media.status === 'ready' ? p.level : 0} />
                </div>

                {(p.media.cameras.length > 1 || p.media.microphones.length > 1) && (
                  <div className="mt-3 grid gap-2 sm:grid-cols-2">
                    {p.media.cameras.length > 1 && (
                      <Select aria-label="Camera" value={p.media.cameraId ?? ''} onChange={(e) => void p.media.selectCamera(e.target.value)}>
                        {p.media.cameras.map((d) => (
                          <option key={d.deviceId} value={d.deviceId}>
                            {d.label || 'Camera'}
                          </option>
                        ))}
                      </Select>
                    )}
                    {p.media.microphones.length > 1 && (
                      <Select aria-label="Microphone" value={p.media.microphoneId ?? ''} onChange={(e) => void p.media.selectMicrophone(e.target.value)}>
                        {p.media.microphones.map((d) => (
                          <option key={d.deviceId} value={d.deviceId}>
                            {d.label || 'Microphone'}
                          </option>
                        ))}
                      </Select>
                    )}
                  </div>
                )}
              </>
            )}

            {step === 3 && (
              <div className="text-center">
                <div className="relative mx-auto size-[clamp(64px,11dvh,96px)]">
                  <div className="size-full overflow-hidden rounded-full bg-navy-deep ring-1 ring-border">
                    {p.media.status === 'ready' ? <VideoPreview stream={p.media.stream} /> : <CameraOff className="m-auto mt-10 size-7 text-ink-muted" />}
                  </div>
                  <span className={cn('absolute right-1 bottom-1 flex size-7 items-center justify-center rounded-full text-white ring-4 ring-surface', blocking ? 'bg-warning' : 'bg-success')}>
                    {blocking ? <AlertTriangle className="size-3.5" /> : <Check className="size-4" strokeWidth={3} />}
                  </span>
                </div>
                <h1 id="lobby-title" className="mt-4 text-xl font-bold tracking-tight text-navy">{blocking ? 'Almost ready' : "You're all set"}</h1>
                <p className="mx-auto mt-1.5 max-w-sm text-sm text-ink-secondary">
                  {blocking ? `${fixHint} Go back to System check, then join.` : `HIRENZO will greet you and ask the first question for ${p.roleTitle || 'this role'}. The interview opens in full screen.`}
                </p>
                <ul className="mx-auto mt-5 flex max-w-md flex-wrap justify-center gap-x-5 gap-y-2">
                  {checks.map((c) => (
                    <li key={c.name} className="flex items-center gap-1.5 text-[12.5px] font-medium text-ink-secondary">
                      <StateIcon state={c.state} />
                      {c.name}
                    </li>
                  ))}
                </ul>
                <fieldset className="mt-5 space-y-2.5 border-t border-border pt-4 text-left" data-testid="lobby-consent">
                  <legend className="sr-only">Before you join</legend>
                  {CONSENTS.map((c, i) => (
                    <label key={c.id} className="flex cursor-pointer gap-2.5 text-[12.5px] leading-snug text-ink-secondary">
                      <input
                        type="checkbox"
                        checked={agreed[i]}
                        onChange={(e) => setAgreed((a) => a.map((v, j) => (j === i ? e.target.checked : v)))}
                        className="mt-0.5 size-4 shrink-0 cursor-pointer rounded accent-[var(--color-primary)]"
                        data-testid={`consent-${c.id}`}
                      />
                      <span>{c.text}</span>
                    </label>
                  ))}
                  {p.language === 'te' && p.azureSpeechAvailable && (
                    <label className="flex cursor-pointer gap-2.5 border-t border-border pt-3 text-[12.5px] leading-snug text-ink-secondary">
                      <input
                        type="checkbox"
                        checked={azureSpeechConsent}
                        onChange={(e) => setAzureSpeechConsent(e.target.checked)}
                        className="mt-0.5 size-4 shrink-0 cursor-pointer rounded accent-[var(--color-primary)]"
                        data-testid="consent-azure-speech"
                      />
                      <span>
                        Optional: use Microsoft Azure neural speech for Telugu. Azure receives the text HIRENZO speaks, which can include details based on your resume or answers; your camera and microphone are not sent for speech generation. Azure usage may incur charges. If unchecked, HIRENZO uses a Telugu voice available on this device.
                      </span>
                    </label>
                  )}
                </fieldset>
                {p.ready && !allAgreed && <p className="mt-3 text-[11px] text-ink-muted">Tick all three boxes, then press Join interview below.</p>}
              </div>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2 border-t border-border px-5 py-3 sm:px-7">
            {step > 0 ? (
              <Button variant="ghost" onClick={() => setStep(step - 1)} disabled={joining}>
                <ArrowLeft /> Back
              </Button>
            ) : (
              <Button variant="ghost" onClick={p.onCancel} disabled={joining}>
                Not now
              </Button>
            )}
            <span className={cn('ml-auto text-xs text-ink-muted tabular-nums sm:hidden', last && 'hidden')}>
              {step + 1} / {STEPS.length}
            </span>
            {!last && (
              <Button className="ml-auto sm:ml-auto" onClick={() => setStep(step + 1)} data-testid="lobby-next">
                {step === 2 ? 'Continue' : 'Next'} <ArrowRight />
              </Button>
            )}
            {last && (
              <Button className="ml-auto" disabled={joining || !p.ready || !checksPass || !allAgreed} onClick={join} title={!checksPass ? fixHint : p.ready && !allAgreed ? 'Tick all three boxes to join' : undefined} data-testid="join-interview">
                {joining ? (
                  <>
                    <Loader2 className="animate-spin" /> Joining…
                  </>
                ) : p.ready ? (
                  <>
                    <Video /> {p.resuming ? 'Continue interview' : 'Join interview'}
                  </>
                ) : (
                  <>
                    <Loader2 className="animate-spin" /> Preparing…
                  </>
                )}
              </Button>
            )}
          </div>
        </div>
      </main>
    </div>
  )
}

/** One rule: icon, a short title and one plain line. */
function Point({ icon: Icon, title, text }: { icon: typeof Mic; title: string; text: string }) {
  return (
    <li className="flex items-center gap-3 py-2.5">
      <Icon className="size-4 shrink-0 text-ink" aria-hidden />
      <p className="min-w-0 text-[13px] leading-snug text-ink-secondary">
        <span className="font-semibold text-ink">{title}</span> · {text}
      </p>
    </li>
  )
}

/** A small setup tile (two side by side). */
function Tile({ icon: Icon, title, text }: { icon: typeof Mic; title: string; text: string }) {
  return (
    <div className="rounded-xl bg-surface-muted px-3.5 py-3">
      <Icon className="size-4 text-ink" aria-hidden />
      <p className="mt-2 text-[13px] font-semibold text-ink">{title}</p>
      <p className="text-xs text-ink-muted">{text}</p>
    </div>
  )
}

function StateIcon({ state }: { state: Check }) {
  if (state === 'ok')
    return (
      <span className="flex size-4 shrink-0 items-center justify-center rounded-full bg-success text-white">
        <Check className="size-2.5" strokeWidth={3.5} />
      </span>
    )
  if (state === 'pending') return <Loader2 className="size-4 shrink-0 animate-spin text-ink-muted" />
  return <AlertTriangle className={cn('size-4 shrink-0', state === 'error' ? 'text-danger' : 'text-warning')} />
}

function CheckRow({ icon: Icon, name, state, detail }: { icon: typeof Mic; name: string; state: Check; detail: string }) {
  return (
    <li className="flex min-w-0 items-center gap-2.5 py-2" data-state={state}>
      <Icon className="size-4 shrink-0 text-ink-muted" />
      <span className="min-w-0 flex-1 leading-tight">
        <span className="block text-[13px] font-semibold text-ink">{name}</span>
        <span className={cn('block truncate text-[11.5px]', state === 'error' ? 'text-danger' : state === 'warn' ? 'text-warning' : 'text-ink-muted')}>{detail}</span>
      </span>
      <StateIcon state={state} />
    </li>
  )
}

/** A live microphone meter: 24 bars filling with the voice level. */
function Meter({ level }: { level: number }) {
  const lit = Math.round(Math.min(1, level * 3.2) * 24)
  return (
    <div className="mt-2 flex h-1.5 gap-1" aria-hidden>
      {Array.from({ length: 24 }, (_, i) => (
        <span
          key={i}
          className={cn('h-full flex-1 rounded-full transition-colors duration-100', i < lit ? (i > 19 ? 'bg-warning' : 'bg-success') : 'bg-border')}
        />
      ))}
    </div>
  )
}
