import type { AnswerLabel, Band, EventApplyStatus, HumanDecision, InboxKind, Interview, InterviewStatus } from '@/api/types'

export const interviewStatusLabel: Record<InterviewStatus, string> = {
  scheduled: 'Scheduled',
  in_progress: 'In progress',
  paused: 'Paused',
  interrupted: 'Interrupted',
  completed: 'Completed',
  withdrawn: 'Withdrawn',
  expired: 'Expired',
  platform_failed: 'Platform failure',
  decided: 'Decided',
}

export const evaluationStatusLabel: Record<Interview['evaluationStatus'], string> = {
  not_started: 'Not started',
  queued: 'Queued',
  completed: 'Evaluated',
  failed: 'Failed',
}

export const answerLabel: Record<AnswerLabel, string> = {
  answered: 'Answered',
  partial: 'Partial',
  off_topic: 'Off-topic',
  dont_know: 'Don’t know',
  filler: 'Filler',
  silence: 'Silence',
  unintelligible: 'Unintelligible',
  no_real_answer: 'No real answer',
  not_asked: 'Not asked',
  needs_human_review: 'Needs human review',
}

/** Non-answers are labelled, never scored as wrong (N4). */
export const NON_ANSWERS: ReadonlySet<AnswerLabel> = new Set(['dont_know', 'filler', 'silence', 'unintelligible', 'no_real_answer'])

export const bandLabel: Record<Band, string> = {
  strong: 'Strong evidence',
  consider: 'Consider',
  weak: 'Weak evidence',
  insufficient_evidence: 'Insufficient evidence',
}

/** Keyed by string so items created before the phone channel was removed still have a readable label. */
export const inboxKindLabel: Record<InboxKind, string> & Record<string, string> = {
  report_review: 'Report to review',
  withdrawal: 'Candidate withdrew',
  expiry: 'Interview expired',
  continuation_limit: 'Continuation limit reached',
  contact_exhausted: 'Call attempts exhausted (retired phone channel)',
}

export const decisionLabel: Record<HumanDecision, string> = {
  advance: 'Advance to next stage',
  reject: 'Do not advance',
  hold: 'Hold',
  extend: 'Extend / allow to continue',
}

export const eventStatusLabel: Record<EventApplyStatus, string> = {
  pending: 'Pending',
  applied: 'Applied',
  buffered: 'Buffered (waiting for earlier seq)',
  late_ignored: 'Late — stored, not applied',
  rejected: 'Rejected',
}

/** `phone` only labels interviews created before that channel was removed. */
export const channelLabel: Record<string, string> = { voice: 'Voice', avatar: 'Avatar', phone: 'Phone (retired)' }

export const purposeLabel: Record<string, string> = {
  question_plan: 'Question plan',
  interviewer_turn: 'Interviewer turns',
  evaluation: 'Answer evaluation',
  transcription: 'Transcription',
}
