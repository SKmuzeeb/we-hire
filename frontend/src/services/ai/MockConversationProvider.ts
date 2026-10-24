import { ProviderError, type ProviderErrorCode } from './errors'
import type { AIConversationProvider, InterviewerTurn, InterviewerTurnRequest, ProviderHealth } from './types'

const acknowledgements = [
  'Thank you. Your answer has been noted.',
  'Thanks for that. Let’s continue.',
  'Understood, thank you.',
]

/**
 * Deterministic, template-based interviewer. Needs no keys or network and is
 * always the last provider in the chain. Supports injected failures for the
 * Simulation Lab.
 */
export class MockConversationProvider implements AIConversationProvider {
  readonly id = 'mock' as const
  readonly label = 'Mock interviewer'
  readonly generative = false
  private failure: ProviderErrorCode | null = null

  constructor(private readonly latencyMs = 300) {}

  /** Make the next calls fail with the given code (null to recover). */
  setFailure(code: ProviderErrorCode | null) {
    this.failure = code
  }

  async healthCheck(): Promise<ProviderHealth> {
    return this.failure
      ? { providerId: this.id, status: 'unavailable', detail: `Simulated failure: ${this.failure}` }
      : { providerId: this.id, status: 'ok', detail: 'Scripted responses; no model is called', latencyMs: 0 }
  }

  async generateTurn(req: InterviewerTurnRequest, signal?: AbortSignal): Promise<InterviewerTurn> {
    if (this.latencyMs > 0) {
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(resolve, this.latencyMs)
        signal?.addEventListener('abort', () => {
          clearTimeout(t)
          reject(new ProviderError(this.id, 'aborted', 'Request aborted'))
        })
      })
    }
    if (this.failure) throw new ProviderError(this.id, this.failure, `Simulated ${this.failure}`)
    return { say: this.template(req), questionId: req.question && req.kind !== 'acknowledge' ? req.question.id : null, providerId: this.id }
  }

  private template(req: InterviewerTurnRequest): string {
    const total = req.config.questions.length
    switch (req.kind) {
      case 'greeting':
        return req.resumed
          ? `Welcome back. Your earlier answers are kept, so we’ll continue where you left off.`
          : `Hello, and welcome to the ${req.config.title} interview. There are ${total} questions. You can answer in English, Hindi or Telugu, and it’s fine to say you don’t know.`
      case 'present_question':
        return `Question ${req.question!.order} of ${total}. ${req.question!.prompt}`
      case 'follow_up':
        return 'Could you expand a little on how you would handle failures in that approach?'
      case 'acknowledge':
        return acknowledgements[(req.question!.order - 1) % acknowledgements.length]!
      case 'closing':
        return 'Thank you. The interview is complete. A human reviewer will make the decision.'
    }
  }
}
