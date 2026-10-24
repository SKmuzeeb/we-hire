import type { InterviewQuestion } from '@/types/domain'
import type { InterviewLanguage, InterviewSessionConfig } from '@/types/session'

export type ConversationProviderId = 'mock' | 'proxy' | 'ollama'

export type InterviewerTurnKind = 'greeting' | 'present_question' | 'acknowledge' | 'follow_up' | 'closing'

export interface InterviewerTurnRequest {
  kind: InterviewerTurnKind
  config: InterviewSessionConfig
  language: InterviewLanguage
  /** Required for present_question, acknowledge and follow_up. */
  question?: InterviewQuestion
  /** Candidate's answer, passed as untrusted data for acknowledge/follow_up only. */
  candidateAnswer?: string
  resumed?: boolean
}

export interface InterviewerTurn {
  /** What the interviewer says aloud / shows as a caption. */
  say: string
  /** The configured question this turn refers to, if any. Always a configured ID. */
  questionId: string | null
  providerId: ConversationProviderId
}

export type ProviderHealthStatus = 'ok' | 'unavailable' | 'misconfigured'

export interface ProviderHealth {
  providerId: ConversationProviderId
  status: ProviderHealthStatus
  detail: string
  latencyMs?: number
}

/**
 * An interviewer voice. It phrases configured questions and short
 * acknowledgements. It never chooses questions and never scores answers.
 */
export interface AIConversationProvider {
  readonly id: ConversationProviderId
  readonly label: string
  /** True when output comes from a real model rather than templates. */
  readonly generative: boolean
  healthCheck(signal?: AbortSignal): Promise<ProviderHealth>
  generateTurn(request: InterviewerTurnRequest, signal?: AbortSignal): Promise<InterviewerTurn>
}
