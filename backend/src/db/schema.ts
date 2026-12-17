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
const id = { bsonType: 'string', pattern: '^[A-Za-z0-9_:-]{1,128}$' }
const date = { bsonType: 'date' }
const num = { bsonType: ['int', 'long', 'double'] }
const unique = { unique: true }

function schema(required: string[], properties: Record<string, Document>): Document {
  return { $jsonSchema: { bsonType: 'object', required, properties } }
}

export const collections: CollectionDef[] = [
  {
    name: 'tenants',
    validator: schema(['tenantId', 'name', 'status', 'createdAt'], {
      tenantId: id,
      name: str,
      status: { enum: ['active', 'suspended'] },
      createdAt: date,
      customPlan: {
        bsonType: ['object', 'null'],
        properties: {
          interviews: { bsonType: ['int', 'long'], minimum: 1, maximum: 10_000 },
          amount: { bsonType: ['int', 'long'], minimum: 1, maximum: 10_000_000 },
          includeCodingRound: { bsonType: 'bool' },
          codingQuestionLimit: { bsonType: ['int', 'long', 'null'], minimum: 1, maximum: 3 },
          questionLimit: { bsonType: ['int', 'long', 'null'], minimum: 1, maximum: 30 },
          updatedAt: date,
          updatedBy: id,
        },
      },
    }),
    indexes: [{ name: 'uniq_tenantId', key: { tenantId: 1 }, options: unique }],
  },
  {
    name: 'users',
    validator: schema(['userId', 'tenantId', 'email', 'emailNormalized', 'displayName', 'role', 'status'], {
      userId: id,
      tenantId: id,
      emailNormalized: str,
      role: { enum: ['admin', 'recruiter', 'reviewer', 'platform_admin'] },
      status: { enum: ['active', 'disabled'] },
    }),
    indexes: [
      { name: 'uniq_userId', key: { userId: 1 }, options: unique },
      { name: 'uniq_tenant_email', key: { tenantId: 1, emailNormalized: 1 }, options: unique },
      // Sign-in is by email alone, so one email is one account across all companies.
      { name: 'uniq_email', key: { emailNormalized: 1 }, options: unique },
      // One HIRENZO account per Google account.
      { name: 'uniq_googleSub', key: { googleSub: 1 }, options: { unique: true, partialFilterExpression: { googleSub: { $type: 'string' } } } },
    ],
  },
  {
    name: 'auth_codes',
    validator: schema(['codeId', 'userId', 'purpose', 'codeHash', 'attempts', 'expiresAt', 'createdAt'], {
      codeId: id,
      userId: id,
      purpose: { enum: ['verify_email', 'set_password'] },
      codeHash: str,
      attempts: { bsonType: ['int', 'long'], minimum: 0 },
    }),
    indexes: [
      { name: 'uniq_codeId', key: { codeId: 1 }, options: unique },
      { name: 'user_purpose_createdAt', key: { userId: 1, purpose: 1, createdAt: -1 } },
      // Invite codes live 3 days at most; MongoDB deletes every code a week after it was made.
      { name: 'ttl_createdAt', key: { createdAt: 1 }, options: { expireAfterSeconds: 7 * 86_400 } },
    ],
  },
  {
    name: 'candidates',
    validator: schema(['candidateId', 'tenantId', 'name', 'emailNormalized', 'doNotContact'], { candidateId: id, tenantId: id, doNotContact: { bsonType: 'bool' } }),
    indexes: [
      { name: 'uniq_tenant_candidate', key: { tenantId: 1, candidateId: 1 }, options: unique },
      { name: 'uniq_tenant_email', key: { tenantId: 1, emailNormalized: 1 }, options: unique },
    ],
  },
  {
    name: 'job_descriptions',
    validator: schema(['jobDescriptionId', 'tenantId', 'title', 'description', 'requiredSkills', 'seniority'], {
      jobDescriptionId: id,
      tenantId: id,
      requiredSkills: { bsonType: 'array', items: str, minItems: 1, maxItems: 30 },
      seniority: { enum: ['junior', 'mid', 'senior', 'staff'] },
    }),
    indexes: [
      { name: 'uniq_tenant_jd', key: { tenantId: 1, jobDescriptionId: 1 }, options: unique },
      { name: 'tenant_createdAt', key: { tenantId: 1, createdAt: -1 } },
    ],
  },
  {
    name: 'interviews',
    validator: schema(['interviewId', 'tenantId', 'candidateId', 'channel', 'timezone', 'deadlineAt', 'status', 'questions', 'progress', 'lastAppliedSeq', 'stateVersion'], {
      interviewId: id,
      tenantId: id,
      // 'phone' is legacy only (the channel was removed); kept so older documents stay valid on update.
      channel: { enum: ['voice', 'avatar', 'phone'] },
      status: { enum: ['scheduled', 'in_progress', 'paused', 'interrupted', 'completed', 'withdrawn', 'expired', 'platform_failed', 'decided'] },
      // 8–10 configured questions per the brief (bounded embedded array).
      questions: { bsonType: 'array', minItems: 1, maxItems: 10 },
      progress: { bsonType: 'array', maxItems: 10 },
      lastAppliedSeq: num,
      stateVersion: num,
      decision: { enum: ['advance', 'reject', 'hold', 'extend', null] },
    }),
    indexes: [
      { name: 'uniq_tenant_interview', key: { tenantId: 1, interviewId: 1 }, options: unique },
      { name: 'tenant_status_updatedAt', key: { tenantId: 1, status: 1, updatedAt: -1 } },
      { name: 'tenant_createdAt', key: { tenantId: 1, createdAt: -1 } },
      // Outage detection reads recent platform-caused interruptions across tenants.
      { name: 'cause_interruptedAt', key: { interruptionCause: 1, interruptedAt: -1 } },
      // Presence sweep: live interviews whose last heartbeat is too old (browser silently gone).
      { name: 'status_lastSeenAt', key: { status: 1, lastSeenAt: 1 } },
    ],
  },
  {
    name: 'events',
    validator: schema(['tenantId', 'eventId', 'interviewId', 'type', 'seq', 'occurredAt', 'receivedAt', 'source', 'applyStatus'], {
      tenantId: id,
      eventId: id,
      interviewId: id,
      seq: { bsonType: ['int', 'long'], minimum: 1 },
      occurredAt: date,
      receivedAt: date,
      applyStatus: { enum: ['pending', 'applied', 'buffered', 'late_ignored', 'rejected'] },
    }),
    indexes: [
      // Event dedupe: a duplicate webhook is a no-op.
      { name: 'uniq_tenant_event', key: { tenantId: 1, eventId: 1 }, options: unique },
      { name: 'tenant_interview_seq', key: { tenantId: 1, interviewId: 1, seq: 1 } },
      { name: 'tenant_status_receivedAt', key: { tenantId: 1, applyStatus: 1, receivedAt: -1 } },
    ],
  },
  {
    name: 'answer_segments',
    validator: schema(['segmentId', 'tenantId', 'interviewId', 'questionId', 'seq', 'transcript', 'contentHash', 'sourceEventId', 'capturedAt', 'persistedAt'], {
      segmentId: id,
      tenantId: id,
      interviewId: id,
      transcript: { bsonType: 'string', maxLength: 20000 },
      excludedReason: { enum: ['late_after_finalisation', 'unconfigured_question', 'not_in_session', null] },
    }),
    indexes: [
      { name: 'uniq_tenant_segment', key: { tenantId: 1, segmentId: 1 }, options: unique },
      // One segment per source event: duplicates can never create a second copy.
      { name: 'uniq_tenant_sourceEvent', key: { tenantId: 1, sourceEventId: 1 }, options: unique },
      { name: 'tenant_interview_question_seq', key: { tenantId: 1, interviewId: 1, questionId: 1, seq: 1 } },
    ],
  },
  {
    name: 'evaluations',
    validator: schema(['evaluationId', 'tenantId', 'interviewId', 'questionId', 'label', 'maxScore', 'evidence', 'cacheKey', 'rubricVersion', 'promptVersion', 'modelId', 'status'], {
      evaluationId: id,
      tenantId: id,
      label: { enum: ['answered', 'partial', 'off_topic', 'dont_know', 'filler', 'silence', 'unintelligible', 'no_real_answer', 'not_asked', 'needs_human_review'] },
      // 0–5 since scoring@3 (older reports hold 0–4 with maxScore 4).
      score: { bsonType: ['int', 'long', 'null'], minimum: 0, maximum: 5 },
      evidence: { bsonType: 'array', maxItems: 8 },
      status: { enum: ['scored', 'non_answer', 'excluded', 'needs_human_review'] },
    }),
    indexes: [
      { name: 'uniq_tenant_evaluation', key: { tenantId: 1, evaluationId: 1 }, options: unique },
      // One evaluation per question per rubric/prompt/model: re-scoring reads, never duplicates.
      { name: 'uniq_tenant_interview_question_versions', key: { tenantId: 1, interviewId: 1, questionId: 1, rubricVersion: 1, promptVersion: 1, modelId: 1 }, options: unique },
      // Repeatability cache lookup.
      { name: 'tenant_cacheKey', key: { tenantId: 1, cacheKey: 1 } },
    ],
  },
  {
    name: 'reports',
    validator: schema(['tenantId', 'interviewId', 'competencyScores', 'band', 'coverage', 'reportHash', 'decisionStatus'], {
      tenantId: id,
      interviewId: id,
      band: { enum: ['strong', 'consider', 'weak', 'insufficient_evidence'] },
      decisionStatus: { enum: ['pending_human_review'] },
    }),
    indexes: [
      { name: 'uniq_tenant_interview', key: { tenantId: 1, interviewId: 1 }, options: unique },
      { name: 'tenant_createdAt', key: { tenantId: 1, createdAt: -1 } },
    ],
  },
  {
    name: 'inbox_items',
    validator: schema(['itemId', 'tenantId', 'interviewId', 'kind', 'deadlineAt', 'status', 'allowedDecisions'], {
      itemId: id,
      tenantId: id,
      // 'contact_exhausted' is legacy only (phone channel removed).
      kind: { enum: ['report_review', 'withdrawal', 'expiry', 'continuation_limit', 'contact_exhausted'] },
      status: { enum: ['pending', 'resolved'] },
      decision: { enum: ['advance', 'reject', 'hold', 'extend', null] },
    }),
    indexes: [
      { name: 'uniq_tenant_item', key: { tenantId: 1, itemId: 1 }, options: unique },
      // At most one item of each kind per interview: retries/restarts can't duplicate it.
      { name: 'uniq_tenant_interview_kind', key: { tenantId: 1, interviewId: 1, kind: 1 }, options: unique },
      { name: 'tenant_status_createdAt', key: { tenantId: 1, status: 1, createdAt: -1 } },
    ],
  },
  {
    name: 'decision_attempts',
    validator: schema(['attemptId', 'tenantId', 'itemId', 'idempotencyKey', 'requestHash', 'status', 'result'], { attemptId: id, tenantId: id, status: { enum: ['applied', 'conflict'] } }),
    indexes: [
      { name: 'uniq_tenant_attempt', key: { tenantId: 1, attemptId: 1 }, options: unique },
      { name: 'uniq_tenant_idempotencyKey', key: { tenantId: 1, idempotencyKey: 1 }, options: unique },
      { name: 'tenant_item_createdAt', key: { tenantId: 1, itemId: 1, createdAt: -1 } },
    ],
  },
  {
    name: 'billing_ledger',
    validator: schema(['ledgerEntryId', 'tenantId', 'interviewId', 'idempotencyKey', 'entryType', 'amount', 'currency', 'status'], {
      tenantId: id,
      entryType: { enum: ['interview_charge'] },
      amount: { bsonType: ['int', 'long', 'double'], minimum: 0 },
    }),
    indexes: [
      { name: 'uniq_tenant_ledgerEntry', key: { tenantId: 1, ledgerEntryId: 1 }, options: unique },
      { name: 'uniq_tenant_idempotencyKey', key: { tenantId: 1, idempotencyKey: 1 }, options: unique },
      // The billing rule itself: one charge per interview, enforced by the database.
      { name: 'uniq_tenant_interview_entryType', key: { tenantId: 1, interviewId: 1, entryType: 1 }, options: unique },
    ],
  },
  {
    name: 'jobs',
    validator: schema(['jobId', 'tenantId', 'kind', 'status', 'attempts', 'runAt'], {
      jobId: str,
      status: { enum: ['pending', 'processing', 'done', 'failed'] },
      // 'contact_call' is legacy only (phone channel removed).
      kind: { enum: ['send_email', 'apply_events', 'pause_timeout', 'expiry', 'evaluate', 'inbox_reminder', 'resume', 'outage_check', 'contact_call'] },
    }),
    indexes: [
      // Deterministic effect key: the same job can never be enqueued twice.
      { name: 'uniq_jobId', key: { jobId: 1 }, options: unique },
      { name: 'status_runAt', key: { status: 1, runAt: 1 } },
      // Workers claim only their own lane (live = null, Simulation Lab = sim:<runId>).
      { name: 'lane_status_runAt', key: { lane: 1, status: 1, runAt: 1 } },
      { name: 'tenant_interview', key: { tenantId: 1, interviewId: 1 } },
    ],
  },
  {
    name: 'side_effects',
    validator: schema(['effectKey', 'tenantId', 'kind', 'createdAt'], { effectKey: str }),
    indexes: [
      { name: 'uniq_effectKey', key: { effectKey: 1 }, options: unique },
      { name: 'tenant_interview', key: { tenantId: 1, interviewId: 1 } },
    ],
  },
  {
    name: 'emails',
    validator: schema(['emailId', 'tenantId', 'interviewId', 'kind', 'to', 'status', 'attempts', 'createdAt'], {
      emailId: str,
      tenantId: id,
      interviewId: id,
      kind: { enum: ['candidate_invite'] },
      status: { enum: ['queued', 'sent', 'logged', 'failed', 'skipped'] },
    }),
    indexes: [
      // emailId = invite:<interviewId>:<n> — a retried request or job can never create a second copy.
      { name: 'uniq_emailId', key: { emailId: 1 }, options: unique },
      { name: 'tenant_interview_createdAt', key: { tenantId: 1, interviewId: 1, createdAt: -1 } },
    ],
  },
  {
    name: 'payments',
    validator: schema(['paymentId', 'tenantId', 'amount', 'currency', 'reference', 'receivedAt', 'recordedBy', 'createdAt'], {
      paymentId: str,
      tenantId: id,
      amount: { bsonType: ['double', 'int', 'long', 'decimal'], minimum: 0 },
      currency: str,
    }),
    indexes: [
      // paymentId = pay:<tenantId>:<Idempotency-Key> — a retried "record payment" is stored once.
      { name: 'uniq_paymentId', key: { paymentId: 1 }, options: unique },
      { name: 'tenant_receivedAt', key: { tenantId: 1, receivedAt: -1 } },
    ],
  },
  {
    name: 'purchases',
    validator: schema(['purchaseId', 'tenantId', 'planId', 'interviews', 'amount', 'currency', 'reference', 'status', 'createdBy', 'createdAt'], {
      purchaseId: id,
      tenantId: id,
      interviews: { bsonType: ['int', 'long'], minimum: 1 },
      amount: { bsonType: ['int', 'long', 'double'], minimum: 1 },
      currency: { enum: ['INR'] },
      status: { enum: ['awaiting_payment', 'submitted', 'approved', 'rejected'] },
    }),
    indexes: [
      { name: 'uniq_purchaseId', key: { purchaseId: 1 }, options: unique },
      // A UPI transaction number can be used for one purchase only.
      { name: 'uniq_utr', key: { utr: 1 }, options: { unique: true, partialFilterExpression: { utr: { $type: 'string' } } } },
      { name: 'tenant_createdAt', key: { tenantId: 1, createdAt: -1 } },
      { name: 'status_submittedAt', key: { status: 1, submittedAt: -1 } },
      { name: 'uniq_gatewayOrderId', key: { gatewayOrderId: 1 }, options: { unique: true, partialFilterExpression: { gatewayOrderId: { $type: 'string' } } } },
      { name: 'uniq_gatewayPaymentId', key: { gatewayPaymentId: 1 }, options: { unique: true, partialFilterExpression: { gatewayPaymentId: { $type: 'string' } } } },
    ],
  },
  {
    name: 'sales_prospects',
    validator: schema(['prospectId', 'tenantId', 'company', 'phone', 'brief', 'region', 'consent', 'stage', 'createdAt'], {
      prospectId: id,
      tenantId: id,
      company: str,
      phone: { bsonType: 'string', pattern: '^\\+[1-9][0-9]{7,14}$' },
      brief: str,
      region: { enum: ['india', 'global'] },
      consent: { bsonType: 'bool' },
      stage: { enum: ['new', 'contacted', 'interested', 'proposal_sent', 'won', 'lost'] },
      createdAt: date,
    }),
    indexes: [
      { name: 'uniq_tenant_prospect', key: { tenantId: 1, prospectId: 1 }, options: unique },
      { name: 'tenant_updatedAt', key: { tenantId: 1, updatedAt: -1 } },
    ],
  },
  {
    name: 'sales_calls',
    validator: schema(['callId', 'tenantId', 'prospectId', 'mode', 'status', 'turns', 'createdAt'], {
      callId: id,
      tenantId: id,
      prospectId: id,
      mode: { enum: ['twilio', 'rehearsal'] },
      status: { enum: ['queued', 'ringing', 'in_progress', 'completed', 'busy', 'no_answer', 'failed', 'canceled'] },
      turns: { bsonType: 'array' },
      createdAt: date,
    }),
    indexes: [
      { name: 'uniq_callId', key: { callId: 1 }, options: unique },
      { name: 'tenant_prospect_createdAt', key: { tenantId: 1, prospectId: 1, createdAt: -1 } },
    ],
  },
  {
    name: 'pitch_sessions',
    validator: schema(['sessionId', 'tenantId', 'title', 'scenario', 'turns', 'createdAt'], { sessionId: id, tenantId: id, title: str, scenario: str, turns: { bsonType: 'array' }, createdAt: date }),
    indexes: [
      { name: 'uniq_tenant_session', key: { tenantId: 1, sessionId: 1 }, options: unique },
      { name: 'tenant_updatedAt', key: { tenantId: 1, updatedAt: -1 } },
    ],
  },
  {
    name: 'integrity_events',
    validator: schema(['integrityId', 'tenantId', 'interviewId', 'kind', 'occurredAt', 'receivedAt'], {
      integrityId: id,
      tenantId: id,
      interviewId: id,
      kind: { enum: ['tab_hidden', 'window_blur', 'fullscreen_exited', 'answer_pasted', 'device_lost', 'permission_revoked', 'phone_detected', 'multiple_people', 'candidate_absent'] },
      occurredAt: date,
      receivedAt: date,
    }),
    indexes: [
      { name: 'uniq_tenant_integrity', key: { tenantId: 1, integrityId: 1 }, options: unique },
      { name: 'tenant_interview_occurredAt', key: { tenantId: 1, interviewId: 1, occurredAt: 1 } },
    ],
  },
  {
    name: 'integrity_snapshots',
    validator: schema(['snapshotId', 'tenantId', 'interviewId', 'contentType', 'data', 'createdAt'], { snapshotId: id, tenantId: id, interviewId: id, contentType: str, data: { bsonType: 'binData' }, createdAt: date }),
    indexes: [{ name: 'uniq_tenant_snapshot', key: { tenantId: 1, snapshotId: 1 }, options: unique }],
  },
  {
    name: 'follow_ups',
    validator: schema(['followUpId', 'tenantId', 'interviewId', 'questionId', 'assessment', 'createdAt'], {
      followUpId: str,
      tenantId: id,
      interviewId: id,
      questionId: id,
      assessment: { enum: ['complete', 'partial', 'wrong', 'off_topic', 'non_answer'] },
      createdAt: date,
    }),
    indexes: [
      { name: 'uniq_tenant_followUp', key: { tenantId: 1, followUpId: 1 }, options: unique },
      { name: 'tenant_interview', key: { tenantId: 1, interviewId: 1 } },
    ],
  },
  {
    name: 'personality_reports',
    validator: schema(['tenantId', 'interviewId', 'traits', 'honesty', 'createdAt'], { tenantId: id, interviewId: id, traits: { bsonType: 'array' }, honesty: { bsonType: 'object' }, createdAt: date }),
    indexes: [{ name: 'uniq_tenant_interview', key: { tenantId: 1, interviewId: 1 }, options: unique }],
  },
  {
    name: 'coding_rounds',
    validator: schema(['tenantId', 'interviewId', 'questionCount', 'visibleTests', 'status', 'questions', 'createdAt'], {
      tenantId: id,
      interviewId: id,
      questionCount: { bsonType: ['int', 'long'], minimum: 1, maximum: 3 },
      visibleTests: { bsonType: ['int', 'long'], minimum: 1, maximum: 3 },
      status: { enum: ['pending', 'generating', 'ready', 'in_progress', 'completed', 'failed'] },
      questions: { bsonType: 'array' },
      createdAt: date,
    }),
    indexes: [
      { name: 'uniq_tenant_interview', key: { tenantId: 1, interviewId: 1 }, options: unique },
      { name: 'tenant_job', key: { tenantId: 1, jobDescriptionId: 1, createdAt: -1 } },
    ],
  },
  {
    name: 'coding_submissions',
    validator: schema(['submissionId', 'tenantId', 'interviewId', 'questionId', 'kind', 'language', 'code', 'passed', 'total', 'status', 'createdAt'], {
      submissionId: id,
      tenantId: id,
      interviewId: id,
      questionId: id,
      kind: { enum: ['run', 'submit'] },
      language: { enum: ['c', 'cpp', 'python', 'java', 'javascript'] },
      code: str,
      passed: num,
      total: num,
      createdAt: date,
    }),
    indexes: [
      { name: 'uniq_submissionId', key: { submissionId: 1 }, options: unique },
      { name: 'tenant_interview_question', key: { tenantId: 1, interviewId: 1, questionId: 1, createdAt: -1 } },
    ],
  },
  {
    name: 'credit_grants',
    validator: schema(['grantId', 'tenantId', 'credits', 'note', 'grantedBy', 'createdAt'], { grantId: str, tenantId: id, credits: { bsonType: ['int', 'long'], minimum: 1 }, note: str, grantedBy: str, createdAt: date }),
    indexes: [
      { name: 'uniq_grantId', key: { grantId: 1 }, options: unique },
      { name: 'tenant_createdAt', key: { tenantId: 1, createdAt: -1 } },
    ],
  },
  {
    name: 'resumes',
    validator: schema(['resumeId', 'tenantId', 'fileName', 'fileHash', 'text', 'ats', 'createdBy', 'createdAt'], { resumeId: id, tenantId: id, fileName: str, fileHash: str, text: str, createdAt: date }),
    indexes: [
      { name: 'uniq_tenant_resume', key: { tenantId: 1, resumeId: 1 }, options: unique },
      { name: 'uniq_tenant_fileHash', key: { tenantId: 1, fileHash: 1 }, options: unique },
      { name: 'tenant_createdAt', key: { tenantId: 1, createdAt: -1 } },
    ],
  },
  {
    name: 'resume_matches',
    validator: schema(['matchId', 'tenantId', 'resumeId', 'jobDescriptionId', 'score', 'tier', 'createdAt'], {
      matchId: id,
      tenantId: id,
      resumeId: id,
      jobDescriptionId: id,
      score: num,
      tier: { enum: ['best', 'moderate', 'not_fit'] },
      createdAt: date,
    }),
    indexes: [
      { name: 'uniq_tenant_match', key: { tenantId: 1, matchId: 1 }, options: unique },
      // One verdict per resume per job; re-screening replaces it.
      { name: 'uniq_tenant_resume_jd', key: { tenantId: 1, resumeId: 1, jobDescriptionId: 1 }, options: unique },
      { name: 'tenant_jd_score', key: { tenantId: 1, jobDescriptionId: 1, score: -1 } },
    ],
  },
  {
    name: 'verification_codes',
    validator: schema(['codeId', 'tenantId', 'interviewId', 'codeHash', 'attempts', 'expiresAt', 'createdAt'], {
      codeId: id,
      tenantId: id,
      interviewId: id,
      codeHash: str,
      attempts: { bsonType: ['int', 'long'], minimum: 0 },
    }),
    indexes: [
      { name: 'uniq_codeId', key: { codeId: 1 }, options: unique },
      { name: 'tenant_interview_createdAt', key: { tenantId: 1, interviewId: 1, createdAt: -1 } },
      // Codes are useless after 10 minutes; MongoDB deletes them a day later.
      { name: 'ttl_createdAt', key: { createdAt: 1 }, options: { expireAfterSeconds: 86_400 } },
    ],
  },
  {
    name: 'llm_calls',
    validator: schema(['callId', 'tenantId', 'purpose', 'provider', 'model', 'costUsd', 'createdAt'], {
      purpose: { enum: ['question_plan', 'interviewer_turn', 'evaluation', 'transcription', 'jd_draft', 'resume_screening', 'sales', 'follow_up', 'personality', 'coding'] },
      costUsd: num,
    }),
    indexes: [
      { name: 'uniq_callId', key: { callId: 1 }, options: unique },
      { name: 'tenant_interview', key: { tenantId: 1, interviewId: 1 } },
      { name: 'tenant_createdAt', key: { tenantId: 1, createdAt: -1 } },
    ],
  },
  {
    name: 'system_state',
    validator: schema(['key', 'status'], { status: { enum: ['open', 'closed'] } }),
    indexes: [{ name: 'uniq_key', key: { key: 1 }, options: unique }],
  },
  {
    name: 'audit_logs',
    validator: schema(['auditLogId', 'tenantId', 'actorId', 'action', 'resourceType', 'resourceId', 'createdAt'], { tenantId: id }),
    indexes: [
      { name: 'uniq_tenant_auditLog', key: { tenantId: 1, auditLogId: 1 }, options: unique },
      { name: 'tenant_interview_createdAt', key: { tenantId: 1, interviewId: 1, createdAt: -1 } },
    ],
  },
]

export const collectionNames = collections.map((c) => c.name)
