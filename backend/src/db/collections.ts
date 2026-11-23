import type { ClientSession, Collection, Db, MongoClient, TransactionOptions } from 'mongodb'
import type {
  AnswerSegmentDoc,
  AuditLogDoc,
  AuthCodeDoc,
  BillingLedgerDoc,
  CandidateDoc,
  CreditGrantDoc,
  FollowUpDoc,
  PersonalityReportDoc,
  CodingRoundDoc,
  CodingSubmissionDoc,
  IntegrityEventDoc,
  IntegritySnapshotDoc,
  PitchSessionDoc,
  SalesCallDoc,
  SalesProspectDoc,
  DecisionAttemptDoc,
  EmailDoc,
  EvaluationDoc,
  EventDoc,
  InboxItemDoc,
  InterviewDoc,
  JobDescriptionDoc,
  JobDoc,
  LlmCallDoc,
  PaymentDoc,
  PurchaseDoc,
  ReportDoc,
  ResumeDoc,
  ResumeMatchDoc,
  SideEffectDoc,
  SystemStateDoc,
  TenantDoc,
  UserDoc,
  VerificationCodeDoc,
} from './types.ts'

export interface Collections {
  tenants: Collection<TenantDoc>
  users: Collection<UserDoc>
  candidates: Collection<CandidateDoc>
  jobDescriptions: Collection<JobDescriptionDoc>
  interviews: Collection<InterviewDoc>
  events: Collection<EventDoc>
  segments: Collection<AnswerSegmentDoc>
  evaluations: Collection<EvaluationDoc>
  reports: Collection<ReportDoc>
  inbox: Collection<InboxItemDoc>
  decisionAttempts: Collection<DecisionAttemptDoc>
  billingLedger: Collection<BillingLedgerDoc>
  jobs: Collection<JobDoc>
  sideEffects: Collection<SideEffectDoc>
  emails: Collection<EmailDoc>
  verificationCodes: Collection<VerificationCodeDoc>
  authCodes: Collection<AuthCodeDoc>
  payments: Collection<PaymentDoc>
  purchases: Collection<PurchaseDoc>
  creditGrants: Collection<CreditGrantDoc>
  integrityEvents: Collection<IntegrityEventDoc>
  integritySnapshots: Collection<IntegritySnapshotDoc>
  followUps: Collection<FollowUpDoc>
  personalityReports: Collection<PersonalityReportDoc>
  codingRounds: Collection<CodingRoundDoc>
  codingSubmissions: Collection<CodingSubmissionDoc>
  salesProspects: Collection<SalesProspectDoc>
  salesCalls: Collection<SalesCallDoc>
  pitchSessions: Collection<PitchSessionDoc>
  resumes: Collection<ResumeDoc>
  resumeMatches: Collection<ResumeMatchDoc>
  llmCalls: Collection<LlmCallDoc>
  systemState: Collection<SystemStateDoc>
  auditLogs: Collection<AuditLogDoc>
}

export function getCollections(db: Db): Collections {
  return {
    tenants: db.collection('tenants'),
    users: db.collection('users'),
    candidates: db.collection('candidates'),
    jobDescriptions: db.collection('job_descriptions'),
    interviews: db.collection('interviews'),
    events: db.collection('events'),
    segments: db.collection('answer_segments'),
    evaluations: db.collection('evaluations'),
    reports: db.collection('reports'),
    inbox: db.collection('inbox_items'),
    decisionAttempts: db.collection('decision_attempts'),
    billingLedger: db.collection('billing_ledger'),
    jobs: db.collection('jobs'),
    sideEffects: db.collection('side_effects'),
    emails: db.collection('emails'),
    verificationCodes: db.collection('verification_codes'),
    authCodes: db.collection('auth_codes'),
    payments: db.collection('payments'),
    purchases: db.collection('purchases'),
    creditGrants: db.collection('credit_grants'),
    integrityEvents: db.collection('integrity_events'),
    integritySnapshots: db.collection('integrity_snapshots'),
    followUps: db.collection('follow_ups'),
    personalityReports: db.collection('personality_reports'),
    codingRounds: db.collection('coding_rounds'),
    codingSubmissions: db.collection('coding_submissions'),
    salesProspects: db.collection('sales_prospects'),
    salesCalls: db.collection('sales_calls'),
    pitchSessions: db.collection('pitch_sessions'),
    resumes: db.collection('resumes'),
    resumeMatches: db.collection('resume_matches'),
    llmCalls: db.collection('llm_calls'),
    systemState: db.collection('system_state'),
    auditLogs: db.collection('audit_logs'),
  }
}

const txnOptions: TransactionOptions = {
  readConcern: { level: 'snapshot' },
  writeConcern: { w: 'majority' },
  readPreference: 'primary',
}

/**
 * Run `fn` in a multi-document transaction. The driver retries the whole
 * callback on TransientTransactionError (e.g. a write conflict between two
 * concurrent writers) and retries the commit on UnknownTransactionCommitResult.
 * Requires a replica set (Atlas clusters are replica sets).
 */
export async function withTransaction<T>(client: MongoClient, fn: (session: ClientSession) => Promise<T>): Promise<T> {
  const session = client.startSession()
  try {
    let result: T | undefined
    await session.withTransaction(async (s) => {
      result = await fn(s)
    }, txnOptions)
    return result as T
  } finally {
    await session.endSession()
  }
}

export function isDuplicateKeyError(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: number }).code === 11000
}
