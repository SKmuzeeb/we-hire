import type { CreateIndexesOptions, Document, IndexSpecification } from 'mongodb'

/**
 * Single source of truth for collections, validators and indexes.
 * `db:setup` applies this non-destructively; `db:check` verifies it.
 */

export interface IndexDef {
  name: string
  key: IndexSpecification
  options?: Omit<CreateIndexesOptions, 'name'>
}

export interface CollectionDef {
  name: string
  validator: Document
  indexes: IndexDef[]
}

const str = { bsonType: 'string' }
const id = { bsonType: 'string', pattern: '^[A-Za-z0-9_-]{1,64}$' }
const date = { bsonType: 'date' }
const dateOrNull = { bsonType: ['date', 'null'] }
const strOrNull = { bsonType: ['string', 'null'] }
const int = { bsonType: ['int', 'long'] }

function schema(required: string[], properties: Record<string, Document>): Document {
  return { $jsonSchema: { bsonType: 'object', required, properties } }
}

const unique = { unique: true }

export const collections: CollectionDef[] = [
  {
    name: 'tenants',
    validator: schema(['tenantId', 'name', 'status', 'createdAt', 'updatedAt'], {
      tenantId: id,
      name: str,
      status: { enum: ['active', 'suspended'] },
      createdAt: date,
      updatedAt: date,
    }),
    indexes: [{ name: 'uniq_tenantId', key: { tenantId: 1 }, options: unique }],
  },
  {
    name: 'users',
    validator: schema(['userId', 'tenantId', 'email', 'emailNormalized', 'displayName', 'role', 'status', 'createdAt', 'updatedAt'], {
      userId: id,
      tenantId: id,
      email: str,
      emailNormalized: str,
      displayName: str,
      role: { enum: ['admin', 'recruiter', 'reviewer'] },
      status: { enum: ['active', 'disabled'] },
      createdAt: date,
      updatedAt: date,
    }),
    indexes: [
      // userId is globally unique: auth looks users up by id, then checks the tenant.
      { name: 'uniq_userId', key: { userId: 1 }, options: unique },
      { name: 'uniq_tenant_email', key: { tenantId: 1, emailNormalized: 1 }, options: unique },
    ],
  },
  {
    name: 'candidates',
    validator: schema(['candidateId', 'tenantId', 'name', 'email', 'emailNormalized', 'createdAt', 'updatedAt'], {
      candidateId: id,
      tenantId: id,
      name: str,
      email: str,
      emailNormalized: str,
      createdAt: date,
      updatedAt: date,
    }),
    indexes: [
      { name: 'uniq_tenant_candidate', key: { tenantId: 1, candidateId: 1 }, options: unique },
      { name: 'uniq_tenant_email', key: { tenantId: 1, emailNormalized: 1 }, options: unique },
    ],
  },
  {
    name: 'job_descriptions',
    validator: schema(['jobDescriptionId', 'tenantId', 'title', 'description', 'requiredSkills', 'seniority', 'createdAt', 'updatedAt'], {
      jobDescriptionId: id,
      tenantId: id,
      title: str,
      description: str,
      requiredSkills: { bsonType: 'array', items: str, maxItems: 30 },
      seniority: { enum: ['junior', 'mid', 'senior', 'staff'] },
      createdAt: date,
      updatedAt: date,
    }),
    indexes: [
      { name: 'uniq_tenant_jd', key: { tenantId: 1, jobDescriptionId: 1 }, options: unique },
      { name: 'tenant_createdAt', key: { tenantId: 1, createdAt: -1 } },
    ],
  },
  {
    name: 'interview_templates',
    validator: schema(['templateId', 'tenantId', 'name', 'configuration', 'promptVersion', 'createdAt', 'updatedAt'], {
      templateId: id,
      tenantId: id,
      name: str,
      configuration: { bsonType: 'object' },
      promptVersion: str,
      createdAt: date,
      updatedAt: date,
    }),
    indexes: [{ name: 'uniq_tenant_template', key: { tenantId: 1, templateId: 1 }, options: unique }],
  },
  {
    name: 'interviews',
    validator: schema(
      ['interviewId', 'tenantId', 'candidateId', 'jobDescriptionId', 'status', 'currentStage', 'interviewPlan', 'promptVersion', 'stateVersion', 'createdAt', 'updatedAt'],
      {
        interviewId: id,
        tenantId: id,
        candidateId: id,
        jobDescriptionId: id,
        status: { enum: ['scheduled', 'in_progress', 'interrupted', 'completed', 'platform_failed', 'withdrawn', 'decided'] },
        currentStage: { enum: ['not_started', 'awaiting_question', 'awaiting_answer', 'finished'] },
        currentQuestionId: strOrNull,
        questionCount: int,
        answerCount: int,
        interviewPlan: { bsonType: 'object', required: ['competencies', 'maxQuestions'] },
        promptVersion: str,
        stateVersion: int,
        startedAt: dateOrNull,
        completedAt: dateOrNull,
        createdAt: date,
        updatedAt: date,
      },
    ),
    indexes: [
      { name: 'uniq_tenant_interview', key: { tenantId: 1, interviewId: 1 }, options: unique },
      { name: 'tenant_status_updatedAt', key: { tenantId: 1, status: 1, updatedAt: -1 } },
      { name: 'tenant_candidate', key: { tenantId: 1, candidateId: 1 } },
    ],
  },
  {
    name: 'interview_questions',
    validator: schema(['questionId', 'tenantId', 'interviewId', 'sequenceNumber', 'competency', 'questionText', 'generationStatus', 'promptVersion', 'createdAt'], {
      questionId: id,
      tenantId: id,
      interviewId: id,
      sequenceNumber: { bsonType: ['int', 'long'], minimum: 1 },
      competency: str,
      questionText: str,
      questionPurpose: str,
      generationStatus: { enum: ['generated', 'fallback_template'] },
      promptVersion: str,
      createdAt: date,
    }),
    indexes: [
      { name: 'uniq_tenant_question', key: { tenantId: 1, questionId: 1 }, options: unique },
      // Guarantees a retried "generate next question" can never create two questions at one position.
      { name: 'uniq_tenant_interview_seq', key: { tenantId: 1, interviewId: 1, sequenceNumber: 1 }, options: unique },
    ],
  },
  {
    name: 'answers',
    validator: schema(
      ['answerId', 'tenantId', 'interviewId', 'questionId', 'sequenceNumber', 'transcript', 'contentHash', 'answerStatus', 'processingStatus', 'idempotencyKey', 'receivedAt', 'persistedAt', 'createdAt', 'updatedAt'],
      {
        answerId: id,
        tenantId: id,
        interviewId: id,
        questionId: id,
        sequenceNumber: { bsonType: ['int', 'long'], minimum: 1 },
        transcript: { bsonType: 'string', maxLength: 20000 },
        contentHash: str,
        answerStatus: { enum: ['persisted'] },
        processingStatus: { enum: ['pending', 'processing', 'evaluated', 'non_answer', 'needs_human_review', 'failed'] },
        idempotencyKey: { bsonType: 'string', maxLength: 200 },
        receivedAt: date,
        persistedAt: date,
        createdAt: date,
        updatedAt: date,
      },
    ),
    indexes: [
      { name: 'uniq_tenant_answer', key: { tenantId: 1, answerId: 1 }, options: unique },
      { name: 'uniq_tenant_idempotencyKey', key: { tenantId: 1, idempotencyKey: 1 }, options: unique },
      // One answer per question: a retry under a different key cannot create a second answer.
      { name: 'uniq_tenant_interview_question', key: { tenantId: 1, interviewId: 1, questionId: 1 }, options: unique },
      { name: 'tenant_interview_seq', key: { tenantId: 1, interviewId: 1, sequenceNumber: 1 } },
    ],
  },
  {
    name: 'evaluations',
    validator: schema(
      ['evaluationId', 'tenantId', 'interviewId', 'questionId', 'answerId', 'competency', 'classification', 'maxScore', 'evidenceIds', 'rubricVersion', 'promptVersion', 'modelId', 'status', 'createdAt'],
      {
        evaluationId: id,
        tenantId: id,
        interviewId: id,
        questionId: id,
        answerId: id,
        competency: str,
        classification: { enum: ['answered', 'partial', 'off_topic', 'dont_know', 'silence', 'filler', 'unintelligible'] },
        score: { bsonType: ['int', 'long', 'null'], minimum: 0, maximum: 4 },
        maxScore: int,
        confidence: { bsonType: ['double', 'int', 'null'], minimum: 0, maximum: 1 },
        evidenceIds: { bsonType: 'array', items: str },
        integrityFlags: { bsonType: 'array', items: { enum: ['prompt_injection'] } },
        rubricVersion: str,
        promptVersion: str,
        modelId: str,
        status: { enum: ['completed', 'non_answer', 'needs_human_review'] },
        createdAt: date,
      },
    ),
    indexes: [
      { name: 'uniq_tenant_evaluation', key: { tenantId: 1, evaluationId: 1 }, options: unique },
      // At most one evaluation per answer per rubric+prompt version → re-delivery cannot double-score.
      { name: 'uniq_tenant_answer_versions', key: { tenantId: 1, answerId: 1, rubricVersion: 1, promptVersion: 1 }, options: unique },
      { name: 'tenant_interview', key: { tenantId: 1, interviewId: 1 } },
    ],
  },
  {
    name: 'evidence',
    validator: schema(['evidenceId', 'tenantId', 'interviewId', 'answerId', 'evaluationId', 'evidenceText', 'evidenceType', 'createdAt'], {
      evidenceId: id,
      tenantId: id,
      interviewId: id,
      answerId: id,
      evaluationId: id,
      evidenceText: { bsonType: 'string', maxLength: 2000 },
      evidenceType: { enum: ['supporting', 'gap', 'non_answer', 'integrity'] },
      createdAt: date,
    }),
    indexes: [
      { name: 'uniq_tenant_evidence', key: { tenantId: 1, evidenceId: 1 }, options: unique },
      { name: 'tenant_evaluation', key: { tenantId: 1, evaluationId: 1 } },
    ],
  },
  {
    name: 'review_inbox',
    validator: schema(['reviewItemId', 'tenantId', 'interviewId', 'status', 'createdAt', 'updatedAt'], {
      reviewItemId: id,
      tenantId: id,
      interviewId: id,
      status: { enum: ['pending', 'decided'] },
      assignedReviewerId: strOrNull,
      decision: { enum: ['advance', 'hold', 'reject', null] },
      decisionReason: strOrNull,
      createdAt: date,
      updatedAt: date,
    }),
    indexes: [
      { name: 'uniq_tenant_reviewItem', key: { tenantId: 1, reviewItemId: 1 }, options: unique },
      // One review item per interview, so a re-processed completion cannot create a second.
      { name: 'uniq_tenant_interview', key: { tenantId: 1, interviewId: 1 }, options: unique },
      { name: 'tenant_status_createdAt', key: { tenantId: 1, status: 1, createdAt: -1 } },
    ],
  },
  {
    name: 'decision_attempts',
    validator: schema(['decisionAttemptId', 'tenantId', 'interviewId', 'reviewItemId', 'idempotencyKey', 'requestHash', 'requestedDecision', 'status', 'result', 'createdAt', 'completedAt'], {
      decisionAttemptId: id,
      tenantId: id,
      interviewId: id,
      reviewItemId: id,
      idempotencyKey: { bsonType: 'string', maxLength: 200 },
      requestHash: str,
      requestedDecision: { enum: ['advance', 'hold', 'reject'] },
      status: { enum: ['applied', 'conflict'] },
      result: { bsonType: 'object' },
      createdAt: date,
      completedAt: date,
    }),
    indexes: [
      { name: 'uniq_tenant_decisionAttempt', key: { tenantId: 1, decisionAttemptId: 1 }, options: unique },
      { name: 'uniq_tenant_idempotencyKey', key: { tenantId: 1, idempotencyKey: 1 }, options: unique },
      { name: 'tenant_reviewItem_createdAt', key: { tenantId: 1, reviewItemId: 1, createdAt: -1 } },
    ],
  },
  {
    name: 'billing_ledger',
    validator: schema(['ledgerEntryId', 'tenantId', 'interviewId', 'idempotencyKey', 'entryType', 'amount', 'currency', 'status', 'createdAt'], {
      ledgerEntryId: id,
      tenantId: id,
      interviewId: id,
      idempotencyKey: str,
      entryType: { enum: ['interview_charge'] },
      amount: { bsonType: ['int', 'long'], minimum: 0 },
      currency: { bsonType: 'string', minLength: 3, maxLength: 3 },
      status: { enum: ['recorded'] },
      createdAt: date,
    }),
    indexes: [
      { name: 'uniq_tenant_ledgerEntry', key: { tenantId: 1, ledgerEntryId: 1 }, options: unique },
      { name: 'uniq_tenant_idempotencyKey', key: { tenantId: 1, idempotencyKey: 1 }, options: unique },
      // The billing rule itself: one logical charge per interview, enforced by the database.
      { name: 'uniq_tenant_interview_entryType', key: { tenantId: 1, interviewId: 1, entryType: 1 }, options: unique },
    ],
  },
  {
    name: 'processed_messages',
    validator: schema(['messageId', 'tenantId', 'messageType', 'status', 'processedAt', 'createdAt'], {
      messageId: str,
      tenantId: id,
      messageType: str,
      status: { enum: ['processed'] },
      processedAt: date,
      createdAt: date,
    }),
    indexes: [{ name: 'uniq_tenant_message', key: { tenantId: 1, messageId: 1 }, options: unique }],
  },
  {
    name: 'outbox',
    validator: schema(['eventId', 'tenantId', 'aggregateType', 'aggregateId', 'eventType', 'payload', 'status', 'attempts', 'createdAt'], {
      eventId: str,
      tenantId: id,
      aggregateType: { enum: ['answer', 'interview'] },
      aggregateId: id,
      eventType: { enum: ['answer.persisted', 'interview.completed'] },
      payload: { bsonType: 'object' },
      status: { enum: ['pending', 'processing', 'done', 'failed'] },
      attempts: int,
      lockedUntil: dateOrNull,
      createdAt: date,
      processedAt: dateOrNull,
    }),
    indexes: [
      // eventId is a random UUID, globally unique; the system worker reads across tenants.
      { name: 'uniq_eventId', key: { eventId: 1 }, options: unique },
      { name: 'status_lockedUntil_createdAt', key: { status: 1, lockedUntil: 1, createdAt: 1 } },
      { name: 'tenant_aggregate_createdAt', key: { tenantId: 1, aggregateId: 1, createdAt: 1 } },
    ],
  },
  {
    name: 'audit_logs',
    validator: schema(['auditLogId', 'tenantId', 'actorId', 'action', 'resourceType', 'resourceId', 'correlationId', 'createdAt'], {
      auditLogId: id,
      tenantId: id,
      actorId: str,
      action: str,
      resourceType: str,
      resourceId: str,
      interviewId: strOrNull,
      correlationId: str,
      metadata: { bsonType: 'object' },
      createdAt: date,
    }),
    indexes: [
      { name: 'uniq_tenant_auditLog', key: { tenantId: 1, auditLogId: 1 }, options: unique },
      { name: 'tenant_interview_createdAt', key: { tenantId: 1, interviewId: 1, createdAt: -1 } },
      { name: 'tenant_resource_createdAt', key: { tenantId: 1, resourceType: 1, resourceId: 1, createdAt: -1 } },
    ],
  },
]

export const collectionNames = collections.map((c) => c.name)
