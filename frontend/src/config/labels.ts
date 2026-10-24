import type { AIProviderId } from './env'
import type {
  AnswerClassification,
  BillingStatus,
  Competency,
  EvaluationStatus,
  HumanReviewStatus,
  IntegrityFlag,
  InterviewState,
  QuestionType,
  ReliabilityEventStatus,
  ReviewDecision,
  ReviewTaskStatus,
} from '@/types/domain'

export const competencyLabel: Record<Competency, string> = {
  'nodejs-fundamentals': 'Node.js fundamentals',
  'async-programming': 'Asynchronous programming',
  'api-design': 'API design',
  databases: 'Databases',
  'error-handling': 'Error handling',
  'system-reliability': 'System reliability',
}

export const questionTypeLabel: Record<QuestionType, string> = {
  conceptual: 'Conceptual',
  practical: 'Practical',
  scenario: 'Scenario',
  debugging: 'Debugging',
}

export const interviewStateLabel: Record<InterviewState, string> = {
  scheduled: 'Scheduled',
  in_progress: 'In progress',
  interrupted: 'Interrupted',
  completed: 'Completed',
  abandoned: 'Abandoned',
}

export const evaluationStatusLabel: Record<EvaluationStatus, string> = {
  not_started: 'Not started',
  queued: 'Queued',
  processing: 'Processing',
  completed: 'Completed',
  failed: 'Failed',
}

export const classificationLabel: Record<AnswerClassification, string> = {
  substantive: 'Substantive',
  partial: 'Partial',
  dont_know: 'Don’t know',
  silence: 'Silence',
  unintelligible: 'Unintelligible',
  off_topic: 'Off-topic',
}

export const integrityFlagLabel: Record<IntegrityFlag, string> = {
  prompt_injection: 'Prompt injection',
  possible_external_assistance: 'Possible external assistance',
  copy_paste_burst: 'Copy-paste burst',
}

export const humanReviewLabel: Record<HumanReviewStatus, string> = {
  not_required: 'Not required',
  pending: 'Pending review',
  in_review: 'In review',
  resolved: 'Resolved',
}

export const reviewTaskStatusLabel: Record<ReviewTaskStatus, string> = {
  pending: 'Pending',
  in_review: 'In review',
  resolved: 'Resolved',
  expired: 'Expired',
}

export const reviewDecisionLabel: Record<ReviewDecision, string> = {
  advance: 'Advance to next stage',
  hold: 'Hold',
  reject: 'Do not advance',
  request_followup: 'Request follow-up',
}

export const providerLabel: Record<AIProviderId, string> = {
  mock: 'Mock interviewer',
  proxy: 'Hosted LLM via proxy',
  ollama: 'Local LLM (Ollama)',
}

export const billingStatusLabel: Record<BillingStatus, string> = {
  not_applicable: 'Not billable yet',
  pending: 'Billing pending',
  billable: 'Billable (1 completed interview)',
  not_billable_platform_failure: 'Not billed — platform failure',
}

export const eventStatusLabel: Record<ReliabilityEventStatus, string> = {
  ok: 'OK',
  retrying: 'Retrying',
  failed: 'Failed',
  deduplicated: 'Deduplicated',
}
