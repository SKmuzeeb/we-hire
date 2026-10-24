import type { InterviewQuestion, QuestionSet } from '@/types/domain'

/**
 * Configured question sets. The interviewer (mock or real AI) must present
 * these questions in order and record their configured IDs — it never
 * invents replacements.
 */
const questions: InterviewQuestion[] = [
  {
    id: 'q1',
    order: 1,
    prompt:
      'Explain how the Node.js event loop processes timers, I/O callbacks, and microtasks. What happens to a long synchronous loop inside a request handler?',
    competency: 'nodejs-fundamentals',
    type: 'conceptual',
    answerFormat: 'open',
    weight: 1,
    expectedMinutes: 4,
  },
  {
    id: 'q2',
    order: 2,
    prompt:
      'You need to call three independent downstream services and respond when all succeed, but fail fast if any fails. How would you implement this, and how would you add a per-call timeout?',
    competency: 'async-programming',
    type: 'practical',
    answerFormat: 'open',
    weight: 1.5,
    expectedMinutes: 5,
  },
  {
    id: 'q3',
    order: 3,
    prompt:
      'Design an idempotent REST endpoint for submitting an interview answer. How does the client retry safely, and what does the server store to detect duplicates?',
    competency: 'api-design',
    type: 'scenario',
    answerFormat: 'open',
    weight: 2,
    expectedMinutes: 6,
  },
  {
    id: 'q4',
    order: 4,
    prompt:
      'Two reviewers submit a decision for the same review task at the same moment. How would you guarantee only one decision is recorded in PostgreSQL?',
    competency: 'databases',
    type: 'scenario',
    answerFormat: 'open',
    weight: 2,
    expectedMinutes: 6,
  },
  {
    id: 'q5',
    order: 5,
    prompt:
      'An unhandled promise rejection crashes a worker in production. Walk through how you would find the cause and how you would structure error handling to prevent silent failures.',
    competency: 'error-handling',
    type: 'debugging',
    answerFormat: 'open',
    weight: 1.5,
    expectedMinutes: 5,
  },
  {
    id: 'q6',
    order: 6,
    prompt:
      'A candidate loses network connectivity mid-interview. Describe how the system should detect this, preserve progress, and resume the session without duplicating answers.',
    competency: 'system-reliability',
    type: 'scenario',
    answerFormat: 'open',
    weight: 2,
    expectedMinutes: 6,
  },
  {
    id: 'q7',
    order: 7,
    prompt: 'Which Node.js core module would you use to process a 2 GB audio upload without loading it into memory, and what back-pressure signal must you respect?',
    competency: 'nodejs-fundamentals',
    type: 'conceptual',
    answerFormat: 'closed',
    weight: 1,
    expectedMinutes: 2,
  },
  {
    id: 'q8',
    order: 8,
    prompt:
      'How would you design the outbox pattern to publish an "evaluation.requested" event exactly when an interview is marked complete in the database?',
    competency: 'databases',
    type: 'practical',
    answerFormat: 'open',
    weight: 2,
    expectedMinutes: 6,
  },
  {
    id: 'q9',
    order: 9,
    prompt:
      'An AI provider call times out after 30 seconds. What retry, back-off, and fallback strategy would you use, and how do you avoid recording duplicate results?',
    competency: 'error-handling',
    type: 'scenario',
    answerFormat: 'open',
    weight: 1.5,
    expectedMinutes: 5,
  },
  {
    id: 'q10',
    order: 10,
    prompt: 'How would you ensure one tenant can never read another tenant’s interview data, at both the API and database layers?',
    competency: 'api-design',
    type: 'conceptual',
    answerFormat: 'open',
    weight: 1.5,
    expectedMinutes: 5,
  },
]

export const backendEngineerSet: QuestionSet = {
  id: 'qs-node-senior-v3',
  name: 'Senior Node.js Backend Engineer',
  role: 'Senior Backend Engineer',
  version: '3.1.0',
  questions,
}

export const questionSets: QuestionSet[] = [
  backendEngineerSet,
  {
    id: 'qs-node-mid-v1',
    name: 'Node.js Engineer (Mid-level)',
    role: 'Backend Engineer',
    version: '1.4.0',
    questions: questions.slice(0, 8),
  },
]
