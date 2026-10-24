import {
  AlertTriangle,
  CheckCircle2,
  CircleDashed,
  CircleSlash,
  Clock,
  Copy,
  Loader2,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  XCircle,
  type LucideIcon,
} from 'lucide-react'
import { Badge, type BadgeTone } from '@/components/ui/badge'
import {
  eventStatusLabel,
  evaluationStatusLabel,
  humanReviewLabel,
  interviewStateLabel,
  reviewTaskStatusLabel,
} from '@/config/labels'
import type {
  EvaluationStatus,
  HumanReviewStatus,
  InterviewState,
  ReliabilityEventStatus,
  ReviewTaskStatus,
} from '@/types/domain'

type Spec = { tone: BadgeTone; icon: LucideIcon }

const interviewSpec: Record<InterviewState, Spec> = {
  scheduled: { tone: 'neutral', icon: Clock },
  in_progress: { tone: 'primary', icon: PlayCircle },
  interrupted: { tone: 'warning', icon: PauseCircle },
  completed: { tone: 'success', icon: CheckCircle2 },
  abandoned: { tone: 'neutral', icon: CircleSlash },
}

const evaluationSpec: Record<EvaluationStatus, Spec> = {
  not_started: { tone: 'neutral', icon: CircleDashed },
  queued: { tone: 'info', icon: Clock },
  processing: { tone: 'primary', icon: Loader2 },
  completed: { tone: 'success', icon: CheckCircle2 },
  failed: { tone: 'danger', icon: XCircle },
}

const humanReviewSpec: Record<HumanReviewStatus, Spec> = {
  not_required: { tone: 'neutral', icon: CircleDashed },
  pending: { tone: 'warning', icon: Clock },
  in_review: { tone: 'primary', icon: PlayCircle },
  resolved: { tone: 'success', icon: CheckCircle2 },
}

const reviewTaskSpec: Record<ReviewTaskStatus, Spec> = {
  pending: { tone: 'warning', icon: Clock },
  in_review: { tone: 'primary', icon: PlayCircle },
  resolved: { tone: 'success', icon: CheckCircle2 },
  expired: { tone: 'danger', icon: AlertTriangle },
}

const eventSpec: Record<ReliabilityEventStatus, Spec> = {
  ok: { tone: 'success', icon: CheckCircle2 },
  retrying: { tone: 'warning', icon: RefreshCw },
  failed: { tone: 'danger', icon: XCircle },
  deduplicated: { tone: 'info', icon: Copy },
}

function render({ tone, icon: Icon }: Spec, label: string) {
  return (
    <Badge tone={tone}>
      <Icon aria-hidden />
      {label}
    </Badge>
  )
}

export function InterviewStateBadge({ state }: { state: InterviewState }) {
  return render(interviewSpec[state], interviewStateLabel[state])
}

export function EvaluationStatusBadge({ status }: { status: EvaluationStatus }) {
  return render(evaluationSpec[status], evaluationStatusLabel[status])
}

export function HumanReviewBadge({ status }: { status: HumanReviewStatus }) {
  return render(humanReviewSpec[status], humanReviewLabel[status])
}

export function ReviewTaskBadge({ status }: { status: ReviewTaskStatus }) {
  return render(reviewTaskSpec[status], reviewTaskStatusLabel[status])
}

export function EventStatusBadge({ status }: { status: ReliabilityEventStatus }) {
  return render(eventSpec[status], eventStatusLabel[status])
}
