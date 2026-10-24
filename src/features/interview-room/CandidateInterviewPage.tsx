import { Link, useParams, useSearchParams } from 'react-router-dom'
import { CheckCircle2, ListChecks, MessageSquareText, Mic, PlayCircle, RotateCcw, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Notice } from '@/components/feedback/Notices'
import { questionSets } from '@/data/demo/questionSets'
import type { QuestionSet } from '@/types/domain'
import { AnswerComposer } from './AnswerComposer'
import { ConversationPanel } from './ConversationPanel'
import { QuestionPanel } from './QuestionPanel'
import { RoomStatusBar } from './RoomStatusBar'
import { usePreviewSession } from './usePreviewSession'

const CANDIDATE_REF = 'CAND-DEMO-0001'
const RESUME_AT = 3

function IntroScreen({ set, resuming, onStart }: { set: QuestionSet; resuming: boolean; onStart: () => void }) {
  const tips = [
    { icon: ListChecks, text: `${set.questions.length} configured technical questions, asked one at a time.` },
    { icon: MessageSquareText, text: 'Answer in text. It is fine to say you don’t know.' },
    { icon: Mic, text: 'Voice answers are not configured for this interview.' },
    { icon: ShieldCheck, text: 'AI assists the interview. People make the hiring decision.' },
  ]
  return (
    <div className="mx-auto w-full max-w-xl px-4 py-12 sm:py-16">
      <p className="text-xs font-medium tracking-wide text-primary uppercase">{set.role}</p>
      <h1 className="mt-1 text-2xl font-semibold tracking-tight text-ink">{set.name}</h1>
      <ul className="mt-6 space-y-3">
        {tips.map(({ icon: Icon, text }) => (
          <li key={text} className="flex gap-3 text-sm text-ink-secondary">
            <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-ink-muted" />
            {text}
          </li>
        ))}
      </ul>
      {resuming && (
        <Notice tone="info" title="Resuming an interrupted session (simulated)" className="mt-6">
          You will continue from question {RESUME_AT + 1}. Your first {RESUME_AT} answers are shown as restored.
        </Notice>
      )}
      <Notice tone="accent" title="Preview mode" className="mt-6">
        Scripted mock interviewer. Answers stay in this browser tab’s memory and are not saved anywhere.
      </Notice>
      <Button size="lg" className="mt-8 w-full sm:w-auto" onClick={onStart}>
        {resuming ? <RotateCcw aria-hidden /> : <PlayCircle aria-hidden />}
        {resuming ? 'Resume interview' : 'Start interview'}
      </Button>
    </div>
  )
}

function CompletionScreen({ answered, total }: { answered: number; total: number }) {
  return (
    <div className="mx-auto w-full max-w-xl px-4 py-16 text-center">
      <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-success-soft">
        <CheckCircle2 aria-hidden className="size-6 text-success" />
      </div>
      <h1 className="mt-4 text-2xl font-semibold tracking-tight text-ink">Interview complete</h1>
      <p className="mt-2 text-sm text-ink-secondary">
        You answered {answered} of {total} questions. Thank you for your time.
      </p>
      <Notice tone="warning" title="Nothing was saved in this preview" className="mt-6 text-left">
        In the full product, the interview is only reported complete after the backend confirms every answer is stored.
      </Notice>
      <Button asChild variant="secondary" className="mt-6">
        <Link to="/interview-room">Return to interview room</Link>
      </Button>
    </div>
  )
}

export function CandidateInterviewPage() {
  const { sessionId } = useParams()
  const [params] = useSearchParams()
  const resuming = params.get('resume') === '1'
  const set = questionSets.find((s) => s.id === params.get('set')) ?? questionSets[0]!
  const session = usePreviewSession(set, resuming ? RESUME_AT : 0)

  if (session.stage === 'intro') return <IntroScreen set={set} resuming={resuming} onStart={session.start} />
  if (session.stage === 'complete' || !session.current)
    return <CompletionScreen answered={session.answers.length} total={session.total} />

  return (
    <div className="flex flex-1 flex-col">
      <RoomStatusBar
        title={`${set.name} · ${sessionId ?? 'demo'}`}
        candidateRef={CANDIDATE_REF}
        answered={session.answers.length}
        total={session.total}
        currentNumber={session.current.order}
      />
      <div className="mx-auto grid w-full max-w-6xl flex-1 gap-4 px-4 py-6 sm:px-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="space-y-4">
          <QuestionPanel question={session.current} total={session.total} />
          <AnswerComposer key={session.current.id} onSubmit={session.submit} />
        </div>
        <div className="min-h-80 lg:h-[calc(100dvh-14rem)]">
          <ConversationPanel messages={session.messages} answers={session.answers} set={set} />
        </div>
      </div>
    </div>
  )
}
