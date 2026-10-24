/**
 * Domain contracts shared by the UI, demo data, and the future Node.js API.
 * Keep these framework-free so a backend package can import or mirror them.
 */

export type Competency =
  | 'nodejs-fundamentals'
  | 'async-programming'
  | 'api-design'
  | 'databases'
  | 'error-handling'
  | 'system-reliability'

export type QuestionType = 'conceptual' | 'practical' | 'scenario' | 'debugging'

/** Open questions expect free-form answers; closed questions expect a short, specific answer. */
export type AnswerFormat = 'open' | 'closed'

export interface InterviewQuestion {
  id: string
  order: number
  prompt: string
  competency: Competency
  type: QuestionType
  answerFormat: AnswerFormat
  /** Relative weight of this question in the rubric. Used by the backend evaluator only. */
  weight: number
  /** Suggested answer time, shown to the candidate as guidance only. */
  expectedMinutes: number
}

export interface QuestionSet {
  id: string
  name: string
  role: string
  version: string
  questions: InterviewQuestion[]
}

export type InterviewState =
  | 'scheduled'
  | 'in_progress'
  | 'interrupted'
  | 'completed'
  | 'abandoned'

export type EvaluationStatus =
  | 'not_started'
  | 'queued'
  | 'processing'
  | 'completed'
  | 'failed'

/**
 * Billing is computed by the backend: one completed interview per candidate,
 * regardless of interruptions; platform-caused failures are not billed.
 * The UI only displays this value.
 */
export type BillingStatus = 'not_applicable' | 'pending' | 'billable' | 'not_billable_platform_failure'

export interface Interview {
  id: string
  tenantId: string
  billingStatus: BillingStatus
  candidateRef: string
  candidateName: string
  role: string
  questionSetId: string
  state: InterviewState
  evaluationStatus: EvaluationStatus
  answeredCount: number
  totalQuestions: number
  startedAt: string | null
  lastActivityAt: string
}

export type AnswerClassification =
  | 'substantive'
  | 'partial'
  | 'dont_know'
  | 'silence'
  | 'unintelligible'
  | 'off_topic'

export type PersistenceStatus = 'pending' | 'saved_local_demo' | 'saved_server' | 'failed'

export interface AnswerRecord {
  id: string
  interviewId: string
  questionId: string
  text: string
  submittedAt: string
  persistence: PersistenceStatus
}

export type IntegrityFlag = 'prompt_injection' | 'possible_external_assistance' | 'copy_paste_burst'

export type HumanReviewStatus = 'not_required' | 'pending' | 'in_review' | 'resolved'

export interface AnswerEvaluation {
  questionId: string
  classification: AnswerClassification
  /** Excerpts from the candidate's answer that support the evaluation. */
  evidence: string[]
  /** Null when the evaluator returned no score (e.g. non-answers). */
  score: number | null
  maxScore: number
  integrityFlags: IntegrityFlag[]
  rationale: string
}

export interface EvaluationReport {
  id: string
  interviewId: string
  candidateName: string
  role: string
  status: EvaluationStatus
  humanReviewStatus: HumanReviewStatus
  rubricVersion: string
  evaluatorVersion: string
  generatedAt: string | null
  summary: string
  answers: AnswerEvaluation[]
}

export type ReviewTaskStatus = 'pending' | 'in_review' | 'resolved' | 'expired'

export type ReviewDecision = 'advance' | 'hold' | 'reject' | 'request_followup'

export interface ReviewHistoryEntry {
  at: string
  actor: string
  action: string
}

export interface ReviewTask {
  id: string
  interviewId: string
  reportId: string
  candidateName: string
  role: string
  reason: string
  summary: string
  dueAt: string
  status: ReviewTaskStatus
  assignee: string | null
  decision: ReviewDecision | null
  /** Optimistic-concurrency token the backend will check on decisions. */
  version: number
  history: ReviewHistoryEntry[]
}

export type ReliabilityEventType =
  | 'answer.submitted'
  | 'answer.persisted'
  | 'session.interrupted'
  | 'session.resumed'
  | 'provider.timeout'
  | 'provider.reconnected'
  | 'evaluation.requested'
  | 'evaluation.completed'
  | 'event.duplicate_ignored'
  | 'event.reordered'

export type ReliabilityEventStatus = 'ok' | 'retrying' | 'failed' | 'deduplicated'

export interface ReliabilityEvent {
  id: string
  interviewId: string
  type: ReliabilityEventType
  status: ReliabilityEventStatus
  timestamp: string
  attempt: number
  maxAttempts: number
  correlationId: string
  errorSummary: string | null
}

export type ScenarioCategory = 'network' | 'events' | 'provider' | 'candidate' | 'security' | 'session'

export interface SimulationScenario {
  id: string
  name: string
  category: ScenarioCategory
  description: string
  expectedBehaviour: string
}

export type SimulationRunStatus = 'idle' | 'running' | 'passed' | 'failed'
