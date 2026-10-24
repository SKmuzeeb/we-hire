import { getDemoSessionConfig } from '@/data/demo/sessions'
import type { InterviewSessionConfig } from '@/types/session'

/** Where the candidate room gets its configured questions. */
export interface SessionConfigSource {
  load(sessionId: string): Promise<InterviewSessionConfig>
}

export const demoSessionConfigSource: SessionConfigSource = {
  load: async (sessionId) => getDemoSessionConfig(sessionId),
}

/**
 * Future backend: the server resolves the tenant from the candidate's signed
 * invite link. Contract only — untested until the Node.js API exists.
 */
export function httpSessionConfigSource(baseUrl: string): SessionConfigSource {
  return {
    async load(sessionId) {
      const res = await fetch(`${baseUrl}/interview-sessions/${encodeURIComponent(sessionId)}/config`)
      if (!res.ok) throw new Error(res.status === 404 ? 'This interview link is not valid.' : `Could not load interview (${res.status})`)
      const config = (await res.json()) as InterviewSessionConfig
      if (!config.tenantId) throw new Error('Interview configuration is missing its tenant')
      return config
    },
  }
}
