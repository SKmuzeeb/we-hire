/**
 * Document shapes for every collection. Identifiers are application-generated
 * strings; every tenant-owned document carries `tenantId` and every query on
 * tenant data filters on it.
 */

/**
 * admin/recruiter/reviewer work inside ONE company (tenant). platform_admin is
 * the product operator: it belongs to the platform tenant, can read aggregate
 * usage, cost and billing across companies, and cannot open any company's
 * interviews, answers or candidates.
 */
export type UserRole = 'admin' | 'recruiter' | 'reviewer' | 'platform_admin'
/** Interviews run in the browser: voice (+ optional camera) or with the 3D avatar. (The phone channel was removed.) */
export type Channel = 'voice' | 'avatar'
export type Language = 'en' | 'hi' | 'te'

export interface CustomPlanFeatures {
  includeCodingRound: boolean
  /** null means no company-plan cap; platform limits still apply. */
  codingQuestionLimit: number | null
  /** null means no company-plan cap; HIRENZO still allows at most 30 questions. */
  questionLimit: number | null
  includeResumeAts: boolean
}

export interface TenantDoc {
  tenantId: string
  name: string
  status: 'active' | 'suspended'
  /** Interviews the company has paid for and not yet used (prepaid plans). */
  credits?: number
  /**
   * Custom plan set by the product admin: this company buys exactly this many interviews for this amount
   * (whole rupees) and sees no other plan. Missing or null = the standard plans.
   */
  customPlan?: { interviews: number; amount: number; updatedAt: Date; updatedBy: string } & Partial<CustomPlanFeatures> | null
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
  /** scrypt hash (auth/passwords.ts). Null until an invited teammate sets a password. */
  passwordHash?: string | null
  /** The linked Google account ("sub") after "Continue with Google". */
  googleSub?: string | null
  /** Set once the person proves they control the inbox (registration, invite or reset code). */
  emailVerifiedAt?: Date | null
  /** Session version: bumped on password reset so older tokens stop working. */
  tokenVersion?: number
  /** Failed sign-ins in a row; at 5 the account is locked for 15 minutes. */
  failedLogins?: number
  lockedUntil?: Date | null
  lastLoginAt?: Date | null
  createdAt: Date
  updatedAt: Date
}

/** One-time emailed code for a staff account: verify a new email, or set/reset a password. Only an HMAC of the code is stored. */
export interface AuthCodeDoc {
  codeId: string
  userId: string
  purpose: 'verify_email' | 'set_password'
  codeHash: string
  attempts: number
  expiresAt: Date
  usedAt: Date | null
  createdAt: Date
}

export interface CandidateDoc {
  candidateId: string
  tenantId: string
  name: string
  email: string
  emailNormalized: string
  doNotContact: boolean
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

// ---------------------------------------------------------------- resume screening

/** An uploaded resume (PDF text) with its job-independent ATS review. */
export interface ResumeDoc {
  resumeId: string
  tenantId: string
  fileName: string
  /** sha256 of the PDF bytes: the same file uploaded twice is stored once. */
  fileHash: string
  pages: number
  candidateName: string | null
  email: string | null
  phone: string | null
  /** Extracted text (capped), kept so the resume can be screened against other jobs later. */
  text: string
  ats: { score: number; wordCount: number; checks: { id: string; label: string; status: 'pass' | 'warn' | 'fail'; detail: string }[] }
  /** Sentences addressed to an AI (hidden "rank me first" text). Removed before any model sees the resume. */
  injectionFlag: boolean
  review: { summary: string; strengths: string[]; gaps: string[]; improvements: string[]; yearsOfExperience: number | null } | null
  createdBy: string
  createdAt: Date
}

/** One resume screened against one job description. */
export interface ResumeMatchDoc {
  matchId: string
  tenantId: string
  resumeId: string
  jobDescriptionId: string
  score: number
  tier: 'best' | 'moderate' | 'not_fit'
  /** null when the AI was unavailable and the score comes from skills and ATS checks only. */
  fitScore: number | null
  keywordScore: number
  matchedSkills: string[]
  missingSkills: string[]
  summary: string
  strengths: string[]
  gaps: string[]
  yearsOfExperience: number | null
  aiUsed: boolean
  modelId: string | null
  promptVersion: string
  createdBy: string
  createdAt: Date
}

// ---------------------------------------------------------------- interview

export type AnswerType = 'open' | 'closed'

/** A configured question. Fixed when the interview is scheduled; only these are ever scored. */
export interface ConfiguredQuestion {
  questionId: string
  ordinal: number
  competency: string
  weight: number
  answerType: AnswerType
  text: string
  /** Rubric key points the evaluator looks for (evidence must quote the answer). */
  keyPoints: string[]
  expectedSeconds: number
}

export type QuestionStatus = 'not_asked' | 'asked' | 'unheard' | 'partially_answered' | 'answered'

export interface QuestionProgress {
  questionId: string
  status: QuestionStatus
  attempts: number
  audioCompleted: boolean
  followUps: number
  answeredAt: Date | null
}

export type InterviewStatus = 'scheduled' | 'in_progress' | 'paused' | 'interrupted' | 'completed' | 'withdrawn' | 'expired' | 'platform_failed' | 'decided'
export type InterruptionCause = 'candidate' | 'platform' | 'vendor'
export type Outcome = 'completed' | 'withdrawn' | 'expired' | 'platform_failed'
export type HumanDecision = 'advance' | 'reject' | 'hold' | 'extend'

export interface InterviewDoc {
  interviewId: string
  tenantId: string
  candidateId: string
  jobDescriptionId: string
  title: string
  channel: Channel
  timezone: string
  plannedDurationS: number
  deadlineAt: Date
  status: InterviewStatus
  questions: ConfiguredQuestion[]
  progress: QuestionProgress[]
  currentQuestionId: string | null
  questionPlanSource: { provider: string; modelId: string; promptVersion: string }
  rubricVersion: string
  /** Highest event seq applied, in order. */
  lastAppliedSeq: number
  stateVersion: number
  startedAt: Date | null
  lastActiveAt: Date | null
  timeUsedS: number
  droppedAt: Date | null
  dropReason: string | null
  interruptedAt: Date | null
  interruptionCause: InterruptionCause | null
  interruptionCount: number
  continuationCount: number
  /** Extra continuations granted by a human via the Inbox. */
  continuationAllowance: number
  platformFaultCount: number
  unconfiguredQuestionCount: number
  outageAffected: boolean
  /** Last heartbeat from the candidate room; used to detect a browser that silently disappeared. */
  lastSeenAt?: Date | null
  outcome: Outcome | null
  finalisedAt: Date | null
  billable: boolean | null
  evaluationStatus: 'not_started' | 'queued' | 'completed' | 'failed'
  /** Set ONLY by a human Inbox decision. */
  decision: HumanDecision | null
  decidedBy: string | null
  decidedAt: Date | null
  createdBy: string
  createdAt: Date
  updatedAt: Date
}

// ---------------------------------------------------------------- events & answers

export type EventApplyStatus = 'pending' | 'applied' | 'buffered' | 'late_ignored' | 'rejected'

export interface EventDoc {
  tenantId: string
  eventId: string
  interviewId: string
  type: string
  seq: number
  occurredAt: Date
  receivedAt: Date
  source: 'vendor' | 'client' | 'simulator' | 'system'
  payload: Record<string, unknown>
  applyStatus: EventApplyStatus
  applyNote: string | null
  appliedAt: Date | null
}

export type SegmentExclusion = 'late_after_finalisation' | 'unconfigured_question' | 'not_in_session' | null

/** Append-only. Never updated except `excludedReason`; never deleted. */
export interface AnswerSegmentDoc {
  segmentId: string
  tenantId: string
  interviewId: string
  questionId: string
  seq: number
  kind: 'answer' | 'follow_up'
  transcript: string
  contentHash: string
  language: Language
  asrConfidence: number | null
  final: boolean
  sourceEventId: string
  capturedAt: Date
  persistedAt: Date
  excludedReason: SegmentExclusion
}

// ---------------------------------------------------------------- evaluation

export type AnswerLabel =
  | 'answered'
  | 'partial'
  | 'off_topic'
  | 'dont_know'
  | 'filler'
  | 'silence'
  | 'unintelligible'
  /** Random characters / no real words (e.g. "jkqqppllwxyz"): a non-answer, not scored. */
  | 'no_real_answer'
  | 'not_asked'
  | 'needs_human_review'

export interface EvidenceRef {
  text: string
  type: 'supporting' | 'gap' | 'non_answer' | 'integrity'
  /** Offsets into the merged answer text, or -1 when not applicable. */
  start: number
  end: number
}

export interface EvaluationDoc {
  evaluationId: string
  tenantId: string
  interviewId: string
  questionId: string
  competency: string
  weight: number
  label: AnswerLabel
  /** 0–4, or null for non-answers and items needing a human. Never 0 for a non-answer. */
  score: number | null
  maxScore: number
  reasoning: string
  confidence: number | null
  evidence: EvidenceRef[]
  integrityFlags: 'prompt_injection'[]
  language: Language
  segmentIds: string[]
  cacheKey: string
  rubricVersion: string
  promptVersion: string
  modelId: string
  status: 'scored' | 'non_answer' | 'excluded' | 'needs_human_review'
  createdAt: Date
}

export type Band = 'strong' | 'consider' | 'weak' | 'insufficient_evidence'

export interface ReportDoc {
  tenantId: string
  interviewId: string
  /** score is 0–5; percent is score / 5 as 0–100 (absent on reports from scoring@2). */
  competencyScores: { competency: string; score: number | null; percent?: number | null; weight: number; scored: number; total: number }[]
  /** 0–100 over scored questions, or null with no evidence. */
  overall: number | null
  band: Band
  coverage: number
  labelCounts: Record<string, number>
  integrityFlagCount: number
  scoringPolicyVersion: string
  rubricVersion: string
  promptVersion: string
  modelId: string
  reportHash: string
  decisionStatus: 'pending_human_review'
  createdAt: Date
}

// ---------------------------------------------------------------- inbox & decisions

export type InboxKind = 'report_review' | 'withdrawal' | 'expiry' | 'continuation_limit'

export interface InboxItemDoc {
  itemId: string
  tenantId: string
  interviewId: string
  kind: InboxKind
  summary: string
  allowedDecisions: HumanDecision[]
  deadlineAt: Date
  status: 'pending' | 'resolved'
  decision: HumanDecision | null
  decisionReason: string | null
  resolvedBy: string | null
  resolvedAt: Date | null
  reminderCount: number
  lastReminderAt: Date | null
  createdAt: Date
  updatedAt: Date
}

export interface DecisionAttemptDoc {
  attemptId: string
  tenantId: string
  interviewId: string
  itemId: string
  idempotencyKey: string
  requestHash: string
  requestedDecision: HumanDecision
  requestedBy: string
  status: 'applied' | 'conflict'
  result: { httpStatus: number; body: Record<string, unknown> }
  createdAt: Date
}

// ---------------------------------------------------------------- reliability, billing, cost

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

/** A payment received from a company, recorded by the product admin (no payment gateway in this prototype). */
export interface PaymentDoc {
  paymentId: string
  tenantId: string
  amount: number
  currency: string
  reference: string
  receivedAt: Date
  recordedBy: string
  createdAt: Date
}

/**
 * A prepaid plan bought by a company over UPI. There is no payment gateway: the company pays by
 * scanning the QR, enters the UPI transaction number (UTR), and the product admin approves it after
 * checking the bank statement. Approval adds `interviews` to the company's credits.
 */
export interface PurchaseDoc {
  purchaseId: string
  tenantId: string
  planId: string
  interviews: number
  /** Whole rupees. */
  amount: number
  currency: 'INR'
  /** Short code put in the UPI payment note so the payment can be matched, e.g. VX7K2M9Q. */
  reference: string
  status: 'awaiting_payment' | 'submitted' | 'approved' | 'rejected'
  /** How it is paid: the manual UPI QR (UTR + approval) or a gateway (confirmed automatically). Missing = upi_manual. */
  method?: 'upi_manual' | 'razorpay' | 'cashfree'
  /** Gateway order created for this purchase (the Razorpay order id, or the Cashfree order_id). */
  gatewayOrderId?: string | null
  /** Cashfree payment session that opens its checkout for this order (not a secret; expires with the order). */
  gatewaySessionId?: string | null
  /** Cashfree environment the order was created in. Missing on older orders, which were all sandbox. */
  gatewayEnv?: 'sandbox' | 'production'
  /** Gateway payment that paid the order. Unique: one payment buys once. */
  gatewayPaymentId?: string | null
  /** The payer's mobile number, asked before every payment (Cashfree requires a real one). */
  customerPhone?: string
  /** 12-digit UPI transaction number entered by the company. Unique: one payment buys once. */
  utr: string | null
  createdBy: string
  submittedAt: Date | null
  reviewedBy: string | null
  reviewedAt: Date | null
  rejectReason: string | null
  createdAt: Date
  updatedAt: Date
}

/**
 * B2B sales room (product admin only; tenantId is always the product admin tenant). A prospect is a
 * business the product admin wants to sell HIRENZO to — business contact details, not candidates.
 */
export interface SalesProspectDoc {
  prospectId: string
  tenantId: string
  company: string
  contactName: string | null
  /** E.164, e.g. +919876543210. */
  phone: string
  email: string | null
  /** How to open the call, who they are, what they need. Read by the AI agent. */
  brief: string
  region: 'india' | 'global'
  /** The product admin confirmed this business agreed to be contacted (required before an AI call). */
  consent: boolean
  /** Set when they ask not to be called again; calls are then refused. */
  doNotCall: boolean
  stage: 'new' | 'contacted' | 'interested' | 'proposal_sent' | 'won' | 'lost'
  lastInterest: 'hot' | 'warm' | 'cold' | 'not_reached' | null
  lastCallAt: Date | null
  emails: { subject: string; to: string; sentAt: Date }[]
  createdBy: string
  createdAt: Date
  updatedAt: Date
}

export interface SalesCallDoc {
  callId: string
  tenantId: string
  prospectId: string
  /** twilio = a real phone call; rehearsal = the product admin plays the company in the browser. */
  mode: 'twilio' | 'rehearsal'
  providerCallId: string | null
  status: 'queued' | 'ringing' | 'in_progress' | 'completed' | 'busy' | 'no_answer' | 'failed' | 'canceled'
  turns: { role: 'agent' | 'prospect'; text: string; at: Date }[]
  /** Consecutive turns where the other side said nothing. */
  silences: number
  feedback: { summary: string; interest: 'hot' | 'warm' | 'cold' | 'not_reached'; theySaid: string[]; objections: string[]; improvements: string[]; nextStep: string } | null
  durationS: number | null
  error: string | null
  startedBy: string
  createdAt: Date
  endedAt: Date | null
}

/** "Global business discussions": the product admin practises a pitch against an AI buyer. */
export interface PitchSessionDoc {
  sessionId: string
  tenantId: string
  title: string
  scenario: string
  turns: { role: 'me' | 'buyer'; text: string; at: Date }[]
  ended: boolean
  score: { score: number; verdict: 'convinced' | 'interested' | 'unconvinced'; summary: string; strengths: string[]; improvements: string[]; betterLines: string[] } | null
  createdBy: string
  createdAt: Date
  updatedAt: Date
}

/** Free interview credits the product admin gave a company (e.g. to try the product). Adds to TenantDoc.credits. */
export interface CreditGrantDoc {
  /** grant:<tenantId>:<Idempotency-Key> — a retried grant is stored (and credited) once. */
  grantId: string
  tenantId: string
  credits: number
  note: string
  grantedBy: string
  createdAt: Date
}

/**
 * Something in the interview room that may mean the candidate is getting outside help. Logged for a
 * human reviewer with a camera snapshot where useful; it never fails or scores the interview by itself.
 */
export type IntegrityKind =
  | 'tab_hidden'
  | 'window_blur'
  | 'fullscreen_exited'
  | 'answer_pasted'
  | 'device_lost'
  | 'permission_revoked'
  // Seen in the camera picture by the in-browser detector (no video leaves the device).
  | 'phone_detected'
  | 'multiple_people'
  | 'candidate_absent'

/** Where a snapshot's bytes live: a Catalyst Stratus object, or (when Stratus is not set up) integrity_snapshots. */
export interface SnapshotRef {
  snapshotId: string
  storage: 'stratus' | 'mongo'
  /** Stratus object key (or the snapshotId for mongo). */
  objectKey: string
  /** The Stratus object URL (private bucket: read through the API, never linked directly). null for mongo. */
  url: string | null
  contentType: string
  bytes: number
  takenAt: Date
}

export interface IntegrityEventDoc {
  integrityId: string
  tenantId: string
  interviewId: string
  kind: IntegrityKind
  /** The question on screen at the time, if any. */
  questionId: string | null
  /** How long the candidate was away (tab hidden / window not focused), when known. */
  awayMs: number | null
  /** Characters pasted into the answer box. */
  chars: number | null
  detail: string | null
  occurredAt: Date
  receivedAt: Date
  snapshot: SnapshotRef | null
}

/** Snapshot bytes kept in MongoDB when Catalyst Stratus is not configured (tests, local runs). */
export interface IntegritySnapshotDoc {
  snapshotId: string
  tenantId: string
  interviewId: string
  contentType: string
  data: Buffer
  createdAt: Date
}

export type FollowUpAssessment = 'complete' | 'partial' | 'wrong' | 'off_topic' | 'non_answer'

/** One pass of the follow-up graph: the answer it read, how it judged it, and what it decided. */
export interface FollowUpRound {
  /** 0 = the main answer; 1, 2 = answers to follow-up questions. */
  round: number
  /** What the candidate said in this round. */
  answer: string
  assessment: FollowUpAssessment
  /** Compared with the previous round: did the candidate add what was missing? */
  progress: 'first' | 'improved' | 'no_change'
  gaps: string[]
  reason: string
  /** The follow-up asked after this round, or null when the graph finished here. */
  question: string | null
  /** Why the graph finished here (null when it asked a follow-up). */
  stop: 'complete' | 'non_answer' | 'no_progress' | 'limit' | null
  modelId: string
  at: Date
}

/**
 * The live follow-up conversation for one question (LangGraph `follow-up`, state checkpointed per question).
 * The graph assesses each answer and, through conditional edges, asks a targeted follow-up only when the
 * answer is partial, wrong or off-topic — at most two per question, and never again when an answer to a
 * follow-up shows no progress. This document is the readable record for the report.
 */
export interface FollowUpDoc {
  /** fu:<interviewId>:<questionId> — also the LangGraph thread id. */
  followUpId: string
  tenantId: string
  interviewId: string
  questionId: string
  /** The latest assessment (the final one once `done`). */
  assessment: FollowUpAssessment
  /** What the answers still leave out or get wrong (latest round). */
  gaps: string[]
  /** The latest follow-up question asked, or null when none was needed. */
  question: string | null
  reason: string
  rounds?: FollowUpRound[]
  done?: boolean
  modelId: string
  promptVersion: string
  createdAt: Date
}

export type PersonalityTrait = 'communication' | 'structured_thinking' | 'ownership' | 'collaboration' | 'adaptability' | 'confidence'
export type TraitLevel = 'high' | 'moderate' | 'low' | 'not_enough_evidence'
export type HonestyLevel = 'high' | 'moderate' | 'low' | 'unclear'

/**
 * Personality and work-style observations from one interview's answers, with honesty. AI observations
 * backed by verbatim quotes, for a human reviewer: not a psychometric test, never part of the score.
 */
/** One test case of a coding problem. Hidden tests are never sent to the candidate's browser before Submit. */
export interface CodingTestCase {
  input: string
  expected: string
  visible: boolean
  explanation: string
}
export interface CodingQuestion {
  questionId: string
  position: number
  title: string
  difficulty: 'easy' | 'medium'
  topic: string
  statement: string
  inputFormat: string
  outputFormat: string
  constraints: string
  tests: CodingTestCase[]
  /** The JavaScript solution that produced the expected outputs; never shown to candidates. */
  referenceCode: string
}
export type CodingRoundStatus = 'pending' | 'generating' | 'ready' | 'in_progress' | 'completed' | 'failed'
export interface CodingReviewDoc {
  summary: string
  problems: { title: string; verdict: string; timeComplexity: string; spaceComplexity: string; strengths: string[]; improvements: string[] }[]
}
/** Round 2 of an interview: a technical coding round, set when the recruiter schedules the interview. */
export interface CodingRoundDoc {
  tenantId: string
  interviewId: string
  jobDescriptionId: string
  questionCount: number
  visibleTests: number
  status: CodingRoundStatus
  error: string | null
  questions: CodingQuestion[]
  /** When question writing was claimed: a claim older than 5 minutes (server restart) may be taken over. */
  claimedAt: Date | null
  startedAt: Date | null
  completedAt: Date | null
  /** 0–100: the average share of tests passed by each problem's best submission. */
  score: number | null
  review: CodingReviewDoc | null
  modelId: string | null
  createdAt: Date
  updatedAt: Date
}
export interface CodingSubmissionDoc {
  submissionId: string
  tenantId: string
  interviewId: string
  questionId: string
  kind: 'run' | 'submit'
  language: 'c' | 'cpp' | 'python' | 'java' | 'javascript'
  code: string
  passed: number
  total: number
  status: 'accepted' | 'wrong_answer' | 'compile_error' | 'runtime_error' | 'time_limit'
  createdAt: Date
}

export interface PersonalityReportDoc {
  tenantId: string
  interviewId: string
  traits: { trait: PersonalityTrait; level: TraitLevel; summary: string; evidence: string[] }[]
  workStyle: string
  strengths: string[]
  watchouts: string[]
  honesty: {
    level: HonestyLevel
    /** What the model saw in the answers (admitting gaps, consistency with follow-ups, over-claiming). */
    candor: HonestyLevel
    /** The room's integrity verdict at generation time; it caps the level (possible cheating → at most low). */
    integrityVerdict: 'no_concerns' | 'some_concerns' | 'likely_cheating'
    reasons: string[]
  }
  modelId: string
  promptVersion: string
  createdAt: Date
}

/** Outbound email (candidate invite). The link with its token is built at send time and never stored. */
export interface EmailDoc {
  emailId: string
  tenantId: string
  interviewId: string
  kind: 'candidate_invite'
  to: string
  subject: string
  status: 'queued' | 'sent' | 'logged' | 'failed' | 'skipped'
  provider: 'smtp' | 'log' | null
  providerMessageId: string | null
  error: string | null
  attempts: number
  requestedBy: string
  createdAt: Date
  sentAt: Date | null
}

/** One-time email code proving the person on the link controls the candidate's inbox. Only an HMAC of the code is stored. */
export interface VerificationCodeDoc {
  codeId: string
  tenantId: string
  interviewId: string
  codeHash: string
  attempts: number
  expiresAt: Date
  usedAt: Date | null
  createdAt: Date
}

export type JobKind =
  | 'send_email'
  | 'apply_events'
  | 'pause_timeout'
  | 'expiry'
  | 'evaluate'
  | 'inbox_reminder'
  | 'resume'
  | 'outage_check'

/** Durable job queue (transactional outbox). jobId is the deterministic effect key. */
export interface JobDoc {
  jobId: string
  tenantId: string
  kind: JobKind
  interviewId: string | null
  payload: Record<string, string | number | boolean | null>
  status: 'pending' | 'processing' | 'done' | 'failed'
  attempts: number
  runAt: Date
  lockedUntil: Date | null
  lastError: string | null
  createdAt: Date
  doneAt: Date | null
  /** Live jobs have no lane (null/absent); Simulation Lab runs use `sim:<runId>`. */
  lane?: string | null
}

/** Record of an executed external side effect. Unique effectKey ⇒ never executed twice. */
export interface SideEffectDoc {
  effectKey: string
  tenantId: string
  interviewId: string | null
  kind: 'inbox_reminder' | 'resume' | 'notification'
  detail: Record<string, string | number | boolean | null>
  createdAt: Date
}

export interface LlmCallDoc {
  callId: string
  tenantId: string
  interviewId: string | null
  purpose: 'question_plan' | 'interviewer_turn' | 'evaluation' | 'transcription' | 'jd_draft' | 'resume_screening' | 'sales' | 'follow_up' | 'personality' | 'coding'
  provider: 'stub' | 'groq' | 'gemini' | 'openrouter'
  model: string
  inputTokens: number
  outputTokens: number
  audioSeconds: number
  costUsd: number
  /** True when tokens/cost are estimated (stub) rather than reported by the provider. */
  estimated: boolean
  latencyMs: number
  createdAt: Date
}

export interface SystemStateDoc {
  key: 'outage'
  status: 'open' | 'closed'
  openedAt: Date | null
  closedAt: Date | null
  triggerCount: number
  updatedAt: Date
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
