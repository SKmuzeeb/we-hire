/**
 * Plain-language wording for scenario checks. The runner reports compact keys
 * (target "i1", check "score.q3"); people should read "Interview 1 · Score for
 * question 3 (out of 5)".
 */
const CHECKS: Record<string, string | ((n: string) => string)> = {
  status: 'Final status of the interview',
  outcome: 'How the interview ended',
  continuationCount: 'Times the candidate continued after a drop',
  interruptionCount: 'Interruptions',
  interruptionCause: 'Cause of the last interruption',
  unconfiguredQuestionCount: 'Questions the AI invented (kept, not scored)',
  decision: 'Human decision',
  outageAffected: 'Interviews affected by the outage',
  charges: 'Charges (one per completed interview)',
  answered: 'Questions answered',
  segments: 'Answer pieces stored',
  excluded: 'Answer pieces kept but excluded from scoring',
  segmentsForQuestion: (n) => `Answer pieces stored for question ${n}`,
  attempts: (n) => `Times question ${n} was asked`,
  inbox: 'Items sent to the Review Inbox',
  inboxPending: 'Inbox items still waiting for a person',
  labels: 'How each answer was classified',
  label: (n) => `How the answer to question ${n} was classified`,
  scores: 'Scores (out of 5)',
  score: (n) => `Score for question ${n} (out of 5)`,
  flagged: 'Answers flagged for manipulation',
  evidenceContains: 'Evidence quotes the relevant sentence',
  evaluations: 'Answers evaluated',
  band: 'Fit band',
  overall: 'Overall score (%)',
  noNonAnswerScoredZero: 'No non-answer was scored as 0',
  contactAttempts: 'Call attempts',
  contactLocalHours: 'Calls placed at these local hours (09:00–20:00 only)',
  reminders: 'Reminders sent',
  duplicatesIgnored: 'Duplicate events ignored',
  lateIgnored: 'Late events stored but ignored',
  decisionStatuses: 'Results of the decision attempts',
  decisionsApplied: 'Decisions applied (must be exactly one)',
  rescoreIdentical: 'Re-scoring gives the same result',
  crossTenantRefused: 'Another company was refused access',
  invariants: 'Reliability checks: nothing lost, nothing charged twice',
}

export function describeTarget(target: string): string {
  if (target === '_global') return 'Whole run'
  const m = /^i(\d*)$/.exec(target)
  if (m) return m[1] ? `Interview ${m[1]}` : 'Interview'
  return target
}

export function describeCheck(check: string): string {
  const [base = check, rest] = check.split('.')
  const entry = CHECKS[base]
  if (!entry) return check
  if (typeof entry === 'function') return entry((rest ?? '').replace(/^q/, ''))
  return entry
}

/** Readable value: Yes/No, plain strings, "reason: n" for small objects. */
export function describeValue(v: unknown): string {
  if (v === true) return 'Yes'
  if (v === false) return 'No'
  if (v === null || v === undefined) return '—'
  if (typeof v === 'string') return v.replace(/_/g, ' ')
  if (Array.isArray(v)) return v.map(describeValue).join(', ') || '—'
  if (typeof v === 'object') {
    const entries = Object.entries(v as Record<string, unknown>)
    return entries.length ? entries.map(([k, x]) => `${k.replace(/_/g, ' ')}: ${describeValue(x)}`).join(' · ') : '—'
  }
  return String(v)
}
