import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ExternalLink, PlayCircle, RotateCcw } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Label, Select } from '@/components/ui/input'
import { Notice } from '@/components/feedback/Notices'
import { competencyLabel, questionTypeLabel } from '@/config/labels'
import { questionSets } from '@/data/demo/questionSets'

/** Recruiter-side launcher for the candidate interview room. */
export function InterviewRoomPage() {
  const [setId, setSetId] = useState(questionSets[0]!.id)
  const set = questionSets.find((s) => s.id === setId) ?? questionSets[0]!
  const query = `set=${set.id}`

  return (
    <>
      <PageHeader
        title="AI Interview Room"
        description="Preview the candidate experience with a configured question set. The candidate room opens in a separate, distraction-free layout."
        breadcrumbs={[{ label: 'Overview', to: '/' }, { label: 'AI Interview Room' }]}
      />

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader>
            <div>
              <CardTitle>Start a sample interview</CardTitle>
              <CardDescription>Runs entirely in the browser with the mock interviewer.</CardDescription>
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
            <div className="flex flex-col gap-2">
              <Button asChild>
                <Link to={`/candidate/session/demo-session?${query}`}>
                  <PlayCircle aria-hidden />
                  Start sample interview
                </Link>
              </Button>
              <Button asChild variant="secondary">
                <Link to={`/candidate/session/demo-session?${query}&resume=1`}>
                  <RotateCcw aria-hidden />
                  Resume interrupted session
                </Link>
              </Button>
              <Button asChild variant="ghost">
                <a href={`/candidate/session/demo-session?${query}`} target="_blank" rel="noreferrer">
                  <ExternalLink aria-hidden />
                  Open in new tab
                </a>
              </Button>
            </div>
            <Notice tone="accent" title="Preview only">
              Answers are kept in memory and not persisted. Resume is simulated.
            </Notice>
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <div>
              <CardTitle>{set.name}</CardTitle>
              <CardDescription>
                {set.questions.length} configured questions · version {set.version}. The interviewer presents these
                verbatim and in order.
              </CardDescription>
            </div>
          </CardHeader>
          <CardContent>
            <ol className="divide-y divide-border rounded-md border border-border">
              {set.questions.map((q) => (
                <li key={q.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-start">
                  <span className="w-8 shrink-0 text-xs font-medium text-ink-muted tabular-nums">Q{q.order}</span>
                  <p className="flex-1 text-sm text-ink">{q.prompt}</p>
                  <div className="flex shrink-0 flex-wrap gap-1.5 sm:w-48 sm:justify-end">
                    <Badge tone="primary">{competencyLabel[q.competency]}</Badge>
                    <Badge>{questionTypeLabel[q.type]}</Badge>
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
