import type { InterviewStatus } from '../db/types.ts'

/**
 * Allowed interview status transitions. `decided` is reachable ONLY from the
 * review-decision service (a human reviewer); no AI/evaluation path writes it.
 */
export const transitions: Record<InterviewStatus, readonly InterviewStatus[]> = {
  scheduled: ['in_progress', 'withdrawn'],
  in_progress: ['interrupted', 'completed', 'platform_failed', 'withdrawn'],
  interrupted: ['in_progress', 'platform_failed', 'withdrawn'],
  completed: ['decided'],
  platform_failed: [],
  withdrawn: [],
  decided: [],
}

export function canTransition(from: InterviewStatus, to: InterviewStatus): boolean {
  return transitions[from].includes(to)
}

/** Statuses from which the source states for a transition are allowed, for use in update filters. */
export function sourcesFor(to: InterviewStatus): InterviewStatus[] {
  return (Object.keys(transitions) as InterviewStatus[]).filter((from) => transitions[from].includes(to))
}
