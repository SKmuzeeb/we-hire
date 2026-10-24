import type { Db, Document, Filter } from 'mongodb'
import { getCollections } from './collections.ts'
import type { AnswerDoc, InterviewDoc, QuestionDoc } from './types.ts'
import { normalizeEmail, normalizeText, sha256 } from '../domain/ids.ts'
import { chargeIdempotencyKey } from '../domain/billing.ts'
import { QUESTION_PROMPT_VERSION, RUBRIC_VERSION } from '../llm/types.ts'

/**
 * Deterministic SYNTHETIC seed data. Safe to run repeatedly: every document is
 * written with `$setOnInsert`, so existing documents (including ones changed
 * by using the app) are never overwritten or deleted.
 *
 * Seeded questions are labelled `modelId: "seed:synthetic"` — no AI generated
 * them and no real interview took place. No evaluations or scores are seeded;
 * those are only produced by the evaluation pipeline (stub or Groq), which
 * records its own model id.
 */

const T0 = new Date('2026-10-01T09:00:00.000Z')
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000)

export const SEED = {
  tenants: { acme: 'tenant_acme', globex: 'tenant_globex' },
  users: {
    acmeAdmin: 'usr_acme_admin',
    acmeRecruiter: 'usr_acme_recruiter',
    acmeReviewer: 'usr_acme_reviewer',
    acmeReviewer2: 'usr_acme_reviewer2',
    globexAdmin: 'usr_globex_admin',
    globexReviewer: 'usr_globex_reviewer',
  },
  candidates: { acme: 'cand_acme_001', acme2: 'cand_acme_002', globex: 'cand_globex_001' },
  jd: { acme: 'jd_acme_backend', globex: 'jd_globex_data' },
  interviews: { acmeInProgress: 'int_acme_demo_001', acmeCompleted: 'int_acme_demo_002', globexCompleted: 'int_globex_demo_001' },
  reviewItems: { acme: 'rev_acme_demo_002', globex: 'rev_globex_demo_001' },
} as const

async function upsert<T extends Document>(db: Db, coll: string, filter: Filter<T>, doc: T): Promise<boolean> {
  const r = await db.collection<T>(coll).updateOne(filter, { $setOnInsert: doc }, { upsert: true })
  return r.upsertedCount === 1
}

function question(tenantId: string, interviewId: string, seq: number, competency: string, text: string, purpose: string): QuestionDoc {
  return {
    questionId: `q_${interviewId}_${seq}`,
    tenantId,
    interviewId,
    sequenceNumber: seq,
    competency,
    questionText: text,
    questionPurpose: purpose,
    generationStatus: 'fallback_template',
    promptVersion: QUESTION_PROMPT_VERSION,
    modelId: 'seed:synthetic',
    createdAt: at(seq * 5),
  }
}

function answer(q: QuestionDoc, transcript: string, minutes: number): AnswerDoc {
  return {
    answerId: `ans_${q.questionId}`,
    tenantId: q.tenantId,
    interviewId: q.interviewId,
    questionId: q.questionId,
    sequenceNumber: q.sequenceNumber,
    transcript,
    contentHash: sha256(normalizeText(transcript)),
    language: 'en',
    source: 'text',
    asrConfidence: null,
    answerStatus: 'persisted',
    processingStatus: 'pending',
    idempotencyKey: `seed:${q.questionId}`,
    receivedAt: at(minutes),
    persistedAt: at(minutes),
    createdAt: at(minutes),
    updatedAt: at(minutes),
  }
}

export async function seedDatabase(db: Db, opts: { billingAmount: number; currency: string } = { billingAmount: 100, currency: 'USD' }) {
  const c = getCollections(db)
  let inserted = 0
  const put = async <T extends Document>(name: string, filter: Filter<T>, doc: T) => {
    if (await upsert(db, name, filter, doc)) inserted++
  }

  // Tenants
  for (const [tenantId, name] of [
    [SEED.tenants.acme, 'Acme Talent (synthetic)'],
    [SEED.tenants.globex, 'Globex Hiring (synthetic)'],
  ] as const) {
    await put('tenants', { tenantId }, { tenantId, name, status: 'active', createdAt: T0, updatedAt: T0 })
  }

  // Users
  const users = [
    [SEED.users.acmeAdmin, SEED.tenants.acme, 'admin@acme.example.test', 'Acme Admin', 'admin'],
    [SEED.users.acmeRecruiter, SEED.tenants.acme, 'recruiter@acme.example.test', 'Acme Recruiter', 'recruiter'],
    [SEED.users.acmeReviewer, SEED.tenants.acme, 'reviewer@acme.example.test', 'Acme Reviewer One', 'reviewer'],
    [SEED.users.acmeReviewer2, SEED.tenants.acme, 'reviewer2@acme.example.test', 'Acme Reviewer Two', 'reviewer'],
    [SEED.users.globexAdmin, SEED.tenants.globex, 'admin@globex.example.test', 'Globex Admin', 'admin'],
    [SEED.users.globexReviewer, SEED.tenants.globex, 'reviewer@globex.example.test', 'Globex Reviewer', 'reviewer'],
  ] as const
  for (const [userId, tenantId, email, displayName, role] of users) {
    await put('users', { userId }, { userId, tenantId, email, emailNormalized: normalizeEmail(email), displayName, role, status: 'active', createdAt: T0, updatedAt: T0 })
  }

  // Candidates (synthetic names, reserved .test domain)
  for (const [candidateId, tenantId, name, email] of [
    [SEED.candidates.acme, SEED.tenants.acme, 'Avery Lin (synthetic)', 'avery.lin@candidate.example.test'],
    [SEED.candidates.acme2, SEED.tenants.acme, 'Jordan Okafor (synthetic)', 'jordan.okafor@candidate.example.test'],
    [SEED.candidates.globex, SEED.tenants.globex, 'Priya Nair (synthetic)', 'priya.nair@candidate.example.test'],
  ] as const) {
    await put('candidates', { tenantId, candidateId }, { candidateId, tenantId, name, email, emailNormalized: normalizeEmail(email), createdAt: T0, updatedAt: T0 })
  }

  // Job descriptions
  await put('job_descriptions', { tenantId: SEED.tenants.acme, jobDescriptionId: SEED.jd.acme }, {
    jobDescriptionId: SEED.jd.acme,
    tenantId: SEED.tenants.acme,
    title: 'Senior Backend Engineer (Node.js)',
    description:
      'Synthetic JD. Build and operate reliable Node.js services for a multi-tenant SaaS platform: idempotent APIs, durable persistence, background processing with retries, and strict tenant isolation.',
    requiredSkills: ['API design', 'Asynchronous programming', 'Databases', 'Error handling'],
    seniority: 'senior',
    createdBy: SEED.users.acmeRecruiter,
    createdAt: T0,
    updatedAt: T0,
  })
  await put('job_descriptions', { tenantId: SEED.tenants.globex, jobDescriptionId: SEED.jd.globex }, {
    jobDescriptionId: SEED.jd.globex,
    tenantId: SEED.tenants.globex,
    title: 'Data Engineer',
    description: 'Synthetic JD. Design batch and streaming pipelines with data quality checks.',
    requiredSkills: ['SQL', 'Data modelling'],
    seniority: 'mid',
    createdBy: SEED.users.globexAdmin,
    createdAt: T0,
    updatedAt: T0,
  })

  await put('interview_templates', { tenantId: SEED.tenants.acme, templateId: 'tpl_acme_default' }, {
    templateId: 'tpl_acme_default',
    tenantId: SEED.tenants.acme,
    name: 'Default adaptive technical interview',
    configuration: { maxQuestions: 6, minQuestions: 3, languages: ['en', 'hi', 'te'] },
    promptVersion: QUESTION_PROMPT_VERSION,
    createdAt: T0,
    updatedAt: T0,
  })

  // Adaptive interview in progress: Q2 is simplified because the answer to Q1 was "I don't know".
  const i1 = SEED.interviews.acmeInProgress
  const q1 = question(SEED.tenants.acme, i1, 1, 'API design', 'Design an idempotent endpoint for submitting an interview answer. How does the client retry safely?', 'Assess API design for the Senior Backend Engineer role.')
  const q2 = question(
    SEED.tenants.acme,
    i1,
    2,
    'Asynchronous programming',
    "Let's try a more concrete angle. How would you run three independent API calls in parallel and fail fast if one fails?",
    'Assess asynchronous programming. Simplified because the previous answer was a non-answer.',
  )
  const a1 = answer(q1, "I don't know", 7)
  const interview1: InterviewDoc = {
    interviewId: i1,
    tenantId: SEED.tenants.acme,
    candidateId: SEED.candidates.acme,
    jobDescriptionId: SEED.jd.acme,
    status: 'in_progress',
    currentStage: 'awaiting_answer',
    currentQuestionId: q2.questionId,
    questionCount: 2,
    answerCount: 1,
    interviewPlan: { competencies: ['API design', 'Asynchronous programming', 'Databases', 'Error handling'], maxQuestions: 4, seniority: 'senior' },
    promptVersion: QUESTION_PROMPT_VERSION,
    rubricVersion: RUBRIC_VERSION,
    stateVersion: 4,
    startedAt: at(1),
    completedAt: null,
    endReason: null,
    createdAt: T0,
    updatedAt: at(10),
  }

  // Completed interview awaiting human review.
  const i2 = SEED.interviews.acmeCompleted
  const q21 = question(SEED.tenants.acme, i2, 1, 'Databases', 'Two reviewers decide the same review task at once. How do you guarantee only one decision is recorded?', 'Assess databases for the Senior Backend Engineer role.')
  const q22 = question(SEED.tenants.acme, i2, 2, 'Error handling', 'An AI provider times out after 30 seconds. What retry and fallback strategy would you use?', 'Assess error handling for the Senior Backend Engineer role.')
  const a21 = answer(q21, 'Use a conditional update on the task where status is pending, inside a transaction, so only one writer matches. The loser gets a conflict response and the UI refreshes.', 12)
  const a22 = answer(q22, 'Retry with exponential backoff and jitter, cap the attempts, use an idempotency key so duplicate results are ignored, then fall back to a human review queue.', 18)
  const interview2: InterviewDoc = {
    ...interview1,
    interviewId: i2,
    candidateId: SEED.candidates.acme2,
    status: 'completed',
    currentStage: 'finished',
    currentQuestionId: q22.questionId,
    questionCount: 2,
    answerCount: 2,
    interviewPlan: { ...interview1.interviewPlan, maxQuestions: 2 },
    stateVersion: 6,
    completedAt: at(20),
    endReason: 'completed',
    updatedAt: at(20),
  }

  const i3 = SEED.interviews.globexCompleted
  const q31 = question(SEED.tenants.globex, i3, 1, 'SQL', 'How would you find duplicate rows in a large table without locking it?', 'Assess SQL for the Data Engineer role.')
  const a31 = answer(q31, 'Use a window function with row_number over the natural key on a read replica, then delete in small batches.', 9)
  const interview3: InterviewDoc = {
    ...interview2,
    interviewId: i3,
    tenantId: SEED.tenants.globex,
    candidateId: SEED.candidates.globex,
    jobDescriptionId: SEED.jd.globex,
    currentQuestionId: q31.questionId,
    questionCount: 1,
    answerCount: 1,
    interviewPlan: { competencies: ['SQL', 'Data modelling'], maxQuestions: 1, seniority: 'mid' },
  }

  for (const iv of [interview1, interview2, interview3]) await put('interviews', { tenantId: iv.tenantId, interviewId: iv.interviewId }, iv)
  for (const q of [q1, q2, q21, q22, q31]) await put('interview_questions', { tenantId: q.tenantId, questionId: q.questionId }, q)
  for (const a of [a1, a21, a22, a31]) {
    await put('answers', { tenantId: a.tenantId, answerId: a.answerId }, a)
    // Queue evaluation through the normal pipeline (deterministic event id → never duplicated).
    await put('outbox', { eventId: `evt_seed_${a.answerId}` }, {
      eventId: `evt_seed_${a.answerId}`,
      tenantId: a.tenantId,
      aggregateType: 'answer',
      aggregateId: a.answerId,
      eventType: 'answer.persisted',
      payload: { answerId: a.answerId, interviewId: a.interviewId },
      status: 'pending',
      attempts: 0,
      lockedUntil: null,
      lastError: null,
      createdAt: a.persistedAt,
      processedAt: null,
    })
  }

  for (const [tenantId, interviewId, reviewItemId] of [
    [SEED.tenants.acme, i2, SEED.reviewItems.acme],
    [SEED.tenants.globex, i3, SEED.reviewItems.globex],
  ] as const) {
    await put('review_inbox', { tenantId, interviewId }, {
      reviewItemId,
      tenantId,
      interviewId,
      status: 'pending',
      assignedReviewerId: null,
      decision: null,
      decisionReason: null,
      decidedBy: null,
      decidedAt: null,
      createdAt: at(20),
      updatedAt: at(20),
    })
    await put('billing_ledger', { tenantId, interviewId, entryType: 'interview_charge' }, {
      ledgerEntryId: `led_${interviewId}`,
      tenantId,
      interviewId,
      idempotencyKey: chargeIdempotencyKey(interviewId),
      entryType: 'interview_charge',
      amount: opts.billingAmount,
      currency: opts.currency,
      status: 'recorded',
      createdAt: at(20),
    })
  }

  const counts = Object.fromEntries(await Promise.all(Object.entries(c).map(async ([k, coll]) => [k, await coll.countDocuments()] as const)))
  return { inserted, counts }
}
