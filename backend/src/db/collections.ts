import type { ClientSession, Collection, Db, MongoClient, TransactionOptions } from 'mongodb'
import type {
  AnswerDoc,
  AuditLogDoc,
  BillingLedgerDoc,
  CandidateDoc,
  DecisionAttemptDoc,
  EvaluationDoc,
  EvidenceDoc,
  InterviewDoc,
  InterviewTemplateDoc,
  JobDescriptionDoc,
  OutboxDoc,
  ProcessedMessageDoc,
  QuestionDoc,
  ReviewItemDoc,
  TenantDoc,
  UserDoc,
} from './types.ts'

export interface Collections {
  tenants: Collection<TenantDoc>
  users: Collection<UserDoc>
  candidates: Collection<CandidateDoc>
  jobDescriptions: Collection<JobDescriptionDoc>
  interviewTemplates: Collection<InterviewTemplateDoc>
  interviews: Collection<InterviewDoc>
  questions: Collection<QuestionDoc>
  answers: Collection<AnswerDoc>
  evaluations: Collection<EvaluationDoc>
  evidence: Collection<EvidenceDoc>
  reviewInbox: Collection<ReviewItemDoc>
  decisionAttempts: Collection<DecisionAttemptDoc>
  billingLedger: Collection<BillingLedgerDoc>
  processedMessages: Collection<ProcessedMessageDoc>
  outbox: Collection<OutboxDoc>
  auditLogs: Collection<AuditLogDoc>
}

export function getCollections(db: Db): Collections {
  return {
    tenants: db.collection('tenants'),
    users: db.collection('users'),
    candidates: db.collection('candidates'),
    jobDescriptions: db.collection('job_descriptions'),
    interviewTemplates: db.collection('interview_templates'),
    interviews: db.collection('interviews'),
    questions: db.collection('interview_questions'),
    answers: db.collection('answers'),
    evaluations: db.collection('evaluations'),
    evidence: db.collection('evidence'),
    reviewInbox: db.collection('review_inbox'),
    decisionAttempts: db.collection('decision_attempts'),
    billingLedger: db.collection('billing_ledger'),
    processedMessages: db.collection('processed_messages'),
    outbox: db.collection('outbox'),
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
 * concurrent reviewers) and retries the commit on UnknownTransactionCommitResult.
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
