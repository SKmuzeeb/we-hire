import { createHash } from 'node:crypto'
import type { EvaluationContext, GeneratedQuestion, LLMProvider, LLMResult, QuestionContext } from './types.ts'

const templates = [
  'Walk me through a real situation where you applied {c}. What trade-offs did you make, and what would you change now?',
  'How would you design a solution that depends heavily on {c} for a {s}-level {t} role? Explain the main failure modes.',
  'What is a common mistake engineers make with {c}, and how do you detect and prevent it in production?',
]

function hashInt(text: string) {
  return parseInt(createHash('sha256').update(text).digest('hex').slice(0, 8), 16)
}

/**
 * Deterministic, offline provider. Same input → same output, always. Used in
 * tests and as the default so the system runs with no API key. Output is
 * template-based and labelled `stub-deterministic` wherever it is stored.
 */
export class StubProvider implements LLMProvider {
  readonly id = 'stub' as const
  readonly modelId = 'stub-deterministic@1'

  async generateQuestion(ctx: QuestionContext): Promise<LLMResult<GeneratedQuestion>> {
    const prev = ctx.previous.at(-1)
    const template = templates[hashInt(`${ctx.jd.title}:${ctx.competency}:${ctx.sequenceNumber}`) % templates.length]!
    let questionText = template.replace('{c}', ctx.competency).replace('{s}', ctx.jd.seniority).replace('{t}', ctx.jd.title)
    let purpose = `Assess ${ctx.competency} for the ${ctx.jd.title} role.`
    // Adaptive behaviour: after a non-answer, simplify; after a long answer, go deeper.
    if (prev?.nonAnswer) {
      questionText = `Let's try a more concrete angle. ${questionText}`
      purpose += ' Simplified because the previous answer was a non-answer.'
    } else if (prev?.answerExcerpt && prev.answerExcerpt.split(/\s+/).length > 60) {
      questionText = `Building on your previous answer, go one level deeper: ${questionText}`
      purpose += ' Deeper follow-on because the previous answer was detailed.'
    }
    return { value: { questionText, competency: ctx.competency, questionPurpose: purpose }, modelId: this.modelId }
  }

  async evaluateAnswer(ctx: EvaluationContext): Promise<LLMResult<unknown>> {
    const words = ctx.answerText.split(/\s+/).filter(Boolean)
    const firstSentence = ctx.answerText.split(/(?<=[.!?])\s+/)[0]?.trim() ?? ctx.answerText
    const score = Math.min(4, Math.floor(words.length / 20))
    return {
      value: {
        classification: score >= 2 ? 'answered' : 'partial',
        score,
        reasoning: `Deterministic stub score based on answer length (${words.length} words). Not a real assessment.`,
        confidence: 0.5,
        evidence: [{ quote: firstSentence.slice(0, 300), type: score >= 2 ? 'supporting' : 'gap' }],
      },
      modelId: this.modelId,
    }
  }

  async health() {
    return { ok: true, detail: 'Deterministic stub (no network)' }
  }
}
