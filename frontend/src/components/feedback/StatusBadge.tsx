import {
  AlertTriangle,
  CheckCircle2,
  CircleDashed,
  CircleSlash,
  Clock,
  Copy,
  Gavel,
  Loader2,
  PauseCircle,
  PlayCircle,
  ServerCrash,
  XCircle,
  type LucideIcon,
} from 'lucide-react'
import { Badge, type BadgeTone } from '@/components/ui/badge'
import type { AnswerLabel, Band, EventApplyStatus, InboxItem, Interview, InterviewStatus } from '@/api/types'
import { answerLabel, bandLabel, evaluationStatusLabel, eventStatusLabel, interviewStatusLabel } from '@/config/labels'

type Spec = { tone: BadgeTone; icon: LucideIcon }

const interviewSpec: Record<InterviewStatus, Spec> = {
  scheduled: { tone: 'neutral', icon: Clock },
  in_progress: { tone: 'primary', icon: PlayCircle },
  paused: { tone: 'info', icon: PauseCircle },
  interrupted: { tone: 'warning', icon: PauseCircle },
  completed: { tone: 'success', icon: CheckCircle2 },
  withdrawn: { tone: 'neutral', icon: CircleSlash },
  expired: { tone: 'danger', icon: AlertTriangle },
  platform_failed: { tone: 'danger', icon: ServerCrash },
  decided: { tone: 'accent', icon: Gavel },
}

const evalSpec: Record<Interview['evaluationStatus'], Spec> = {
  not_started: { tone: 'neutral', icon: CircleDashed },
  queued: { tone: 'info', icon: Loader2 },
  completed: { tone: 'success', icon: CheckCircle2 },
  failed: { tone: 'danger', icon: XCircle },
}

const eventSpec: Record<EventApplyStatus, Spec> = {
  pending: { tone: 'info', icon: Clock },
  applied: { tone: 'success', icon: CheckCircle2 },
  buffered: { tone: 'warning', icon: Loader2 },
  late_ignored: { tone: 'neutral', icon: Copy },
  rejected: { tone: 'danger', icon: XCircle },
}

const labelTone: Record<AnswerLabel, BadgeTone> = {
  answered: 'success',
  partial: 'info',
  off_topic: 'warning',
  dont_know: 'neutral',
  filler: 'neutral',
  silence: 'neutral',
  unintelligible: 'neutral',
  no_real_answer: 'neutral',
  not_asked: 'neutral',
  needs_human_review: 'warning',
}

const bandTone: Record<Band, BadgeTone> = { strong: 'success', consider: 'info', weak: 'warning', insufficient_evidence: 'neutral' }

const render = ({ tone, icon: Icon }: Spec, label: string) => (
  <Badge tone={tone}>
    <Icon aria-hidden />
    {label}
  </Badge>
)

export const InterviewStatusBadge = ({ status }: { status: InterviewStatus }) => render(interviewSpec[status], interviewStatusLabel[status])
export const EvaluationStatusBadge = ({ status }: { status: Interview['evaluationStatus'] }) => render(evalSpec[status], evaluationStatusLabel[status])
export const EventStatusBadge = ({ status }: { status: EventApplyStatus }) => render(eventSpec[status], eventStatusLabel[status])
export const LabelBadge = ({ label }: { label: AnswerLabel }) => <Badge tone={labelTone[label]}>{answerLabel[label]}</Badge>
export const BandBadge = ({ band }: { band: Band }) => <Badge tone={bandTone[band]}>{bandLabel[band]}</Badge>
export const InboxStatusBadge = ({ item }: { item: Pick<InboxItem, 'status' | 'deadlineAt'> }) =>
  item.status === 'resolved'
    ? render({ tone: 'success', icon: CheckCircle2 }, 'Resolved')
    : new Date(item.deadlineAt).getTime() < Date.now()
      ? render({ tone: 'danger', icon: AlertTriangle }, 'Overdue')
      : render({ tone: 'warning', icon: Clock }, 'Pending')
