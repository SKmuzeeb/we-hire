import type { InterviewSessionConfig } from '@/types/session'
import { questionSets } from './questionSets'
import { DEMO_TENANT_ID } from './tenant'

/**
 * Demo stand-in for `GET /interview-sessions/:id/config`. In demo mode any
 * session ID resolves to a configured session; the question set can be chosen
 * with a `set` hint (encoded in the ID as `<set>--<suffix>` by the launcher).
 */
export function getDemoSessionConfig(sessionId: string): InterviewSessionConfig {
  const setId = sessionId.includes('--') ? sessionId.split('--')[0] : undefined
  const set = questionSets.find((s) => s.id === setId) ?? questionSets[0]!
  return {
    sessionId,
    tenantId: DEMO_TENANT_ID,
    candidateRef: 'CAND-DEMO-0001',
    title: set.name,
    role: set.role,
    questionSetId: set.id,
    questionSetVersion: set.version,
    questions: set.questions,
  }
}

export function newDemoSessionId(setId: string) {
  const suffix = Math.random().toString(36).slice(2, 8)
  return `${setId}--${suffix}`
}
