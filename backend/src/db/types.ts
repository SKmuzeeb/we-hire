/**
 * Document shapes for every collection. Identifiers are application-generated
 * strings (never client-trusted ObjectIds); every tenant-owned document
 * carries `tenantId` and every query filters on it.
 */

export type UserRole = 'admin' | 'recruiter' | 'reviewer'

export interface TenantDoc {
  tenantId: string
  name: string
  status: 'active' | 'suspended'
  createdAt: Date
  updatedAt: Date
}

export interface UserDoc {
  userId: string
  tenantId: string
  email: string
  emailNormalized: string
  displayName: string
  role: UserRole
  status: 'active' | 'disabled'
  createdAt: Date
  updatedAt: Date
}

export interface CandidateDoc {
  candidateId: string
  tenantId: string
  name: string
  email: string
  emailNormalized: string
  createdAt: Date
  updatedAt: Date
}

export interface JobDescriptionDoc {
  jobDescriptionId: string
  tenantId: string
  title: string
  description: string
  requiredSkills: string[]
  seniority: 'junior' | 'mid' | 'senior' | 'staff'
  createdBy: string
  createdAt: Date
  updatedAt: Date
}

export interface InterviewTemplateDoc {
  templateId: string
  tenantId: string
  name: string
  configuration: { maxQuestions: number; minQuestions: number; languages: string[] }
  promptVersion: string
  createdAt: Date
  updatedAt: Date
}

export type InterviewStatus = 'scheduled' | 'in_progress' | 'interrupted' | 'completed' | 'platform_failed' | 'withdrawn' | 'decided'
export type InterviewStage = 'not_started' | 'awaiting_question' | 'awaiting_answer' | 'finished'

export interface InterviewPlan {
  competencies: string[]
  maxQuestions: number
  seniority: JobDescriptionDoc['seniority']
}

export interface InterviewDoc {
  interviewId: string
  tenantId: string
  candidateId: string
  jobDescriptionId: string
  status: InterviewStatus
  currentStage: InterviewStage
  currentQuestionId: string | null
  /** Number of persisted questions; the next question gets sequenceNumber = questionCount + 1. */
  questionCount: number
  answerCount: number
  interviewPlan: InterviewPlan
  promptVersion: string
  rubricVersion: string
  /** Optimistic-concurrency version, incremented on every state change. */
  stateVersion: number
  startedAt: Date | null
  completedAt: Date | null
  endReason: string | null
  createdAt: Date
  updatedAt: Date
}

export interface QuestionDoc {
  questionId: string
  tenantId: string
  interviewId: string
  sequenceNumber: number
  competency: string
  questionText: string
  questionPurpose: string
  generationStatus: 'generated' | 'fallback_template'
  promptVersion: string
  modelId: string
  createdAt: Date
}

export type AnswerProcessingStatus = 'pending' | 'processing' | 'evaluated' | 'non_answer' | 'needs_human_review' | 'failed'

export interface AnswerDoc {
  answerId: string
  tenantId: string
  interviewId: string
  questionId: string
  sequenceNumber: number
  transcript: string
  /** sha256 of the normalised transcript — detects conflicting retries. */
  contentHash: string
  language: 'en' | 'hi' | 'te'
  source: 'voice' | 'text'
  asrConfidence: number | null
  answerStatus: 'persisted'
  processingStatus: AnswerProcessingStatus
  idempotencyKey: string
  receivedAt: Date
  persistedAt: Date
  createdAt: Date
  updatedAt: Date
}

export type AnswerClassification = 'answered' | 'partial' | 'off_topic' | 'dont_know' | 'silence' | 'filler' | 'unintelligible'
export type IntegrityFlag = 'prompt_injection'

export interface EvaluationDoc {
  evaluationId: string
  tenantId: string
  interviewId: string
  questionId: string
  answerId: string
  competency: string
  classification: AnswerClassification
  /** Null for non-answers and for evaluations needing human review — never 0 for a non-answer. */
  score: number | null
  maxScore: number
  reasoning: string
  confidence: number | null
  evidenceIds: string[]
  integrityFlags: IntegrityFlag[]
  rubricVersion: string
  promptVersion: string
  modelId: string
  status: 'completed' | 'non_answer' | 'needs_human_review'
  createdAt: Date
}

export interface EvidenceDoc {
  evidenceId: string
  tenantId: string
  interviewId: string
  answerId: string
  evaluationId: string
  evidenceText: string
  evidenceType: 'supporting' | 'gap' | 'non_answer' | 'integrity'
  sourceReference: { answerId: string; start: number; end: number } | null
  createdAt: Date
}

export type ReviewDecision = 'advance' | 'hold' | 'reject'

export interface ReviewItemDoc {
  reviewItemId: string
  tenantId: string
  interviewId: string
  status: 'pending' | 'decided'
  assignedReviewerId: string | null
  decision: ReviewDecision | null
  decisionReason: string | null
  decidedBy: string | null
  decidedAt: Date | null
  createdAt: Date
  updatedAt: Date
}

export interface DecisionAttemptDoc {
  decisionAttemptId: string
  tenantId: string
  interviewId: string
  reviewItemId: string
  idempotencyKey: string
  requestHash: string
  requestedDecision: ReviewDecision
  requestedBy: string
  status: 'applied' | 'conflict'
  result: { httpStatus: number; body: Record<string, unknown> }
  createdAt: Date
  completedAt: Date
}

export interface BillingLedgerDoc {
  ledgerEntryId: string
  tenantId: string
  interviewId: string
  idempotencyKey: string
  entryType: 'interview_charge'
  amount: number
  currency: string
  status: 'recorded'
  createdAt: Date
}

export interface ProcessedMessageDoc {
  messageId: string
  tenantId: string
  messageType: string
  status: 'processed'
  processedAt: Date
  createdAt: Date
}

export interface OutboxDoc {
  eventId: string
  tenantId: string
  aggregateType: 'answer' | 'interview'
  aggregateId: string
  eventType: 'answer.persisted' | 'interview.completed'
  payload: Record<string, string | number | boolean | null>
  status: 'pending' | 'processing' | 'done' | 'failed'
  attempts: number
  lockedUntil: Date | null
  lastError: string | null
  createdAt: Date
  processedAt: Date | null
}

export interface AuditLogDoc {
  auditLogId: string
  tenantId: string
  actorId: string
  action: string
  resourceType: string
  resourceId: string
  interviewId: string | null
  correlationId: string
  /** Identifiers and status values only — never answer text or personal data. */
  metadata: Record<string, string | number | boolean | null>
  createdAt: Date
}
