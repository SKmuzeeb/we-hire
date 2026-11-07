import { useEffect, useRef, useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { Award, Globe2, Plus, Send, Trash2, Trophy, Volume2, VolumeX } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input, Label, Textarea } from '@/components/ui/input'
import { EmptyState } from '@/components/feedback/EmptyState'
import { QueryState } from '@/components/feedback/QueryState'
import { useServices } from '@/app/providers/ServicesContext'
import { useAsync } from '@/hooks/useAsync'
import { ApiError } from '@/api/client'
import type { PitchSession } from '@/api/types'
import { formatRelative } from '@/utils/format'
import { cn } from '@/utils/cn'

const PRESETS = [
  { title: 'Dubai bank', scenario: 'Head of HR at a mid-size bank in Dubai, UAE. 3,000 staff, hires about 50 people a month across branches and call centres. Worried about data privacy, Arabic/English candidates, and the cost of a new tool. Currently uses a recruitment agency for first rounds.' },
  { title: 'US SaaS startup', scenario: 'VP Engineering at a 120-person SaaS startup in Austin, USA. Hires 8 engineers a quarter; engineers lose hours on first-round technical screens. Sceptical of AI accuracy and candidate experience; budget is tight and they compare everything to their ATS (Greenhouse).' },
  { title: 'UK retail chain', scenario: 'Talent Acquisition Manager at a UK retail chain with 200 stores. Seasonal hiring of 1,500 store staff before Christmas; huge applicant volume, many no-shows. Cares about speed, fairness and GDPR. Board wants lower cost per hire.' },
  { title: 'Singapore BPO', scenario: 'Operations Director at a BPO in Singapore with centres in the Philippines and India. Hires 300 voice agents a month; needs to test spoken English quickly at scale. Asks about accents, cheating and integration with their HR system.' },
]
const VERDICT = { convinced: { label: 'Convinced', tone: 'success' }, interested: { label: 'Interested', tone: 'warning' }, unconvinced: { label: 'Unconvinced', tone: 'danger' } } as const

/** Global business discussions: describe a business, the AI plays its decision-maker, you pitch, then get scored. */
export function PracticeTab() {
  const { api } = useServices()
  const list = useAsync(() => api.practiceSessions(), [])
  const [current, setCurrent] = useState<PitchSession | null>(null)
  const [creating, setCreating] = useState(false)

  useEffect(() => {
    if (!current && list.data?.sessions[0] && !creating) setCurrent(list.data.sessions[0])
  }, [list.data, current, creating])

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,300px)_minmax(0,1fr)]">
      <Card className="self-start">
        <CardHeader>
          <div>
            <CardTitle>Discussions</CardTitle>
            <CardDescription>Practise convincing international buyers.</CardDescription>
          </div>
          <Button size="sm" onClick={() => { setCreating(true); setCurrent(null) }}>
            <Plus aria-hidden /> New
          </Button>
        </CardHeader>
        <CardContent className="px-2">
          <QueryState state={list} rows={3}>
            {(l) =>
              l.sessions.length === 0 ? (
                <p className="px-3 py-4 text-sm text-ink-muted">None yet. Press New and describe a business.</p>
              ) : (
                <ul className="space-y-1">
                  {l.sessions.map((s) => (
                    <li key={s.sessionId}>
                      <button onClick={() => { setCreating(false); setCurrent(s) }} className={cn('w-full rounded-lg px-3 py-2 text-left', current?.sessionId === s.sessionId ? 'bg-primary-soft' : 'hover:bg-surface-muted')}>
                        <span className="flex items-center justify-between gap-2">
                          <span className="truncate text-sm font-medium text-ink">{s.title}</span>
                          {s.score && <span className="text-xs font-semibold text-ink tabular-nums">{s.score.score}</span>}
                        </span>
                        <span className="text-xs text-ink-muted">{formatRelative(s.updatedAt)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )
            }
          </QueryState>
        </CardContent>
      </Card>
      {creating || !current ? (
        <NewDiscussion
          onStarted={(s) => {
            setCreating(false)
            setCurrent(s)
            void list.reload(true)
          }}
        />
      ) : (
        <Discussion
          key={current.sessionId}
          session={current}
          onChange={(s) => {
            setCurrent(s)
            void list.reload(true)
          }}
          onDeleted={() => {
            setCurrent(null)
            void list.reload(true)
          }}
        />
      )}
    </div>
  )
}

function NewDiscussion({ onStarted }: { onStarted: (s: PitchSession) => void }) {
  const { api } = useServices()
  const [title, setTitle] = useState('')
  const [scenario, setScenario] = useState('')
  const [busy, setBusy] = useState(false)
  const start = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    try {
      onStarted(await api.startPractice({ title: title.trim(), scenario: scenario.trim() }))
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Could not start')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle className="flex items-center gap-2">
            <Globe2 aria-hidden className="size-4 text-primary" /> New business discussion
          </CardTitle>
          <CardDescription>Describe the business properly: country, industry, size, hiring volume, what they worry about. The AI becomes their decision-maker and you try to convince them.</CardDescription>
        </div>
      </CardHeader>
      <CardContent>
        <form onSubmit={start} className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {PRESETS.map((p) => (
              <button key={p.title} type="button" onClick={() => { setTitle(p.title); setScenario(p.scenario) }} className="rounded-full border border-border px-3 py-1 text-xs text-ink-secondary hover:bg-surface-muted">
                {p.title}
              </button>
            ))}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pr-title">Name</Label>
            <Input id="pr-title" required maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Dubai bank" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pr-scenario">About the business</Label>
            <Textarea id="pr-scenario" required minLength={20} maxLength={3000} rows={6} value={scenario} onChange={(e) => setScenario(e.target.value)} placeholder="Who you are meeting, the company, country, how many people they hire, how they hire today, and what they care about." />
          </div>
          <Button type="submit" disabled={busy || title.trim().length < 1 || scenario.trim().length < 20}>
            {busy ? 'Starting…' : 'Start the discussion'}
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}

function Discussion({ session, onChange, onDeleted }: { session: PitchSession; onChange: (s: PitchSession) => void; onDeleted: () => void }) {
  const { api, speechOutput } = useServices()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState<'send' | 'score' | null>(null)
  const [speak, setSpeak] = useState(false)
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' })
  }, [session.turns.length])
  useEffect(() => () => speechOutput.cancel(), [speechOutput])

  const act = async (kind: 'send' | 'score', fn: () => Promise<PitchSession>) => {
    setBusy(kind)
    try {
      const s = await fn()
      onChange(s)
      const last = s.turns.at(-1)
      if (kind === 'send' && speak && last?.role === 'buyer' && speechOutput.isSupported()) void speechOutput.speak(last.text, 'en').catch(() => undefined)
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'That did not work')
    } finally {
      setBusy(null)
    }
  }
  const send = (e: FormEvent) => {
    e.preventDefault()
    if (!text.trim()) return
    const t = text.trim()
    setText('')
    void act('send', () => api.practiceReply(session.sessionId, t))
  }

  return (
    <div className="min-w-0 space-y-5">
      <Card>
        <CardHeader>
          <div className="min-w-0">
            <CardTitle>{session.title}</CardTitle>
            <CardDescription className="line-clamp-2">{session.scenario}</CardDescription>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {speechOutput.isSupported() && (
              <Button size="icon" variant="ghost" aria-label={speak ? 'Stop reading replies aloud' : 'Read replies aloud'} aria-pressed={speak} onClick={() => { setSpeak((s) => !s); speechOutput.cancel() }}>
                {speak ? <Volume2 aria-hidden /> : <VolumeX aria-hidden />}
              </Button>
            )}
            <Button
              size="icon"
              variant="ghost"
              aria-label="Delete discussion"
              onClick={() => {
                if (window.confirm('Delete this discussion?')) void api.deletePractice(session.sessionId).then(onDeleted)
              }}
            >
              <Trash2 aria-hidden />
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <ol className="max-h-[28rem] space-y-2 overflow-y-auto" aria-label="Discussion">
            {session.turns.map((t, i) => (
              <li key={i} className={cn('flex', t.role === 'me' && 'justify-end')}>
                <span className={cn('max-w-[85%] rounded-2xl px-3.5 py-2 text-sm', t.role === 'buyer' ? 'rounded-tl-sm bg-surface-muted text-ink' : 'rounded-tr-sm bg-primary text-ink-inverse')}>
                  <span className="mb-0.5 block text-[11px] font-medium opacity-70">{t.role === 'buyer' ? 'Buyer (AI)' : 'You'}</span>
                  {t.text}
                </span>
              </li>
            ))}
            {busy === 'send' && <li className="text-xs text-ink-muted">The buyer is thinking…</li>}
          </ol>
          <div ref={end} />
          {!session.ended ? (
            <form onSubmit={send} className="flex gap-2">
              <Input aria-label="Your pitch" placeholder="Make your case, ask about their needs, handle the objection…" value={text} onChange={(e) => setText(e.target.value)} maxLength={1500} disabled={busy !== null} />
              <Button type="submit" disabled={busy !== null || !text.trim()}>
                <Send aria-hidden /> Send
              </Button>
            </form>
          ) : (
            !session.score && <p className="text-sm text-ink-secondary">The buyer has made up their mind. Get your score.</p>
          )}
          <div className="flex justify-end">
            <Button variant={session.ended ? 'primary' : 'secondary'} disabled={busy !== null || !session.turns.some((t) => t.role === 'me')} onClick={() => void act('score', () => api.scorePractice(session.sessionId))}>
              <Award aria-hidden /> {busy === 'score' ? 'Scoring…' : session.score ? 'Score again' : 'End & get my score'}
            </Button>
          </div>
        </CardContent>
      </Card>
      {session.score ? <ScoreCard score={session.score} /> : session.turns.length <= 1 && <EmptyState icon={Trophy} title="Open with a question" description="Good pitches start by asking about the buyer's hiring today, then tie VivaXAI to their numbers." />}
    </div>
  )
}

function ScoreCard({ score }: { score: NonNullable<PitchSession['score']> }) {
  const tone = score.score >= 85 ? 'text-success' : score.score >= 60 ? 'text-warning' : 'text-danger'
  const list = (title: string, items: string[]) =>
    items.length > 0 && (
      <div>
        <p className="mb-1 text-xs font-semibold text-ink-secondary">{title}</p>
        <ul className="space-y-1 text-sm text-ink">
          {items.map((x) => (
            <li key={x}>• {x}</li>
          ))}
        </ul>
      </div>
    )
  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-4">
          <p className={cn('text-4xl font-semibold tabular-nums', tone)}>{score.score}</p>
          <div>
            <CardTitle>Your pitch score</CardTitle>
            <Badge tone={VERDICT[score.verdict].tone} className="mt-1">
              Buyer: {VERDICT[score.verdict].label}
            </Badge>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-ink">{score.summary}</p>
        <div className="grid gap-4 md:grid-cols-2">
          {list('What worked', score.strengths)}
          {list('Improve next time', score.improvements)}
        </div>
        {list('Better lines to use', score.betterLines)}
      </CardContent>
    </Card>
  )
}
