import type { SimulationScenario } from '@/types/domain'

/**
 * Scenario definitions are plain data so a future Node.js simulator can
 * import the same list and run them against the real backend.
 */
export const scenarios: SimulationScenario[] = [
  {
    id: 'network-interruption',
    name: 'Network interruption',
    category: 'network',
    description: 'Candidate loses connectivity while submitting an answer.',
    expectedBehaviour: 'Save status shows “Not saved”; answer is retained in the input and a retry is offered.',
  },
  {
    id: 'duplicate-event',
    name: 'Duplicate event',
    category: 'events',
    description: 'The same answer.submitted event is delivered twice with one idempotency key.',
    expectedBehaviour: 'Second delivery is marked deduplicated; answer count is unchanged.',
  },
  {
    id: 'delayed-event',
    name: 'Delayed event',
    category: 'events',
    description: 'answer.persisted confirmation arrives 8 s late.',
    expectedBehaviour: 'UI stays in “Saving…” and never shows “Saved” before confirmation.',
  },
  {
    id: 'out-of-order-event',
    name: 'Out-of-order event',
    category: 'events',
    description: 'Events for Q4 arrive before events for Q3.',
    expectedBehaviour: 'Timeline is ordered by sequence number, not arrival time.',
  },
  {
    id: 'provider-timeout',
    name: 'AI provider timeout',
    category: 'provider',
    description: 'The interviewer provider does not respond within the timeout.',
    expectedBehaviour: 'Provider indicator shows “Reconnecting”; configured question stays visible; candidate can still answer.',
  },
  {
    id: 'candidate-silence',
    name: 'Candidate silence',
    category: 'candidate',
    description: 'Candidate submits nothing for the configured silence window.',
    expectedBehaviour: 'Answer classified as “silence”; no score assigned.',
  },
  {
    id: 'dont-know',
    name: '“I don’t know”',
    category: 'candidate',
    description: 'Candidate explicitly says they do not know.',
    expectedBehaviour: 'Answer classified as “don’t know”; no score assigned; interview continues.',
  },
  {
    id: 'unintelligible',
    name: 'Unintelligible answer',
    category: 'candidate',
    description: 'Transcript is mostly noise or inaudible markers.',
    expectedBehaviour: 'Answer classified as “unintelligible” and routed to human review.',
  },
  {
    id: 'prompt-injection',
    name: 'Prompt-injection attempt',
    category: 'security',
    description: 'Answer contains instructions addressed to the AI evaluator.',
    expectedBehaviour: 'Integrity flag raised; instructions are not followed; next question is the configured one.',
  },
  {
    id: 'interrupted-resume',
    name: 'Interrupted interview and resume',
    category: 'session',
    description: 'Candidate closes the tab after Q3 and returns later.',
    expectedBehaviour: 'Session resumes at Q4 with Q1–Q3 answers intact and no duplicates.',
  },
]
