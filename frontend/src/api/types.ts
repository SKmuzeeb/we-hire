/** Response contracts of the HIRENZO backend (see backend/src/db/types.ts). Dates arrive as ISO strings. */

/** platform_admin = the product operator: sees aggregate usage and billing across companies, never a company's interviews. */
export type Role = 'admin' | 'recruiter' | 'reviewer' | 'platform_admin'

export interface PlatformCompany {
  tenantId: string
  name: string
  status: 'active' | 'suspended'
  interviews: Record<InterviewStatus, number> & { total: number; finished: number; open: number }
  modelCostUsd: number
  modelCalls: number
  costEstimated: boolean
  charges: number
  billed: number
  paid: number
  outstanding: number
  lastPaymentAt: string | null
  lastActivityAt: string | null
  /** Plans & credits (₹). revenue = sum of approved plan purchases. */
  credits: number
  revenue: number
  purchasesPaid: number
  plansBought: Partial<Record<PlanId, number>>
  lastPurchaseAt: string | null
  pendingPayments: number
  freeCredits: number
  resumesScreened: number
  teamSize: number
  /** The company's first admin (staff contact, not a candidate). */
  owner: { name: string; email: string; role: string; verified: boolean } | null
  lastLoginAt: string | null
  registeredAt: string
  lastSeenAt: string | null
  health: CompanyHealth
}
export interface CompanyHealth {
  level: 'good' | 'warning' | 'critical' | 'idle'
  label: string
  reasons: string[]
}

export interface PlatformOverview {
  currency: string
  unitPrice: number
  totals: {
    companies: number
    interviews: number
    finished: number
    interrupted: number
    modelCostUsd: number
    billed: number
    paid: number
    outstanding: number
    payingCompanies: number
    revenue: number
    creditsLeft: number
    freeCredits: number
    pendingPayments: number
    needsAttention: number
  }
  companies: PlatformCompany[]
}

export interface CreditGrant {
  grantId: string
  tenantId: string
  credits: number
  note: string
  grantedBy: string
  createdAt: string
}

export interface Payment {
  paymentId: string
  tenantId: string
  amount: number
  currency: string
  reference: string
  receivedAt: string
  recordedBy: string
  createdAt: string
}

export interface PlatformCompanyInterviews {
  company: { tenantId: string; name: string; status: string }
  total: number
  page: number
  pageSize: number
  items: {
    interviewId: string
    title: string
    channel: Channel
    status: InterviewStatus
    outcome: string | null
    answered: number
    total: number
    interruptionCount: number
    modelCostUsd: number
    charged: { amount: number; currency: string; at: string } | null
    billable: boolean | null
    createdAt: string
    updatedAt: string
    deadlineAt: string
  }[]
  payments: Payment[]
  /** Plan purchases past "awaiting payment" (submitted, approved, rejected). */
  purchases: Pick<Purchase, 'purchaseId' | 'planId' | 'interviews' | 'amount' | 'currency' | 'reference' | 'status' | 'method' | 'utr' | 'createdAt' | 'reviewedAt'>[]
  grants: CreditGrant[]
}
export type Channel = 'voice' | 'avatar'
export type Language = 'en' | 'hi' | 'te'
export type InterviewStatus = 'scheduled' | 'in_progress' | 'paused' | 'interrupted' | 'completed' | 'withdrawn' | 'expired' | 'platform_failed' | 'decided'
export type QuestionStatus = 'not_asked' | 'asked' | 'unheard' | 'partially_answered' | 'answered'
export type HumanDecision = 'advance' | 'reject' | 'hold' | 'extend'
export type InboxKind = 'report_review' | 'withdrawal' | 'expiry' | 'continuation_limit'
export type AnswerLabel = 'answered' | 'partial' | 'off_topic' | 'dont_know' | 'filler' | 'silence' | 'unintelligible' | 'no_real_answer' | 'not_asked' | 'needs_human_review'
export type Band = 'strong' | 'consider' | 'weak' | 'insufficient_evidence'
export type EventApplyStatus = 'pending' | 'applied' | 'buffered' | 'late_ignored' | 'rejected'

export interface Me {
  kind: 'user'
  userId: string
  tenantId: string
  role: Role
  displayName?: string
  email?: string
  tenantName?: string
  /** Interviews paid for and not yet used. */
  credits?: number
  /** Scheduling needs a credit on this deployment. */
  creditsRequired?: boolean
}

export type PlanId = 'basic' | 'growth' | 'scale' | 'custom'

/** A company-specific plan set by the product admin (null = standard plans). */
export interface CustomPlan {
  interviews: number
  amount: number
  includeCodingRound: boolean
  codingQuestionLimit: number | null
  questionLimit: number | null
  includeResumeAts: boolean
  updatedAt: string
}
export interface Plan {
  planId: PlanId
  name: string
  interviews: number
  /** Whole rupees. */
  amount: number
  currency: 'INR'
  perInterview: number
  features?: {
    includeCodingRound: boolean
    codingQuestionLimit: number | null
    questionLimit: number | null
    includeResumeAts: boolean
  }
}
export interface Purchase {
  purchaseId: string
  planId: PlanId
  interviews: number
  amount: number
  currency: 'INR'
  /** Goes in the UPI payment note so the payment can be matched. */
  reference: string
  status: 'awaiting_payment' | 'submitted' | 'approved' | 'rejected'
  /** cashfree / razorpay = paid in the gateway's window, confirmed automatically; upi_manual = QR + transaction number. */
  method: 'cashfree' | 'razorpay' | 'upi_manual'
  utr: string | null
  rejectReason: string | null
  createdAt: string
  submittedAt: string | null
  reviewedAt: string | null
  /** upi://pay link for the QR; only while awaiting payment. */
  upiLink: string | null
}
export interface Billing {
  credits: number
  creditsRequired: boolean
  paymentsEnabled: boolean
  paymentMode: 'cashfree' | 'razorpay' | 'upi_manual' | 'none'
  plans: Plan[]
  purchases: Purchase[]
  /** Free credits given by HIRENZO. */
  grants: Pick<CreditGrant, 'credits' | 'note' | 'createdAt'>[]
}
/** What the browser needs to open Razorpay Checkout (no secrets). */
export interface RazorpayCheckout {
  provider: 'razorpay'
  keyId: string
  orderId: string
  amountPaise: number
  currency: 'INR'
  name: string
}
/** What the browser needs to open the Cashfree checkout popup (no secrets). */
export interface CashfreeCheckout {
  provider: 'cashfree'
  mode: 'sandbox' | 'production'
  orderId: string
  paymentSessionId: string
}
export interface StartedPurchase extends Purchase {
  checkout: RazorpayCheckout | CashfreeCheckout | null
}
export interface PurchaseForReview extends Purchase {
  tenantId: string
  companyName: string
}

/** A signed-in session returned by login, verify-email and reset-password. */
export interface AuthSession {
  token: string
  expiresInS: number
}

/** "We emailed you a code." devCode only appears when the backend is in email log mode (local development). */
export interface CodeSent {
  status: 'sent' | 'verification_required'
  sentTo: string
  devCode?: string
}

export interface TeamMember {
  userId: string
  displayName: string
  email: string
  role: Role
  status: 'active' | 'disabled'
  invitePending: boolean
  emailVerified: boolean
  lastLoginAt: string | null
  createdAt: string
}

export interface JobDescription {
  jobDescriptionId: string
  title: string
  description: string
  requiredSkills: string[]
  seniority: 'junior' | 'mid' | 'senior' | 'staff'
  createdAt: string
}

/** A question as a recruiter reviews and edits it before (or after) scheduling. Hand-written ones may have no key points. */
export interface EditableQuestion {
  text: string
  competency: string
  weight: number
  answerType: 'open' | 'closed'
  keyPoints: string[]
}

export interface ConfiguredQuestion {
  questionId: string
  ordinal: number
  competency: string
  weight: number
  answerType: 'open' | 'closed'
  text: string
  keyPoints: string[]
  expectedSeconds: number
}

export interface QuestionProgress {
  questionId: string
  status: QuestionStatus
  attempts: number
  audioCompleted: boolean
  followUps: number
  answeredAt: string | null
}

export interface Interview {
  interviewId: string
  tenantId: string
  candidateId: string
  jobDescriptionId: string
  title: string
  channel: Channel
  timezone: string
  plannedDurationS: number
  deadlineAt: string
  status: InterviewStatus
  questions: ConfiguredQuestion[]
  progress: QuestionProgress[]
  currentQuestionId: string | null
  questionPlanSource: { provider: string; modelId: string; promptVersion: string }
  rubricVersion: string
  lastAppliedSeq: number
  stateVersion: number
  startedAt: string | null
  timeUsedS: number
  interruptedAt: string | null
  interruptionCause: 'candidate' | 'platform' | 'vendor' | null
  interruptionCount: number
  continuationCount: number
  continuationAllowance: number
  platformFaultCount: number
  unconfiguredQuestionCount: number
  outageAffected: boolean
  outcome: 'completed' | 'withdrawn' | 'expired' | 'platform_failed' | null
  finalisedAt: string | null
  billable: boolean | null
  evaluationStatus: 'not_started' | 'queued' | 'completed' | 'failed'
  decision: HumanDecision | null
  decidedBy: string | null
  decidedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface InterviewListItem {
  interviewId: string
  candidateId: string
  candidateName: string
  title: string
  channel: Channel
  status: InterviewStatus
  outcome: Interview['outcome']
  evaluationStatus: Interview['evaluationStatus']
  answered: number
  total: number
  interruptionCount: number
  billable: boolean | null
  decision: HumanDecision | null
  updatedAt: string
}

export interface Paged<T> {
  total: number
  page: number
  pageSize: number
  items: T[]
}

export interface AnswerSegment {
  segmentId: string
  questionId: string
  seq: number
  kind: 'answer' | 'follow_up'
  transcript: string
  language: Language
  asrConfidence: number | null
  final: boolean
  sourceEventId: string
  capturedAt: string
  persistedAt: string
  excludedReason: 'late_after_finalisation' | 'unconfigured_question' | 'not_in_session' | null
}

export interface EventRecord {
  tenantId: string
  eventId: string
  interviewId: string
  type: string
  seq: number
  occurredAt: string
  receivedAt: string
  source: string
  payload?: Record<string, unknown>
  applyStatus: EventApplyStatus
  applyNote: string | null
  appliedAt: string | null
}

export interface CostBreakdown {
  totalUsd: number
  byPurpose: Record<string, { calls: number; inputTokens: number; outputTokens: number; audioSeconds: number; costUsd: number }>
  estimated: boolean
}

export interface InboxItem {
  itemId: string
  tenantId: string
  interviewId: string
  kind: InboxKind
  summary: string
  allowedDecisions: HumanDecision[]
  deadlineAt: string
  status: 'pending' | 'resolved'
  decision: HumanDecision | null
  decisionReason: string | null
  resolvedBy: string | null
  resolvedAt: string | null
  reminderCount: number
  lastReminderAt: string | null
  createdAt: string
  history?: { at: string; by: string; decision: HumanDecision; status: 'applied' | 'conflict' }[]
}

export interface InterviewDetail {
  interview: Interview
  candidate: { name: string; email: string; doNotContact: boolean } | null
  segments: AnswerSegment[]
  events: EventRecord[]
  charge: { amount: number; currency: string; createdAt: string; idempotencyKey: string } | null
  inbox: InboxItem[]
  cost: CostBreakdown
  report: { band: Band; overall: number | null; coverage: number } | null
  /** One rating per evaluated question (score null = non-answer, not wrong). */
  ratings?: { questionId: string; score: number | null; maxScore: number; label: string }[]
  emails: InviteEmail[]
  emailProvider: EmailProvider
  remainingS: number
}

export type EmailProvider = 'smtp' | 'log'

/** Candidate invite email. `logged` = recorded without delivery (EMAIL_PROVIDER=log). */
export interface InviteEmail {
  emailId: string
  interviewId: string
  to: string
  subject: string
  status: 'queued' | 'sent' | 'logged' | 'failed' | 'skipped'
  provider: EmailProvider | null
  error: string | null
  attempts: number
  createdAt: string
  sentAt: string | null
}

export interface EvidenceRef {
  text: string
  type: 'supporting' | 'gap' | 'non_answer' | 'integrity'
  start: number
  end: number
}

export interface Evaluation {
  evaluationId: string
  questionId: string
  competency: string
  weight: number
  label: AnswerLabel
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
  createdAt: string
}

export interface Report {
  interviewId: string
  competencyScores: { competency: string; score: number | null; percent?: number | null; weight: number; scored: number; total: number }[]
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
  createdAt: string
}

export interface ReportView {
  interview: { interviewId: string; title: string; status: InterviewStatus; outcome: Interview['outcome']; decision: HumanDecision | null }
  report: Report | null
  evaluations: Evaluation[]
  questions: ConfiguredQuestion[]
  /** What the candidate said: the main answer and the answer to the follow-up, kept apart. */
  answers: { questionId: string; answer: string; followUpAnswer: string }[]
  followUps: FollowUp[]
  integrity: IntegrityReport
  /** Made after scoring; null until then (or when it could not be made — the reviewer can generate it). */
  personality: PersonalityReport | null
}

export type PersonalityTrait = 'communication' | 'structured_thinking' | 'ownership' | 'collaboration' | 'adaptability' | 'confidence'
export type TraitLevel = 'high' | 'moderate' | 'low' | 'not_enough_evidence'
export type HonestyLevel = 'high' | 'moderate' | 'low' | 'unclear'
/** AI observations from the answers with verbatim evidence, for a person to review. Never part of the score. */
export interface PersonalityReport {
  interviewId: string
  traits: { trait: PersonalityTrait; level: TraitLevel; summary: string; evidence: string[] }[]
  workStyle: string
  strengths: string[]
  watchouts: string[]
  honesty: { level: HonestyLevel; candor: HonestyLevel; integrityVerdict: IntegrityVerdict; reasons: string[] }
  modelId: string
  promptVersion: string
  createdAt: string
}

export type FollowUpAssessment = 'complete' | 'partial' | 'wrong' | 'off_topic' | 'non_answer'
/** The live follow-up decision for one question (LangGraph). */
/** One pass of the follow-up graph: the answer it read, its verdict, and whether it asked again or stopped. */
export interface FollowUpRound {
  /** 0 = the main answer; 1, 2 = answers to follow-up questions. */
  round: number
  answer: string
  assessment: FollowUpAssessment
  progress: 'first' | 'improved' | 'no_change'
  gaps: string[]
  reason: string
  /** The follow-up asked after this answer, or null when the graph stopped here. */
  question: string | null
  stop: 'complete' | 'non_answer' | 'no_progress' | 'limit' | null
  modelId: string
  at: string
}
export interface FollowUp {
  followUpId: string
  questionId: string
  /** The latest (final, once `done`) verdict. */
  assessment: FollowUpAssessment
  gaps: string[]
  question: string | null
  reason: string
  /** The whole conversation on the question (older records have a single follow-up and no rounds). */
  rounds?: FollowUpRound[]
  done?: boolean
  modelId: string
  createdAt: string
}
/** What the candidate room is told: never the assessment. */
export interface FollowUpDecision {
  ask: boolean
  say: string | null
  /** No follow-up: the interviewer's next line (the next question, or the closing) comes back with it. */
  next?: InterviewerTurn & { kind: 'present_question' | 'closing' }
}

export type IntegrityKind = 'tab_hidden' | 'window_blur' | 'fullscreen_exited' | 'answer_pasted' | 'device_lost' | 'permission_revoked' | 'phone_detected' | 'multiple_people' | 'candidate_absent'
export interface IntegrityInput {
  kind: IntegrityKind
  questionId?: string | null
  awayMs?: number | null
  chars?: number | null
  detail?: string | null
  occurredAt?: string
}
export interface IntegrityEvent {
  integrityId: string
  kind: IntegrityKind
  questionId: string | null
  awayMs: number | null
  chars: number | null
  detail: string | null
  occurredAt: string
  snapshot: { snapshotId: string; storage: 'stratus' | 'mongo'; takenAt: string } | null
}
export type IntegrityVerdict = 'no_concerns' | 'some_concerns' | 'likely_cheating'
export interface IntegrityReport {
  verdict: IntegrityVerdict
  reasons: string[]
  counts: { leaves: number; awayMs: number; pastes: number; pastedChars: number; fullscreenExits: number; deviceIssues: number; phones: number; otherPeople: number; absences: number }
  events: IntegrityEvent[]
}

export interface RescoreResult {
  identical: boolean
  diffs: { questionId: string; stored: { label: string; score: number | null }; now: { label: string; score: number | null } }[]
  stored: { band: Band; overall: number | null; coverage: number } | null
  recomputed: { band: Band; overall: number | null; coverage: number }
  labels: { questionId: string; label: AnswerLabel; score: number | null }[]
}

export interface Dashboard {
  counts: Partial<Record<InterviewStatus, number>>
  total: number
  pendingInbox: number
  evaluationsQueued: number
  completionSeries: { day: string; completed: number; interrupted: number }[]
  recentInterviews: { interviewId: string; title: string; status: InterviewStatus; answered: number; total: number; updatedAt: string }[]
  recentEvents: { eventId: string; interviewId: string; type: string; applyStatus: EventApplyStatus; receivedAt: string }[]
  costs: { totalUsd: number; avgCostPerInterviewUsd: number; estimated: boolean; charges: number; revenue: number; currency: string }
  system: { outageOpen: boolean; jobsPending: number; jobsFailed: number; llmProvider: string }
}

export interface Costs extends CostBreakdown {
  interviewsWithCost: number
  avgCostPerInterviewUsd: number
  maxCostPerInterviewUsd: number
  finalisedInterviews: number
  charges: number
  revenue: number
  currency: string
  unitPrice: number
  priceTable: Record<string, { inputPerM: number; outputPerM: number; audioPerHour: number }>
  perInterview: { interviewId: string; costUsd: number; title: string; status: InterviewStatus | null; billable: boolean | null }[]
}

export interface JobRecord {
  jobId: string
  kind: string
  interviewId: string | null
  status: 'pending' | 'processing' | 'done' | 'failed'
  attempts: number
  runAt: string
  lastError: string | null
  createdAt: string
  doneAt: string | null
}

export interface Invariants {
  lostAnswers: number
  duplicateCharges: number
  chargesForNonCompleted: number
  missingCharges: number
  duplicateInboxItems: number
  duplicateSideEffects: number
  duplicateSegments: number
  machineDecisions: number
  ok: boolean
  checked: Record<string, number>
}

export interface ScenarioSummary {
  number: number
  slug: string
  title: string
  proves: string[]
  description: string
  interviews: number
  expected: Record<string, unknown>
}

export interface ScenarioRun {
  number: number
  title: string
  passed: boolean
  assertions: { target: string; check: string; expected: unknown; actual: unknown; pass: boolean }[]
  interviews: Record<string, string>
  eventsDelivered: number
  notes: string[]
  durationMs: number
}

export interface HealthDb {
  status: 'ok' | 'degraded' | 'down'
  database: string
  pingMs: number | null
  transactionsSupported: boolean
  missingCollections?: string[]
  missingIndexes?: string[]
  outageOpen?: boolean
}

export interface HealthLlm {
  provider: 'stub' | 'hirenzo'
  ok: boolean
  detail: string
}

// ---- candidate
export interface CandidateSession {
  interviewId: string
  title: string
  channel: Channel
  status: InterviewStatus
  deadlineAt: string
  remainingS: number
  /** Interview time already used (earlier sittings included): the room's clock continues from here on resume. */
  timeUsedS: number
  plannedDurationS: number
  lastSeq: number
  questions: Pick<ConfiguredQuestion, 'questionId' | 'ordinal' | 'competency' | 'answerType' | 'text' | 'expectedSeconds'>[]
  progress: { questionId: string; status: QuestionStatus }[]
  currentQuestionId: string | null
  drafts: Record<string, string>
  finalised: boolean
  /** The deadline passed (expired, or never started in time): show "this link has expired". */
  linkExpired?: boolean
  /** Interrupted more times than allowed: a person at the company must decide before the candidate can continue. */
  awaitingReview?: boolean
  /** Round 2 (technical coding), when the recruiter added one. */
  coding?: { status: CodingStatus; questionCount: number } | null
}

// ---- Round 2: technical coding round
export type CodeLanguage = 'python' | 'javascript' | 'java' | 'cpp' | 'c'
export type CodingStatus = 'pending' | 'generating' | 'ready' | 'in_progress' | 'completed' | 'failed'
export type TestStatus = 'passed' | 'wrong_answer' | 'runtime_error' | 'time_limit' | 'compile_error'
export type SubmissionStatus = 'accepted' | Exclude<TestStatus, 'passed'>
export interface CodingAvailability {
  available: boolean
  runner: 'piston' | 'local' | null
  languages: CodeLanguage[]
  allLanguages: { id: CodeLanguage; label: string; runnable: boolean }[]
}
export interface CodingBest {
  language: CodeLanguage
  code: string
  passed: number
  total: number
  status: SubmissionStatus
}
export interface CodingQuestionView {
  questionId: string
  position: number
  title: string
  difficulty: 'easy' | 'medium'
  topic: string
  statement: string
  inputFormat: string
  outputFormat: string
  constraints: string
  examples: { input: string; expected: string; explanation: string }[]
  hiddenTests: number
  best: CodingBest | null
}
export interface CodingRound {
  status: CodingStatus
  error: string | null
  questionCount: number
  visibleTests: number
  startedAt: string | null
  completedAt: string | null
  score: number | null
  timeLimitS: number
  availability: CodingAvailability
  starters: Record<CodeLanguage, string>
  questions: CodingQuestionView[]
}
export interface CodingTestResult {
  index: number
  visible: boolean
  status: TestStatus
  input?: string
  expected?: string
  output?: string
  stderr?: string
  ms: number
}
export interface CodingRunResult {
  kind: 'run' | 'submit'
  passed: number
  total: number
  status: SubmissionStatus
  compileError: string | null
  results: CodingTestResult[]
  custom: { stdout: string; stderr: string; exitCode: number | null; timedOut: boolean; ms: number } | null
}
export interface CodingReview {
  summary: string
  problems: { title: string; verdict: string; timeComplexity: string; spaceComplexity: string; strengths: string[]; improvements: string[] }[]
}
export interface CodingResult {
  status: CodingStatus
  score: number | null
  review: CodingReview | null
  startedAt: string | null
  completedAt: string | null
  attempts: number
  questions: { questionId: string; position: number; title: string; difficulty: 'easy' | 'medium'; topic: string; statement: string; totalTests: number; tests: { input: string; expected: string; visible: boolean; explanation: string }[]; best: CodingBest | null }[]
}

export interface InterviewerTurn {
  say: string
  questionId: string | null
  source: string
  discarded?: string
}

export interface IngestResult {
  eventId: string
  status: 'stored' | 'duplicate' | 'conflict' | 'rejected'
  reason?: string
}

// ---- resume screening
export type FitTier = 'best' | 'moderate' | 'not_fit'
export interface AtsCheck {
  id: string
  label: string
  status: 'pass' | 'warn' | 'fail'
  detail: string
}
export interface ResumeMatch {
  matchId: string
  resumeId: string
  jobDescriptionId: string
  /** 0–100 overall match to the job. */
  score: number
  tier: FitTier
  fitScore: number | null
  keywordScore: number
  matchedSkills: string[]
  missingSkills: string[]
  summary: string
  strengths: string[]
  gaps: string[]
  yearsOfExperience: number | null
  /** false = the AI was unavailable; the score uses skills and ATS checks only. */
  aiUsed: boolean
  createdAt: string
}
export interface Resume {
  resumeId: string
  fileName: string
  pages: number
  candidateName: string | null
  email: string | null
  phone: string | null
  ats: { score: number; wordCount: number; checks: AtsCheck[] }
  injectionFlag: boolean
  review: { summary: string; strengths: string[]; gaps: string[]; improvements: string[]; yearsOfExperience: number | null } | null
  createdAt: string
}
export interface ResumeRow extends Resume {
  match: ResumeMatch | null
}
export interface ResumeList {
  resumes: ResumeRow[]
  counts: { total: number; best: number; moderate: number; notFit: number; unscreened: number }
}
export interface UploadedResume {
  resume: Resume
  match: ResumeMatch | null
  duplicate: boolean
}

// ---- B2B sales room (product admin)
export type SalesStage = 'new' | 'contacted' | 'interested' | 'proposal_sent' | 'won' | 'lost'
export type SalesInterest = 'hot' | 'warm' | 'cold' | 'not_reached'
export interface SalesProspect {
  prospectId: string
  company: string
  contactName: string | null
  phone: string
  email: string | null
  brief: string
  region: 'india' | 'global'
  consent: boolean
  doNotCall: boolean
  stage: SalesStage
  lastInterest: SalesInterest | null
  lastCallAt: string | null
  emails: { subject: string; to: string; sentAt: string }[]
  createdAt: string
  updatedAt: string
  calls?: number
}
export interface SalesCallFeedback {
  summary: string
  interest: SalesInterest
  theySaid: string[]
  objections: string[]
  improvements: string[]
  nextStep: string
}
export interface SalesCall {
  callId: string
  prospectId: string
  mode: 'twilio' | 'rehearsal'
  status: 'queued' | 'ringing' | 'in_progress' | 'completed' | 'busy' | 'no_answer' | 'failed' | 'canceled'
  turns: { role: 'agent' | 'prospect'; text: string; at: string }[]
  feedback: SalesCallFeedback | null
  durationS: number | null
  error: string | null
  createdAt: string
  endedAt: string | null
}
export interface SalesStatus {
  callsEnabled: boolean
  publicUrl: boolean
  fromNumber: string | null
  emailEnabled: boolean
}
export interface ProspectInput {
  company: string
  contactName: string | null
  phone: string
  email: string | null
  brief: string
  region: 'india' | 'global'
  consent: boolean
}
export interface PitchSession {
  sessionId: string
  title: string
  scenario: string
  turns: { role: 'me' | 'buyer'; text: string; at: string }[]
  ended: boolean
  score: { score: number; verdict: 'convinced' | 'interested' | 'unconvinced'; summary: string; strengths: string[]; improvements: string[]; betterLines: string[] } | null
  createdAt: string
  updatedAt: string
}
