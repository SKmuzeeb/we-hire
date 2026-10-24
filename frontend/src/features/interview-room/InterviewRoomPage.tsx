import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { ExternalLink, PlayCircle, RotateCcw, Trash2, Video } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Label, Select } from '@/components/ui/input'
import { Notice } from '@/components/feedback/Notices'
import { EmptyState } from '@/components/feedback/EmptyState'
import { useServices } from '@/app/providers/ServicesContext'
import { competencyLabel, questionTypeLabel } from '@/config/labels'
import { questionSets } from '@/data/demo/questionSets'
import { newDemoSessionId } from '@/data/demo/sessions'
import { DEMO_TENANT_ID } from '@/data/demo/tenant'
import { LocalDemoPersistenceAdapter } from '@/services/persistence'
import { firstUnansweredIndex } from '@/services/session/sessionRules'
import { formatDateTime } from '@/utils/format'

const statusTone = { not_started: 'neutral', in_progress: 'primary', interrupted: 'warning', completed: 'success' } as const

/** Recruiter-side launcher for the candidate interview room. */
export function InterviewRoomPage() {
  const { persistence } = useServices()
  const navigate = useNavigate()
  const [setId, setSetId] = useState(questionSets[0]!.id)
  // Bumped after deleting a session so the browser-storage list re-renders.
  const [, setRefresh] = useState(0)
  const set = questionSets.find((s) => s.id === setId) ?? questionSets[0]!
  const local = persistence instanceof LocalDemoPersistenceAdapter ? persistence : null
  const sessions = local ? local.listSessions(DEMO_TENANT_ID).sort((a, b) => b.sequence - a.sequence) : []

  const start = () => navigate(`/interview/${newDemoSessionId(set.id)}`)

  return (
    <>
      <PageHeader
        title="AI Interview Room"
        description="Launch the candidate experience: device checks, then a full-screen camera interview with configured questions."
        breadcrumbs={[{ label: 'Overview', to: '/' }, { label: 'AI Interview Room' }]}
      />

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Start a sample interview</CardTitle>
                <CardDescription>Opens the candidate view. Needs a camera and microphone.</CardDescription>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="question-set">Question set</Label>
                <Select id="question-set" value={setId} onChange={(e) => setSetId(e.target.value)}>
                  {questionSets.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} (v{s.version})
                    </option>
                  ))}
                </Select>
              </div>
              <Button className="w-full" onClick={start}>
                <PlayCircle aria-hidden />
                Start new interview
              </Button>
              <Notice tone="accent" title="Demo persistence">
                Progress is saved in this browser only (not crash-safe). Reload or reopen the link to test resume.
              </Notice>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div>
                <CardTitle>Sessions in this browser</CardTitle>
                <CardDescription>Resume an interrupted interview to test N2 (continue, never restart).</CardDescription>
              </div>
            </CardHeader>
            <CardContent className="px-0 pb-2">
              {!local ? (
                <p className="px-5 pb-3 text-sm text-ink-muted">Session listing comes from the backend in server mode.</p>
              ) : sessions.length === 0 ? (
                <EmptyState icon={Video} title="No sessions yet" description="Start an interview to see it here." className="py-6" />
              ) : (
                <ul className="divide-y divide-border">
                  {sessions.map((s) => {
                    const answered = Object.keys(s.answers).length
                    const next = firstUnansweredIndex(s)
                    const url = `/interview/${s.config.sessionId}`
                    return (
                      <li key={s.config.sessionId} className="flex items-center gap-2 px-5 py-2.5">
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-mono text-xs text-ink">{s.config.sessionId}</p>
                          <p className="text-xs text-ink-muted">
                            {answered}/{s.config.questions.length} answered{next >= 0 ? ` · next Q${next + 1}` : ''}
                            {s.events.at(-1) ? ` · ${formatDateTime(s.events.at(-1)!.at)}` : ''}
                          </p>
                        </div>
                        <Badge tone={statusTone[s.status]}>{s.status.replace('_', ' ')}</Badge>
                        {s.status !== 'completed' && (
                          <Button asChild variant="ghost" size="icon" className="size-8" aria-label={`Resume ${s.config.sessionId}`}>
                            <Link to={url}>
                              <RotateCcw aria-hidden />
                            </Link>
                          </Button>
                        )}
                        <Button asChild variant="ghost" size="icon" className="size-8" aria-label={`Open ${s.config.sessionId} in a new tab`}>
                          <a href={url} target="_blank" rel="noreferrer">
                            <ExternalLink aria-hidden />
                          </a>
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-8"
                          aria-label={`Delete ${s.config.sessionId}`}
                          onClick={() => {
                            local.deleteSession(DEMO_TENANT_ID, s.config.sessionId)
                            setRefresh((n) => n + 1)
                            toast.success('Demo session deleted from this browser')
                          }}
                        >
                          <Trash2 aria-hidden />
                        </Button>
                      </li>
                    )
                  })}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>

        <Card className="lg:col-span-2">
          <CardHeader>
            <div>
              <CardTitle>{set.name}</CardTitle>
              <CardDescription>
                {set.questions.length} configured questions · version {set.version}. The AI may phrase these naturally, but only these
                question IDs are ever asked and recorded.
              </CardDescription>
            </div>
          </CardHeader>
          <CardContent>
            <ol className="divide-y divide-border rounded-md border border-border">
              {set.questions.map((q) => (
                <li key={q.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-start">
                  <span className="w-8 shrink-0 text-xs font-medium text-ink-muted tabular-nums">Q{q.order}</span>
                  <p className="flex-1 text-sm text-ink">{q.prompt}</p>
                  <div className="flex shrink-0 flex-wrap gap-1.5 sm:w-56 sm:justify-end">
                    <Badge tone="primary">{competencyLabel[q.competency]}</Badge>
                    <Badge>{questionTypeLabel[q.type]}</Badge>
                    <Badge>{q.answerFormat}</Badge>
                    <Badge>weight {q.weight}</Badge>
                  </div>
                </li>
              ))}
            </ol>
          </CardContent>
        </Card>
      </div>
    </>
  )
}
